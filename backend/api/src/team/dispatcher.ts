import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { and, asc, eq, lte } from "drizzle-orm";
import {
  artifacts,
  environments,
  executionCaseResults,
  executions,
  planVersions,
  plans,
  projects,
  resultSteps,
  teamSyncOutbox,
  testCaseSteps,
  testCases,
  workspaces,
} from "@reintest/db";
import { db } from "../db.js";
import * as teamClient from "./client.js";
import { teamEnv } from "./env.js";
import { TeamApiError, classifyOutboxFailure } from "./errors.js";
import { enqueueSync, tokenExpiry } from "./outbox.js";
import type {
  TeamCasePayload,
  TeamReportPayload,
  TeamResultStatus,
  TeamRunPayload,
  TeamRunResultPayload,
  TeamRunStatus,
} from "./types.js";

export interface TeamSyncActor {
  token: string | null;
  userId: string;
  sub: string;
}

interface ProjectContext {
  project: typeof projects.$inferSelect;
  slug: string;
}

async function loadProjectContext(projectId: string): Promise<ProjectContext> {
  const [row] = await db
    .select({
      project: projects,
      slug: workspaces.teamWorkspaceSlug,
    })
    .from(projects)
    .innerJoin(workspaces, eq(workspaces.id, projects.workspaceId))
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!row || !row.slug) {
    throw new TeamApiError("not_found", `project ${projectId} is not team-backed`);
  }
  return { project: row.project, slug: row.slug };
}

async function loadActiveVersion(
  projectId: string,
): Promise<typeof planVersions.$inferSelect | null> {
  const [plan] = await db
    .select()
    .from(plans)
    .where(eq(plans.projectId, projectId))
    .limit(1);
  if (!plan) return null;
  const [active] = await db
    .select()
    .from(planVersions)
    .where(
      and(
        eq(planVersions.planId, plan.id),
        eq(planVersions.version, plan.activeVersion),
        eq(planVersions.status, "applied"),
      ),
    )
    .limit(1);
  return active ?? null;
}

/**
 * caseKeys of the project's current case pool (active applied plan version).
 * Returns null when the project has no active applied version, so callers can
 * distinguish "not applied yet" from "applied with zero cases".
 */
async function loadActiveCaseKeys(
  projectId: string,
): Promise<string[] | null> {
  const active = await loadActiveVersion(projectId);
  if (!active) return null;
  const rows = await db
    .select({ caseKey: testCases.caseKey })
    .from(testCases)
    .where(eq(testCases.planVersionId, active.id));
  return rows.map((row) => row.caseKey);
}

function categoryName(
  version: typeof planVersions.$inferSelect,
  slug: string | null,
): string | null {
  if (!slug) return null;
  const strategy = (version.strategy ?? {}) as {
    categories?: Array<{ slug?: string; name?: string }>;
  };
  return (
    strategy.categories?.find((category) => category.slug === slug)?.name ?? slug
  );
}

async function buildCasePayload(
  projectId: string,
  caseKey: string,
): Promise<TeamCasePayload | null> {
  const active = await loadActiveVersion(projectId);
  if (!active) return null;
  const [testCase] = await db
    .select()
    .from(testCases)
    .where(
      and(
        eq(testCases.planVersionId, active.id),
        eq(testCases.caseKey, caseKey),
      ),
    )
    .limit(1);
  if (!testCase) return null;
  const steps = await db
    .select()
    .from(testCaseSteps)
    .where(eq(testCaseSteps.testCaseId, testCase.id))
    .orderBy(asc(testCaseSteps.stepIndex));
  return {
    case_id: testCase.caseKey,
    name: testCase.title,
    module_name: categoryName(active, testCase.categorySlug),
    module_slug: testCase.categorySlug,
    priority: testCase.priority,
    description: testCase.description,
    tags: [],
    code: testCase.generatedCode,
    steps: steps.map((step) => ({
      step_index: step.stepIndex + 1,
      type: step.type,
      description: step.description,
    })),
    source: "reintest",
    // Identity is case_id (caseKey). The local row id changes whenever a plan
    // version is materialized, so it must not be part of the mirrored identity.
    source_ref: null,
  };
}

const RUN_STATUS: Record<string, TeamRunStatus> = {
  dispatching: "running",
  running: "running",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
};

