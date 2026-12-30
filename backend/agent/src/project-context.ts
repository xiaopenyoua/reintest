import { createHash } from "node:crypto";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { projectContext, projectMemoryWriteEvents } from "@reintest/db";
import {
  PROJECT_CONTEXT_CATEGORY_LABELS,
  deriveConfidence,
  deriveSourceRef,
  deriveSummary,
  formatProjectContextForPrompt,
  guardMemoryWrite,
  renderProjectMemoryIndex,
  type ProjectConfidence,
  type ProjectContextCategory,
  type ProjectContextEntry,
  type ProjectContextStatus,
  type ProjectContextSource,
} from "@reintest/shared";
import {
  readProjectMemoryFiles,
  removeProjectMemoryFile,
  writeProjectMemoryFile,
  type MemoryFileEntry,
} from "@reintest/shared/project-memory-files";
import { db } from "./db.js";
import { recordAgentEvalEvent } from "./eval.js";
import { resolveProjectRoot } from "./storage-paths.js";

type ProjectContextRow = typeof projectContext.$inferSelect;

function toSource(value: string): ProjectContextSource {
  if (value === "user") return "user";
  if (value === "system") return "system";
  return "agent";
}

function toConfidence(value: string): ProjectConfidence {
  if (value === "verified" || value === "hypothesis") return value;
  return "observed";
}

