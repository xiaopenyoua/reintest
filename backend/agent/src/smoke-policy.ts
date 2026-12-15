import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPolicyExtension } from "./policy.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

type Handler = (event: {
  toolName: string;
  input?: Record<string, unknown>;
  content?: unknown;
  details?: unknown;
}) => Promise<{ block?: boolean } | undefined>;

const root = await mkdtemp(join(tmpdir(), "reintest-policy-"));
try {
  const factory = createPolicyExtension(
    ["read", "grep", "find", "ls", "bash", "workspace_sync"],
    root,
  );
  const handlers: Handler[] = [];
  const pi = {
    on(name: string, handler: Handler) {
      if (name === "tool_call") handlers.push(handler);
      return () => undefined;
    },
  };
  (factory as unknown as (p: typeof pi) => void)(pi);
  const toolCall = handlers[0];
  assert(toolCall, "policy extension did not register tool_call");

  const inside = await toolCall({ toolName: "read", input: { path: "repo/routes/web.php" } });
  assert(!inside?.block, "relative workspace path was blocked");

  const dot = await toolCall({ toolName: "ls", input: { path: "." } });
  assert(!dot?.block, "workspace root was blocked");

  for (const path of ["/etc/passwd", "../other-session", "~/secrets", "/tmp/x"]) {
    const blocked = await toolCall({ toolName: "read", input: { path } });
    assert(blocked?.block, `path escaped the workspace: ${path}`);
  }

  await symlink("/etc/hosts", join(root, "link-out"));
  const symlinkBlocked = await toolCall({ toolName: "read", input: { path: "link-out" } });
  assert(symlinkBlocked?.block, "symlink escaped the workspace");

  const unknown = await toolCall({ toolName: "gitea_read_file", input: {} });
  assert(unknown?.block, "removed tool was not blocked");

  console.log("[policy] ok: workspace path confinement and allowlist");
} finally {
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