function resultStatus(status: string): TeamResultStatus | null {
  switch (status) {
    case "passed":
      return "PASS";
    case "failed":
      return "FAIL";
    case "skipped":
      return "SKIP";
    case "blocked":
      return "BLOCKED";
    default:
      return null;
  }
}

async function environmentFor(
  execution: typeof executions.$inferSelect,
): Promise<{ name: string; baseUrl: string }> {
  if (execution.environmentId) {
    const [environment] = await db
      .select({ name: environments.name, baseUrl: environments.baseUrl })
      .from(environments)
      .where(eq(environments.id, execution.environmentId))
      .limit(1);
    if (environment) return environment;
  }
  const [fallback] = await db
    .select({ name: environments.name, baseUrl: environments.baseUrl })
    .from(environments)
    .where(eq(environments.projectId, execution.projectId))
    .limit(1);
  return fallback ?? { name: "default", baseUrl: "" };
}

async function buildRunPayload(
  execution: typeof executions.$inferSelect,
): Promise<TeamRunPayload> {
  const results = await db
    .select({ status: executionCaseResults.status })
    .from(executionCaseResults)
    .where(eq(executionCaseResults.executionId, execution.id));
  const passed = results.filter((row) => row.status === "passed").length;
  const failed = results.filter((row) => row.status === "failed").length;
  const blocked = results.filter((row) => row.status === "skipped").length;
  const total = results.length;
  const terminal =
    execution.status === "completed" ||
    execution.status === "failed" ||
    execution.status === "cancelled";
  const environment = await environmentFor(execution);
  return {
    status: RUN_STATUS[execution.status] ?? "running",
    environment,
    summary: {
      passed,
      failed,
      blocked,
      total,
      passRate: total ? Math.round((passed / total) * 100) : 0,
    },
    started_at: execution.createdAt.toISOString(),
    finished_at: terminal ? execution.updatedAt.toISOString() : null,
    source: "reintest",
  };
}

async function buildResultPayload(
  executionId: string,
  caseKey: string,
): Promise<TeamRunResultPayload | null> {
  const [caseResult] = await db
    .select()
    .from(executionCaseResults)
    .where(
      and(
        eq(executionCaseResults.executionId, executionId),
        eq(executionCaseResults.caseKey, caseKey),
      ),
    )
    .limit(1);
  if (!caseResult) return null;
  const status = resultStatus(caseResult.status);
  if (!status) return null;
  const steps = await db
    .select()
    .from(resultSteps)
    .where(eq(resultSteps.caseResultId, caseResult.id))
    .orderBy(asc(resultSteps.stepIndex));
  const durationMs = steps.reduce(
    (sum, step) => sum + (step.durationMs ?? 0),
    0,
  );
  return {
    status,
    duration_ms: durationMs || null,
    category: null,
    message:
      caseResult.status === "failed"
        ? (caseResult.failureError ??
          caseResult.failureCause ??
          caseResult.failureSignature)
        : null,
    code: null,
    steps: steps.map((step) => ({
      step_index: step.stepIndex + 1,
      type: step.plannedType ?? "action",
      description: step.actualAction ?? "",
      action: step.actualAction ?? null,
      selector: null,
      status: step.status,
      duration_ms: step.durationMs ?? null,
      message: null,
      screenshot_url: null,
      html_url: null,
    })),
  };
}

async function buildReportPayload(
  executionId: string,
): Promise<TeamReportPayload | null> {
  const [artifact] = await db
    .select()
    .from(artifacts)
    .where(
      and(eq(artifacts.executionId, executionId), eq(artifacts.kind, "report")),
    )
    .limit(1);
  if (!artifact) return null;
  const info = await stat(artifact.path).catch(() => null);
  if (!info?.isFile()) return null;
  if (info.size > teamEnv.reportMaxBytes) {
    console.warn(
      "[api] team report skipped: exceeds 2MB",
      executionId,
      info.size,
    );
    return null;
  }
  const content = await readFile(artifact.path);
  return {
    filename: basename(artifact.path),
    content_base64: content.toString("base64"),
    sha256: createHash("sha256").update(content).digest("hex"),
    size: content.byteLength,
    mime_type: "text/html; charset=utf-8",
  };
}

async function executeCase(
  token: string,
  slug: string,
  projectId: string,
  caseKey: string,
  operation: "upsert" | "delete",
): Promise<void> {
  if (operation === "delete") {
    await teamClient.deleteCase(token, slug, projectId, caseKey);
    return;
  }
  const payload = await buildCasePayload(projectId, caseKey);
  if (!payload) {
    // The case no longer exists in the active applied version: mirror delete.
    await teamClient.deleteCase(token, slug, projectId, caseKey);
    return;
  }
  await teamClient.syncCase(token, slug, projectId, caseKey, payload);
}