function toEntry(row: ProjectContextRow): ProjectContextEntry {
  return {
    id: row.id,
    projectId: row.projectId,
    category: row.category as ProjectContextCategory,
    title: row.title,
    content: row.content,
    summary: row.summary,
    sourceRef: row.sourceRef,
    confidence: toConfidence(row.confidence),
    lastVerifiedAt: row.lastVerifiedAt ? row.lastVerifiedAt.toISOString() : null,
    status: row.status as ProjectContextStatus,
    source: toSource(row.source),
    agentKey: row.agentKey,
    version: row.version,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}


function fileToEntry(file: MemoryFileEntry): ProjectContextEntry {
  return {
    id: file.id,
    projectId: file.projectId,
    category: file.category as ProjectContextCategory,
    title: file.title,
    content: file.content,
    summary: file.summary,
    sourceRef: file.sourceRef,
    confidence: file.confidence,
    lastVerifiedAt: file.lastVerifiedAt,
    status: file.status as ProjectContextStatus,
    source: file.source as ProjectContextSource,
    agentKey: file.agentKey,
    version: file.version,
    reviewedBy: file.reviewedBy,
    reviewedAt: file.reviewedAt,
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
  };
}

function rowToMemoryFile(row: ProjectContextRow): Omit<MemoryFileEntry, "filePath"> {
  const entry = toEntry(row);
  return {
    id: entry.id,
    projectId: entry.projectId,
    category: entry.category,
    title: entry.title,
    content: entry.content,
    summary: entry.summary,
    sourceRef: entry.sourceRef,
    confidence: entry.confidence,
    lastVerifiedAt: entry.lastVerifiedAt,
    status: entry.status as MemoryFileEntry["status"],
    source: entry.source,
    agentKey: entry.agentKey,
    version: entry.version,
    reviewedBy: entry.reviewedBy,
    reviewedAt: entry.reviewedAt,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

/** Mirror one DB entry into `memory/` (files are the agent-facing authority). */
export async function writeMemoryEntryFile(
  projectId: string,
  entry: ProjectContextEntry,
): Promise<void> {
  const root = await resolveProjectRoot(projectId).catch(() => null);
  if (!root) return;
  await writeProjectMemoryFile(root, {
    id: entry.id,
    projectId: entry.projectId,
    category: entry.category,
    title: entry.title,
    content: entry.content,
    summary: entry.summary,
    sourceRef: entry.sourceRef,
    confidence: entry.confidence,
    lastVerifiedAt: entry.lastVerifiedAt,
    status: entry.status as MemoryFileEntry["status"],
    source: entry.source,
    agentKey: entry.agentKey,
    version: entry.version,
    reviewedBy: entry.reviewedBy,
    reviewedAt: entry.reviewedAt,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  });
}

/** Rebuild the `memory/` mirror from DB rows after status transitions. */
export async function syncProjectMemoryFilesFromDb(
  projectId: string,
): Promise<void> {
  const root = await resolveProjectRoot(projectId).catch(() => null);
  if (!root) return;
  const rows = await db
    .select()
    .from(projectContext)
    .where(eq(projectContext.projectId, projectId));
  const rowsById = new Set(rows.map((row) => row.id));
  const existingFiles = await readProjectMemoryFiles(root);
  for (const file of existingFiles) {
    if (!rowsById.has(file.id)) {
      await removeProjectMemoryFile(root, file.id);
    }
  }
  for (const row of rows) {
    await writeProjectMemoryFile(root, rowToMemoryFile(row));
  }
}

/** Ensure existing DB-only memory rows have files on first access. */
async function ensureMemoryFiles(projectId: string): Promise<MemoryFileEntry[]> {
  const root = await resolveProjectRoot(projectId).catch(() => null);
  if (!root) return [];
  const files = await readProjectMemoryFiles(root);
  const knownIds = new Set(files.map((file) => file.id));
  const rows = await db
    .select()
    .from(projectContext)
    .where(eq(projectContext.projectId, projectId));
  let added = false;
  for (const row of rows) {
    if (knownIds.has(row.id)) continue;
    await writeProjectMemoryFile(root, rowToMemoryFile(row));
    added = true;
  }
  return added ? readProjectMemoryFiles(root) : files;
}

export async function loadProjectContext(
  projectId: string,
  statuses: ProjectContextStatus[] = ["active"],
): Promise<ProjectContextEntry[]> {
  try {
    const files = await ensureMemoryFiles(projectId);
    if (files.length) {
      return files
        .filter((file) => statuses.includes(file.status as ProjectContextStatus))
        .map(fileToEntry)
        .sort(
          (a, b) =>
            a.category.localeCompare(b.category) || a.title.localeCompare(b.title),
        );
    }
  } catch {
    // fall back to DB mirror below
  }
  const rows = await db
    .select()
    .from(projectContext)
    .where(eq(projectContext.projectId, projectId));
  return rows
    .filter((row) => statuses.includes(row.status as ProjectContextStatus))
    .map(toEntry)
    .sort(
      (a, b) =>
        a.category.localeCompare(b.category) || a.title.localeCompare(b.title),
    );
}

/** Compact block for the system prompt; never fails a run. */
export async function projectContextForPrompt(
  projectId: string | null | undefined,
): Promise<string> {
  if (!projectId) return "";
  try {
    const entries = await loadProjectContext(projectId, ["active"]);
    return formatProjectContextForPrompt(entries);
  } catch (error) {
    console.error("[agent] failed to load project context", error);
    return "";
  }
}

export interface ProjectContextMeta {
  id: string;
  category: ProjectContextCategory;
  title: string;
  summary: string;
  sourceRef: string | null;
  confidence: ProjectConfidence;
  lastVerifiedAt: string | null;
  status: ProjectContextStatus;
  source: ProjectContextSource;
  agentKey: string | null;
  version: number;
  reviewedBy: string | null;
  reviewedAt: string | null;
  updatedAt: string;
  chars: number;
}

export interface ListProjectContextOptions {
  updatedAfter?: string;
  limit?: number;
}

/** Directory metadata without transferring entry content. */
export async function listProjectContextMeta(
  projectId: string,
  statuses?: ProjectContextStatus[],
  options: ListProjectContextOptions = {},
): Promise<ProjectContextMeta[]> {
  try {
    const files = await ensureMemoryFiles(projectId);
    if (files.length) {
      const updatedAfterMs = options.updatedAfter
        ? Date.parse(options.updatedAfter)
        : Number.NaN;
      let list = files.filter((file) => {
        if (statuses?.length && !statuses.includes(file.status as ProjectContextStatus)) {
          return false;
        }
        if (
          options.updatedAfter &&
          !Number.isNaN(updatedAfterMs) &&
          Date.parse(file.updatedAt) < updatedAfterMs
        ) {
          return false;
        }
        return true;
      });
      list = list.sort(
        (a, b) =>
          a.category.localeCompare(b.category) || a.title.localeCompare(b.title),
      );
      const limit = options.limit && options.limit > 0 ? options.limit : undefined;
      if (limit) list = list.slice(0, limit);
      return list.map((file) => ({
        id: file.id,
        category: file.category as ProjectContextCategory,
        title: file.title,
        summary: file.summary,
        sourceRef: file.sourceRef,
        confidence: file.confidence,
        lastVerifiedAt: file.lastVerifiedAt,
        status: file.status as ProjectContextStatus,
        source: file.source as ProjectContextSource,
        agentKey: file.agentKey,
        version: file.version,
        reviewedBy: file.reviewedBy,
        reviewedAt: file.reviewedAt,
        updatedAt: file.updatedAt,
        chars: file.content.length,
      }));
    }
  } catch {
    // fall back to DB mirror
  }
  const rows = await db
    .select({
      id: projectContext.id,
      category: projectContext.category,
      title: projectContext.title,
      summary: projectContext.summary,
      sourceRef: projectContext.sourceRef,
      confidence: projectContext.confidence,
      lastVerifiedAt: projectContext.lastVerifiedAt,
      status: projectContext.status,
      source: projectContext.source,
      agentKey: projectContext.agentKey,
      version: projectContext.version,
      reviewedBy: projectContext.reviewedBy,
      reviewedAt: projectContext.reviewedAt,
      updatedAt: projectContext.updatedAt,
      chars: sql<number>`length(${projectContext.content})::int`,
    })
    .from(projectContext)
    .where(eq(projectContext.projectId, projectId));
  const updatedAfterMs = options.updatedAfter
    ? Date.parse(options.updatedAfter)
    : Number.NaN;
  let filtered = rows.filter((row) => {
    if (statuses?.length && !statuses.includes(row.status as ProjectContextStatus)) {
      return false;
    }
    if (
      options.updatedAfter &&
      !Number.isNaN(updatedAfterMs) &&
      row.updatedAt.getTime() < updatedAfterMs
    ) {
      return false;
    }
    return true;
  });
  filtered = filtered.sort(
    (a, b) =>
      a.category.localeCompare(b.category) || a.title.localeCompare(b.title),
  );
  const limit = options.limit && options.limit > 0 ? options.limit : undefined;
  if (limit) filtered = filtered.slice(0, limit);
  return filtered.map((row) => ({
    id: row.id,
    category: row.category as ProjectContextCategory,
    title: row.title,
    summary: row.summary,
    sourceRef: row.sourceRef,
    confidence: toConfidence(row.confidence),
    lastVerifiedAt: row.lastVerifiedAt ? row.lastVerifiedAt.toISOString() : null,
    status: row.status as ProjectContextStatus,
    source: toSource(row.source),
    agentKey: row.agentKey,
    version: row.version,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    chars: Number(row.chars ?? 0),
  }));
}

export async function readProjectContextFile(
  projectId: string,
  category: ProjectContextCategory,
  title: string,
): Promise<ProjectContextEntry | null> {
  try {
    const files = await ensureMemoryFiles(projectId);
    const matches = files.filter(
      (file) => file.category === category && file.title === title,
    );
    const active = matches.find((file) => file.status === "active");
    const proposed = matches.find((file) => file.status === "proposed");
    const picked = active ?? proposed ?? matches[matches.length - 1];
    if (picked) return fileToEntry(picked);
  } catch {
    // fall back to DB mirror
  }
  const rows = await db
    .select()
    .from(projectContext)
    .where(
      and(
        eq(projectContext.projectId, projectId),
        eq(projectContext.category, category),
        eq(projectContext.title, title),
      ),
    )
    .orderBy(projectContext.updatedAt);
  const active = rows.find((row) => row.status === "active");
  const proposed = rows.find((row) => row.status === "proposed");
  const row = active ?? proposed ?? rows[rows.length - 1];
  return row ? toEntry(row) : null;
}

/** Soft-archive the active/proposed entry (never a hard delete). */
export async function deleteProjectContextFile(
  projectId: string,
  category: ProjectContextCategory,
  title: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: projectContext.id, status: projectContext.status })
    .from(projectContext)
    .where(
      and(
        eq(projectContext.projectId, projectId),
        eq(projectContext.category, category),
        eq(projectContext.title, title),
      ),
    );
  const target = rows.find(
    (row) => row.status === "active" || row.status === "proposed",
  );
  if (!target) return false;
  const [archived] = await db
    .update(projectContext)
    .set({ status: "archived", updatedAt: new Date() })
    .where(eq(projectContext.id, target.id))
    .returning();
  if (archived) await writeMemoryEntryFile(projectId, toEntry(archived));
  return true;
}

/**
 * L0 index for prompts: a budgeted, budget-degrading summary directory.
 * Agents fetch full bodies through read_project_memory when an entry matters.
 */
export async function projectMemoryIndexForPrompt(
  projectId: string | null | undefined,
): Promise<string> {
  if (!projectId) return "";
  try {
    const entries = await listProjectContextMeta(projectId, ["active"]);
    if (!entries.length) return "";
    const rendered = renderProjectMemoryIndex(
      entries.map((entry) => ({
        category: entry.category,
        title: entry.title,
        summary: entry.summary,
        confidence: entry.confidence,
        source: entry.source,
        status: entry.status,
        version: entry.version,
        chars: entry.chars,
        lastVerifiedAt: entry.lastVerifiedAt,
        updatedAt: entry.updatedAt,
      })),
      { budgetTokens: Number(process.env.PROJECT_MEMORY_INDEX_BUDGET_TOKENS) || 800 },
    );
    return rendered.text;
  } catch (error) {
    console.error("[agent] failed to load project memory index", error);
    return "";
  }
}

export interface UpsertProjectContextInput {
  projectId: string;
  category: ProjectContextCategory;
  title: string;
  content: string;
  status?: ProjectContextStatus;
  source?: ProjectContextSource;
  agentKey?: string | null;
  createdBy?: string | null;
  summary?: string;
  sourceRef?: string | null;
  confidence?: ProjectConfidence;
}

export interface MemoryWriteEventInput {
  projectId: string;
  entryId?: string | null;
  category: string;
  title: string;
  operation: string;
  decision: string;
  reasons?: string[];
  contentHash?: string | null;
  actorKind: string;
  actorId?: string | null;
  agentKey?: string | null;
  agentRunId?: string | null;
  sessionId?: string | null;
  toolCallId?: string | null;
  sourceRef?: string | null;
}

export async function recordProjectMemoryEvent(
  input: MemoryWriteEventInput,
): Promise<void> {
  try {
    await db.insert(projectMemoryWriteEvents).values({
      projectId: input.projectId,
      entryId: input.entryId ?? null,
      category: input.category,
      title: input.title,
      operation: input.operation,
      decision: input.decision,
      reasons: input.reasons ?? [],
      contentHash: input.contentHash ?? null,
      actorKind: input.actorKind,
      actorId: input.actorId ?? null,
      agentKey: input.agentKey ?? null,
      agentRunId: input.agentRunId ?? null,
      sessionId: input.sessionId ?? null,
      toolCallId: input.toolCallId ?? null,
      sourceRef: input.sourceRef ?? null,
    });
  } catch (error) {
    console.error("[agent] failed to record project memory event", error);
  }
}

function contentHashOf(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 32);
}

