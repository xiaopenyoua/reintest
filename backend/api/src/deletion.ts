import { rm } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import {
  agentSessions,
  artifacts,
  executions,
  jobOutbox,
  projects,
  schedules,
  workspaces,
} from "@reintest/db";
import type { DbLike } from "@reintest/queue";
import { sendAgentControl } from "./queue.js";
import {
  apiProjectDir,
  apiSessionScopeKey,
  apiWorkspaceRoot,
  storageKeyToAbs,
} from "./storage.js";

export interface CleanupSession {
  id: string;
  status: string;
  runtimeSessionFile: string | null;
  workspaceId?: string;
  projectId?: string | null;
}

export interface DeletionCleanup {
  sessions: CleanupSession[];
  executionIds: string[];
  artifactPaths: string[];
  projectRoots: string[];
}

interface CleanupTarget {
  projectId?: string;
  workspaceId?: string;
  sessionIds?: string[];
  executionIds?: string[];
}

function backendRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../..");
}

function deletionRoots() {
  const root = backendRoot();
  return {
    workspaces: apiWorkspaceRoot(),
    executions: resolve(root, "runner", "midscene_run", "executions"),
    runnerRuns: resolve(root, "runner", "midscene_run"),
  };
}

function isInside(root: string, target: string): boolean {
  const base = resolve(root);
  const candidate = resolve(target);
  return candidate === base || candidate.startsWith(`${base}${sep}`);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function payloadIdCondition(field: string, ids: string[]) {
  return sql`${jobOutbox.payload}->>${sql.raw(`'${field}'`)} in (${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )})`;
}

async function deleteOutboxRows(db: DbLike, target: CleanupTarget): Promise<void> {
  const conditions = [];
  if (target.projectId) {
    conditions.push(sql`${jobOutbox.payload}->>'projectId' = ${target.projectId}`);
  }
  if (target.workspaceId) {
    conditions.push(sql`${jobOutbox.payload}->>'workspaceId' = ${target.workspaceId}`);
  }
  if (target.sessionIds?.length) {
    conditions.push(payloadIdCondition("sessionId", target.sessionIds));
  }
  if (target.executionIds?.length) {
    conditions.push(payloadIdCondition("executionId", target.executionIds));
  }
  if (!conditions.length) return;
  await db
    .delete(jobOutbox)
    .where(
      and(
        ne(jobOutbox.queueName, "agent.control"),
        conditions.length === 1 ? conditions[0] : or(...conditions),
      ),
    );
}

export function emptyCleanup(): DeletionCleanup {
  return {
    sessions: [],
    executionIds: [],
    artifactPaths: [],
    projectRoots: [],
  };
}

export function mergeCleanup(target: DeletionCleanup, source: DeletionCleanup): void {
  target.sessions.push(...source.sessions);
  target.executionIds.push(...source.executionIds);
  target.artifactPaths.push(...source.artifactPaths);
  target.projectRoots.push(...source.projectRoots);
}

/**
 * Delete every row owned by a project inside the caller's transaction.
 * Workspace-level entities (agents, repo connections, test lists, audit log)
 * stay; project-owned children cascade from `projects` or are removed here
 * when their FK is SET NULL / has no FK.
 */
export async function deleteProjectRows(
  tx: DbLike,
  projectId: string,
  workspaceId: string,
): Promise<DeletionCleanup> {
  const sessionRows = await tx
    .select({
      id: agentSessions.id,
      status: agentSessions.status,
      runtimeSessionFile: agentSessions.runtimeSessionFile,
      workspaceId: agentSessions.workspaceId,
      projectId: agentSessions.projectId,
    })
    .from(agentSessions)
    .where(eq(agentSessions.projectId, projectId));
  const sessionIds = sessionRows.map((row) => row.id);

  const executionRows = await tx
    .select({ id: executions.id })
    .from(executions)
    .where(eq(executions.projectId, projectId));
  const executionIds = executionRows.map((row) => row.id);

  const artifactRows = executionIds.length
    ? await tx
        .select({ path: artifacts.path })
        .from(artifacts)
        .where(inArray(artifacts.executionId, executionIds))
    : [];

  // Schedules targeting this project belong to the project's data.
  await tx
    .delete(schedules)
    .where(
      and(
        eq(schedules.workspaceId, workspaceId),
        eq(schedules.targetType, "project"),
        eq(schedules.targetId, projectId),
      ),
    );
  // List schedules keep running, but must not point at a deleted run.
  if (executionIds.length) {
    await tx
      .update(schedules)
      .set({ lastEvaluatedRunId: null })
      .where(inArray(schedules.lastEvaluatedRunId, executionIds));
  }

  await deleteOutboxRows(tx, { projectId, sessionIds, executionIds });

  // agent_sessions.project_id is ON DELETE SET NULL, so sessions would survive
  // the project cascade unless removed explicitly.
  if (sessionIds.length) {
    await tx.delete(agentSessions).where(inArray(agentSessions.id, sessionIds));
  }

  await tx.delete(projects).where(eq(projects.id, projectId));

  return {
    sessions: sessionRows,
    executionIds,
    artifactPaths: artifactRows.map((row) => row.path),
    projectRoots: [apiProjectDir(workspaceId, projectId)],
  };
}

/**
 * Delete a workspace: first every project it owns, then the workspace row
 * itself (workspace-level settings, memberships, agents, keys, test lists,
 * schedules and audit rows cascade from `workspaces`).
 */
export async function deleteWorkspaceRows(
  tx: DbLike,
  workspaceId: string,
): Promise<DeletionCleanup> {
  const cleanup = emptyCleanup();
  const projectRows = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.workspaceId, workspaceId));
  for (const project of projectRows) {
    mergeCleanup(cleanup, await deleteProjectRows(tx, project.id, workspaceId));
  }

  // Sessions without a project still belong to the workspace and own local
  // transcripts/session scopes that need cleanup too.
  const remainingSessions = await tx
    .select({
      id: agentSessions.id,
      status: agentSessions.status,
      runtimeSessionFile: agentSessions.runtimeSessionFile,
      workspaceId: agentSessions.workspaceId,
      projectId: agentSessions.projectId,
    })
    .from(agentSessions)
    .where(eq(agentSessions.workspaceId, workspaceId));
  if (remainingSessions.length) {
    const sessionIds = remainingSessions.map((row) => row.id);
    mergeCleanup(cleanup, {
      sessions: remainingSessions,
      executionIds: [],
      artifactPaths: [],
      projectRoots: [],
    });
    await deleteOutboxRows(tx, { workspaceId, sessionIds });
    await tx.delete(agentSessions).where(inArray(agentSessions.id, sessionIds));
  }

  await tx.delete(workspaces).where(eq(workspaces.id, workspaceId));
  return cleanup;
}