async function executeRun(
  token: string,
  slug: string,
  executionId: string,
): Promise<void> {
  const [execution] = await db
    .select()
    .from(executions)
    .where(eq(executions.id, executionId))
    .limit(1);
  if (!execution) {
    throw new TeamApiError("not_found", `execution ${executionId} is gone`);
  }
  await teamClient.syncRun(
    token,
    slug,
    execution.projectId,
    execution.id,
    await buildRunPayload(execution),
  );
  const results = await db
    .select({ caseKey: executionCaseResults.caseKey })
    .from(executionCaseResults)
    .where(eq(executionCaseResults.executionId, execution.id));
  for (const row of results) {
    const payload = await buildResultPayload(execution.id, row.caseKey);
    if (!payload) continue;
    await teamClient.syncRunResult(
      token,
      slug,
      execution.projectId,
      execution.id,
      row.caseKey,
      payload,
    );
  }
  const report = await buildReportPayload(execution.id);
  if (report) {
    await teamClient.syncReport(
      token,
      slug,
      execution.projectId,
      execution.id,
      report,
    );
  }
}

async function executeOutboxRow(
  actor: TeamSyncActor,
  row: typeof teamSyncOutbox.$inferSelect,
): Promise<void> {
  if (!actor.token) {
    throw new TeamApiError("unauthorized", "no bearer token");
  }
  const { slug, project } = await loadProjectContext(row.projectId);
  if (!project.teamPresent) {
    throw new TeamApiError("not_found", "project is not visible in team");
  }
  switch (row.entityType) {
    case "case":
      await executeCase(
        actor.token,
        slug,
        row.projectId,
        row.entityId,
        row.operation === "delete" ? "delete" : "upsert",
      );
      return;
    case "run":
      await executeRun(actor.token, slug, row.entityId);
      return;
    case "run_result": {
      const [executionId, caseKey] = row.entityId.split(":", 2);
      if (!executionId || !caseKey) {
        throw new TeamApiError("bad_response", "invalid run_result entity id");
      }
      const payload = await buildResultPayload(executionId, caseKey);
      if (!payload) return;
      await teamClient.syncRunResult(
        actor.token,
        slug,
        row.projectId,
        executionId,
        caseKey,
        payload,
      );
      return;
    }
    case "report": {
      const payload = await buildReportPayload(row.entityId);
      if (!payload) return;
      await teamClient.syncReport(
        actor.token,
        slug,
        row.projectId,
        row.entityId,
        payload,
      );
      return;
    }
    default:
      throw new TeamApiError("bad_response", `unknown entity ${row.entityType}`);
  }
}

function backoffMs(attempts: number, error: unknown): number {
  if (error instanceof TeamApiError && error.kind === "unauthorized") {
    return 60_000;
  }
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 3_600_000);
}

/** Sync one case immediately; failures go to the outbox. */
export async function syncCaseNow(
  actor: TeamSyncActor,
  projectId: string,
  workspaceId: string,
  caseKey: string,
  operation: "upsert" | "delete" = "upsert",
): Promise<void> {
  if (!teamEnv.syncEnabled) return;
  if (!actor.token) {
    await enqueueSync({
      userId: actor.userId,
      workspaceId,
      projectId,
      entityType: "case",
      entityId: caseKey,
      operation,
      tokenExpiresAt: null,
    });
    return;
  }
  try {
    const { slug } = await loadProjectContext(projectId);
    await executeCase(actor.token, slug, projectId, caseKey, operation);
  } catch (error) {
    if (!(error instanceof TeamApiError) || error.kind !== "not_configured") {
      console.warn(
        "[api] team case sync deferred",
        caseKey,
        error instanceof Error ? error.message : error,
      );
    }
    await enqueueSync({
      userId: actor.userId,
      workspaceId,
      projectId,
      entityType: "case",
      entityId: caseKey,
      operation,
      tokenExpiresAt: tokenExpiry(actor.token),
    });
  }
}

/**
 * Soft-delete team cases that no longer belong to the project's current case
 * pool. `GET /qa/cases` also returns manual/testhub cases, so only rows with
 * source='reintest' are candidates.
 */