/**
 * Low-level keyed write used by the API-facing helper below. Agent writes go
 * through writeProjectMemory() so the guardrails and audit trail always run.
 */
export async function upsertProjectContext(
  input: UpsertProjectContextInput,
): Promise<ProjectContextEntry> {
  const status = input.status ?? "active";
  const rows = await db
    .select()
    .from(projectContext)
    .where(
      and(
        eq(projectContext.projectId, input.projectId),
        eq(projectContext.category, input.category),
        eq(projectContext.title, input.title),
      ),
    );
  const existing = rows.find((row) => row.status === status);
  const summary = input.summary?.trim() || deriveSummary(input.content);
  const source = input.source ?? "agent";
  const confidence =
    input.confidence ??
    (source === "user" || source === "system" ? "verified" : "observed");
  const sourceRef = input.sourceRef ?? deriveSourceRef(input.content);
  const now = new Date();
  const lastVerifiedAt = confidence === "hypothesis" ? null : now;

  if (existing) {
    const [updated] = await db
      .update(projectContext)
      .set({
        content: input.content,
        summary,
        sourceRef,
        confidence,
        lastVerifiedAt,
        source,
        agentKey: input.agentKey ?? existing.agentKey,
        version: existing.version + 1,
        updatedAt: now,
      })
      .where(eq(projectContext.id, existing.id))
      .returning();
    if (!updated) throw new Error("failed to update project context");
    const entry = toEntry(updated);
    await writeMemoryEntryFile(input.projectId, entry);
    return entry;
  }

  const [row] = await db
    .insert(projectContext)
    .values({
      projectId: input.projectId,
      category: input.category,
      title: input.title,
      content: input.content,
      summary,
      sourceRef,
      confidence,
      lastVerifiedAt,
      status,
      source,
      agentKey: input.agentKey ?? null,
      createdBy: input.createdBy ?? null,
    })
    .returning();
  if (!row) throw new Error("failed to insert project context");
  const entry = toEntry(row);
  await writeMemoryEntryFile(input.projectId, entry);
  return entry;
}

