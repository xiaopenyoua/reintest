import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { safeStorageId } from "@reintest/shared/storage-paths";

function lexicallyInside(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}${sep}`);
}

async function isInsideRoot(root: string, target: string): Promise<boolean> {
  if (!lexicallyInside(root, target)) return false;
  try {
    const [realRoot, realTarget] = await Promise.all([
      realpath(root),
      realpath(target),
    ]);
    return lexicallyInside(realRoot, realTarget);
  } catch {
    return true;
  }
}

/** Codex-native runtime files inside the shared `.codex` CODEX_HOME. */
function isCodexNativePath(rel: string): boolean {
  if (rel === "config.toml" || rel === "installation_id") return true;
  if (rel === "sessions" || rel.startsWith("sessions/")) return true;
  if (rel === "tmp" || rel.startsWith("tmp/")) return true;
  if (rel === "skills/.system" || rel.startsWith("skills/.system/")) return true;
  const first = rel.split("/")[0] ?? "";
  return (
    /^state([._-].*)?$/.test(first) ||
    /^thread_history/.test(first) ||
    /^logs_/.test(first) ||
    /^goals_/.test(first) ||
    /^memories_/.test(first) ||
    /^queue_/.test(first) ||
    first.endsWith(".lock") ||
    first.includes(".lock.")
  );
}

/** Reintest platform context paths inside the shared `.codex` root. */
function isAllowedPlatformPath(rel: string, sessionId?: string): boolean {
  if (rel === "" || rel === "AGENTS.md") return true;
  for (const dir of ["inputs", "memory", "skills", "agents"]) {
    if (rel === dir || rel.startsWith(`${dir}/`)) return true;
  }
  if (rel === "workspace/sessions" || rel.startsWith("workspace/sessions/")) {
    const parts = rel.split("/");
    if (parts.length <= 2) return false;
    const scope = parts[2] ?? "";
    if (!scope.startsWith("sess--")) return false;
    if (!sessionId) return false;
    return scope === `sess--${safeStorageId(sessionId)}`;
  }
  return false;
}

/**
 * Workspace file-tool path policy: paths must stay inside the project `.codex`
 * root and reference only Reintest platform context (inputs, memory, skills,
 * agents, current session); Codex native state, other sessions and everything
 * outside the workspace are denied.
 */
export async function isAllowedPath(
  workspaceDir: string | undefined,
  extraReadableRoots: string[],
  value: unknown,
  sessionId?: string,
): Promise<boolean> {
  if (!workspaceDir || typeof value !== "string" || !value.trim()) return true;
  const path = value.trim();
  if (path.startsWith("~")) return false;
  const workspaceRoot = resolve(workspaceDir);
  const target = isAbsolute(path) ? resolve(path) : resolve(workspaceRoot, path);
  if (await isInsideRoot(workspaceRoot, target)) {
    const rel = relative(workspaceRoot, target).split(sep).join("/");
    if (isCodexNativePath(rel)) return false;
    return isAllowedPlatformPath(rel, sessionId);
  }
  for (const root of extraReadableRoots) {
    if (await isInsideRoot(resolve(root), target)) return true;
  }
  return false;
}
