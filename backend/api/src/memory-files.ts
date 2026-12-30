import { eq } from "drizzle-orm";
import { projectContext } from "@reintest/db";
import {
  readProjectMemoryFiles,
  removeProjectMemoryFile,
  writeProjectMemoryFile,
  type MemoryFileEntry,
} from "@reintest/shared/project-memory-files";
import { db } from "./db.js";
import { apiProjectRoot, projectScopeFor } from "./storage.js";

type Row = typeof projectContext.$inferSelect;

function rowToFile(row: Row): Omit<MemoryFileEntry, "filePath"> {
  return {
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
    status: row.status as MemoryFileEntry["status"],
    source: row.source,
    agentKey: row.agentKey,
    version: row.version,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function rootFor(projectId: string): Promise<string | null> {
  const scope = await projectScopeFor(db, projectId);
  return scope ? apiProjectRoot(scope.workspaceId, projectId) : null;
}

export async function mirrorMemoryRowToFile(row: Row): Promise<void> {
  const root = await rootFor(row.projectId);
  if (!root) return;
  await writeProjectMemoryFile(root, rowToFile(row));
}

/** Mirror all DB entries to `memory/` files (also exports existing DB-only rows). */
export async function syncMemoryFilesFromDb(projectId: string): Promise<void> {
  const root = await rootFor(projectId);
  if (!root) return;
  const rows = await db
    .select()
    .from(projectContext)
    .where(eq(projectContext.projectId, projectId));
  const ids = new Set(rows.map((row) => row.id));
  const existing = await readProjectMemoryFiles(root);
  for (const file of existing) {
    if (!ids.has(file.id)) await removeProjectMemoryFile(root, file.id);
  }
  for (const row of rows) {
    await writeProjectMemoryFile(root, rowToFile(row));
  }
}
