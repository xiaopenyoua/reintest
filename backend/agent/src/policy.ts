import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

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

/**
 * Workspace file-tool path policy: paths must stay inside the session
 * workspace or an explicitly readable skill directory.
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
    // Codex runtime state is never agent-readable context.
    if (rel === "codex-home" || rel.startsWith("codex-home/")) return false;
    // Sessions are isolated: only the current session directory is readable.
    if (rel === "sessions" || (rel.startsWith("sessions/") && !rel.includes(".."))) {
      const parts = rel.split("/");
      if (rel === "sessions") return false;
      const scope = parts[1] ?? "";
      if (scope.startsWith("sess--")) {
        if (!sessionId || scope !== `sess--${sessionId}`) return false;
      }
      if (scope !== "sess--" + (sessionId ?? "")) {
        return false;
      }
      return true;
    }
    return true;
  }
  for (const root of extraReadableRoots) {
    if (await isInsideRoot(resolve(root), target)) return true;
  }
  return false;
}