export interface WriteProjectMemoryInput {
  projectId: string;
  category: ProjectContextCategory;
  title: string;
  content: string;
  requestedStatus: "active" | "proposed";
  source: "agent" | "user" | "system";
  agentKey?: string | null;
  agentRunId?: string | null;
  sessionId?: string | null;
  toolCallId?: string | null;
  summary?: string;
  sourceRef?: string | null;
  confidence?: ProjectConfidence;
  operation?: "write" | "propose";
}

export type WriteProjectMemoryResult =
  | {
      ok: true;
      entry: ProjectContextEntry;
      decision: "allow" | "quarantine";
      reasons: string[];
      supersedesProtected?: boolean;
    }
  | {
      ok: false;
      decision: "reject";
      reasons: string[];
    };

async function countRecentWrites(input: {
  agentRunId?: string | null;
  sessionId?: string | null;
}): Promise<{ run: number; session: number }> {
  const run = input.agentRunId
    ? await db
        .select({ n: count() })
        .from(projectMemoryWriteEvents)
        .where(
          and(
            eq(projectMemoryWriteEvents.agentRunId, input.agentRunId),
            inArray(projectMemoryWriteEvents.decision, ["allowed", "quarantined"]),
            inArray(projectMemoryWriteEvents.operation, ["write", "propose"]),
          ),
        )
    : [];
  const session = input.sessionId
    ? await db
        .select({ n: count() })
        .from(projectMemoryWriteEvents)
        .where(
          and(
            eq(projectMemoryWriteEvents.sessionId, input.sessionId),
            inArray(projectMemoryWriteEvents.decision, ["allowed", "quarantined"]),
            inArray(projectMemoryWriteEvents.operation, ["write", "propose"]),
          ),
        )
    : [];
  return {
    run: Number(run[0]?.n ?? 0),
    session: Number(session[0]?.n ?? 0),
  };
}

