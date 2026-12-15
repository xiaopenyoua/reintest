import { and, eq } from "drizzle-orm";
import { projectContext } from "@reintest/db";
import {
  formatProjectContextForPrompt,
  type ProjectContextCategory,
  type ProjectContextEntry,
  type ProjectContextStatus,
} from "@reintest/shared";
import { db } from "./db.js";

type ProjectContextRow = typeof projectContext.$inferSelect;

function toEntry(row: ProjectContextRow): ProjectContextEntry {
  return {
    id: row.id,
    projectId: row.projectId,
    category: row.category as ProjectContextCategory,
    title: row.title,
    content: row.content,
    status: row.status as ProjectContextStatus,
    source: row.source === "user" ? "user" : "agent",
    agentKey: row.agentKey,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function loadProjectContext(
  projectId: string,
  statuses: ProjectContextStatus[] = ["active"],
): Promise<ProjectContextEntry[]> {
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
export async function projectContextForPrompt(projectId: string | null | undefined): Promise<string> {
  if (!projectId) return "";
  try {
    const entries = await loadProjectContext(projectId, ["active"]);
    return formatProjectContextForPrompt(entries);
  } catch (error) {
    console.error("[agent] failed to load project context", error);
    return "";
  }
}

export interface UpsertProjectContextInput {
  projectId: string;
  category: ProjectContextCategory;
  title: string;
  content: string;
  status?: ProjectContextStatus;
  source?: "agent" | "user";
  agentKey?: string | null;
  createdBy?: string | null;
}

/**
 * Upsert by (project, category, title). Orchestrator/discovery write active
 * entries; the healer writes `proposed` entries that a human must accept.
 */
export async function upsertProjectContext(
  input: UpsertProjectContextInput,
): Promise<ProjectContextEntry> {
  const [existing] = await db
    .select()
    .from(projectContext)
    .where(
      and(
        eq(projectContext.projectId, input.projectId),
        eq(projectContext.category, input.category),
        eq(projectContext.title, input.title),
      ),
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(projectContext)
      .set({
        content: input.content,
        status: input.status ?? existing.status,
        source: input.source ?? existing.source,
        agentKey: input.agentKey ?? existing.agentKey,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(projectContext.id, existing.id))
      .returning();
    if (!updated) throw new Error("failed to update project context");
    return toEntry(updated);
  }

  const [row] = await db
    .insert(projectContext)
    .values({
      projectId: input.projectId,
      category: input.category,
      title: input.title,
      content: input.content,
      status: input.status ?? "active",
      source: input.source ?? "agent",
      agentKey: input.agentKey ?? null,
      createdBy: input.createdBy ?? null,
    })
    .returning();
  if (!row) throw new Error("failed to insert project context");
  return toEntry(row);
}
