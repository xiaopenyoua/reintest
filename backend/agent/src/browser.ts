import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { agentSessions, environments, secrets } from "@reintest/db";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { appendAgentEvent } from "./pending.js";
import { db } from "./db.js";
import { decryptSecret } from "./crypto.js";

const SCREENSHOT_ROOT = fileURLToPath(new URL("../data/exploration", import.meta.url));
const IDLE_MS = 10 * 60 * 1000;

export interface PageSnapshot {
  url: string;
  title: string;
  h1: string[];
  headings: string[];
  links: Array<{ text: string; href: string }>;
  languageLinks: Array<{ text: string; href: string }>;
  buttons: string[];
  textPreview: string;
}

interface BrowserSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  counter: number;
  timer: NodeJS.Timeout;
  authenticated: boolean;
}

const sessions = new Map<string, BrowserSession>();

function scheduleIdleClose(sessionId: string): void {
  const current = sessions.get(sessionId);
  if (!current) return;
  clearTimeout(current.timer);
  current.timer = setTimeout(() => void closeBrowser(sessionId), IDLE_MS);
  current.timer.unref();
}

async function emitStep(
  sessionId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await appendAgentEvent(sessionId, "browser_step", payload);
}

async function authenticateContext(
  sessionId: string,
  context: BrowserContext,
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
  const page = await context.newPage();
  try {
    await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const usernameInput = page
      .locator(
        typeof login?.usernameSelector === "string"
          ? login.usernameSelector
          : 'input[type="email"], input[name*="user" i], input[name*="email" i], input[autocomplete="username"], #username, #email',
      )
      .first();
    const passwordInput = page
      .locator(
        typeof login?.passwordSelector === "string"
          ? login.passwordSelector
          : 'input[type="password"], input[name*="pass" i]',
      )
      .first();
    await passwordInput.waitFor({ state: "visible", timeout: 15_000 });
    if (await usernameInput.count()) await usernameInput.fill(username);
    await passwordInput.fill(password);
    if (typeof login?.submitSelector === "string") {
      await page.locator(login.submitSelector).first().click();
    } else {
      const submit = page.locator('button[type="submit"], input[type="submit"]').first();
      if (await submit.count()) await submit.click();
      else await passwordInput.press("Enter");
    }
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    return true;
  } catch {
    return false;
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function getSession(sessionId: string): Promise<BrowserSession> {
  const existing = sessions.get(sessionId);
  if (existing) {
    scheduleIdleClose(sessionId);
    return existing;
  }
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    ignoreHTTPSErrors: true,
  });
  const authenticated = await authenticateContext(sessionId, context).catch(() => false);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const timer = setTimeout(() => undefined, IDLE_MS);
  timer.unref();
  const created: BrowserSession = { browser, context, page, counter: 0, timer, authenticated };
  sessions.set(sessionId, created);
  scheduleIdleClose(sessionId);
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
  await session.page.screenshot({
    path: join(dir, file),
    type: "jpeg",
    quality: 72,
    fullPage: false,
  });
  return file;
}

async function snapshot(page: Page): Promise<PageSnapshot> {
  const script = `(() => {
    const clean = (value) => (value || "").replace(/\\s+/g, " ").trim();
    const links = Array.from(document.querySelectorAll("a"))
      .slice(0, 120)
      .map((anchor) => ({
        text: clean(anchor.innerText).slice(0, 120),
        href: anchor.href,
      }))
      .filter((link) => link.href && !link.href.startsWith("javascript:"));
    const buttons = Array.from(document.querySelectorAll("button, [role='button'], input[type='button'], input[type='submit']"))
      .slice(0, 80)
      .map((element) => clean(element.innerText).slice(0, 80))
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
      textPreview: clean(document.body && document.body.innerText).slice(0, 12000),
    };
  })()`;
  return (await page.evaluate(script)) as PageSnapshot;
}

export async function openBrowser(sessionId: string, url: string): Promise<PageSnapshot> {
  const normalized = blankSafe(url);
  const hasSession = sessions.has(sessionId);
  const openStep = randomUUID();
  if (!hasSession) {
    const started = Date.now();
    await emitStep(sessionId, {
      id: openStep,
      title: "打开浏览器",
      status: "running",
      index: 1,
    });
    await getSession(sessionId);
    await emitStep(sessionId, {
      id: openStep,
      title: "打开浏览器",
      status: "done",
      index: 1,
      durationMs: Date.now() - started,
    });
  }
  const session = await getSession(sessionId);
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
    await session.page.goto(normalized, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await session.page.waitForTimeout(1_200);
    const screenshot = await capture(sessionId, session);
    const pageSnapshot = await snapshot(session.page);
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

async function locatorFor(page: Page, target: string) {
  const isSelector =
    target.startsWith("#") ||
    target.startsWith(".") ||
    target.startsWith("[") ||
    target.startsWith("/") ||
    /^(css=|text=|role=)/.test(target);
  if (isSelector) {
    return page.locator(target).first();
  }
  const candidates = [
    page.getByRole("link", { name: target, exact: false }).first(),
    page.getByRole("button", { name: target, exact: false }).first(),
    page.getByText(target, { exact: false }).first(),
  ];
  for (const candidate of candidates) {
    if ((await candidate.count()) > 0) return candidate;
  }
  return page.getByText(target, { exact: false }).first();
}

export async function clickBrowser(sessionId: string, target: string): Promise<PageSnapshot> {
  const session = sessions.get(sessionId);
  if (!session) throw new Error("浏览器还没有打开，请先调用 browser_open。");
  scheduleIdleClose(sessionId);
  const stepId = randomUUID();
  const started = Date.now();
  const index = session.counter + 10;
  await emitStep(sessionId, {
    id: stepId,
    title: `点击 ${target}`,
    status: "running",
    pageUrl: session.page.url(),
    index,
  });
  try {
    const locator = await locatorFor(session.page, target);
    await locator.click({ timeout: 15_000 });
    await session.page.waitForTimeout(1_500);
    await session.page.waitForLoadState("domcontentloaded").catch(() => undefined);
    const screenshot = await capture(sessionId, session);
    const pageSnapshot = await snapshot(session.page);
    await emitStep(sessionId, {
      id: stepId,
      title: `点击 ${target}`,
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
      title: `点击 ${target}`,
      status: "error",
      pageUrl: session.page.url(),
      error: message,
      index,
      durationMs: Date.now() - started,
    });
    throw error;
  }
}

export async function readBrowser(sessionId: string): Promise<PageSnapshot> {
  const session = sessions.get(sessionId);
  if (!session) throw new Error("浏览器还没有打开，请先调用 browser_open。");
  scheduleIdleClose(sessionId);
  const stepId = randomUUID();
  const started = Date.now();
  const index = session.counter + 10;
  await emitStep(sessionId, {
    id: stepId,
    title: "读取当前页面",
    status: "running",
    pageUrl: session.page.url(),
    index,
  });
  const screenshot = await capture(sessionId, session);
  const pageSnapshot = await snapshot(session.page);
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

export async function closeBrowser(sessionId: string): Promise<void> {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  clearTimeout(session.timer);
  await session.context.close().catch(() => undefined);
  await session.browser.close().catch(() => undefined);
}

export async function closeAllBrowsers(): Promise<void> {
  await Promise.all([...sessions.keys()].map((sessionId) => closeBrowser(sessionId)));
}
