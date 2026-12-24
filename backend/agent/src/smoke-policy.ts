import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAllowedPath } from "./policy.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = await mkdtemp(join(tmpdir(), "reintest-policy-"));
try {
  assert(
    await isAllowedPath(root, [], "repo/routes/web.php"),
    "relative workspace path was blocked",
  );
  assert(await isAllowedPath(root, [], "."), "workspace root was blocked");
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
  await symlink("/etc/hosts", join(root, "link-out"));
  assert(
    !(await isAllowedPath(root, [], "link-out")),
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