async function removeStaleTeamCases(
  actor: TeamSyncActor,
  workspaceId: string,
  slug: string,
  projectId: string,
  localKeys: Set<string>,
): Promise<number> {
  const token = actor.token;
  if (!token) return 0;
  const teamCases = await teamClient.fetchCases(token, slug, projectId);
  let deleted = 0;
  for (const row of teamCases) {
    if (row.source !== "reintest") continue;
    if (!row.case_id || localKeys.has(row.case_id)) continue;
    try {
      await teamClient.deleteCase(token, slug, projectId, row.case_id);
      deleted += 1;
    } catch (error) {
      // Another request may have deleted it first; that is already the goal.
      if (error instanceof TeamApiError && error.kind === "not_found") continue;
      await enqueueSync({
        userId: actor.userId,
        workspaceId,
        projectId,
        entityType: "case",
        entityId: row.case_id,
        operation: "delete",
        tokenExpiresAt: tokenExpiry(token),
      });
    }
  }
  return deleted;
}

/** Sync every case in the project's active applied plan version. */
export async function syncActiveCasesNow(
  actor: TeamSyncActor,
  projectId: string,
  workspaceId: string,
  removedCaseKeys: string[] = [],
): Promise<void> {
  if (!teamEnv.syncEnabled) return;
  for (const caseKey of removedCaseKeys) {
    await syncCaseNow(actor, projectId, workspaceId, caseKey, "delete");
  }
  const caseKeys = await loadActiveCaseKeys(projectId);
  if (!caseKeys) return;
  for (const caseKey of caseKeys) {
    await syncCaseNow(actor, projectId, workspaceId, caseKey, "upsert");
  }
  if (actor.token) {
    try {
      const { slug } = await loadProjectContext(projectId);
      await removeStaleTeamCases(
        actor,
        workspaceId,
        slug,
        projectId,
        new Set(caseKeys),
      );
    } catch (error) {
      console.warn(
        "[api] team case reconciliation deferred",
        projectId,
        error instanceof Error ? error.message : error,
      );
    }
  }
}

const reconcilingCases = new Set<string>();
const lastCaseReconcileAt = new Map<string, number>();

/**
 * Fire-and-forget stale-case cleanup used on read paths. Only deletes team
 * rows that are no longer in the local pool; missing/updated cases are still
 * handled by the write paths and the outbox.
 */
export function triggerCaseReconcile(
  actor: TeamSyncActor,
  projectId: string,
  workspaceId: string,
): void {
  if (!teamEnv.syncEnabled || !actor.token) return;
  if (reconcilingCases.has(projectId)) return;
  const now = Date.now();
  if (now - (lastCaseReconcileAt.get(projectId) ?? 0) < 60_000) return;
  lastCaseReconcileAt.set(projectId, now);
  reconcilingCases.add(projectId);
  void (async () => {
    const caseKeys = await loadActiveCaseKeys(projectId);
    if (!caseKeys) return;
    const { slug } = await loadProjectContext(projectId);
    await removeStaleTeamCases(
      actor,
      workspaceId,
      slug,
      projectId,
      new Set(caseKeys),
    );
  })()
    .catch((error) => {
      console.warn(
        "[api] team case reconcile failed",
        projectId,
        error instanceof Error ? error.message : error,
      );
    })
    .finally(() => reconcilingCases.delete(projectId));
}

/** Sync a run (and its results/report when present); failures go to the outbox. */
export async function syncExecutionNow(
  actor: TeamSyncActor,
  projectId: string,
  workspaceId: string,
  executionId: string,
): Promise<boolean> {
  if (!teamEnv.syncEnabled) return false;
  if (!actor.token) {
    await enqueueSync({
      userId: actor.userId,
      workspaceId,
      projectId,
      entityType: "run",
      entityId: executionId,
      operation: "upsert",
      tokenExpiresAt: null,
    });
    return false;
  }
  try {
    const { slug } = await loadProjectContext(projectId);
    await executeRun(actor.token, slug, executionId);
    return true;
  } catch (error) {
    if (!(error instanceof TeamApiError) || error.kind !== "not_configured") {
      console.warn(
        "[api] team run sync deferred",
        executionId,
        error instanceof Error ? error.message : error,
      );
    }
    await enqueueSync({
      userId: actor.userId,
      workspaceId,
      projectId,
      entityType: "run",
      entityId: executionId,
      operation: "upsert",
      tokenExpiresAt: tokenExpiry(actor.token),
    });
    return false;
  }
}