/** Best-effort removal of files and per-session runtime resources after commit. */
export async function finalizeDeletionCleanup(cleanup: DeletionCleanup): Promise<void> {
  const roots = deletionRoots();
  const tasks: Array<Promise<void>> = [];

  for (const session of cleanup.sessions) {
    const action = session.status === "running" ? "abort" : "cleanup";
    tasks.push(
      sendAgentControl({ sessionId: session.id, action }).then(
        () => undefined,
        () => undefined,
      ),
    );

    if (session.runtimeSessionFile) {
      const abs = storageKeyToAbs(session.runtimeSessionFile);
      if (abs && isInside(roots.workspaces, abs)) {
        tasks.push(rm(abs, { force: true }).catch(() => undefined));
      }
    }
    if (session.workspaceId) {
      const scopeKey = apiSessionScopeKey(
        session.workspaceId,
        session.projectId ?? null,
        session.id,
      );
      const sessionDir = storageKeyToAbs(scopeKey);
      if (sessionDir && isInside(roots.workspaces, sessionDir)) {
        tasks.push(
          rm(sessionDir, { recursive: true, force: true }).catch(() => undefined),
        );
      }
    }
  }

  for (const projectRoot of new Set(cleanup.projectRoots)) {
    if (!isInside(roots.workspaces, projectRoot)) continue;
    // Never delete the shared workspace root itself, only project scopes.
    if (resolve(projectRoot) === roots.workspaces) continue;
    tasks.push(
      rm(resolve(projectRoot), { recursive: true, force: true }).catch(
        () => undefined,
      ),
    );
  }

  for (const executionId of new Set(cleanup.executionIds)) {
    if (!isUuid(executionId)) continue;
    tasks.push(
      rm(resolve(roots.executions, executionId), {
        recursive: true,
        force: true,
      }).catch(() => undefined),
    );
  }

  for (const artifactPath of new Set(cleanup.artifactPaths)) {
    if (!isInside(roots.runnerRuns, artifactPath)) continue;
    tasks.push(rm(resolve(artifactPath), { force: true }).catch(() => undefined));
  }

  await Promise.all(tasks);
}
