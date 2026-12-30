import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { agentSessions, projects } from "@reintest/db";
import {
  isSafeStorageKey,
  projectAgentsFileContent,
  projectScopeKey,
  safeStorageId,
  sessionOutputsKey,
  sessionScopeKey,
  sessionTempDocsKey,
  sessionWorkKey,
  storageKeyJoin,
  workspaceScopeKey,
} from "@reintest/shared/storage-paths";
import { db } from "./db.js";

export interface SessionLayout {
  sessionId: string;
  workspaceId: string;
  projectId: string | null;
  /** Agent data root (`./data` by default); all storage keys are relative to it. */
  root: string;
  /** Agent workspace / Codex cwd: the project `.codex` root. */
  workspaceDir: string;
  /** Project scope root (`.codex`), or the workspace `.codex` scope for project-less sessions. */
  projectDir: string;
  /** Storage key of workspaceDir relative to the storage root. */
  projectKey: string;
  codexHome: string;
  inputsDir: string;
  projectDocsDir: string;
  projectRepoDir: string;
  memoryDir: string;
  runsDir: string;
  skillsDir: string;
  agentsDir: string;
  sessionDir: string;
  workDir: string;
  tempDocsDir: string;
  outputsDir: string;
  /** Relative path from workspaceDir to the current session directory. */
  sessionRel: string;
  workRel: string;
  tempDocsRel: string;
  outputsRel: string;
}

const layoutCache = new Map<string, SessionLayout>();

function agentPackageRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..");
}

/**
 * Agent data root: every shared storage key is relative to this directory.
 * Mirrors the API's resolution so both processes agree on relative paths:
 * `AGENT_DATA_ROOT` / `WORKSPACE_ROOT` (resolved against backend/agent; a
 * trailing `workspaces` segment means its parent data root), default
 * `backend/agent/data`.
 */
export function workspaceStorageRoot(): string {
  const agentDataRoot = (process.env.AGENT_DATA_ROOT ?? "").trim();
  if (agentDataRoot) {
    return agentDataRoot.startsWith("/")
      ? resolve(agentDataRoot)
      : resolve(agentPackageRoot(), agentDataRoot);
  }
  const workspaceRoot = (process.env.WORKSPACE_ROOT ?? "").trim();
  if (workspaceRoot) {
    const resolved = workspaceRoot.startsWith("/")
      ? resolve(workspaceRoot)
      : resolve(agentPackageRoot(), workspaceRoot);
    return basename(resolved) === "workspaces" ? dirname(resolved) : resolved;
  }
  return resolve(agentPackageRoot(), "data");
}

export function buildSessionLayout(input: {
  sessionId: string;
  workspaceId: string;
  projectId: string | null;
  root?: string;
}): SessionLayout {
  const root = input.root ?? workspaceStorageRoot();
  const projectKey = input.projectId
    ? projectScopeKey(input.workspaceId, input.projectId)
    : storageKeyJoin(workspaceScopeKey(input.workspaceId), ".codex");
  const workspaceDir = join(root, projectKey);
  const sessionKey = sessionScopeKey(
    input.workspaceId,
    input.projectId,
    input.sessionId,
  );
  const workKey = sessionWorkKey(input.workspaceId, input.projectId, input.sessionId);
  const tempDocsKey = sessionTempDocsKey(
    input.workspaceId,
    input.projectId,
    input.sessionId,
  );
  const outputsKey = sessionOutputsKey(
    input.workspaceId,
    input.projectId,
    input.sessionId,
  );
  const sessionRel = sessionKey.slice(projectKey.length + 1);
  return {
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    projectId: input.projectId,
    root,
    workspaceDir,
    projectDir: workspaceDir,
    projectKey,
    codexHome: workspaceDir,
    inputsDir: join(workspaceDir, "inputs"),
    projectDocsDir: join(workspaceDir, "inputs", "project-docs"),
    projectRepoDir: join(workspaceDir, "inputs", "repo"),
    memoryDir: join(workspaceDir, "memory"),
    runsDir: join(workspaceDir, "runs"),
    skillsDir: join(workspaceDir, "skills"),
    agentsDir: join(workspaceDir, "agents"),
    sessionDir: join(root, sessionKey),
    workDir: join(root, workKey),
    tempDocsDir: join(root, tempDocsKey),
    outputsDir: join(root, outputsKey),
    sessionRel,
    workRel: `${sessionRel}/work`,
    tempDocsRel: `${sessionRel}/temp-docs`,
    outputsRel: `${sessionRel}/outputs`,
  };
}

export function primeSessionLayout(layout: SessionLayout): SessionLayout {
  layoutCache.set(layout.sessionId, layout);
  return layout;
}

