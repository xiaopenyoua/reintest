import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { env } from "./env.js";

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

export type CdpEventHandler = (params: Record<string, unknown>, sessionId?: string) => void;

/**
 * Minimal CDP transport contract used by browser.ts helpers. Both the native
 * CdpConnection and the browser-use bridge adapter implement it.
 */
export interface CdpLike {
  send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
  ): Promise<T>;
  on(method: string, handler: CdpEventHandler): () => void;
  waitFor(
    method: string,
    sessionId: string | undefined,
    timeoutMs: number,
  ): Promise<void>;
  close(): void;
}

/**
 * Minimal Chrome DevTools Protocol client. One WebSocket to the browser,
 * flattened sessions per page target. No Playwright automation is used at
 * runtime; Playwright only supplies the Chromium executable path.
 */
export class CdpConnection implements CdpLike {
  private readonly pending = new Map<number, PendingCall>();
  private readonly listeners = new Map<string, Set<CdpEventHandler>>();
  private nextId = 1;
  private closed = false;

  private constructor(private readonly socket: WebSocket) {}

  static connect(url: string): Promise<CdpConnection> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const connection = new CdpConnection(socket);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error(`CDP connect timed out: ${url}`));
      }, 15_000);
      timer.unref?.();
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(connection);
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error(`CDP connect failed: ${url}`));
      });
      socket.addEventListener("message", (event) => {
        connection.handleMessage(String(event.data));
      });
      socket.addEventListener("close", () => {
        connection.failAll(new Error("CDP connection closed"));
      });
    });
  }

  private handleMessage(raw: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const id = typeof message.id === "number" ? message.id : null;
    if (id !== null) {
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      if (message.error) {
        const error = message.error as { message?: string };
        pending.reject(new Error(error.message ?? "CDP command failed"));
      } else {
        pending.resolve(message.result ?? {});
      }
      return;
    }
    const method = typeof message.method === "string" ? message.method : "";
    if (!method) return;
    const params = (message.params ?? {}) as Record<string, unknown>;
    const sessionId = typeof message.sessionId === "string" ? message.sessionId : undefined;
    const handlers = this.listeners.get(method);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      try {
        handler(params, sessionId);
      } catch {
        // a handler must not break the protocol loop
      }
    }
  }

  private failAll(error: Error): void {
    this.closed = true;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> {
    if (this.closed) return Promise.reject(new Error("CDP connection closed"));
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    const promise = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, 60_000);
      timer.unref?.();
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
    this.socket.send(JSON.stringify(payload));
    return promise;
  }

  on(method: string, handler: CdpEventHandler): () => void {
    let handlers = this.listeners.get(method);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(method, handlers);
    }
    handlers.add(handler);
    return () => handlers?.delete(handler);
  }

  waitFor(
    method: string,
    sessionId: string | undefined,
    timeoutMs: number,
  ): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      };
      const unsubscribe = this.on(method, (_params, eventSession) => {
        if (sessionId && eventSession !== sessionId) return;
        done();
      });
      const timer = setTimeout(done, timeoutMs);
      timer.unref?.();
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.close();
    } catch {
      // ignore
    }
  }
}

interface BrowserProcess {
  child: ChildProcess;
  connection: CdpConnection;
  userDataDir: string;
}

let browserProcess: BrowserProcess | null = null;
let browserLaunching: Promise<BrowserProcess> | null = null;

function chromeExecutable(): string {
  if (env.chromePath) return env.chromePath;
  try {
    return chromium.executablePath();
  } catch {
    return process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "google-chrome";
  }
}

