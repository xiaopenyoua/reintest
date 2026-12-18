import { realpath } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { redactSecrets } from "./agents/event-utils.js";

const PATH_TOOLS = new Set(["read", "grep", "find", "ls"]);

function lexicallyInside(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}${sep}`);
}

async function isInsideRoot(root: string, target: string): Promise<boolean> {
  if (!lexicallyInside(root, target)) return false;
  // Resolve real paths so a symlink inside the root cannot escape it.
  try {
    const [realRoot, realTarget] = await Promise.all([
      realpath(root),
      realpath(target),
    ]);
    return lexicallyInside(realRoot, realTarget);
  } catch {
    // The target does not exist yet; the lexical check above is the boundary.
    return true;
  }
}

async function isAllowedPath(
  workspaceDir: string | undefined,
  extraReadableRoots: string[],
  value: unknown,
): Promise<boolean> {
  if (!workspaceDir || typeof value !== "string" || !value.trim()) return true;
  const path = value.trim();
  if (path.startsWith("~")) return false;
  const workspaceRoot = resolve(workspaceDir);
  const target = isAbsolute(path) ? resolve(path) : resolve(workspaceRoot, path);
  if (await isInsideRoot(workspaceRoot, target)) return true;
  for (const root of extraReadableRoots) {
    if (await isInsideRoot(resolve(root), target)) return true;
  }
  return false;
}

/**
 * Build a policy extension for the tools an agent definition enables.
 *
 * Two boundaries:
 * - the allowlist is defence in depth: custom tools are already filtered;
 * - workspace file tools may only resolve paths inside the session workspace,
 *   even though Pi's path helper accepts absolute and ~-prefixed paths.
 *
 * bash is not path-checked here: it runs inside the per-session container, which
 * mounts only the workspace.
 */
export function createPolicyExtension(
  allowedToolNames: Iterable<string>,
  workspaceDir?: string,
  extraReadableRoots: string[] = [],
  toolCallGate?: (
    toolName: string,
    input: unknown,
  ) => { block: true; reason: string; terminate?: boolean } | undefined,
): ExtensionFactory {
  const allowed = new Set(allowedToolNames);
  return (pi) => {
    pi.on("tool_call", async (event) => {
      if (!allowed.has(event.toolName)) {
        return {
          block: true,
          reason: `Tool ${event.toolName} is not enabled for this agent`,
          terminate: true,
        };
      }
      if (toolCallGate) {
        const gated = toolCallGate(event.toolName, event.input);
        if (gated) {
          return {
            block: true,
            reason: gated.reason,
            terminate: gated.terminate ?? false,
          };
        }
      }
      if (PATH_TOOLS.has(event.toolName)) {
        const input = event.input as Record<string, unknown> | undefined;
        if (input && !(await isAllowedPath(workspaceDir, extraReadableRoots, input.path))) {
          return {
            block: true,
            reason: `Path ${String(input.path)} is outside the session workspace and readable skill directories`,
            terminate: false,
          };
        }
      }
      return;
    });

    pi.on("tool_result", async (event) => ({
      content: event.content.map((part) =>
        part.type === "text"
          ? {
              ...part,
              text: redactSecrets(part.text),
            }
          : part,
      ),
      details: event.details,
    }));
  };
}
