import { access, copyFile, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { agentSessions, projects } from "@reintest/db";
import type { DbLike } from "@reintest/queue";
import {
  isSafeStorageKey,
  projectCodexHomeKey,
  projectDocsKey,
  projectMemoryKey,
  projectScopeKey,
  sessionOutputsKey,
  sessionTempDocsKey,
  sessionWorkKey,
  storageKeyJoin,
  workspaceScopeKey,
} from "@reintest/shared/storage-paths";
import { db } from "./db.js";

function backendRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../..");
}

export function apiWorkspaceRoot(): string {
  const configured = process.env.WORKSPACE_ROOT;
  if (configured) {
    return configured.startsWith("/")
      ? resolve(configured)
      : resolve(backendRoot(), "agent", configured);
  }
  return resolve(backendRoot(), "agent", "data", "workspaces");
}

export function legacyUploadRoot(): string {
  return resolve(backendRoot(), "agent", "uploads");
}

export function apiProjectScopeKey(workspaceId: string, projectId: string): string {
  return projectScopeKey(workspaceId, projectId);
}

export function apiProjectRoot(workspaceId: string, projectId: string): string {
  return join(apiWorkspaceRoot(), apiProjectScopeKey(workspaceId, projectId));
}

export function apiProjectDocsDir(workspaceId: string, projectId: string): string {
  return join(apiWorkspaceRoot(), projectDocsKey(workspaceId, projectId));
}

export function apiProjectMemoryDir(workspaceId: string, projectId: string): string {
  return join(apiWorkspaceRoot(), projectMemoryKey(workspaceId, projectId));
}

export function apiProjectCodexHome(workspaceId: string, projectId: string): string {
  return join(apiWorkspaceRoot(), projectCodexHomeKey(workspaceId, projectId));
}

export function apiSessionScopeKey(
  workspaceId: string,
  projectId: string | null,
  sessionId: string,
): string {
  return storageKeyJoin(
    projectId
      ? projectScopeKey(workspaceId, projectId)
      : workspaceScopeKey(workspaceId),
    "sessions",
    `sess--${sessionId}`,
  );
}

export function apiSessionTempDocsDir(
  workspaceId: string,
  projectId: string | null,
  sessionId: string,
): string {
  return join(
    apiWorkspaceRoot(),
    sessionTempDocsKey(workspaceId, projectId, sessionId),
  );
}

export function apiSessionWorkDir(
  workspaceId: string,
  projectId: string | null,
  sessionId: string,
): string {
  return join(apiWorkspaceRoot(), sessionWorkKey(workspaceId, projectId, sessionId));
}

export function apiSessionOutputsDir(
  workspaceId: string,
  projectId: string | null,
  sessionId: string,
): string {
  return join(apiWorkspaceRoot(), sessionOutputsKey(workspaceId, projectId, sessionId));
}

export function storageKeyToAbs(key: string): string | null {
  if (!isSafeStorageKey(key)) return null;
  const root = apiWorkspaceRoot();
  const abs = resolve(root, key);
  if (abs !== root && !abs.startsWith(`${root}${sep}`)) return null;
  return abs;
}

export function absToStorageKey(abs: string): string | null {
  const root = apiWorkspaceRoot();
  const resolved = resolve(abs);
  if (resolved === root) return "";
  if (!resolved.startsWith(`${root}${sep}`)) return null;
  return resolved.slice(root.length + 1).split(sep).join("/");
}

export async function projectScopeFor(
  executor: DbLike,
  projectId: string,
): Promise<{ workspaceId: string; name: string } | null> {
  const [row] = await executor
    .select({ workspaceId: projects.workspaceId, name: projects.name })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return row ?? null;
}

export async function sessionScopeFor(
  executor: DbLike,
  sessionId: string,
): Promise<{ workspaceId: string; projectId: string | null } | null> {
  const [row] = await executor
    .select({
      workspaceId: agentSessions.workspaceId,
      projectId: agentSessions.projectId,
    })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  return row ?? null;
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch {
    return false;
  }
}

/** Resolve a project document reference (new storage key or legacy absolute
 * upload path) to an absolute path inside allowed roots. */
export async function resolveProjectDocumentPath(
  projectId: string,
  documentPath: string,
  executor: DbLike = db,
): Promise<string | null> {
  const scope = await projectScopeFor(executor, projectId);
  if (!scope) return null;
  const projectRoot = apiProjectRoot(scope.workspaceId, projectId);
  if (isSafeStorageKey(documentPath)) {
    const abs = storageKeyToAbs(documentPath);
    if (!abs) return null;
    if (abs !== projectRoot && !abs.startsWith(`${projectRoot}${sep}`)) return null;
    return abs;
  }
  const legacyRoot = legacyUploadRoot();
  const resolved = resolve(documentPath);
  if (resolved !== legacyRoot && resolved.startsWith(`${legacyRoot}${sep}`)) {
    try {
      await access(resolved);
      return resolved;
    } catch {
      return null;
    }
  }
  return null;
}

export async function moveFileIntoProject(
  projectId: string,
  sourceAbs: string,
  targetStorageKey: string,
  executor: DbLike = db,
): Promise<string | null> {
  const scope = await projectScopeFor(executor, projectId);
  if (!scope) return null;
  const targetAbs = storageKeyToAbs(targetStorageKey);
  if (!targetAbs) return null;
  const projectRoot = apiProjectRoot(scope.workspaceId, projectId);
  if (!targetAbs.startsWith(`${projectRoot}${sep}`)) return null;
  await mkdir(dirname(targetAbs), { recursive: true });
  try {
    await access(targetAbs);
    return targetStorageKey;
  } catch {
    // not there yet
  }
  try {
    await rename(sourceAbs, targetAbs);
  } catch {
    await copyFile(sourceAbs, targetAbs);
    await rm(sourceAbs, { force: true }).catch(() => undefined);
  }
  return targetStorageKey;
}

export async function writeBufferToStorageKey(
  key: string,
  buffer: Buffer,
): Promise<string> {
  const abs = storageKeyToAbs(key);
  if (!abs) throw new Error("invalid_storage_key");
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, buffer);
  return abs;
}
