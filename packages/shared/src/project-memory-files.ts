import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Project memory files are the authoritative context for the Codex agent.
 * The database keeps a mirror for UI listing/search only.
 *
 * Path grammar: memory/projectmem--<status>--<category>--<slug>--<id>.md
 */

export type MemoryFileStatus =
  | "active"
  | "proposed"
  | "rejected"
  | "stale"
  | "archived";

export interface MemoryFileEntry {
  id: string;
  projectId: string;
  category: string;
  title: string;
  content: string;
  summary: string;
  sourceRef: string | null;
  confidence: "verified" | "observed" | "hypothesis";
  lastVerifiedAt: string | null;
  status: MemoryFileStatus;
  source: string;
  agentKey: string | null;
  version: number;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  filePath: string;
}

export interface MemoryFileMeta {
  [key: string]: unknown;
}

function slugify(value: string): string {
  const cleaned = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^\w.\-一-鿿]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "memory";
}

export function memoryFileName(entry: {
  status: string;
  category: string;
  title: string;
  id: string;
}): string {
  const category = String(entry.category).replace(/[^a-z_]/g, "_") || "misc";
  const id = String(entry.id).replace(/[^A-Za-z0-9_-]/g, "_");
  return `projectmem--${entry.status}--${category}--${slugify(entry.title)}--${id}.md`;
}

function serializeFrontmatter(entry: MemoryFileEntry): string {
  const meta = {
    id: entry.id,
    projectId: entry.projectId,
    category: entry.category,
    title: entry.title,
    summary: entry.summary,
    sourceRef: entry.sourceRef,
    confidence: entry.confidence,
    lastVerifiedAt: entry.lastVerifiedAt,
    status: entry.status,
    source: entry.source,
    agentKey: entry.agentKey,
    version: entry.version,
    reviewedBy: entry.reviewedBy,
    reviewedAt: entry.reviewedAt,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
  const lines = Object.entries(meta).map(
    ([key, value]) => `${key}: ${JSON.stringify(value ?? null)}`,
  );
  return `---\n${lines.join("\n")}\n---\n${entry.content}`;
}

export function parseMemoryFile(raw: string, filePath = ""): MemoryFileEntry | null {
  const text = String(raw ?? "").replace(/\r\n/g, "\n");
  if (!text.startsWith("---\n")) return null;
  const end = text.indexOf("\n---\n", 4);
  if (end < 0) return null;
  const header = text.slice(4, end);
  const content = text.slice(end + 5);
  const meta: Record<string, unknown> = {};
  for (const line of header.split("\n")) {
    const sep = line.indexOf(": ");
    if (sep <= 0) continue;
    const key = line.slice(0, sep).trim();
    const value = line.slice(sep + 2).trim();
    try {
      meta[key] = JSON.parse(value);
    } catch {
      meta[key] = value;
    }
  }
  const asString = (key: string, fallback = "") =>
    typeof meta[key] === "string" ? (meta[key] as string) : fallback;
  const asNullableString = (key: string) =>
    typeof meta[key] === "string" ? (meta[key] as string) : null;
  const id = asString("id");
  const category = asString("category");
  const title = asString("title");
  if (!id || !category || !title) return null;
  const status = asString("status", "active") as MemoryFileStatus;
  const confidence = asString("confidence", "observed");
  return {
    id,
    projectId: asString("projectId"),
    category,
    title,
    content,
    summary: asString("summary"),
    sourceRef: asNullableString("sourceRef"),
    confidence:
      confidence === "verified" || confidence === "hypothesis"
        ? confidence
        : "observed",
    lastVerifiedAt: asNullableString("lastVerifiedAt"),
    status,
    source: asString("source", "agent"),
    agentKey: asNullableString("agentKey"),
    version: typeof meta.version === "number" ? meta.version : 1,
    reviewedBy: asNullableString("reviewedBy"),
    reviewedAt: asNullableString("reviewedAt"),
    createdAt: asString("createdAt", new Date().toISOString()),
    updatedAt: asString("updatedAt", new Date().toISOString()),
    filePath,
  };
}

export async function readProjectMemoryFiles(
  projectRoot: string,
): Promise<MemoryFileEntry[]> {
  const dir = join(projectRoot, "memory");
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const entries: MemoryFileEntry[] = [];
  for (const name of names) {
    if (!name.startsWith("projectmem--") || !name.endsWith(".md")) continue;
    const filePath = join(dir, name);
    try {
      const parsed = parseMemoryFile(await readFile(filePath, "utf8"), filePath);
      if (parsed) entries.push(parsed);
    } catch {
      // ignore unreadable memory file
    }
  }
  return entries;
}

export async function writeProjectMemoryFile(
  projectRoot: string,
  entry: Omit<MemoryFileEntry, "filePath">,
): Promise<string> {
  const dir = join(projectRoot, "memory");
  await mkdir(dir, { recursive: true });
  const existing = await readProjectMemoryFiles(projectRoot);
  const old = existing.find((item) => item.id === entry.id);
  const targetName = memoryFileName(entry);
  const targetPath = join(dir, targetName);
  const serialized = serializeFrontmatter({ ...entry, filePath: targetPath });
  const tempPath = `${targetPath}.tmp-${process.pid}`;
  await writeFile(tempPath, serialized, "utf8");
  if (old && old.filePath && old.filePath !== targetPath) {
    await rm(old.filePath, { force: true }).catch(() => undefined);
  }
  await rename(tempPath, targetPath);
  return `memory/${targetName}`;
}

export async function removeProjectMemoryFile(
  projectRoot: string,
  id: string,
): Promise<void> {
  const entries = await readProjectMemoryFiles(projectRoot);
  for (const entry of entries) {
    if (entry.id !== id) continue;
    await rm(entry.filePath, { force: true }).catch(() => undefined);
  }
}
