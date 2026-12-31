import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createInterface, type Interface } from "node:readline";
import type { CdpEventHandler, CdpLike } from "./cdp.js";

const BRIDGE_SCRIPT = fileURLToPath(
  new URL("../scripts/browser_use_bridge.py", import.meta.url),
);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * One browser-use Python bridge process: a single Chromium plus its harness
 * daemon and REPL worker. Every browserKey of a session shares this process
 * and owns one tab in it (see BrowserUseConnection).
 */
class BridgeProcess {
  readonly child: ChildProcessWithoutNullStreams;
  private readonly lineReader: Interface;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly waiters = new Map<string, Set<() => void>>();
  private readonly readyPromise: Promise<void>;
  private resolveReady: (() => void) | null = null;
  private rejectReady: ((error: Error) => void) | null = null;
  private nextId = 1;
  closed = false;
  private stderrBuffer = "";
  readonly channels = new Set<BrowserUseConnection>();
  readonly group: string;

  private constructor(child: ChildProcessWithoutNullStreams, group: string) {
    this.child = child;
    this.group = group;
    this.lineReader = createInterface({
      input: child.stdout,
      crlfDelay: Infinity,
    });
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    const timer = setTimeout(() => {
      this.rejectReady?.(
        new Error(
          `browser-use bridge did not become ready in 45s${this.stderrBuffer ? `: ${this.stderrBuffer.slice(-800)}` : ""}`,
        ),
      );
    }, 45_000);
    timer.unref?.();
    void this.readyPromise.then(
      () => clearTimeout(timer),
      () => clearTimeout(timer),
    );
    this.lineReader.on("line", (line) => this.handleLine(line));
    child.stderr.on("data", (chunk: Buffer) => {
      this.stderrBuffer += chunk.toString("utf8");
      if (this.stderrBuffer.length > 8000) {
        this.stderrBuffer = this.stderrBuffer.slice(-8000);
      }
    });
    child.on("exit", (code) => {
      this.closed = true;
      const error = new Error(
        `browser-use bridge exited (code=${code})${this.stderrBuffer ? `: ${this.stderrBuffer.slice(-800)}` : ""}`,
      );
      this.rejectReady?.(error);
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.pending.clear();
      this.resolveWaiters("*");
    });
    child.on("error", (error) => {
      this.closed = true;
      const normalized = new Error(`browser-use bridge failed: ${error.message}`);
      this.rejectReady?.(normalized);
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(normalized);
      }
      this.pending.clear();
      this.resolveWaiters("*");
    });
  }

  static async spawn(group: string): Promise<BridgeProcess> {
    const python =
      process.env.REINTEST_BROWSER_USE_PYTHON ||
      process.env.PYTHON_BIN ||
      (existsSync("/usr/bin/python3") ? "python3" : "python3");
    const script = process.env.REINTEST_BU_BRIDGE || BRIDGE_SCRIPT;
    if (!existsSync(script)) {
      throw new Error(`browser-use bridge script not found: ${script}`);
    }
    const workdir =
      process.env.REINTEST_BU_WORKDIR ||
      `${process.env.TMPDIR || "/tmp"}/reintest-bu-${process.pid}-${Date.now()}-${group}`;
    const child = spawn(python, [script], {
      env: {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        HOME: process.env.HOME ?? "",
        USER: process.env.USER ?? "",
        LANG: process.env.LANG ?? "en_US.UTF-8",
        TMPDIR: process.env.TMPDIR ?? "/tmp",
        PYTHONIOENCODING: "utf-8",
        ANONYMIZED_TELEMETRY: "false",
        REINTEST_BU_WORKDIR: workdir,
        REINTEST_BU_CHROME_ARGS:
          process.env.REINTEST_BU_CHROME_ARGS ??
          "--renderer-process-limit=1 --process-per-site",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const bridge = new BridgeProcess(child, group);
    await bridge.readyPromise;
    return bridge;
  }

  private handleLine(line: string) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    if (message.ready === true) {
      this.resolveReady?.();
      this.resolveReady = null;
      this.rejectReady = null;
      return;
    }
    const id = typeof message.id === "number" ? message.id : Number(message.id);
    if (!Number.isFinite(id)) return;
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    if (message.ok === true) {
      pending.resolve(message.result ?? {});
    } else {
      pending.reject(
        new Error(
          typeof message.error === "string"
            ? message.error
            : JSON.stringify(message.error ?? "browser-use bridge error"),
        ),
      );
    }
  }

  request<T = Record<string, unknown>>(
    cmd: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 60_000,
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error("browser-use bridge is closed"));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error(`browser-use ${cmd} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      this.child.stdin.write(
        `${JSON.stringify({ id, cmd, timeoutMs, ...payload })}\n`,
      );
    });
  }

  resolveWaiters(method: string) {
    for (const [key, set] of this.waiters.entries()) {
      if (method !== "*" && key !== method) continue;
      for (const resolve of [...set]) resolve();
      this.waiters.delete(key);
    }
  }

  waitFor(method: string, timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        const set = this.waiters.get(method);
        set?.delete(done);
        if (set && set.size === 0) this.waiters.delete(method);
        resolve();
      };
      let set = this.waiters.get(method);
      if (!set) {
        set = new Set();
        this.waiters.set(method, set);
      }
      set.add(done);
      const timer = setTimeout(done, timeoutMs);
      timer.unref?.();
      if (this.closed) done();
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.child.stdin.write(`${JSON.stringify({ id: this.nextId++, cmd: "close" })}\n`);
    } catch {
      // ignore
    }
    try {
      this.lineReader.close();
    } catch {
      // ignore
    }
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("browser-use bridge closed"));
    }
    this.pending.clear();
    this.resolveWaiters("*");
    const timer = setTimeout(() => {
      try {
        this.child.kill("SIGTERM");
      } catch {
        // ignore
      }
    }, 600);
    timer.unref?.();
    this.child.once("exit", () => clearTimeout(timer));
  }
}

const bridges = new Map<string, BridgeProcess>();
const pendingBridges = new Map<string, Promise<BridgeProcess>>();

/** Channels currently attached to a shared bridge group (0 when none). */
export function browserUseGroupSize(group: string): number {
  return bridges.get(group)?.channels.size ?? 0;
}

/**
 * CdpLike adapter backed by a persistent browser-use 1.0 Python bridge.
 * browser.ts keeps its DOM snapshot/action semantics while browser-use owns
 * the real Chromium lifecycle and low-level input/CDP helpers.
 *
 * Connections that share a `group` (one chat session) share one bridge
 * process and Chromium; each connection drives its own tab, selected by
 * `key` on every bridge command.
 */
export class BrowserUseConnection implements CdpLike {
  readonly key: string;
  private readonly bridge: BridgeProcess;
  private closed = false;

  private constructor(bridge: BridgeProcess, key: string) {
    this.bridge = bridge;
    this.key = key;
    bridge.channels.add(this);
  }

  static async connect(group = "default", key = "default"): Promise<BrowserUseConnection> {
    let bridge = bridges.get(group);
    if (!bridge || bridge.closed) {
      let pending = pendingBridges.get(group);
      if (!pending) {
        pending = BridgeProcess.spawn(group)
          .then((spawned) => {
            bridges.set(group, spawned);
            return spawned;
          })
          .finally(() => {
            if (pendingBridges.get(group) === pending) pendingBridges.delete(group);
          });
        pendingBridges.set(group, pending);
      }
      bridge = await pending;
    }
    return new BrowserUseConnection(bridge, key);
  }

  private request<T = Record<string, unknown>>(
    cmd: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 60_000,
  ): Promise<T> {
    return this.bridge.request<T>(cmd, { bkey: this.key, ...payload }, timeoutMs);
  }

  private async evaluate(expression: string): Promise<unknown> {
    const result = await this.request<{ value?: unknown }>(
      "evaluate",
      { expr: expression },
      60_000,
    );
    return result.value;
  }

  private async waitForPageReady(timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    await sleep(250);
    while (Date.now() < deadline) {
      try {
        const ready = (await this.evaluate(
          "({ state: document.readyState, body: Boolean(document.body && document.body.children.length > 0) })",
        )) as { state?: unknown; body?: unknown };
        const state = ready?.state;
        if ((state === "interactive" || state === "complete") && ready?.body) {
          await sleep(350);
          return;
        }
      } catch {
        // Navigation may still swap execution contexts; keep polling.
      }
      await sleep(200);
    }
    throw new Error("Page.navigate timed out waiting for page readiness");
  }

  private async screenshot(quality = 72): Promise<string> {
    const result = await this.request<{ value?: { data?: string } }>(
      "screenshot",
      { quality },
      30_000,
    );
    return typeof result.value?.data === "string" ? result.value.data : "";
  }

  async send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    _sessionId?: string,
  ): Promise<T> {
    if (this.closed) {
      throw new Error("browser-use bridge is closed");
    }
    if (method === "Runtime.evaluate") {
      const expression = String(params.expression ?? "");
      const value = await this.evaluate(expression);
      return {
        result: value === undefined ? {} : { value },
      } as T;
    }
    if (method === "Page.captureScreenshot") {
      const data = await this.screenshot(
        typeof params.quality === "number" ? params.quality : 72,
      );
      return { data } as T;
    }
    if (method === "Page.navigate") {
      const url = String(params.url ?? "about:blank");
      const started = await this.request<{ value?: Record<string, unknown> }>(
        "cdp",
        { method: "Page.navigate", params: { url } },
        60_000,
      );
      const result = started.value ?? {};
      const errorText =
        typeof result.errorText === "string" ? result.errorText : "";
      if (errorText) {
        this.bridge.resolveWaiters("Page.domContentEventFired");
        return { errorText } as T;
      }
      await this.waitForPageReady(30_000);
      this.bridge.resolveWaiters("Page.domContentEventFired");
      return result as T;
    }
    if (method === "Page.reload") {
      await this.request(
        "cdp",
        { method: "Page.reload", params: {} },
        60_000,
      );
      await this.waitForPageReady(30_000);
      this.bridge.resolveWaiters("Page.domContentEventFired");
      return {} as T;
    }
    if (
      method === "Page.startScreencast" ||
      method === "Page.stopScreencast" ||
      method === "Page.screencastFrameAck" ||
      method.startsWith("Target.") ||
      method === "Page.enable" ||
      method === "Page.setLifecycleEventsEnabled" ||
      method === "Runtime.enable" ||
      method === "Network.enable"
    ) {
      return {} as T;
    }
    const result = await this.request<{ value?: unknown }>(
      "cdp",
      { method, params },
      60_000,
    );
    return (result.value ?? {}) as T;
  }

  on(_method: string, _handler: CdpEventHandler): () => void {
    // The browser-use bridge does not emit CDP events; live frames are polled
    // through Page.captureScreenshot in browser.ts.
    return () => undefined;
  }

  waitFor(
    method: string,
    _sessionId: string | undefined,
    timeoutMs: number,
  ): Promise<void> {
    return this.bridge.waitFor(method, timeoutMs);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const bridge = this.bridge;
    bridge.channels.delete(this);
    if (bridge.channels.size === 0) {
      if (bridges.get(bridge.group) === bridge) bridges.delete(bridge.group);
      bridge.close();
      return;
    }
    // Other browserKeys of the same session still use the shared Chromium:
    // only this key's tab goes away.
    void bridge
      .request("close_tab", { bkey: this.key }, 5_000)
      .catch(() => undefined);
  }
}

export async function connectBrowserUse(
  group = "default",
  key = "default",
): Promise<BrowserUseConnection> {
  return BrowserUseConnection.connect(group, key);
}