/** Deliver pending rows for the current user using their bearer token. */
export async function drainOutboxForUser(
  actor: TeamSyncActor,
  limit = 25,
): Promise<{ sent: number; retried: number; dead: number }> {
  const summary = { sent: 0, retried: 0, dead: 0 };
  if (!teamEnv.syncEnabled || !actor.token) return summary;
  const rows = await db
    .select()
    .from(teamSyncOutbox)
    .where(
      and(
        eq(teamSyncOutbox.userId, actor.userId),
        eq(teamSyncOutbox.status, "pending"),
        lte(teamSyncOutbox.nextAttemptAt, new Date()),
      ),
    )
    .orderBy(asc(teamSyncOutbox.createdAt))
    .limit(limit);

  for (const row of rows) {
    const now = new Date();
    try {
      await executeOutboxRow(actor, row);
      await db
        .update(teamSyncOutbox)
        .set({ status: "sent", lastError: null, updatedAt: now })
        .where(eq(teamSyncOutbox.id, row.id));
      summary.sent += 1;
    } catch (error) {
      const decision = classifyOutboxFailure(error);
      const attempts = row.attempts + 1;
      const message = error instanceof Error ? error.message : String(error);
      if (decision === "dead" || attempts >= teamEnv.maxAttempts) {
        await db
          .update(teamSyncOutbox)
          .set({
            status: "dead",
            attempts,
            lastError: message.slice(0, 2000),
            updatedAt: now,
          })
          .where(eq(teamSyncOutbox.id, row.id));
        summary.dead += 1;
      } else {
        await db
          .update(teamSyncOutbox)
          .set({
            attempts,
            lastError: message.slice(0, 2000),
            nextAttemptAt: new Date(now.getTime() + backoffMs(attempts, error)),
            updatedAt: now,
          })
          .where(eq(teamSyncOutbox.id, row.id));
        summary.retried += 1;
      }
    }
  }
  return summary;
}

const draining = new Set<string>();
const lastDrainAt = new Map<string, number>();

/** Fire-and-forget drain used after each authenticated request. */
export function triggerOutboxDrain(actor: TeamSyncActor): void {
  if (!teamEnv.syncEnabled || !actor.token || draining.has(actor.userId)) return;
  const now = Date.now();
  const last = lastDrainAt.get(actor.userId) ?? 0;
  if (now - last < 5000) return;
  lastDrainAt.set(actor.userId, now);
  draining.add(actor.userId);
  void drainOutboxForUser(actor)
    .catch((error) => {
      console.warn("[api] team outbox drain failed", error);
    })
    .finally(() => draining.delete(actor.userId));
}

export interface TeamHealth {
  enabled: boolean;
  ok: boolean;
  appCount: number;
  latencyMs: number;
  lastErrorCode: string | null;
}

/** GET /v1/integrations/team/health payload. */
export async function teamHealth(actor: TeamSyncActor): Promise<TeamHealth> {
  const started = Date.now();
  if (!teamEnv.enabled) {
    return {
      enabled: false,
      ok: false,
      appCount: 0,
      latencyMs: Date.now() - started,
      lastErrorCode: teamEnv.configured ? "disabled" : "not_configured",
    };
  }
  const [lastErrorRow] = await db
    .select({ lastError: teamSyncOutbox.lastError })
    .from(teamSyncOutbox)
    .where(
      and(eq(teamSyncOutbox.userId, actor.userId), eq(teamSyncOutbox.status, "dead")),
    )
    .limit(1);
  const lastErrorCode = lastErrorRow?.lastError ?? null;
  if (!actor.token || !teamEnv.configured) {
    return {
      enabled: true,
      ok: false,
      appCount: 0,
      latencyMs: Date.now() - started,
      lastErrorCode: lastErrorCode ?? (teamEnv.configured ? null : "not_configured"),
    };
  }
  try {
    const workspaces = await teamClient.fetchWorkspaces(actor.token);
    return {
      enabled: true,
      ok: true,
      appCount: workspaces.length,
      latencyMs: Date.now() - started,
      lastErrorCode,
    };
  } catch (error) {
    const code =
      error instanceof TeamApiError ? (error.code ?? error.kind) : "network";
    return {
      enabled: true,
      ok: false,
      appCount: 0,
      latencyMs: Date.now() - started,
      lastErrorCode: code,
    };
  }
}
