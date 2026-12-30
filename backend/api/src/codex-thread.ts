import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import readline from "node:readline";
import { apiProjectCodexHome } from "./storage.js";

function resolveCodexBinary(): string | null {
  const candidates = [
    process.env.REINTEST_CODEX_BIN,
    process.env.CODEX_BIN,
    join(homedir(), ".codex/plugins/.plugin-appserver/codex-cli/bin/codex"),
    "codex",
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (candidate === "codex" || existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Best-effort native deletion of one Codex thread from the project CODEX_HOME
 * (`thread/delete`), so session deletion does not leave an orphan thread row.
 */
export async function deleteCodexThread(input: {
  workspaceId: string;
  projectId: string | null;
  threadId: string | null | undefined;
  timeoutMs?: number;
}): Promise<boolean> {
  if (!input.projectId || !input.threadId) return false;
  const binary = resolveCodexBinary();
  if (!binary) return false;
  const codexHome = apiProjectCodexHome(input.workspaceId, input.projectId);
  if (!existsSync(codexHome)) return false;
  const timeoutMs = input.timeoutMs ?? 5_000;
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let nextId = 1;
    const pending = new Map<number, (message: Record<string, unknown>) => void>();
    const child = spawn(binary, ["app-server", "--listen", "stdio://"], {
      env: {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        HOME: process.env.HOME ?? "",
        USER: process.env.USER ?? "",
        LANG: process.env.LANG ?? "en_US.UTF-8",
        CODEX_HOME: codexHome,
        NO_COLOR: "1",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        reader.close();
      } catch {
        // ignore
      }
      try {
        child.stdin.end();
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 500).unref?.();
      } catch {
        // ignore
      }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    timer.unref?.();
    const reader = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    reader.on("line", (line) => {
      try {
        const message = JSON.parse(line) as Record<string, unknown>;
        const id = typeof message.id === "number" ? message.id : null;
        if (id !== null && pending.has(id)) {
          const callback = pending.get(id)!;
          pending.delete(id);
          callback(message);
        }
      } catch {
        // ignore non-JSON noise
      }
    });
    child.on("error", () => finish(false));
    child.on("exit", () => finish(false));
    const request = (
      method: string,
      params: Record<string, unknown>,
    ): Promise<Record<string, unknown>> =>
      new Promise((resolveRequest) => {
        const id = nextId++;
        pending.set(id, resolveRequest);
        child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
      });
    void (async () => {
      try {
        await request("initialize", {
          clientInfo: { name: "reintest_cleanup", title: "Reintest Cleanup", version: "1.0.0" },
          capabilities: { experimentalApi: true },
        });
        child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
        const result = await request("thread/delete", { threadId: input.threadId });
        finish(!("error" in result));
      } catch {
        finish(false);
      }
    })();
  });
}
