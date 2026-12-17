import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { agentSessions, environments, secrets } from "@reintest/db";
import { appendAgentEvent } from "./pending.js";
import { db } from "./db.js";
import { decryptSecret } from "./crypto.js";
import { env } from "./env.js";
import {
  captureScreenshot,
  closeSharedBrowser,
  createTarget,
  disposeTarget,
  evaluate,
  getBrowser,
  navigate,
  type CdpConnection,
  type CdpTarget,
} from "./cdp.js";

const SCREENSHOT_ROOT = fileURLToPath(new URL("../data/exploration", import.meta.url));
const IDLE_MS = env.browserIdleMs;

export interface PageElement {
  ref: number;
  tag: string;
  text: string;
  id: string | null;
  name: string | null;
  type: string | null;
  role: string | null;
  href: string | null;
  checked: boolean | null;
}

export interface PageSnapshot {
  url: string;
  title: string;
  h1: string[];
  headings: string[];
  links: Array<{ text: string; href: string }>;
  languageLinks: Array<{ text: string; href: string }>;
  buttons: string[];
  elements: PageElement[];
  textPreview: string;
}

interface BrowserSession {
  sessionId: string;
  key: string;
  connection: CdpConnection;
  target: CdpTarget;
  counter: number;
  timer: NodeJS.Timeout;
  authenticated: boolean;
}

const sessions = new Map<string, BrowserSession>();

const SNAPSHOT_SCRIPT = `(() => {
  const clean = (value) => (value || "").replace(/\\s+/g, " ").trim();
  document.querySelectorAll("[data-brp-ref]").forEach((el) => el.removeAttribute("data-brp-ref"));
  const interactive = Array.from(document.querySelectorAll(
    "a, button, input, select, textarea, label, [role='button'], [role='link'], [role='checkbox'], [role='tab']"
  )).filter((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }).slice(0, 160);
  interactive.forEach((el, index) => el.setAttribute("data-brp-ref", String(index)));
  const elements = interactive.map((el, index) => ({
    ref: index,
    tag: el.tagName.toLowerCase(),
    text: clean(el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").slice(0, 120),
    id: el.id || null,
    name: el.getAttribute("name"),
    type: el.getAttribute("type"),
    role: el.getAttribute("role"),
    href: el.getAttribute("href"),
    checked: typeof el.checked === "boolean" ? el.checked : null,
  }));
  const links = Array.from(document.querySelectorAll("a"))
    .slice(0, 120)
    .map((anchor) => ({
      text: clean(anchor.innerText).slice(0, 120),
      href: anchor.href,
    }))
    .filter((link) => link.href && !link.href.startsWith("javascript:"));
  const buttons = Array.from(document.querySelectorAll("button, [role='button'], input[type='button'], input[type='submit']"))
    .slice(0, 80)
    .map((element) => clean(element.innerText || element.value).slice(0, 80))
    .filter(Boolean);
  const headings = Array.from(document.querySelectorAll("h1, h2, h3"))
    .slice(0, 50)
    .map((element) => clean(element.textContent))
    .filter(Boolean);
  const h1 = Array.from(document.querySelectorAll("h1"))
    .slice(0, 10)
    .map((element) => clean(element.textContent))
    .filter(Boolean);
  const languageLinks = links.filter((link) => {
    let path = "";
    try {
      path = new URL(link.href).pathname.toLowerCase();
    } catch (error) {
      path = "";
    }
    return (
      /^(en|english|中文|中|zh|cn|日本語|language|语言)$/i.test(link.text) ||
      /\\/(en|zh|cn)(\\/|$)/i.test(path)
    );
  });
  return {
    url: location.href,
    title: document.title,
    h1,
    headings,
    links,
    languageLinks: languageLinks.slice(0, 20),
    buttons,
    elements,
    textPreview: clean(document.body && document.body.innerText).slice(0, 12000),
  };
})()`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

function scheduleIdleClose(sessionId: string, key = sessionId): void {
  const current = sessions.get(key);
  if (!current) return;
  clearTimeout(current.timer);
  current.timer = setTimeout(() => void closeBrowser(sessionId, key), IDLE_MS);
  current.timer.unref();
}

async function emitStep(
  sessionId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await appendAgentEvent(sessionId, "browser_step", payload);
}

