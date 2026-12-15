import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { agentSessions } from "@reintest/db";
import { db } from "./db.js";
import { env } from "./env.js";
import { ensureSessionWorkspace, sessionWorkspaceDir } from "./workspace.js";

interface SandboxEntry {
  name: string;
  lastUsed: number;
  timer: NodeJS.Timeout | null;
}

const sandboxes = new Map<string, SandboxEntry>();
const pending = new Map<string, Promise<SandboxEntry>>();

function containerNameFor(sessionId: string): string {
  const digest = createHash("sha1").update(sessionId || "anonymous").digest("hex").slice(0, 20);
  return `reintest-sbx-${digest}`;
}

function hostUser(): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
  const gid = typeof process.getgid === "function" ? process.getgid() : 1000;
  return `${uid}:${gid}`;
}

interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function spawnCollect(
  command: string,
  args: string[],
  options: {
    timeoutMs?: number;
    signal?: AbortSignal;
    onData?: (chunk: Buffer) => void;
  } = {},
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      if (error) reject(error);
    };
    const onAbort = () => {
      child.kill("SIGKILL");
      finish(new Error("Operation aborted"));
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = options.timeoutMs
      ? setTimeout(() => {
          child.kill("SIGKILL");
          finish(new Error(`Command timed out after ${options.timeoutMs}ms`));
        }, options.timeoutMs)
      : undefined;
    timer?.unref?.();
    child.stdout?.on("data", (chunk: Buffer) => {
      options.onData?.(chunk);
      stdout += chunk.toString();
      if (stdout.length > 400_000) stdout = stdout.slice(-400_000);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      options.onData?.(chunk);
      stderr += chunk.toString();
      if (stderr.length > 400_000) stderr = stderr.slice(-400_000);
    });
    child.on("error", (error) => finish(error));
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr });
    });
  });
}

const inspectFormat = "{{.State.Running}}";

async function containerRunning(name: string): Promise<boolean | null> {
  try {
    const result = await spawnCollect("docker", ["inspect", "-f", inspectFormat, name], {
      timeoutMs: 15_000,
    });
    if (result.code !== 0) return null;
    return result.stdout.trim() === "true";
  } catch {
    return null;
  }
}

function scheduleIdleCleanup(sessionId: string, entry: SandboxEntry): void {
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    void removeSandbox(sessionId).catch(() => undefined);
  }, env.sandboxIdleMs);
  entry.timer.unref?.();
}

async function startContainer(sessionId: string, name: string): Promise<void> {
  await ensureSessionWorkspace(sessionId);
  const workspace = sessionWorkspaceDir(sessionId);
  const args = [
    "run",
    "-d",
    "--name",
    name,
    "--label",
    "reintest.sandbox=1",
    "--label",
    `reintest.session=${sessionId}`,
    "--network",
    env.sandboxNetwork || "none",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,size=64m",
    "--memory",
    env.sandboxMemory,
    "--cpus",
    env.sandboxCpus,
    "--pids-limit",
    "256",
    "--user",
    hostUser(),
    "-e",
    "HOME=/tmp",
    "-e",
    "TERM=dumb",
    "-v",
    `${workspace}:/workspace:rw`,
    "-w",
    "/workspace",
    env.sandboxImage,
    "sleep",
    "infinity",
  ];
  const result = await spawnCollect("docker", args, { timeoutMs: 120_000 });
  if (result.code !== 0) {
    throw new Error(
      `无法启动会话沙箱（${env.sandboxImage}）：${(result.stderr || result.stdout).trim()}`,
    );
  }
}

async function ensureSandbox(sessionId: string): Promise<SandboxEntry> {
  const existing = sandboxes.get(sessionId);
  if (existing) {
    existing.lastUsed = Date.now();
    return existing;
  }
  const inFlight = pending.get(sessionId);
  if (inFlight) return inFlight;

  const task = (async () => {
    if (!env.sandboxEnabled) {
      throw new Error(
        "会话沙箱已禁用（SANDBOX_ENABLED=false）。bash 只能在沙箱内执行，请启动 Docker 或显式设置 SANDBOX_ALLOW_HOST=true 进行本地调试。",
      );
    }
    const name = containerNameFor(sessionId);
    const running = await containerRunning(name);
    if (running === null) {
      await startContainer(sessionId, name);
    } else if (!running) {
      const started = await spawnCollect("docker", ["start", name], { timeoutMs: 30_000 });
      if (started.code !== 0) {
        throw new Error(`无法启动会话沙箱：${(started.stderr || started.stdout).trim()}`);
      }
    }
    const entry: SandboxEntry = { name, lastUsed: Date.now(), timer: null };
    sandboxes.set(sessionId, entry);
    scheduleIdleCleanup(sessionId, entry);
    return entry;
  })();

  pending.set(sessionId, task);
  try {
    return await task;
  } finally {
    pending.delete(sessionId);
  }
}