function launchBrowser(): Promise<BrowserProcess> {
  return new Promise((resolve, reject) => {
    void (async () => {
      const userDataDir = await mkdtemp(join(tmpdir(), "reintest-cdp-"));
      const child = spawn(
        chromeExecutable(),
        [
          "--headless=new",
          "--remote-debugging-port=0",
          `--user-data-dir=${userDataDir}`,
          "--no-first-run",
          "--no-default-browser-check",
          "--no-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
          "--disable-background-networking",
          "--disable-features=Translate,MediaRouter",
          "--ignore-certificate-errors",
          "--window-size=1440,900",
          "about:blank",
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      let settled = false;
      let buffer = "";
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill("SIGKILL");
        void rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
        reject(new Error("Chromium did not expose a DevTools endpoint within 20s"));
      }, 20_000);
      timer.unref?.();
      child.stderr?.on("data", (chunk: Buffer) => {
        if (settled) return;
        buffer += chunk.toString();
        const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
        if (!match) return;
        settled = true;
        clearTimeout(timer);
        const url = match[1]!;
        CdpConnection.connect(url).then(
          (connection) => {
            resolve({ child, connection, userDataDir });
          },
          (error) => {
            child.kill("SIGKILL");
            void rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
            reject(error);
          },
        );
      });
      child.on("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
        reject(error);
      });
      child.on("exit", (code) => {
        if (settled) {
          browserProcess = null;
          browserLaunching = null;
          return;
        }
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Chromium exited before DevTools was ready (code ${code})`));
      });
    })();
  });
}

export async function getBrowser(): Promise<BrowserProcess> {
  if (browserProcess) return browserProcess;
  if (!browserLaunching) {
    browserLaunching = launchBrowser().then((process) => {
      browserProcess = process;
      browserLaunching = null;
      return process;
    });
    browserLaunching.catch(() => {
      browserLaunching = null;
    });
  }
  return browserLaunching;
}

export async function closeSharedBrowser(): Promise<void> {
  const process = browserProcess;
  browserProcess = null;
  browserLaunching = null;
  if (!process) return;
  process.connection.close();
  process.child.kill("SIGTERM");
  await rm(process.userDataDir, { recursive: true, force: true }).catch(() => undefined);
}

export interface CdpTarget {
  contextId: string;
  targetId: string;
  sessionId: string;
}

export async function createTarget(connection: CdpConnection): Promise<CdpTarget> {
  const context = await connection.send<{ browserContextId: string }>(
    "Target.createBrowserContext",
    { disposeOnDetach: false },
  );
  const contextId = context.browserContextId;
  const target = await connection.send<{ targetId: string }>("Target.createTarget", {
    url: "about:blank",
    browserContextId: contextId,
  });
  const targetId = target.targetId;
  const attached = await connection.send<{ sessionId: string }>(
    "Target.attachToTarget",
    { targetId, flatten: true },
  );
  const sessionId = attached.sessionId;
  await connection.send("Page.enable", {}, sessionId);
  await connection.send("Runtime.enable", {}, sessionId);
  await connection.send("Network.enable", {}, sessionId);
  await connection.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  return { contextId, targetId, sessionId };
}

export async function disposeTarget(
  connection: CdpLike,
  target: CdpTarget,
): Promise<void> {
  await connection
    .send("Target.disposeBrowserContext", { browserContextId: target.contextId })
    .catch(() => undefined);
}

export async function navigate(
  connection: CdpLike,
  target: CdpTarget,
  url: string,
  timeoutMs = 45_000,
): Promise<void> {
  const loaded = connection.waitFor("Page.domContentEventFired", target.sessionId, timeoutMs);
  const result = await connection.send<{ errorText?: string }>(
    "Page.navigate",
    { url },
    target.sessionId,
  );
  if (result.errorText) throw new Error(result.errorText);
  await loaded;
}

export async function evaluate<T>(
  connection: CdpLike,
  target: CdpTarget,
  expression: string,
): Promise<T> {
  const result = await connection.send<{
    result?: { value?: unknown };
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  }>(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    target.sessionId,
  );
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text ??
        "Page evaluation failed",
    );
  }
  return result.result?.value as T;
}

export async function captureScreenshot(
  connection: CdpLike,
  target: CdpTarget,
  path: string,
  quality = 72,
): Promise<void> {
  const result = await connection.send<{ data: string }>(
    "Page.captureScreenshot",
    { format: "jpeg", quality, fromSurface: true, captureBeyondViewport: false },
    target.sessionId,
  );
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, Buffer.from(result.data, "base64"));
}