function fillExpression(selector: string, value: string): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(el, ${JSON.stringify(value)});
    else el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`;
}

async function authenticateContext(
  sessionId: string,
  connection: CdpConnection,
  target: CdpTarget,
): Promise<boolean> {
  const [session] = await db
    .select({ projectId: agentSessions.projectId, environmentId: agentSessions.environmentId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  if (!session?.projectId) return false;
  const environmentRows = await db
    .select()
    .from(environments)
    .where(eq(environments.projectId, session.projectId));
  const environment = session.environmentId
    ? environmentRows.find((row) => row.id === session.environmentId)
    : environmentRows[0];
  if (!environment || environment.authType === "none") return false;
  const secretRows = await db
    .select()
    .from(secrets)
    .where(
      and(
        eq(secrets.environmentId, environment.id),
        inArray(secrets.kind, ["username", "password"]),
      ),
    );
  const usernameRow = secretRows.find((row) => row.kind === "username");
  const passwordRow = secretRows.find((row) => row.kind === "password");
  if (!usernameRow || !passwordRow) return false;
  let username: string;
  let password: string;
  try {
    username = decryptSecret(usernameRow.ciphertext, usernameRow.iv);
    password = decryptSecret(passwordRow.ciphertext, passwordRow.iv);
  } catch {
    return false;
  }
  const login = (environment.variables ?? {}).login as
    | { url?: unknown; usernameSelector?: unknown; passwordSelector?: unknown; submitSelector?: unknown }
    | undefined;
  const loginUrl = typeof login?.url === "string" ? login.url : environment.baseUrl;
  if (!loginUrl) return false;

  const usernameSelector =
    typeof login?.usernameSelector === "string"
      ? login.usernameSelector
      : 'input[type="email"], input[name*="user" i], input[name*="email" i], input[autocomplete="username"], #username, #email';
  const passwordSelector =
    typeof login?.passwordSelector === "string"
      ? login.passwordSelector
      : 'input[type="password"], input[name*="pass" i]';

  try {
    await navigate(connection, target, loginUrl, 30_000);
    await evaluate<boolean>(
      connection,
      target,
      fillExpression(usernameSelector, username),
    );
    const passwordFilled = await evaluate<boolean>(
      connection,
      target,
      fillExpression(passwordSelector, password),
    );
    if (!passwordFilled) return false;
    const submitSelector =
      typeof login?.submitSelector === "string" ? login.submitSelector : null;
    await evaluate(
      connection,
      target,
      submitSelector
        ? `(() => {
            const el = document.querySelector(${JSON.stringify(submitSelector)});
            if (el) { el.click(); return true; }
            return false;
          })()`
        : `(() => {
            const password = document.querySelector(${JSON.stringify(passwordSelector)});
            const submit = document.querySelector('button[type="submit"], input[type="submit"]');
            if (submit) { submit.click(); return true; }
            if (password && password.form) { password.form.requestSubmit(); return true; }
            if (password) {
              password.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
              password.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
            }
            return false;
          })()`,
    );
    await sleep(600);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const state = await evaluate<{ passwordVisible: boolean }>(
        connection,
        target,
        `(() => {
          const el = document.querySelector(${JSON.stringify(passwordSelector)});
          const visible = Boolean(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
          return { passwordVisible: visible };
        })()`,
      ).catch(() => null);
      if (state && !state.passwordVisible) return true;
      await sleep(400);
    }
    return false;
  } catch {
    return false;
  }
}

async function getSession(
  sessionId: string,
  key = sessionId,
): Promise<BrowserSession> {
  const existing = sessions.get(key);
  if (existing) {
    scheduleIdleClose(sessionId, key);
    return existing;
  }
  const browser = await getBrowser();
  const target = await createTarget(browser.connection);
  const authenticated = await authenticateContext(
    sessionId,
    browser.connection,
    target,
  ).catch(() => false);
  const timer = setTimeout(() => undefined, IDLE_MS);
  timer.unref();
  const created: BrowserSession = {
    sessionId,
    key,
    connection: browser.connection,
    target,
    counter: 0,
    timer,
    authenticated,
  };
  sessions.set(key, created);
  scheduleIdleClose(sessionId, key);
  return created;
}

function blankSafe(url: string): string {
  try {
    return new URL(url).toString();
  } catch {
    return "about:blank";
  }
}

async function capture(sessionId: string, session: BrowserSession): Promise<string> {
  const dir = join(SCREENSHOT_ROOT, sessionId);
  await mkdir(dir, { recursive: true });
  session.counter += 1;
  const file = `${Date.now()}-${session.counter}.jpg`;
  await captureScreenshot(session.connection, session.target, join(dir, file));
  return file;
}

async function snapshot(session: BrowserSession): Promise<PageSnapshot> {
  return evaluate<PageSnapshot>(session.connection, session.target, SNAPSHOT_SCRIPT);
}

function summarizeSnapshot(pageSnapshot: PageSnapshot): string {
  const lines = [
    `URL: ${pageSnapshot.url}`,
    `标题: ${pageSnapshot.title}`,
    pageSnapshot.h1.length ? `H1: ${pageSnapshot.h1.join(" / ")}` : "",
    pageSnapshot.headings.length ? `章节: ${pageSnapshot.headings.slice(0, 6).join(" / ")}` : "",
  ].filter(Boolean);
  const text = pageSnapshot.textPreview.slice(0, 600);
  return `${lines.join("\n")}\n\n${text}`.trim();
}

export async function openBrowser(
  sessionId: string,
  url: string,
  browserKey = sessionId,
): Promise<PageSnapshot> {
  const normalized = blankSafe(url);
  let session = sessions.get(browserKey);
  const openStep = randomUUID();
  if (!session) {
    const started = Date.now();
    await emitStep(sessionId, {
      id: openStep,
      title: "打开浏览器",
      status: "running",
      index: 1,
    });
    session = await getSession(sessionId, browserKey);
    await emitStep(sessionId, {
      id: openStep,
      title: "打开浏览器",
      status: "done",
      index: 1,
      durationMs: Date.now() - started,
    });
  } else if (!session.authenticated) {
    session.authenticated = await authenticateContext(
      sessionId,
      session.connection,
      session.target,
    ).catch(() => false);
    scheduleIdleClose(sessionId, browserKey);
  }
  const stepId = randomUUID();
  const index = session.counter + 2;
  const started = Date.now();
  await emitStep(sessionId, {
    id: stepId,
    title: `打开 ${normalized}`,
    status: "running",
    pageUrl: normalized,
    index,
  });
  try {
    await navigate(session.connection, session.target, normalized, 45_000);
    await sleep(1_200);
    const screenshot = await capture(sessionId, session);
    const pageSnapshot = await snapshot(session);
    await emitStep(sessionId, {
      id: stepId,
      title: `打开 ${normalized}`,
      status: "done",
      pageUrl: pageSnapshot.url,
      screenshot,
      detail: summarizeSnapshot(pageSnapshot),
      index,
      durationMs: Date.now() - started,
    });
    await appendAgentEvent(sessionId, "browser_page", {
      url: pageSnapshot.url,
      title: pageSnapshot.title,
      screenshot,
    });
    return pageSnapshot;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await emitStep(sessionId, {
      id: stepId,
      title: `打开 ${normalized}`,
      status: "error",
      pageUrl: normalized,
      error: message,
      index,
      durationMs: Date.now() - started,
    });
    throw error;
  }
}

async function elementByRef(
  session: BrowserSession,
  ref: number,
): Promise<{ ok: boolean; text?: string; tag?: string }> {
  return evaluate<{ ok: boolean; text?: string; tag?: string }>(
    session.connection,
    session.target,
    `(() => {
      const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
      if (!el) return { ok: false };
      return {
        ok: true,
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.value || el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 120),
      };
    })()`,
  );
}

export async function clickBrowserRef(
  sessionId: string,
  ref: number,
  browserKey = sessionId,
): Promise<PageSnapshot> {
  const session = sessions.get(browserKey);
  if (!session) throw new Error("浏览器还没有打开，请先调用 browser({action:'open'})。");
  scheduleIdleClose(sessionId, browserKey);
  const stepId = randomUUID();
  const started = Date.now();
  const index = session.counter + 10;
  const before = await snapshot(session).catch(() => null);
  const targetElement = await elementByRef(session, ref);
  const label = targetElement.text || `元素 ${ref}`;
  await emitStep(sessionId, {
    id: stepId,
    title: `点击 @${ref} ${label}`,
    status: "running",
    pageUrl: before?.url,
    index,
  });
  try {
    if (!targetElement.ok) throw new Error(`没有找到元素 ref=${ref}，请先 snapshot。`);
    const clicked = await evaluate<{ ok: boolean }>(
      session.connection,
      session.target,
      `(() => {
        const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
        if (!el) return { ok: false };
        el.scrollIntoView({ block: "center", inline: "center" });
        el.click();
        return { ok: true };
      })()`,
    );
    if (!clicked.ok) throw new Error(`点击 ref=${ref} 失败`);
    await sleep(1_500);
    const screenshot = await capture(sessionId, session);
    const pageSnapshot = await snapshot(session);
    await emitStep(sessionId, {
      id: stepId,
      title: `点击 @${ref} ${label}`,
      status: "done",
      pageUrl: pageSnapshot.url,
      screenshot,
      detail: summarizeSnapshot(pageSnapshot),
      index,
      durationMs: Date.now() - started,
    });
    await appendAgentEvent(sessionId, "browser_page", {
      url: pageSnapshot.url,
      title: pageSnapshot.title,
      screenshot,
    });
    return pageSnapshot;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await emitStep(sessionId, {
      id: stepId,
      title: `点击 @${ref} ${label}`,
      status: "error",
      pageUrl: before?.url,
      error: message,
      index,
      durationMs: Date.now() - started,
    });
    throw error;
  }
}

export async function typeBrowserRef(
  sessionId: string,
  ref: number,
  text: string,
  submit = false,
  browserKey = sessionId,
): Promise<PageSnapshot> {
  const session = sessions.get(browserKey);
  if (!session) throw new Error("浏览器还没有打开，请先调用 browser({action:'open'})。");
  scheduleIdleClose(sessionId, browserKey);
  const stepId = randomUUID();
  const started = Date.now();
  const index = session.counter + 10;
  const before = await snapshot(session).catch(() => null);
  const targetElement = await elementByRef(session, ref);
  const label = targetElement.text || `元素 ${ref}`;
  await emitStep(sessionId, {
    id: stepId,
    title: `填写 @${ref} ${label}`,
    status: "running",
    pageUrl: before?.url,
    index,
  });
  try {
    if (!targetElement.ok) throw new Error(`没有找到元素 ref=${ref}，请先 snapshot。`);
    const filled = await evaluate<{ ok: boolean }>(
      session.connection,
      session.target,
      `(() => {
        const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
        if (!el) return { ok: false };
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        if (setter) setter.call(el, ${JSON.stringify(text)});
        else el.value = ${JSON.stringify(text)};
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true };
      })()`,
    );
    if (!filled.ok) throw new Error(`填写 ref=${ref} 失败`);
    if (submit) {
      await evaluate(
        session.connection,
        session.target,
        `(() => {
          const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
          const form = el && (el.form || el.closest("form"));
          if (form) { form.requestSubmit(); return true; }
          if (el) {
            el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
          }
          return false;
        })()`,
      );
      await sleep(1_200);
    } else {
      await sleep(200);
    }
    const screenshot = await capture(sessionId, session);
    const pageSnapshot = await snapshot(session);
    await emitStep(sessionId, {
      id: stepId,
      title: `填写 @${ref} ${label}`,
      status: "done",
      pageUrl: pageSnapshot.url,
      screenshot,
      detail: summarizeSnapshot(pageSnapshot),
      index,
      durationMs: Date.now() - started,
    });
    await appendAgentEvent(sessionId, "browser_page", {
      url: pageSnapshot.url,
      title: pageSnapshot.title,
      screenshot,
    });
    return pageSnapshot;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await emitStep(sessionId, {
      id: stepId,
      title: `填写 @${ref} ${label}`,
      status: "error",
      pageUrl: before?.url,
      error: message,
      index,
      durationMs: Date.now() - started,
    });
    throw error;
  }
}

export async function readBrowser(
  sessionId: string,
  browserKey = sessionId,
): Promise<PageSnapshot> {
  const session = sessions.get(browserKey);
  if (!session) throw new Error("浏览器还没有打开，请先调用 browser({action:'open'})。");
  scheduleIdleClose(sessionId, browserKey);
  const stepId = randomUUID();
  const started = Date.now();
  const index = session.counter + 10;
  const before = await snapshot(session).catch(() => null);
  await emitStep(sessionId, {
    id: stepId,
    title: "读取当前页面",
    status: "running",
    pageUrl: before?.url,
    index,
  });
  const screenshot = await capture(sessionId, session);
  const pageSnapshot = await snapshot(session);
  await emitStep(sessionId, {
    id: stepId,
    title: "读取当前页面",
    status: "done",
    pageUrl: pageSnapshot.url,
    screenshot,
    detail: summarizeSnapshot(pageSnapshot),
    index,
    durationMs: Date.now() - started,
  });
  await appendAgentEvent(sessionId, "browser_page", {
    url: pageSnapshot.url,
    title: pageSnapshot.title,
    screenshot,
  });
  return pageSnapshot;
}

async function closeBrowserEntry(key: string): Promise<void> {
  const session = sessions.get(key);
  if (!session) return;
  sessions.delete(key);
  clearTimeout(session.timer);
  await disposeTarget(session.connection, session.target).catch(() => undefined);
}

export async function closeBrowser(
  sessionId: string,
  browserKey?: string,
): Promise<void> {
  if (browserKey) {
    await closeBrowserEntry(browserKey);
    return;
  }
  const keys = [...sessions.entries()]
    .filter(([, session]) => session.sessionId === sessionId)
    .map(([key]) => key);
  await Promise.all(keys.map((key) => closeBrowserEntry(key)));
}

/** Internal accessor for experiment harnesses; not exposed as a tool. */
export function browserTargetForSession(sessionId: string, browserKey = sessionId): {
  connection: CdpConnection;
  target: CdpTarget;
} | null {
  const session = sessions.get(browserKey);
  return session ? { connection: session.connection, target: session.target } : null;
}

export async function shutdownBrowsers(): Promise<void> {
  for (const key of [...sessions.keys()]) {
    await closeBrowserEntry(key);
  }
  await closeSharedBrowser();
}
