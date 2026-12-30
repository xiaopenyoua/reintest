import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { sep } from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { environments, projectContext } from "@reintest/db";
import type { DbLike } from "@reintest/queue";
import {
  deriveConfidence,
  deriveSourceRef,
  deriveSummary,
  type ProjectDocumentRef,
} from "@reintest/shared";
import {
  isSafeStorageKey,
  projectDocsKey,
  projectDocumentKey,
  projectRelativeFromKey,
  projectScopeKey,
} from "@reintest/shared/storage-paths";
import { writeProjectMemoryFile } from "@reintest/shared/project-memory-files";
import {
  apiProjectRoot,
  cleanupEmptyStagingDirs,
  moveFileIntoProject,
  projectScopeFor,
  storageKeyToAbs,
} from "./storage.js";

export interface DraftSourceInputs {
  documents: ProjectDocumentRef[];
  repoFullName: string | null;
}

const EMPTY_DRAFT_INPUTS: DraftSourceInputs = {
  documents: [],
  repoFullName: null,
};

function isAllowedDocumentPath(path: string): boolean {
  if (!isSafeStorageKey(path)) return false;
  return path.startsWith("workspaces/") || path.startsWith("tmp/");
}

export function normalizeDocuments(value: unknown): ProjectDocumentRef[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const rows: ProjectDocumentRef[] = [];
  for (const item of value.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const raw = item as { name?: unknown; path?: unknown };
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 200) : "";
    const rawPath = typeof raw.path === "string" ? raw.path.trim().slice(0, 1000) : "";
    if (!name || !rawPath || !isAllowedDocumentPath(rawPath)) continue;
    if (seen.has(rawPath)) continue;
    seen.add(rawPath);
    rows.push({ name, path: rawPath });
  }
  return rows;
}

export function normalizeRepoFullName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed) ? trimmed : null;
}

export function readDraftSourceInputs(settings: unknown): DraftSourceInputs {
  const record = (settings ?? {}) as Record<string, unknown>;
  const draft = record.draftInputs;
  if (!draft || typeof draft !== "object") return { ...EMPTY_DRAFT_INPUTS };
  const raw = draft as Record<string, unknown>;
  return {
    documents: normalizeDocuments(raw.documents),
    repoFullName: normalizeRepoFullName(raw.repoFullName),
  };
}

export function mergeDraftSourceInputs(
  settings: unknown,
  patch: Partial<DraftSourceInputs>,
): Record<string, unknown> {
  const base = { ...((settings ?? {}) as Record<string, unknown>) };
  const current = readDraftSourceInputs(base);
  const documents = normalizeDocuments(patch.documents);
  const byPath = new Map<string, ProjectDocumentRef>();
  for (const item of [...current.documents, ...documents]) {
    byPath.set(item.path, item);
  }
  base.draftInputs = {
    documents: [...byPath.values()],
    repoFullName:
      patch.repoFullName !== undefined
        ? normalizeRepoFullName(patch.repoFullName)
        : current.repoFullName,
  };
  return base;
}

export function stripDraftSourceInputs(settings: unknown): Record<string, unknown> {
  const base = { ...((settings ?? {}) as Record<string, unknown>) };
  delete base.draftInputs;
  return base;
}

async function upsertSourceEntry(
  executor: DbLike,
  input: {
    projectId: string;
    title: string;
    content: string;
    createdBy?: string | null;
  },
): Promise<void> {
  const [existing] = await executor
    .select()
    .from(projectContext)
    .where(
      and(
        eq(projectContext.projectId, input.projectId),
        eq(projectContext.category, "sources"),
        eq(projectContext.title, input.title),
      ),
    )
    .limit(1);
  const now = new Date();
  const summary = deriveSummary(input.content) || input.title;
  const sourceRef = deriveSourceRef(input.content);
  const confidence = deriveConfidence(input.content);
  let row: typeof projectContext.$inferSelect | undefined;
  if (existing) {
    [row] = await executor
      .update(projectContext)
      .set({
        content: input.content,
        summary,
        sourceRef,
        confidence,
        lastVerifiedAt: confidence === "hypothesis" ? null : now,
        status: "active",
        source: "system",
        version: existing.version + 1,
        updatedAt: now,
      })
      .where(eq(projectContext.id, existing.id))
      .returning();
  } else {
    [row] = await executor
      .insert(projectContext)
      .values({
        projectId: input.projectId,
        category: "sources",
        title: input.title,
        content: input.content,
        summary,
        sourceRef,
        confidence,
        lastVerifiedAt: confidence === "hypothesis" ? null : now,
        status: "active",
        source: "system",
        createdBy: input.createdBy ?? null,
      })
      .returning();
  }
  if (row) {
    const scope = await projectScopeFor(executor, input.projectId);
    if (scope) {
      await writeProjectMemoryFile(apiProjectRoot(scope.workspaceId, input.projectId), {
        id: row.id,
        projectId: row.projectId,
        category: row.category,
        title: row.title,
        content: row.content,
        summary: row.summary,
        sourceRef: row.sourceRef,
        confidence:
          row.confidence === "verified" || row.confidence === "hypothesis"
            ? row.confidence
            : "observed",
        lastVerifiedAt: row.lastVerifiedAt ? row.lastVerifiedAt.toISOString() : null,
        status: row.status as "active",
        source: row.source,
        agentKey: row.agentKey,
        version: row.version,
        reviewedBy: row.reviewedBy,
        reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }).catch(() => undefined);
    }
  }
}