export async function resolveSessionLayout(sessionId: string): Promise<SessionLayout> {
  const cached = layoutCache.get(sessionId);
  if (cached) return cached;
  let workspaceId = "local";
  let projectId: string | null = null;
  try {
    const [row] = await db
      .select({
        workspaceId: agentSessions.workspaceId,
        projectId: agentSessions.projectId,
      })
      .from(agentSessions)
      .where(eq(agentSessions.id, sessionId))
      .limit(1);
    if (row) {
      workspaceId = row.workspaceId;
      projectId = row.projectId ?? null;
    }
  } catch {
    // fall back to local scope when DB is unavailable (tests/smoke)
  }
  return primeSessionLayout(
    buildSessionLayout({ sessionId, workspaceId, projectId }),
  );
}

/** Synchronous lookup for code paths that already ensured the layout. */
export function cachedSessionLayout(sessionId: string): SessionLayout | null {
  return layoutCache.get(sessionId) ?? null;
}

export async function projectRootForIds(
  workspaceId: string,
  projectId: string,
): Promise<string> {
  const root = workspaceStorageRoot();
  const key = projectScopeKey(workspaceId, projectId);
  return join(root, key);
}

export async function resolveProjectRoot(projectId: string): Promise<string | null> {
  const [row] = await db
    .select({ workspaceId: projects.workspaceId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!row) return null;
  return join(workspaceStorageRoot(), projectScopeKey(row.workspaceId, projectId));
}

export function absToStorageKey(absolutePath: string): string | null {
  const root = workspaceStorageRoot();
  const resolved = resolve(absolutePath);
  if (resolved !== root && !resolved.startsWith(`${root}/`) && !resolved.startsWith(`${root}${process.platform === "win32" ? "\\" : "/"}`)) {
    return null;
  }
  return resolved.slice(root.length).replace(/^[/\\]+/, "").replace(/\\/g, "/");
}

export function storageKeyToAbs(key: string): string | null {
  if (!isSafeStorageKey(key)) return null;
  return join(workspaceStorageRoot(), key);
}

export const AGENTS_FILE = "AGENTS.md";

export async function ensureProjectDirectories(layout: SessionLayout): Promise<void> {
  await Promise.all([
    mkdir(layout.workspaceDir, { recursive: true }),
    mkdir(layout.inputsDir, { recursive: true }),
    mkdir(layout.projectDocsDir, { recursive: true }),
    mkdir(layout.projectRepoDir, { recursive: true }),
    mkdir(layout.memoryDir, { recursive: true }),
    mkdir(layout.skillsDir, { recursive: true }),
    mkdir(layout.agentsDir, { recursive: true }),
    mkdir(layout.runsDir, { recursive: true }),
    mkdir(layout.sessionDir, { recursive: true }),
    mkdir(layout.workDir, { recursive: true }),
    mkdir(layout.tempDocsDir, { recursive: true }),
    mkdir(layout.outputsDir, { recursive: true }),
  ]);
  await writeFile(
    join(layout.workspaceDir, AGENTS_FILE),
    projectAgentsFileContent(),
    "utf8",
  );
}

/** Project-relative path for a file inside the current session scope. */
export function sessionRelativePath(
  layout: SessionLayout,
  absoluteOrRelative: string,
): string {
  const normalized = absoluteOrRelative.replace(/\\/g, "/");
  const absWork = layout.workDir.replace(/\\/g, "/");
  const absSession = layout.sessionDir.replace(/\\/g, "/");
  if (normalized.startsWith(absSession)) {
    return `${layout.sessionRel}/${normalized.slice(absSession.length + 1)}`;
  }
  if (normalized.startsWith(absWork)) {
    return `${layout.workRel}/${normalized.slice(absWork.length + 1)}`;
  }
  return normalized.replace(/^\/+/, "");
}

/** Project-relative path for `.reintest/...` inside the current session work dir. */
export function sessionWorkRelative(sessionId: string, relativePath: string): string {
  const layout = layoutCache.get(sessionId);
  const clean = relativePath.replace(/^\/+/, "").replace(/\\/g, "/");
  return layout
    ? `${layout.workRel}/${clean}`
    : `workspace/sessions/sess--${safeStorageId(sessionId)}/work/${clean}`;
}

export async function ensureSessionWorkRelative(
  sessionId: string,
  relativePath: string,
): Promise<string> {
  const layout = await resolveSessionLayout(sessionId);
  const clean = relativePath.replace(/^\/+/, "").replace(/\\/g, "/");
  return `${layout.workRel}/${clean}`;
}