/**
 * Agent-safe write: runs the deterministic guard, converts quarantined active
 * writes to proposals, refuses to overwrite user/system entries, and records
 * every attempt in project_memory_write_events.
 */
export async function writeProjectMemory(
  input: WriteProjectMemoryInput,
): Promise<WriteProjectMemoryResult> {
  const rows = await db
    .select()
    .from(projectContext)
    .where(eq(projectContext.projectId, input.projectId));
  const existing = rows.map((row) => ({
    id: row.id,
    category: row.category,
    title: row.title,
    content: row.content,
    status: row.status,
    source: toSource(row.source),
  }));

  const writes =
    input.source === "agent"
      ? await countRecentWrites({
          agentRunId: input.agentRunId,
          sessionId: input.sessionId,
        })
      : { run: 0, session: 0 };

  const guard = guardMemoryWrite({
    category: input.category,
    title: input.title,
    content: input.content,
    requestedStatus: input.requestedStatus,
    source: input.source,
    existing,
    writesThisRun: writes.run,
    writesThisSession: writes.session,
  });

  const hash = contentHashOf(input.content);
  if (guard.decision === "reject") {
    await recordProjectMemoryEvent({
      projectId: input.projectId,
      category: input.category,
      title: input.title,
      operation: input.operation ?? (input.requestedStatus === "proposed" ? "propose" : "write"),
      decision: "blocked",
      reasons: guard.reasons,
      contentHash: hash,
      actorKind: input.source === "agent" ? "agent" : input.source,
      agentKey: input.agentKey ?? null,
      agentRunId: input.agentRunId ?? null,
      sessionId: input.sessionId ?? null,
      toolCallId: input.toolCallId ?? null,
      sourceRef: input.sourceRef ?? deriveSourceRef(input.content),
    });
    return { ok: false, decision: "reject", reasons: guard.reasons };
  }

  const effectiveStatus = guard.effectiveStatus;
  const summary = input.summary?.trim() || deriveSummary(input.content);
  const sourceRef =
    input.sourceRef ?? deriveSourceRef(input.content) ?? existingSourceRef(rows, input);
  const confidence =
    input.confidence ??
    (input.source === "agent" ? "observed" : "verified");
  const now = new Date();
  const lastVerifiedAt = confidence === "hypothesis" ? null : now;

  const target = rows.find(
    (row) =>
      row.category === input.category &&
      row.title === input.title &&
      row.status === effectiveStatus,
  );

  let entry: ProjectContextEntry;
  if (target) {
    const [updated] = await db
      .update(projectContext)
      .set({
        content: input.content,
        summary,
        sourceRef,
        confidence,
        lastVerifiedAt,
        source: input.source,
        agentKey: input.agentKey ?? target.agentKey,
        version: target.version + 1,
        updatedAt: now,
      })
      .where(eq(projectContext.id, target.id))
      .returning();
    if (!updated) throw new Error("failed to update project memory");
    entry = toEntry(updated);
  } else {
    const [row] = await db
      .insert(projectContext)
      .values({
        projectId: input.projectId,
        category: input.category,
        title: input.title,
        content: input.content,
        summary,
        sourceRef,
        confidence,
        lastVerifiedAt,
        status: effectiveStatus,
        source: input.source,
        agentKey: input.agentKey ?? null,
      })
      .returning();
    if (!row) throw new Error("failed to insert project memory");
    entry = toEntry(row);
  }

  await writeMemoryEntryFile(input.projectId, entry);
  await recordProjectMemoryEvent({
    projectId: input.projectId,
    entryId: entry.id,
    category: input.category,
    title: input.title,
    operation: input.operation ?? (input.requestedStatus === "proposed" ? "propose" : "write"),
    decision: guard.decision === "allow" ? "allowed" : "quarantined",
    reasons: guard.reasons,
    contentHash: hash,
    actorKind: input.source === "agent" ? "agent" : input.source,
    agentKey: input.agentKey ?? null,
    agentRunId: input.agentRunId ?? null,
    sessionId: input.sessionId ?? null,
    toolCallId: input.toolCallId ?? null,
    sourceRef,
  });
  if (effectiveStatus === "proposed") {
    void recordAgentEvalEvent({
      sessionId: input.sessionId ?? null,
      type: "memory.proposed",
      payload: {
        category: input.category,
        title: input.title,
        decision: guard.decision,
        agentKey: input.agentKey ?? null,
        sourceRef,
      },
    });
  }

  return {
    ok: true,
    entry,
    decision: guard.decision,
    reasons: guard.reasons,
    ...(guard.protectedExisting ? { supersedesProtected: true } : {}),
  };
}