async function relocateDocumentsIntoProject(
  executor: DbLike,
  projectId: string,
  documents: ProjectDocumentRef[],
): Promise<ProjectDocumentRef[]> {
  if (!documents.length) return documents;
  const scope = await projectScopeFor(executor, projectId);
  if (!scope) return documents;
  const docsKey = projectDocsKey(scope.workspaceId, projectId);
  const out: ProjectDocumentRef[] = [];
  let movedStaged = false;
  for (const doc of documents) {
    if (doc.path.startsWith(`${docsKey}/`)) {
      out.push(doc);
      continue;
    }
    const sourceAbs = storageKeyToAbs(doc.path);
    if (!sourceAbs) {
      out.push(doc);
      continue;
    }
    const targetKey = projectDocumentKey(
      scope.workspaceId,
      projectId,
      randomUUID().slice(0, 8),
      doc.name,
    );
    const moved = await moveFileIntoProject(projectId, sourceAbs, targetKey, executor).catch(
      () => null,
    );
    if (moved && doc.path.startsWith("tmp/")) movedStaged = true;
    out.push(moved ? { name: doc.name, path: moved } : doc);
  }
  if (movedStaged) await cleanupEmptyStagingDirs(scope.workspaceId);
  return out;
}

/**
 * Move pre-initialization uploads (`tmp/...` staging keys) into the project
 * `.codex/inputs/project-docs`. Direct project/session keys are left untouched.
 */
export async function moveStagedDocumentsIntoProject(
  executor: DbLike,
  input: { workspaceId: string; projectId: string; documents: ProjectDocumentRef[] },
): Promise<ProjectDocumentRef[]> {
  const { workspaceId, projectId } = input;
  if (!input.documents.some((doc) => doc.path.startsWith("tmp/"))) {
    return input.documents;
  }
  const out: ProjectDocumentRef[] = [];
  let movedStaged = false;
  for (const doc of input.documents) {
    if (!doc.path.startsWith("tmp/")) {
      out.push(doc);
      continue;
    }
    const sourceAbs = storageKeyToAbs(doc.path);
    if (!sourceAbs) {
      out.push(doc);
      continue;
    }
    const targetKey = projectDocumentKey(
      workspaceId,
      projectId,
      randomUUID().slice(0, 8),
      doc.name,
    );
    const moved = await moveFileIntoProject(projectId, sourceAbs, targetKey, executor).catch(
      () => null,
    );
    if (moved) movedStaged = true;
    out.push(moved ? { name: doc.name, path: moved } : doc);
  }
  if (movedStaged) await cleanupEmptyStagingDirs(workspaceId);
  return out;
}

function projectDocumentDisplayPath(
  workspaceId: string | null,
  projectId: string,
  path: string,
): string {
  if (workspaceId) {
    return projectRelativeFromKey(projectScopeKey(workspaceId, projectId), path);
  }
  return path;
}

/**
 * Persist the documents and repository chosen for a project into its test
 * environment variables and project context (memory).
 */
export async function recordProjectSources(
  executor: DbLike,
  input: {
    projectId: string;
    environmentId?: string | null;
    documents?: ProjectDocumentRef[];
    repoFullName?: string | null;
    repoMeta?: { defaultBranch?: string; commitSha?: string };
    createdBy?: string | null;
  },
): Promise<void> {
  const documents = normalizeDocuments(input.documents);
  const repoFullName = normalizeRepoFullName(input.repoFullName);
  if (!documents.length && !repoFullName) return;
  const projectScope = await projectScopeFor(executor, input.projectId);

  const [environment] = input.environmentId
    ? await executor
        .select()
        .from(environments)
        .where(
          and(
            eq(environments.id, input.environmentId),
            eq(environments.projectId, input.projectId),
          ),
        )
        .limit(1)
    : await executor
        .select()
        .from(environments)
        .where(eq(environments.projectId, input.projectId))
        .orderBy(asc(environments.createdAt))
        .limit(1);

  let allDocuments = documents;
  if (environment) {
    const variables = { ...((environment.variables ?? {}) as Record<string, unknown>) };
    const sources =
      variables.sources && typeof variables.sources === "object"
        ? { ...(variables.sources as Record<string, unknown>) }
        : {};
    if (documents.length) {
      const existingDocs = Array.isArray(sources.documents)
        ? normalizeDocuments(sources.documents)
        : [];
      const merged = new Map<string, ProjectDocumentRef>();
      for (const item of [...existingDocs, ...documents]) merged.set(item.path, item);
      allDocuments = await relocateDocumentsIntoProject(
        executor,
        input.projectId,
        [...merged.values()],
      );
      sources.documents = allDocuments;
    }
    if (repoFullName) {
      sources.repository = {
        fullName: repoFullName,
        ...(input.repoMeta?.defaultBranch
          ? { defaultBranch: input.repoMeta.defaultBranch }
          : {}),
        ...(input.repoMeta?.commitSha
          ? { commitSha: input.repoMeta.commitSha }
          : {}),
      };
    }
    variables.sources = sources;
    await executor
      .update(environments)
      .set({ variables, updatedAt: new Date() })
      .where(eq(environments.id, environment.id));
  } else if (documents.length) {
    allDocuments = await relocateDocumentsIntoProject(
      executor,
      input.projectId,
      documents,
    );
  }

  if (documents.length) {
    const content = [
      "项目来源文档（Agent 可在环境中读取以下文件，路径相对项目根目录）：",
      ...allDocuments.map(
        (item) =>
          `- ${item.name}（${projectDocumentDisplayPath(projectScope?.workspaceId ?? null, input.projectId, item.path)}）`,
      ),
    ]
      .join("\n")
      .slice(0, 8000);
    await upsertSourceEntry(executor, {
      projectId: input.projectId,
      title: "上传的文档",
      content,
      createdBy: input.createdBy,
    });
  }
  if (repoFullName) {
    const meta = [
      input.repoMeta?.defaultBranch
        ? `默认分支 ${input.repoMeta.defaultBranch}`
        : "",
      input.repoMeta?.commitSha
        ? `commit ${input.repoMeta.commitSha.slice(0, 12)}`
        : "",
    ]
      .filter(Boolean)
      .join("，");
    await upsertSourceEntry(executor, {
      projectId: input.projectId,
      title: "关联代码仓库",
      content: `关联代码仓库：${repoFullName}${meta ? `（${meta}）` : ""}。`,
      createdBy: input.createdBy,
    });
  }
}

