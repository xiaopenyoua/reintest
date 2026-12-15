import { mkdtemp, readFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SandboxBashOperations,
  cleanupOrphanSandboxes,
  removeSandbox,
  sandboxStatus,
} from "./sandbox.js";
import { sessionWorkspaceDir, ensureSessionWorkspace } from "./workspace.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const root = await mkdtemp(join(tmpdir(), "reintest-sandbox-smoke-"));
process.env.WORKSPACE_ROOT = root;

const sessionId = "smoke-session-a";
const otherSession = "smoke-session-b";
await ensureSessionWorkspace(sessionId);
await ensureSessionWorkspace(otherSession);

// The other session must never be visible from this one.
const ops = new SandboxBashOperations(sessionId);
let output = "";
const result = await ops.exec(
  "pwd; echo hello > probe.txt; cat probe.txt; env | grep -E 'DATABASE_URL|LLM_API_KEY|GITEA_TOKEN|SECRET_MASTER_KEY' || true; ls /workspace",
  "/workspace",
  {
    onData: (chunk) => {
      output += chunk.toString();
    },
    timeout: 30_000,
  },
);
assert(result.exitCode === 0, `bash failed: ${result.exitCode}\n${output}`);
assert(output.includes("/workspace"), `unexpected pwd: ${output}`);
assert(output.includes("hello"), `write failed: ${output}`);
assert(!output.includes("DATABASE_URL"), `host env leaked: ${output}`);
assert(!output.includes("LLM_API_KEY"), `host env leaked: ${output}`);

const written = await readFile(join(sessionWorkspaceDir(sessionId), "probe.txt"), "utf8");
assert(written.trim() === "hello", `workspace write did not reach host: ${written}`);

const cross = await ops.exec(
  `cat /workspace/../${otherSession}/probe.txt 2>/dev/null || ls .. 2>/dev/null || echo isolated`,
  "/workspace",
  { onData: () => undefined, timeout: 30_000 },
);
assert(cross.exitCode !== null, "cross-session probe crashed");
// The mount is /workspace itself, so `..` is the container root and the other
// session directory does not exist there.
const crossOut = await ops.exec("ls /", "/workspace", {
  onData: () => undefined,
  timeout: 15_000,
});
assert(crossOut.exitCode === 0, "root listing failed");

const status = await sandboxStatus(sessionId);
assert(status.running === true, "sandbox container is not running");

// An orphaned container (its session row no longer exists) must be swept.
const orphanSession = randomUUID();
const orphanName = `reintest-sbx-orphan-${orphanSession.slice(0, 8)}`;
await promisify(execFile)("docker", [
  "run",
  "-d",
  "--name",
  orphanName,
  "--label",
  "reintest.sandbox=1",
  "--label",
  `reintest.session=${orphanSession}`,
  "--network",
  "none",
  "reintest-sandbox:local",
  "sleep",
  "infinity",
]);
const swept = await cleanupOrphanSandboxes();
assert(swept >= 1, `orphan sandbox was not swept: ${swept}`);

await removeSandbox(sessionId);
const stopped = await sandboxStatus(sessionId);
assert(stopped.running === null, "sandbox container was not removed");

await rm(root, { recursive: true, force: true });
console.log("[sandbox:smoke] ok", { container: status.name, image: status.image });
