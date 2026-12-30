import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAllowedPath } from "./policy.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = await mkdtemp(join(tmpdir(), "reintest-policy-"));
try {
  assert(
    await isAllowedPath(root, [], "inputs/repo/routes/web.php"),
    "relative workspace path was blocked",
  );
  assert(await isAllowedPath(root, [], "."), "workspace root was blocked");
  assert(
    await isAllowedPath(root, [], "memory/x.md", "sess-a"),
    "project memory was blocked",
  );
  assert(
    await isAllowedPath(root, [], "skills/web-app-exploration/SKILL.md", "sess-a"),
    "project skill was blocked",
  );
  assert(
    await isAllowedPath(root, [], "agents/orchestrator.md", "sess-a"),
    "agent definition was blocked",
  );
  assert(
    await isAllowedPath(
      root,
      [],
      "workspace/sessions/sess--sess-a/work/.reintest/state.json",
      "sess-a",
    ),
    "current session work was blocked",
  );
  assert(
    !(await isAllowedPath(
      root,
      [],
      "workspace/sessions/sess--sess-b/work/.reintest/state.json",
      "sess-a",
    )),
    "other session was allowed",
  );
  for (const denied of [
    "config.toml",
    "sessions/thread.jsonl",
    "state_5.sqlite",
    "thread_history_1.sqlite",
    "logs_1.sqlite",
    "goals_1.sqlite",
    "memories_1.sqlite",
    "queue_1.sqlite",
    "tmp/scratch.txt",
    "skills/.system/builtin/SKILL.md",
    "installation_id",
    "workspace/sessions",
    "runs/out.txt",
  ]) {
    assert(
      !(await isAllowedPath(root, [], denied, "sess-a")),
      `codex/native path was allowed: ${denied}`,
    );
  }
  assert(
    !(await isAllowedPath(root, [], "/etc/passwd")),
    "absolute path outside workspace was allowed",
  );
  for (const path of ["../other-session", "~/secrets", "/tmp/x"]) {
    assert(
      !(await isAllowedPath(root, [], path)),
      `path escaped the workspace: ${path}`,
    );
  }
  await mkdir(join(root, "inputs"), { recursive: true });
  await symlink("/etc/hosts", join(root, "inputs", "link-out"));
  assert(
    !(await isAllowedPath(root, [], "inputs/link-out")),
    "symlink escaped the workspace",
  );
  assert(
    await isAllowedPath(root, ["/etc"], "/etc/hosts"),
    "explicit readable root was blocked",
  );
  console.log("[policy] ok: workspace path confinement");
} finally {
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}