function quoteForShell(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Pi bash tool backend: commands run inside the session's own container with
 * only this session's workspace mounted. No host shell, no host environment,
 * no other session's files.
 */
export class SandboxBashOperations implements BashOperations {
  constructor(private readonly sessionId: string) {}

  async exec(
    command: string,
    _cwd: string,
    options: {
      onData: (data: Buffer) => void;
      signal?: AbortSignal;
      timeout?: number;
      env?: NodeJS.ProcessEnv;
    },
  ): Promise<{ exitCode: number | null }> {
    if (process.env.SANDBOX_ALLOW_HOST === "true" && !env.sandboxEnabled) {
      return this.execOnHost(command, options);
    }
    const entry = await ensureSandbox(this.sessionId);
    entry.lastUsed = Date.now();
    scheduleIdleCleanup(this.sessionId, entry);

    const timeoutMs = options.timeout && options.timeout > 0 ? options.timeout : 300_000;
    const timeoutSeconds = Math.max(1, Math.ceil(timeoutMs / 1000));
    const args = [
      "exec",
      "-w",
      "/workspace",
      "-e",
      "HOME=/tmp",
      "-e",
      "TERM=dumb",
      entry.name,
      "bash",
      "-lc",
      `timeout ${timeoutSeconds}s bash -lc ${quoteForShell(command)}`,
    ];
    const result = await spawnCollect("docker", args, {
      timeoutMs: timeoutMs + 5_000,
      signal: options.signal,
      onData: options.onData,
    });
    return { exitCode: result.code };
  }

  private async execOnHost(
    command: string,
    options: {
      onData: (data: Buffer) => void;
      signal?: AbortSignal;
      timeout?: number;
      env?: NodeJS.ProcessEnv;
    },
  ): Promise<{ exitCode: number | null }> {
    const result = await spawnCollect("bash", ["-lc", command], {
      timeoutMs: options.timeout,
      signal: options.signal,
      onData: options.onData,
    });
    return { exitCode: result.code };
  }
}

export async function removeSandbox(sessionId: string): Promise<void> {
  const entry = sandboxes.get(sessionId);
  if (entry?.timer) clearTimeout(entry.timer);
  sandboxes.delete(sessionId);
  const name = entry?.name ?? containerNameFor(sessionId);
  await spawnCollect("docker", ["rm", "-f", name], { timeoutMs: 30_000 }).catch(
    () => undefined,
  );
}

/** Diagnostics for smoke tests and the admin surface. */
export async function sandboxStatus(sessionId: string): Promise<{
  name: string;
  running: boolean | null;
  image: string;
}> {
  const name = containerNameFor(sessionId);
  return {
    name,
    running: await containerRunning(name),
    image: env.sandboxImage,
  };
}

/** Remove every sandbox this process started. Workspace files stay on disk. */
export async function shutdownSandboxes(): Promise<void> {
  for (const sessionId of [...sandboxes.keys()]) {
    await removeSandbox(sessionId).catch(() => undefined);
  }
}

/**
 * Remove sandbox containers whose session row no longer exists. A crashed
 * replica can leave containers behind; idle cleanup never runs for them.
 */
export async function cleanupOrphanSandboxes(): Promise<number> {
  if (!env.sandboxEnabled) return 0;
  const listed = await spawnCollect(
    "docker",
    [
      "ps",
      "-a",
      "--filter",
      "label=reintest.sandbox=1",
      "--format",
      '{{.Names}}\t{{.Label "reintest.session"}}',
    ],
    { timeoutMs: 30_000 },
  ).catch(() => null);
  if (!listed || listed.code !== 0) return 0;
  let removed = 0;
  for (const line of listed.stdout.split("\n")) {
    const [name, sessionId] = line.split("\t");
    if (!name || !sessionId || !/^[0-9a-f-]{36}$/i.test(sessionId)) continue;
    const [row] = await db
      .select({ id: agentSessions.id })
      .from(agentSessions)
      .where(eq(agentSessions.id, sessionId))
      .limit(1)
      .catch(() => [{ id: "unknown" }]);
    if (row) continue;
    const removedResult = await spawnCollect("docker", ["rm", "-f", name], {
      timeoutMs: 30_000,
    }).catch(() => null);
    if (removedResult?.code === 0) removed += 1;
  }
  return removed;
}