function existingSourceRef(
  rows: ProjectContextRow[],
  input: WriteProjectMemoryInput,
): string | null {
  const sameKey = rows.find(
    (row) => row.category === input.category && row.title === input.title,
  );
  if (sameKey?.sourceRef) return sameKey.sourceRef;
  if (input.agentRunId) return `run:${input.agentRunId}`;
  if (input.sessionId) return `session:${input.sessionId}`;
  return null;
}

/** Approve a proposed memory entry: archive the superseded active entry. */
export async function acceptProjectMemoryProposal(
  projectId: string,
  entryId: string,
  reviewerId: string | null,
): Promise<ProjectContextEntry | null> {
  const result = await db.transaction(async (tx) => {
    const [proposal] = await tx
      .select()
      .from(projectContext)
      .where(
        and(
          eq(projectContext.id, entryId),
          eq(projectContext.projectId, projectId),
        ),
      )
      .limit(1);
    if (!proposal || proposal.status !== "proposed") return null;
    const now = new Date();
    const [active] = await tx
      .select()
      .from(projectContext)
      .where(
        and(
          eq(projectContext.projectId, projectId),
          eq(projectContext.category, proposal.category),
          eq(projectContext.title, proposal.title),
          eq(projectContext.status, "active"),
        ),
      )
      .limit(1);
    if (active) {
      await tx
        .update(projectContext)
        .set({ status: "archived", updatedAt: now })
        .where(eq(projectContext.id, active.id));
    }
    const [updated] = await tx
      .update(projectContext)
      .set({
        status: "active",
        confidence: "verified",
        lastVerifiedAt: now,
        reviewedBy: reviewerId,
        reviewedAt: now,
        version: proposal.version + 1,
        updatedAt: now,
      })
      .where(eq(projectContext.id, proposal.id))
      .returning();
    return updated ? toEntry(updated) : null;
  });
  if (result) await syncProjectMemoryFilesFromDb(projectId);
  return result;
}

export async function rejectProjectMemoryProposal(
  projectId: string,
  entryId: string,
  reviewerId: string | null,
): Promise<ProjectContextEntry | null> {
  const now = new Date();
  const [row] = await db
    .update(projectContext)
    .set({
      status: "rejected",
      reviewedBy: reviewerId,
      reviewedAt: now,
      version: sql`${projectContext.version} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(projectContext.id, entryId),
        eq(projectContext.projectId, projectId),
        eq(projectContext.status, "proposed"),
      ),
    )
    .returning();
  if (row) await syncProjectMemoryFilesFromDb(projectId);
  return row ? toEntry(row) : null;
}

export { deriveConfidence, deriveSourceRef, deriveSummary };
export { PROJECT_CONTEXT_CATEGORY_LABELS };
