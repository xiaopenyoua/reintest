/**
 * Path contract for the project-scoped Codex agent workspace.
 *
 * Directory names encode scope, ownership and lifecycle ("rules in paths"):
 *   ws--<workspaceId>/proj--<projectId>/
 *     AGENTS.md
 *     codex-home/                  Codex native CODEX_HOME (shared by project threads)
 *     inputs/project-docs/         project documents (agent read-only)
 *     inputs/repo/                 linked repository snapshot (agent read-only)
 *     memory/                      authoritative project memory files
 *     runs/                        project-scoped execution outputs
 *     sessions/sess--<sessionId>/  disposable session scope
 *       temp-docs/                 session chat uploads
 *       work/.reintest/            session working state
 *       outputs/                   session exploration frames etc.
 *
 * All builders return relative storage keys (forward slashes) so DB/events
 * never need absolute host paths.
 */

const SAFE_ID = /^[A-Za-z0-9._-]+$/;

export function safeStorageId(value: string, fallback = "unknown"): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(/[^A-Za-z0-9._-]/g, "_");
  return cleaned && cleaned !== "." && cleaned !== ".." ? cleaned : fallback;
}

export function safeStorageFileName(value: string, fallback = "file"): string {
  const base = String(value ?? "").trim().split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[^\w.\-一-鿿 ]+/g, "_")
    .replace(/^[.\s]+/, "")
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

export function storageKeyJoin(...parts: string[]): string {
  return parts
    .flatMap((part) => String(part).split("/"))
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/");
}

export function workspaceScopeKey(workspaceId: string): string {
  return `ws--${safeStorageId(workspaceId)}`;
}

export function projectScopeKey(workspaceId: string, projectId: string): string {
  return storageKeyJoin(workspaceScopeKey(workspaceId), `proj--${safeStorageId(projectId)}`);
}

export function projectCodexHomeKey(workspaceId: string, projectId: string): string {
  return storageKeyJoin(projectScopeKey(workspaceId, projectId), "codex-home");
}

export function projectInputsKey(workspaceId: string, projectId: string): string {
  return storageKeyJoin(projectScopeKey(workspaceId, projectId), "inputs");
}

export function projectDocsKey(workspaceId: string, projectId: string): string {
  return storageKeyJoin(projectInputsKey(workspaceId, projectId), "project-docs");
}

export function projectRepoKey(workspaceId: string, projectId: string): string {
  return storageKeyJoin(projectInputsKey(workspaceId, projectId), "repo");
}

export function projectMemoryKey(workspaceId: string, projectId: string): string {
  return storageKeyJoin(projectScopeKey(workspaceId, projectId), "memory");
}

export function projectRunsKey(workspaceId: string, projectId: string): string {
  return storageKeyJoin(projectScopeKey(workspaceId, projectId), "runs");
}

/** Project-less sessions still get a self-describing workspace-level scope. */
export function sessionScopeKey(
  workspaceId: string,
  projectId: string | null | undefined,
  sessionId: string,
): string {
  const session = `sess--${safeStorageId(sessionId)}`;
  if (projectId) {
    return storageKeyJoin(projectScopeKey(workspaceId, projectId), "sessions", session);
  }
  return storageKeyJoin(workspaceScopeKey(workspaceId), "sessions", session);
}

export function sessionTempDocsKey(
  workspaceId: string,
  projectId: string | null | undefined,
  sessionId: string,
): string {
  return storageKeyJoin(sessionScopeKey(workspaceId, projectId, sessionId), "temp-docs");
}

export function sessionWorkKey(
  workspaceId: string,
  projectId: string | null | undefined,
  sessionId: string,
): string {
  return storageKeyJoin(sessionScopeKey(workspaceId, projectId, sessionId), "work");
}

export function sessionOutputsKey(
  workspaceId: string,
  projectId: string | null | undefined,
  sessionId: string,
): string {
  return storageKeyJoin(sessionScopeKey(workspaceId, projectId, sessionId), "outputs");
}

export function projectDocumentKey(
  workspaceId: string,
  projectId: string,
  documentId: string,
  name: string,
): string {
  return storageKeyJoin(
    projectDocsKey(workspaceId, projectId),
    `projectdoc--${safeStorageId(documentId)}--${safeStorageFileName(name)}`,
  );
}

export function sessionTempDocumentKey(
  workspaceId: string,
  projectId: string | null | undefined,
  sessionId: string,
  attachmentId: string,
  name: string,
): string {
  return storageKeyJoin(
    sessionTempDocsKey(workspaceId, projectId, sessionId),
    `sessiontmp--${safeStorageId(attachmentId)}--${safeStorageFileName(name)}`,
  );
}

export function stagingUploadKey(uploadId: string, name: string): string {
  return storageKeyJoin(
    "_staging",
    "uploads",
    `uploadtmp--${safeStorageId(uploadId)}--${safeStorageFileName(name)}`,
  );
}

/** True for a relative storage key that cannot escape its root. */
export function isSafeStorageKey(value: string): boolean {
  const key = String(value ?? "").trim();
  if (!key || key.startsWith("/") || key.includes("\\") || key.includes("\0")) {
    return false;
  }
  return key.split("/").every((part) => part && part !== "." && part !== "..");
}

export function isSafeStorageId(value: string): boolean {
  return SAFE_ID.test(value);
}

/** Project-relative path shown to the agent for a stored document. */
export function projectRelativeFromKey(projectKey: string, storageKey: string): string {
  const prefix = `${projectKey.replace(/\/+$/, "")}/`;
  if (storageKey.startsWith(prefix)) return storageKey.slice(prefix.length);
  return storageKey;
}