/**
 * Remove a document from the project's source contexts (environment variables
 * and the derived "上传的文档" memory entry).
 */
export async function removeProjectDocument(
  executor: DbLike,
  input: { projectId: string; path: string; createdBy?: string | null },
): Promise<boolean> {
  const rows = await executor
    .select()
    .from(environments)
    .where(eq(environments.projectId, input.projectId));
  let removed = false;
  for (const row of rows) {
    const variables = { ...((row.variables ?? {}) as Record<string, unknown>) };
    const sources =
      variables.sources && typeof variables.sources === "object"
        ? { ...(variables.sources as Record<string, unknown>) }
        : null;
    if (!sources || !Array.isArray(sources.documents)) continue;
    const documents = normalizeDocuments(sources.documents);
    const next = documents.filter((item) => item.path !== input.path);
    if (next.length === documents.length) continue;
    removed = true;
    sources.documents = next;
    variables.sources = sources;
    await executor
      .update(environments)
      .set({ variables, updatedAt: new Date() })
      .where(eq(environments.id, row.id));
  }
  if (!removed) return false;

  const scope = await projectScopeFor(executor, input.projectId);
  if (scope) {
    const abs = storageKeyToAbs(input.path);
    const projectRoot = apiProjectRoot(scope.workspaceId, input.projectId);
    if (abs && abs.startsWith(`${projectRoot}${sep}`)) {
      await rm(abs, { force: true }).catch(() => undefined);
    }
  }

  const updatedRows = await executor
    .select({ variables: environments.variables })
    .from(environments)
    .where(eq(environments.projectId, input.projectId));
  const seen = new Set<string>();
  const remaining: ProjectDocumentRef[] = [];
  for (const row of updatedRows) {
    const sources = (row.variables as {
      sources?: { documents?: unknown };
    } | null)?.sources;
    for (const item of normalizeDocuments(sources?.documents)) {
      if (seen.has(item.path)) continue;
      seen.add(item.path);
      remaining.push(item);
    }
  }
  if (remaining.length) {
    const content = [
      "项目来源文档（Agent 可在环境中读取以下文件，路径相对项目根目录）：",
      ...remaining.map(
        (item) =>
          `- ${item.name}（${projectDocumentDisplayPath(scope?.workspaceId ?? null, input.projectId, item.path)}）`,
      ),
    ]
      .join("\n")
      .slice(0, 8000);
    await upsertSourceEntry(executor, {
      projectId: input.projectId,
      title: "上传的文档",
      content,
      createdBy: input.createdBy,
    });
  } else {
    const [oldEntry] = await executor
      .select({ id: projectContext.id })
      .from(projectContext)
      .where(
        and(
          eq(projectContext.projectId, input.projectId),
          eq(projectContext.category, "sources"),
          eq(projectContext.title, "上传的文档"),
        ),
      )
      .limit(1);
    await executor
      .delete(projectContext)
      .where(
        and(
          eq(projectContext.projectId, input.projectId),
          eq(projectContext.category, "sources"),
          eq(projectContext.title, "上传的文档"),
        ),
      );
    if (oldEntry && scope) {
      const { removeProjectMemoryFile } = await import("@reintest/shared/project-memory-files");
      await removeProjectMemoryFile(
        apiProjectRoot(scope.workspaceId, input.projectId),
        oldEntry.id,
      ).catch(() => undefined);
    }
  }
  return true;
}
