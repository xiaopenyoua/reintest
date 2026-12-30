import { access, copyFile, mkdir, rename, rmdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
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
  safeStorageId,
  sessionOutputsKey,
  sessionScopeKey,
  sessionTempDocsKey,
  sessionWorkKey,
  stagingUploadKey,
} from "@reintest/shared/storage-paths";
import { db } from "./db.js";

function backendRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../..");
}

/**
 * Root directory for all agent data. Every storage key (from
 * `@reintest/shared/storage-paths`) is relative to this directory:
 *   workspaces/<workspaceId>/<projectId>/.codex   project agent home
 *   tmp/<workspaceId>/uploadtmp--<id>--<name>     pre-init upload staging
 */
export function apiDataRoot(): string {
  const agentDataRoot = (process.env.AGENT_DATA_ROOT ?? "").trim();
  if (agentDataRoot) {
    return agentDataRoot.startsWith("/")
      ? resolve(agentDataRoot)
      : resolve(backendRoot(), "agent", agentDataRoot);
  }
  const workspaceRoot = (process.env.WORKSPACE_ROOT ?? "").trim();
  if (workspaceRoot) {
    const resolved = workspaceRoot.startsWith("/")
      ? resolve(workspaceRoot)
      : resolve(backendRoot(), "agent", workspaceRoot);
    // WORKSPACE_ROOT historically pointed at the `workspaces` directory; the
    // shared key contract is relative to its parent data root.
    return basename(resolved) === "workspaces" ? dirname(resolved) : resolved;
  }
  return resolve(backendRoot(), "agent", "data");
}

export function apiWorkspaceRoot(): string {
  return join(apiDataRoot(), "workspaces");
}

export function apiTmpRoot(workspaceId?: string | null): string {
  return workspaceId
    ? join(apiDataRoot(), "tmp", safeStorageId(workspaceId))
    : join(apiDataRoot(), "tmp");
}

export function apiStagingUploadKey(
  uploadId: string,
  name: string,
  workspaceId?: string | null,
): string {
  return stagingUploadKey(uploadId, name, workspaceId || "draft");
}

/** Remove the (now empty) staging directory for a workspace after uploads moved. */
export async function cleanupEmptyStagingDirs(
  workspaceId?: string | null,
): Promise<void> {
  await rmdir(apiTmpRoot(workspaceId)).catch(() => undefined);
  if (workspaceId) {
    await rmdir(apiTmpRoot()).catch(() => undefined);
  }
}

export function apiProjectScopeKey(workspaceId: string, projectId: string): string {
  return projectScopeKey(workspaceId, projectId);
}

/** Project agent root / CODEX_HOME: `<dataRoot>/workspaces/<ws>/<pid>/.codex`. */
export function apiProjectRoot(workspaceId: string, projectId: string): string {
  return join(apiDataRoot(), apiProjectScopeKey(workspaceId, projectId));
}

/** Project directory that contains `.codex` (removed as a unit on deletion). */
export function apiProjectDir(workspaceId: string, projectId: string): string {
  return dirname(apiProjectRoot(workspaceId, projectId));
}

export function apiProjectDocsDir(workspaceId: string, projectId: string): string {
  return join(apiDataRoot(), projectDocsKey(workspaceId, projectId));
}

export function apiProjectMemoryDir(workspaceId: string, projectId: string): string {
  return join(apiDataRoot(), projectMemoryKey(workspaceId, projectId));
}

export function apiProjectCodexHome(workspaceId: string, projectId: string): string {
  return join(apiDataRoot(), projectCodexHomeKey(workspaceId, projectId));
}

export function apiSessionScopeKey(
  workspaceId: string,
  projectId: string | null,
  sessionId: string,
): string {
  return sessionScopeKey(workspaceId, projectId, sessionId);
}

export function apiSessionTempDocsDir(
  workspaceId: string,
  projectId: string | null,
  sessionId: string,
): string {
  return join(apiDataRoot(), sessionTempDocsKey(workspaceId, projectId, sessionId));
}

export function apiSessionWorkDir(
  workspaceId: string,
  projectId: string | null,
  sessionId: string,
): string {
  return join(apiDataRoot(), sessionWorkKey(workspaceId, projectId, sessionId));
}

export function apiSessionOutputsDir(
  workspaceId: string,
  projectId: string | null,
  sessionId: string,
): string {
  return join(apiDataRoot(), sessionOutputsKey(workspaceId, projectId, sessionId));
}

export function storageKeyToAbs(key: string): string | null {
  if (!isSafeStorageKey(key)) return null;
  const root = apiDataRoot();
  const abs = resolve(root, key);
  if (abs !== root && !abs.startsWith(`${root}${sep}`)) return null;
  return abs;
}

export function absToStorageKey(abs: string): string | null {
  const root = apiDataRoot();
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

/** Resolve a project document storage key to an absolute path inside `.codex`. */
export async function resolveProjectDocumentPath(
  projectId: string,
  documentPath: string,
  executor: DbLike = db,
): Promise<string | null> {
  const scope = await projectScopeFor(executor, projectId);
  if (!scope) return null;
  if (!isSafeStorageKey(documentPath)) return null;
  const abs = storageKeyToAbs(documentPath);
  if (!abs) return null;
  const projectRoot = apiProjectRoot(scope.workspaceId, projectId);
  if (abs !== projectRoot && !abs.startsWith(`${projectRoot}${sep}`)) return null;
  return abs;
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
    if (resolve(sourceAbs) !== resolve(targetAbs)) {
      await rm(resolve(sourceAbs), { force: true }).catch(() => undefined);
    }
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
