import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { agentSessions, environments, secrets } from "@reintest/db";
import {
  DEFAULT_ROLE_NAME,
  environmentRoleNames,
  normalizeRoleKey,
  roleDisplayName,
} from "@reintest/shared";
import { appendAgentEvent } from "./pending.js";
import { db } from "./db.js";
import { decryptSecret } from "./crypto.js";
import { env } from "./env.js";
import { browserUseGroupSize, connectBrowserUse } from "./browser-use.js";
import { ensureSessionWorkspace, sessionWorkspaceDir } from "./workspace.js";
import { resolveSessionLayout } from "./storage-paths.js";
import { recordBrowserNavRoutes } from "./browser-navigation.js";
import {
  captureScreenshot,
  closeSharedBrowser,
  createTarget,
  disposeTarget,
  evaluate,
  getBrowser,
  navigate,
  type CdpLike,
  type CdpTarget,
} from "./cdp.js";

const IDLE_MS = env.browserIdleMs;

async function sessionExplorationDir(sessionId: string): Promise<string> {
  const layout = await resolveSessionLayout(sessionId);
  const dir = join(layout.outputsDir, "exploration");
  await mkdir(dir, { recursive: true });
  return dir;
}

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
  clickable?: boolean;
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
  alerts?: string[];
  textPreview: string;
  loading?: boolean;
}

interface BrowserSession {
  sessionId: string;
  key: string;
  connection: CdpLike;
  target: CdpTarget;
  bridgeMode?: boolean;
  liveTimer?: NodeJS.Timeout;
  counter: number;
  timer: NodeJS.Timeout;
  authenticated: boolean;
  /** Environment role the browser is currently authenticated as (if any). */
  role?: string | null;
  /** Agent key that opened this browser context (used for safety guards). */
  agentKey?: string;
  /**
   * Unique test-data values typed into the UI during this run. Destructive
   * actions are only allowed on a page that displays one of these markers, so
   * the agent can clean up its own prefixed records but never delete or
   * archive pre-existing site data.
   */
  ownedMarkers: Set<string>;
  /** Record URLs reached by saving/creating a new record in this run. */
  createdUrls: Set<string>;
  /** Page URL whose create/save click navigated asynchronously. */
  pendingCreateFrom?: string;
  /** Inner HTML of the row whose Actions menu was just opened (for owned-row delete checks). */
  lastRowHtml?: string;
  /** Set after clicking a convert/clone-style action until its navigation completes. */
  conversionPending?: boolean;
  liveScreencastStarted?: boolean;
  liveFrameWriting?: boolean;
  liveLastFrameAt?: number;
}

const sessions = new Map<string, BrowserSession>();

/**
 * All browserKeys of one chat session (the main thread plus its native
 * subagent threads) share a single browser-use bridge process and Chromium;
 * each key owns a tab. These maps track the shared login context and which
 * key publishes the live preview frame for the session.
 */
interface SharedBrowserGroup {
  roleKey: string;
  roleName: string | null;
  authenticated: boolean;
}
const sharedBrowserGroups = new Map<string, SharedBrowserGroup>();
const sharedBrowserAuth = new Map<
  string,
  Promise<{ ok: boolean; role: string | null }>
>();
const liveOwner = new Map<string, string>();

function clearSharedGroupIfIdle(sessionId: string): void {
  for (const entry of sessions.values()) {
    if (entry.sessionId === sessionId) return;
  }
  sharedBrowserGroups.delete(sessionId);
  sharedBrowserAuth.delete(sessionId);
  liveOwner.delete(sessionId);
}

/** The UI polls live.jpg while a user is watching; without a recent read the
 * live capture loop stays idle instead of fighting the real tool calls for
 * the single bridge REPL. */
async function liveViewerActive(sessionId: string): Promise<boolean> {
  try {
    const dir = await sessionExplorationDir(sessionId);
    const info = await stat(join(dir, ".live-watch"));
    return Date.now() - info.mtimeMs < 15_000;
  } catch {
    return false;
  }
}

/**
 * Ownership markers are scoped to the whole chat session, not to one agent
 * run: a later focused exploration/cleanup pass in the same session must be
 * able to remove records created by an earlier pass, while still being
 * blocked from touching pre-existing site data.
 */
const sessionOwnership = new Map<
  string,
  { ownedMarkers: Set<string>; createdUrls: Set<string> }
>();

const OWNERSHIP_FILE = ".reintest/browser-ownership.json";

function parsePersistedOwnership(raw: string): {
  ownedMarkers: Set<string>;
  createdUrls: Set<string>;
} {
  const parsed = JSON.parse(raw) as { markers?: unknown; urls?: unknown };
  const asStrings = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  return {
    ownedMarkers: new Set(asStrings(parsed.markers)),
    createdUrls: new Set(asStrings(parsed.urls)),
  };
}

async function loadPersistedOwnership(sessionId: string): Promise<{
  ownedMarkers: Set<string>;
  createdUrls: Set<string>;
}> {
  await resolveSessionLayout(sessionId);
  try {
    const raw = await readFile(
      join(sessionWorkspaceDir(sessionId), OWNERSHIP_FILE),
      "utf8",
    );
    return parsePersistedOwnership(raw);
  } catch {
    return { ownedMarkers: new Set<string>(), createdUrls: new Set<string>() };
  }
}

let ownershipTmpSeq = 0;

async function persistOwnership(
  sessionId: string,
  ownership: { ownedMarkers: Set<string>; createdUrls: Set<string> },
): Promise<void> {
  try {
    await ensureSessionWorkspace(sessionId);
    const dir = join(sessionWorkspaceDir(sessionId), ".reintest");
    await mkdir(dir, { recursive: true });
    const file = join(dir, "browser-ownership.json");
    // The main thread and native subagent threads persist ownership
    // concurrently. A single shared .tmp path lets two writers truncate and
    // interleave into one file before either renames, producing corrupt JSON
    // that falls back to an empty ownership set.
    const tmp = `${file}.${process.pid}.${(ownershipTmpSeq += 1)}.tmp`;
    await writeFile(
      tmp,
      JSON.stringify(
        {
          markers: [...ownership.ownedMarkers],
          urls: [...ownership.createdUrls],
        },
        null,
        2,
      ),
      "utf8",
    );
    await rename(tmp, file);
  } catch (error) {
    console.warn(
      "[agent] failed to persist browser ownership:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** Read-only snapshot of records this session created in the live app. */
export function getBrowserOwnedData(sessionId: string): {
  markers: string[];
  urls: string[];
} {
  let ownership = sessionOwnership.get(sessionId);
  if (!ownership) {
    try {
      ownership = parsePersistedOwnership(
        readFileSync(join(sessionWorkspaceDir(sessionId), OWNERSHIP_FILE), "utf8"),
      );
    } catch {
      ownership = { ownedMarkers: new Set<string>(), createdUrls: new Set<string>() };
    }
    sessionOwnership.set(sessionId, ownership);
  }
  return {
    markers: [...ownership.ownedMarkers],
    urls: [...ownership.createdUrls],
  };
}

const SNAPSHOT_SCRIPT = `(() => {
  const clean = (value) => (value || "").replace(/\\s+/g, " ").trim();
  document.querySelectorAll("[data-brp-ref]").forEach((el) => el.removeAttribute("data-brp-ref"));
  const baseInteractiveSelector = "a, button, input, select, textarea, label, [role='button'], [role='link'], [role='checkbox'], [role='tab'], [role='combobox'], [role='option'], [role='menuitem'], [role='radio'], [role='switch'], [role='listbox']";
  // Custom dropdown/trigger controls are often plain divs with cursor:pointer
  // and no semantic role (for example filter/lifecycle selectors). Expose the
  // topmost pointer-cursor element as clickable so the model can operate them.
  const isCustomClickable = (el) => {
    if (el.children.length > 12) return false;
    if (el.querySelector(baseInteractiveSelector)) return false;
    const style = getComputedStyle(el);
    const parentPointer = Boolean(el.parentElement && getComputedStyle(el.parentElement).cursor === "pointer");
    if (parentPointer) return false;
    const text = clean(el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "");
    if (!text || text.length > 120) return false;
    const explicit = el.hasAttribute("aria-haspopup") || el.hasAttribute("aria-expanded") || el.getAttribute("tabindex") === "0";
    return explicit || style.cursor === "pointer";
  };
  const rawInteractive = Array.from(document.querySelectorAll(
    baseInteractiveSelector + ", div, span, summary, [aria-haspopup], [aria-expanded], [tabindex]"
  )).filter((el) => {
    const rect = el.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return false;
    if (el.matches(baseInteractiveSelector)) return true;
    return isCustomClickable(el);
  });
  const inOverlay = (el) =>
    Boolean(el.closest("[role='menu'], [role='listbox'], [role='dialog'], [role='alertdialog'], .react-select__menu"));
  // Keep elements in open menus/listboxes/dialogs within the model-visible
  // window; otherwise long pages push freshly opened overlay options past the
  // display cap and the model cannot select them.
  const interactive = rawInteractive
    .map((el, index) => ({ el, index, overlay: inOverlay(el) ? 1 : 0 }))
    .sort((a, b) => b.overlay - a.overlay || a.index - b.index)
    .slice(0, 260)
    .map((item) => item.el);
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
    clickable: el.matches(baseInteractiveSelector) ? false : true,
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
  const loadingNodes = Array.from(document.querySelectorAll(
    "[aria-busy='true'], .animate-spin, [class*='spinner'], [class*='Spinner'], [class*='loading'], [class*='Loading']"
  )).filter((el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 2 && rect.height > 2 && style.visibility !== "hidden" && style.display !== "none" && parseFloat(style.opacity || "1") > 0.01;
  });
  return {
    url: location.href,
    title: document.title,
    loading: loadingNodes.length > 0,
    h1,
    headings,
    links,
    languageLinks: languageLinks.slice(0, 20),
    buttons,
    elements,
    alerts: Array.from(document.querySelectorAll(
      "[role='alert'], [role='status'], [aria-live='polite'], [aria-live='assertive'], [class*='toast'], [class*='Toast'], [class*='Toastify'], .swal2-popup"
    ))
      .map((el) => clean(el.innerText))
      .filter(Boolean)
      .slice(0, 8),
    textPreview: clean(document.body && document.body.innerText).slice(0, 10000),
    navRoutes: (() => {
      const routes = new Map();
      const anchors = document.querySelectorAll(
        "nav a[href], [role='navigation'] a[href], aside a[href], header a[href], [role='menubar'] a[href]"
      );
      for (const anchor of anchors) {
        try {
          const url = new URL(anchor.href, location.href);
          if (url.origin !== location.origin) continue;
          const route = url.pathname.replace(/\\/+$/, "") || "/";
          if (routes.has(route)) continue;
          const text = clean(anchor.innerText || anchor.getAttribute("aria-label") || anchor.getAttribute("title") || "").slice(0, 80);
          routes.set(route, { route, ...(text ? { title: text } : {}) });
        } catch (error) {}
      }
      return [...routes.values()];
    })(),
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

async function trustedFillSelector(
  connection: CdpLike,
  target: CdpTarget,
  selector: string,
  value: string,
): Promise<boolean> {
  const focused = await evaluate<boolean>(
    connection,
    target,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.focus();
      if (typeof el.select === "function") { try { el.select(); } catch {} }
      else if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      return true;
    })()`,
  );
  if (!focused) return false;
  try {
    await connection.send("Input.insertText", { text: value }, target.sessionId);
    await evaluate(
      connection,
      target,
      `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (el) { try { el.blur(); } catch {} }
        return true;
      })()`,
    );
    return true;
  } catch {
    return evaluate<boolean>(connection, target, fillExpression(selector, value));
  }
}

async function authenticateContext(
  sessionId: string,
  connection: CdpLike,
  target: CdpTarget,
  requestedRole?: string | null,
): Promise<{ ok: boolean; role: string | null }> {
  const [session] = await db
    .select({ projectId: agentSessions.projectId, environmentId: agentSessions.environmentId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  if (!session?.projectId) return { ok: false, role: null };
  const environmentRows = await db
    .select()
    .from(environments)
    .where(eq(environments.projectId, session.projectId));
  const environment = session.environmentId
    ? environmentRows.find((row) => row.id === session.environmentId)
    : environmentRows[0];
  if (!environment || environment.authType === "none") return { ok: false, role: null };
  const roles = environmentRoleNames(environment);
  const explicitRole = requestedRole?.trim() || "";
  let roleName: string;
  if (explicitRole) {
    const requestedKey = normalizeRoleKey(explicitRole);
    const matched = roles.find((name) => normalizeRoleKey(name) === requestedKey);
    if (!matched) {
      throw new Error(
        `环境中未配置角色「${explicitRole}」；已配置角色: ${roles.join(", ")}。`,
      );
    }
    roleName = matched;
  } else {
    roleName = roles[0] ?? DEFAULT_ROLE_NAME;
  }
  const secretRows = await db
    .select()
    .from(secrets)
    .where(
      and(
        eq(secrets.environmentId, environment.id),
        inArray(secrets.kind, ["username", "password"]),
      ),
    );
  const roleKey = normalizeRoleKey(roleName) || DEFAULT_ROLE_NAME;
  const usernameRow = secretRows.find(
    (row) =>
      row.kind === "username" &&
      (normalizeRoleKey(row.role) || DEFAULT_ROLE_NAME) === roleKey,
  );
  const passwordRow = secretRows.find(
    (row) =>
      row.kind === "password" &&
      (normalizeRoleKey(row.role) || DEFAULT_ROLE_NAME) === roleKey,
  );
  if (!usernameRow || !passwordRow) {
    if (explicitRole) {
      throw new Error(
        `角色「${roleDisplayName(roleName)}」缺少测试账号，请通过安全卡片先录入该角色的用户名和密码。`,
      );
    }
    return { ok: false, role: roleName };
  }
  let username: string;
  let password: string;
  try {
    username = decryptSecret(usernameRow.ciphertext, usernameRow.iv);
    password = decryptSecret(passwordRow.ciphertext, passwordRow.iv);
  } catch {
    return { ok: false, role: roleName };
  }
  const login = (environment.variables ?? {}).login as
    | { url?: unknown; usernameSelector?: unknown; passwordSelector?: unknown; submitSelector?: unknown }
    | undefined;
  const loginUrl = typeof login?.url === "string" ? login.url : environment.baseUrl;
  if (!loginUrl) return { ok: false, role: roleName };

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
    await trustedFillSelector(connection, target, usernameSelector, username);
    const passwordFilled = await trustedFillSelector(
      connection,
      target,
      passwordSelector,
      password,
    );
    if (!passwordFilled) return { ok: false, role: roleName };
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
      if (state && !state.passwordVisible) return { ok: true, role: roleName };
      await sleep(400);
    }
    return { ok: false, role: roleName };
  } catch {
    return { ok: false, role: roleName };
  }
}

function startLiveScreencast(sessionId: string, session: BrowserSession): void {
  if (session.liveScreencastStarted) return;
  session.liveScreencastStarted = true;
  session.connection.on("Page.screencastFrame", (params, eventSession) => {
    if (eventSession && eventSession !== session.target.sessionId) return;
    const frameSessionId =
      typeof params.sessionId === "number" ? params.sessionId : undefined;
    if (frameSessionId !== undefined) {
      void session.connection
        .send(
          "Page.screencastFrameAck",
          { sessionId: frameSessionId },
          session.target.sessionId,
        )
        .catch(() => undefined);
    }
    const data = typeof params.data === "string" ? params.data : "";
    if (!data) return;
    const now = Date.now();
    if (session.liveFrameWriting || now - (session.liveLastFrameAt ?? 0) < 80) {
      return;
    }
    session.liveLastFrameAt = now;
    session.liveFrameWriting = true;
    void (async () => {
      try {
        const dir = await sessionExplorationDir(sessionId);
        const tmp = join(dir, "live.tmp.jpg");
        await writeFile(tmp, Buffer.from(data, "base64"));
        await rename(tmp, join(dir, "live.jpg"));
      } catch {
        // best-effort live stream; static screenshots remain available
      } finally {
        session.liveFrameWriting = false;
      }
    })();
  });
  void sessionExplorationDir(sessionId)
    .then(() =>
      session.connection.send(
        "Page.startScreencast",
        { format: "jpeg", quality: 55, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 },
        session.target.sessionId,
      ),
    )
    .catch(() => undefined);
}


function startBrowserUseLive(sessionId: string, session: BrowserSession): void {
  if (session.liveScreencastStarted) return;
  session.liveScreencastStarted = true;
  void sessionExplorationDir(sessionId);
  const liveGate = process.env.REINTEST_LIVE_VIEWER_GATE !== "0";
  const tick = async () => {
    if (!sessions.has(session.key)) return;
    if (
      !session.liveFrameWriting &&
      (!liveGate || (await liveViewerActive(sessionId)))
    ) {
      session.liveFrameWriting = true;
      try {
        const shot = await session.connection.send<{ data?: string }>(
          "Page.captureScreenshot",
          { format: "jpeg", quality: 40 },
          session.target.sessionId,
        );
        if (shot.data) {
          const dir = await sessionExplorationDir(sessionId);
          const tmp = join(dir, "live.tmp.jpg");
          await writeFile(tmp, Buffer.from(shot.data, "base64"));
          await rename(tmp, join(dir, "live.jpg"));
        }
      } catch {
        // best-effort live stream; static screenshots remain available
      } finally {
        session.liveFrameWriting = false;
      }
    }
    if (sessions.has(session.key)) {
      session.liveTimer = setTimeout(() => void tick(), 650);
      session.liveTimer.unref?.();
    }
  };
  session.liveTimer = setTimeout(() => void tick(), 300);
  session.liveTimer.unref?.();
}

async function getSession(
  sessionId: string,
  key = sessionId,
  agentKey?: string,
  role?: string | null,
): Promise<BrowserSession> {
  const existing = sessions.get(key);
  if (existing) {
    if (agentKey && !existing.agentKey) existing.agentKey = agentKey;
    scheduleIdleClose(sessionId, key);
    return existing;
  }
  const configuredTransport =
    process.env.REINTEST_EXPLORATION_BROWSER ?? "browser-use";
  const roleKey = role?.trim() ? normalizeRoleKey(role) : "";
  const groupState = sharedBrowserGroups.get(sessionId);
  // Keys of the same session share one Chromium unless they ask for another
  // account role: switching role must not overwrite the other keys' cookies.
  // REINTEST_BROWSER_SHARED=0 disables sharing (one Chromium per key).
  const shareGroup =
    process.env.REINTEST_BROWSER_SHARED === "0" ||
    (roleKey && groupState?.roleKey && groupState.roleKey !== roleKey)
      ? key
      : sessionId;
  const shared = shareGroup === sessionId;
  let connection: CdpLike | null = null;
  let target: CdpTarget | null = null;
  let bridgeMode = false;
  if (configuredTransport !== "cdp") {
    try {
      connection = await connectBrowserUse(shareGroup, key);
      target = {
        contextId: "browser-use",
        targetId: "browser-use",
        sessionId: "browser-use",
      };
      bridgeMode = true;
      await connection
        .send(
          "Emulation.setDeviceMetricsOverride",
          { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
          target.sessionId,
        )
        .catch(() => undefined);
    } catch (error) {
      console.warn(
        "[agent] browser-use exploration bridge unavailable, falling back to CDP:",
        error instanceof Error ? error.message : String(error),
      );
      connection = null;
      target = null;
      bridgeMode = false;
    }
  }
  if (!connection || !target) {
    const browser = await getBrowser();
    connection = browser.connection;
    target = await createTarget(browser.connection);
  }
  const activeConnection = connection;
  const activeTarget = target;
  if (shared && bridgeMode && browserUseGroupSize(sessionId) <= 1) {
    // A freshly spawned Chromium has no cookies yet: drop any login state
    // cached from a previous browser of this session.
    sharedBrowserGroups.delete(sessionId);
    sharedBrowserAuth.delete(sessionId);
  }
  let authResult: { ok: boolean; role: string | null };
  if (shared) {
    // One login for the whole shared Chromium: later keys of the session
    // reuse its cookies/role instead of re-submitting the login form.
    let pendingAuth = sharedBrowserAuth.get(sessionId);
    if (!pendingAuth) {
      pendingAuth = authenticateContext(
        sessionId,
        activeConnection,
        activeTarget,
        role,
      )
        .catch((error) => {
          if (role?.trim()) throw error;
          return { ok: false, role: null };
        })
        .then((result) => {
          if (!sharedBrowserGroups.has(sessionId)) {
            sharedBrowserGroups.set(sessionId, {
              roleKey: normalizeRoleKey(result.role ?? "") || roleKey,
              roleName: result.role ?? null,
              authenticated: result.ok,
            });
          }
          return result;
        });
      sharedBrowserAuth.set(sessionId, pendingAuth);
    }
    authResult = await pendingAuth;
  } else {
    authResult = await authenticateContext(
      sessionId,
      activeConnection,
      activeTarget,
      role,
    ).catch((error) => {
      if (role?.trim()) throw error;
      return { ok: false, role: null };
    });
  }
  const authenticated = authResult.ok;
  const timer = setTimeout(() => undefined, IDLE_MS);
  timer.unref();
  let ownership = sessionOwnership.get(sessionId);
  if (!ownership) {
    ownership = await loadPersistedOwnership(sessionId);
    sessionOwnership.set(sessionId, ownership);
  }
  const created: BrowserSession = {
    sessionId,
    key,
    connection: activeConnection,
    target: activeTarget,
    bridgeMode,
    counter: 0,
    timer,
    authenticated,
    role: authResult.role,
    agentKey,
    ownedMarkers: ownership.ownedMarkers,
    createdUrls: ownership.createdUrls,
  };
  sessions.set(key, created);
  const ownsLive = !liveOwner.has(sessionId);
  if (ownsLive) {
    liveOwner.set(sessionId, key);
    if (bridgeMode) {
      startBrowserUseLive(sessionId, created);
    } else {
      startLiveScreencast(sessionId, created);
    }
  }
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
  const dir = await sessionExplorationDir(sessionId);
  session.counter += 1;
  const file = `${Date.now()}-${session.counter}.jpg`;
  await captureScreenshot(session.connection, session.target, join(dir, file));
  return file;
}

async function snapshot(session: BrowserSession): Promise<PageSnapshot> {
  const page = await evaluate<
    PageSnapshot & { navRoutes?: Array<{ route: string; title?: string }> }
  >(session.connection, session.target, SNAPSHOT_SCRIPT);
  const { navRoutes: mergedNavRoutes, ...rest } = page ?? {};
  // REINTEST_SNAPSHOT_MERGE=0 restores the separate nav-route evaluate (A/B).
  const navRoutes =
    process.env.REINTEST_SNAPSHOT_MERGE === "0"
      ? await evaluate<Array<{ route: string; title?: string }>>(
          session.connection,
          session.target,
          NAV_ROUTES_SCRIPT,
        ).catch(() => [])
      : mergedNavRoutes;
  if (navRoutes?.length) {
    void recordBrowserNavRoutes(session.sessionId, navRoutes).catch(
      () => undefined,
    );
  }
  return rest as PageSnapshot;
}

const NAV_ROUTES_SCRIPT = `(() => {
  const routes = new Map();
  const anchors = document.querySelectorAll(
    "nav a[href], [role='navigation'] a[href], aside a[href], header a[href], [role='menubar'] a[href]"
  );
  for (const anchor of anchors) {
    try {
      const url = new URL(anchor.href, location.href);
      if (url.origin !== location.origin) continue;
      const route = url.pathname.replace(/\\/+$/, "") || "/";
      if (routes.has(route)) continue;
      const text = (anchor.innerText || anchor.getAttribute("aria-label") || anchor.getAttribute("title") || "")
        .replace(/\\s+/g, " ")
        .trim()
        .slice(0, 80);
      routes.set(route, { route, ...(text ? { title: text } : {}) });
    } catch {}
  }
  return [...routes.values()];
})()`;

/**
 * SPA pages can finish the load event before the client app renders anything.
 * Wait a bounded time for visible text or interactive elements to appear so
 * exploration does not treat a slow but healthy app as an empty page.
 */
async function waitForRendered(
  session: BrowserSession,
  timeoutMs: number,
): Promise<PageSnapshot> {
  const deadline = Date.now() + timeoutMs;
  const loadingDeadline = Date.now() + Math.min(timeoutMs, 5_000);
  let current = await snapshot(session).catch(() => null);
  while (
    Date.now() < deadline &&
    (!current ||
      (current.textPreview.trim().length === 0 && current.elements.length === 0) ||
      (current.loading === true && Date.now() < loadingDeadline))
  ) {
    await sleep(500);
    current = await snapshot(session).catch(() => null);
  }
  return current ?? snapshot(session);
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
  agentKey?: string,
  role?: string | null,
): Promise<PageSnapshot> {
  const normalized = blankSafe(url);
  const requestedRole = role?.trim() || null;
  let session = sessions.get(browserKey);
  if (session && requestedRole) {
    const currentKey = normalizeRoleKey(session.role);
    if (!currentKey || currentKey !== normalizeRoleKey(requestedRole)) {
      // Switch accounts: a fresh browser context avoids reusing the previous
      // role's cookies/session, then the requested role logs in from scratch.
      await closeBrowserEntry(browserKey);
      session = undefined;
    }
  }
  const openStep = randomUUID();
  if (!session) {
    const started = Date.now();
    await emitStep(sessionId, {
      id: openStep,
      title: "打开浏览器",
      status: "running",
      index: 1,
    });
    session = await getSession(sessionId, browserKey, agentKey, requestedRole);
    await emitStep(sessionId, {
      id: openStep,
      title: "打开浏览器",
      status: "done",
      index: 1,
      durationMs: Date.now() - started,
    });
  } else if (!session.authenticated) {
    const authResult = await authenticateContext(
      sessionId,
      session.connection,
      session.target,
      requestedRole ?? session.role,
    ).catch((error) => {
      if (requestedRole) throw error;
      return { ok: false, role: null };
    });
    session.authenticated = authResult.ok;
    session.role = authResult.role;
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
    try {
      await navigate(session.connection, session.target, normalized, 45_000);
    } catch (firstError) {
      const message = firstError instanceof Error ? firstError.message : String(firstError);
      if (!/timed out|ERR_CONNECTION|ERR_TIMED_OUT/i.test(message)) throw firstError;
      await sleep(1_200);
      await navigate(session.connection, session.target, normalized, 30_000);
    }
    await sleep(800);
    const pageSnapshot = await waitForRendered(session, 12_000);
    const screenshot = await capture(sessionId, session);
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
): Promise<{
  ok: boolean;
  text?: string;
  label?: string;
  tag?: string;
  isMenu?: boolean;
  rowHtml?: string;
  fieldHint?: string;
}> {
  return evaluate<{
    ok: boolean;
    text?: string;
    label?: string;
    tag?: string;
    isMenu?: boolean;
    rowHtml?: string;
    fieldHint?: string;
  }>(
    session.connection,
    session.target,
    `(() => {
      const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
      if (!el) return { ok: false };
      const role = el.getAttribute("role") || "";
      const menuItem = role === "menuitem" || el.closest('[role="menuitem"], [role="menu"]') !== null;
      const row = el.closest('tr, [role="row"], li, [data-row]');
      return {
        ok: true,
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.value || el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 120),
        label: (el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || (el.labels && el.labels[0] ? el.labels[0].innerText : "") || el.getAttribute("name") || el.id || el.getAttribute("title") || "").replace(/\\s+/g, " ").trim().slice(0, 80),
        fieldHint: [
          el.getAttribute("name"),
          el.id,
          el.getAttribute("placeholder"),
          el.getAttribute("aria-label"),
          el.labels && el.labels[0] ? el.labels[0].innerText : "",
        ]
          .filter(Boolean)
          .join(" ")
          .replace(/\\s+/g, " ")
          .trim()
          .slice(0, 160),
        isMenu: menuItem,
        rowHtml: row ? String(row.innerHTML || "").slice(0, 8000) : "",
      };
    })()`,
  );
}

const DESTRUCTIVE_ACTION_PATTERN =
  /\b(delete|purge|archive|remove|destroy|trash|void|deactivate)\b|删除|归档|销毁|移除|作废|永久删除/i;
const MUTATING_MENU_PATTERN =
  /^(cancel|approve|mark paid|convert to|clone to|merge|send|email)\b|取消|审批|标记已付|转换/i;
const OWNED_MARKER_HINT =
  /(timestamp|\$\{)|\d{4,}|[-_]\d|(?:disc|qa|rt|test|bench|tmp|auto)[-_]/i;
const CREATE_ACTION_PATTERN =
  /^(save|save & (close|new|continue)|create|submit|add|保存|创建|提交|新增)$/i;
const CONVERSION_ACTION_PATTERN =
  /^(convert|convert to|clone|clone to|duplicate|copy|merge|umwandeln|umwandeln in|konvertieren|duplizieren|kopieren)/i;

function resolvePendingCreatedUrl(session: BrowserSession, currentUrl?: string): void {
  if (
    session.pendingCreateFrom &&
    currentUrl &&
    currentUrl !== session.pendingCreateFrom &&
    !/\/(create|new)(\/|$|\?)/i.test(currentUrl)
  ) {
    session.createdUrls.add(currentUrl);
    session.pendingCreateFrom = undefined;
    void persistOwnership(session.sessionId, {
      ownedMarkers: session.ownedMarkers,
      createdUrls: session.createdUrls,
    });
  }
}

/**
 * Remember values that look like unique test data created in this run. Only
 * these markers allow destructive clicks on agent-created records.
 */
const NON_IDENTITY_FIELD_PATTERN =
  /\b(filter|search|query|sort|order|page|per[_-]?page|phone|fax|zip|postal|city|state|country|address|street|price|cost|amount|quantity|qty|discount|tax|date|time|note|notes|comment|description|url|website)\b|电话|地址|城市|邮编|价格|金额|数量|折扣|税|日期|备注|描述|筛选|搜索/i;

function rememberOwnedMarker(
  session: BrowserSession,
  text: string,
  fieldHint = "",
): void {
  if (fieldHint && NON_IDENTITY_FIELD_PATTERN.test(fieldHint)) return;
  const value = (text ?? "").replace(/\s+/g, " ").trim();
  if (value.length < 5 || value.length > 160) return;
  const letters = value.match(/[a-z]|[^ -~]/gi)?.length ?? 0;
  const digits = value.match(/\d/g)?.length ?? 0;
  const likelyUnique =
    OWNED_MARKER_HINT.test(value) ||
    (value.length >= 6 && letters >= 2 && digits >= 2);
  if (!likelyUnique) return;
  const normalized = value.toLowerCase();
  if (session.ownedMarkers.has(normalized)) return;
  session.ownedMarkers.add(normalized);
  void persistOwnership(session.sessionId, {
    ownedMarkers: session.ownedMarkers,
    createdUrls: session.createdUrls,
  });
}

async function assertOwnedDestructiveAction(
  session: BrowserSession,
  target: { text?: string; isMenu?: boolean },
  currentUrl?: string,
): Promise<void> {
  if (
    session.agentKey &&
    !["orchestrator"].includes(session.agentKey)
  ) {
    return;
  }
  const label = (target.text ?? "").replace(/\s+/g, " ").trim();
  const destructive =
    DESTRUCTIVE_ACTION_PATTERN.test(label) ||
    (target.isMenu && MUTATING_MENU_PATTERN.test(label));
  const saveOnEdit = CREATE_ACTION_PATTERN.test(label) && /\/edit(\/|$|\?)/i.test(currentUrl ?? "");
  if (!destructive && !saveOnEdit) return;
  const url = (currentUrl ?? "").split(/[?#]/)[0] ?? "";
  if (url && [...session.createdUrls].some((created) => {
    const base = created.split(/[?#]/)[0] ?? created;
    return url === base || url.startsWith(`${base}/`);
  })) {
    return;
  }
  const staticSegments = new Set([
    "edit",
    "create",
    "new",
    "view",
    "show",
    "details",
  ]);
  const createdIds = [...session.createdUrls]
    .map((created) => {
      const segments = (created.split(/[?#]/)[0] ?? "")
        .split("/")
        .filter(Boolean)
        .filter((segment) => !staticSegments.has(segment.toLowerCase()));
      return segments[segments.length - 1] ?? "";
    })
    .filter((id) => id.length >= 4)
    .map((id) => id.toLowerCase());
  const rowHtml = (session.lastRowHtml ?? "").toLowerCase();
  if (rowHtml && createdIds.some((id) => rowHtml.includes(id))) {
    return;
  }
  if (rowHtml && [...session.ownedMarkers].some((marker) => rowHtml.includes(marker))) {
    return;
  }
  if (session.ownedMarkers.size === 0) {
    throw new Error(
      "安全保护：只能修改/删除/归档/取消本次探索中用唯一前缀创建的测试数据；当前尚未在本会话创建任何带标记的数据，禁止对站点既有数据执行破坏性操作。",
    );
  }
  const pageText = await evaluate<string>(
    session.connection,
    session.target,
    "document.body ? document.body.innerText : ''",
  ).catch(() => "");
  const haystack = String(pageText ?? "").toLowerCase();
  const owned = [...session.ownedMarkers].some((marker) => haystack.includes(marker));
  if (!owned) {
    // Bulk selections / row checkboxes often carry the created record id in
    // the DOM while the visible row text has no prefix (for example a blank
    // form saved by a validation defect). Allow cleanup when the page HTML
    // contains an id from a record URL created in this session.
    const html = await evaluate<string>(
      session.connection,
      session.target,
      "document.body ? String(document.body.innerHTML).slice(0, 400000) : ''",
    ).catch(() => "");
    const htmlHaystack = String(html ?? "").toLowerCase();
    if (!createdIds.some((id) => htmlHaystack.includes(id))) {
      throw new Error(
        "安全保护：当前页面没有检测到本次探索创建的唯一前缀数据标记，禁止修改/删除/归档/取消站点既有数据。请先创建自己的前缀数据，再对它执行生命周期与清理操作。",
      );
    }
  }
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
  const before = await evaluate<{ url: string }>(
    session.connection,
    session.target,
    "({ url: location.href, title: document.title })",
  ).catch(() => null);
  const targetElement = await elementByRef(session, ref);
  const label = targetElement.label || targetElement.text || `元素 ${ref}`;
  await emitStep(sessionId, {
    id: stepId,
    title: `点击 ${label}`,
    status: "running",
    pageUrl: before?.url,
    index,
  });
  try {
    if (!targetElement.ok) throw new Error(`没有找到元素 ref=${ref}，请先 snapshot。`);
    resolvePendingCreatedUrl(session, before?.url);
    if (/^(actions|more|\.\.\.|…|操作|更多)$/i.test(label.trim())) {
      session.lastRowHtml = targetElement.rowHtml ?? "";
    }
    await assertOwnedDestructiveAction(session, targetElement, before?.url);
    if (CREATE_ACTION_PATTERN.test(label.trim())) {
      const currentPath = (before?.url ?? "").split(/[?#]/)[0] ?? "";
      const ownCreatedUrl = [...session.createdUrls].some((created) => {
        const base = created.split(/[?#]/)[0] ?? created;
        return currentPath === base || currentPath.startsWith(`${base}/`);
      });
      if (
        /\/(settings|admin|configuration|preferences)(\/|$)/i.test(currentPath) &&
        !ownCreatedUrl
      ) {
        // Allow creating a brand-new record on settings/admin pages when the
        // form carries this session's unique data marker; still block edits to
        // pre-existing site configuration.
        const formValues = await evaluate<string>(
          session.connection,
          session.target,
          `(() => {
            const parts = [];
            document.querySelectorAll("input,textarea,select,[contenteditable='true']").forEach((el) => {
              if ("value" in el && typeof el.value === "string") parts.push(el.value);
              if (el.getAttribute("contenteditable") === "true") parts.push(el.innerText || "");
              if (el.tagName === "SELECT" && el.selectedOptions) {
                parts.push(...Array.from(el.selectedOptions).map((option) => option.textContent || ""));
              }
            });
            return parts.join(" ").toLowerCase();
          })()`,
        ).catch(() => "");
        const hasOwnedMarker = [...session.ownedMarkers].some((marker) =>
          String(formValues ?? "").includes(marker),
        );
        if (!hasOwnedMarker) {
          throw new Error(
            "安全保护：设置/管理页面属于站点既有配置，探索阶段不得保存修改；只有表单中包含本会话唯一自建数据前缀时才允许保存。",
          );
        }
      }
    }
    if (CONVERSION_ACTION_PATTERN.test(label.trim())) {
      session.conversionPending = true;
    }
    const clicked = await evaluate<{ ok: boolean; x?: number; y?: number }>(
      session.connection,
      session.target,
      `(() => {
        const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
        if (!el) return { ok: false };
        el.scrollIntoView({ block: "center", inline: "center" });
        const rect = el.getBoundingClientRect();
        const x = Math.max(1, Math.min(window.innerWidth - 1, rect.left + rect.width / 2));
        const y = Math.max(1, Math.min(window.innerHeight - 1, rect.top + rect.height / 2));
        return { ok: true, x, y };
      })()`,
    );
    if (!clicked.ok) throw new Error(`点击 ref=${ref} 失败`);
    const point =
      typeof clicked.x === "number" && typeof clicked.y === "number"
        ? { x: clicked.x, y: clicked.y }
        : undefined;
    if (point) {
      // Real CDP mouse events trigger hover/focus/blur/pointer handlers and
      // behave like a human click (menus, comboboxes, labels, links).
      await session.connection
        .send(
          "Input.dispatchMouseEvent",
          { type: "mouseMoved", x: point.x, y: point.y },
          session.target.sessionId,
        )
        .catch(() => undefined);
      await sleep(30);
      await session.connection
        .send(
          "Input.dispatchMouseEvent",
          {
            type: "mousePressed",
            x: point.x,
            y: point.y,
            button: "left",
            clickCount: 1,
          },
          session.target.sessionId,
        )
        .catch(() => undefined);
      await sleep(40);
      await session.connection
        .send(
          "Input.dispatchMouseEvent",
          {
            type: "mouseReleased",
            x: point.x,
            y: point.y,
            button: "left",
            clickCount: 1,
          },
          session.target.sessionId,
        )
        .catch(() => undefined);
    } else {
      await evaluate(
        session.connection,
        session.target,
        `(() => {
          const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
          if (el) el.click();
          return true;
        })()`,
      );
    }
    await sleep(1_200);
    const pageSnapshot = await waitForRendered(session, 6_000);
    if (CREATE_ACTION_PATTERN.test(label) && before?.url) {
      if (pageSnapshot.url && pageSnapshot.url !== before.url) {
        session.createdUrls.add(pageSnapshot.url);
        session.pendingCreateFrom = undefined;
      } else if (/\/(create|new)(\/|$|\?)/i.test(before.url)) {
        session.pendingCreateFrom = before.url;
      }
    }
    if (
      session.conversionPending &&
      before?.url &&
      pageSnapshot.url &&
      pageSnapshot.url !== before.url
    ) {
      session.createdUrls.add(pageSnapshot.url);
      session.conversionPending = false;
    }
    const screenshot = await capture(sessionId, session);
    await emitStep(sessionId, {
      id: stepId,
      title: `点击 ${label}`,
      status: "done",
      pageUrl: pageSnapshot.url,
      screenshot,
      detail: summarizeSnapshot(pageSnapshot),
      index,
      durationMs: Date.now() - started,
      ...(point ? { point } : {}),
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
      title: `点击 ${label}`,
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
  const before = await evaluate<{ url: string }>(
    session.connection,
    session.target,
    "({ url: location.href, title: document.title })",
  ).catch(() => null);
  const targetElement = await elementByRef(session, ref);
  const label = targetElement.label || targetElement.text || `元素 ${ref}`;
  await emitStep(sessionId, {
    id: stepId,
    title: `填写 ${label}`,
    status: "running",
    pageUrl: before?.url,
    index,
  });
  try {
    if (!targetElement.ok) throw new Error(`没有找到元素 ref=${ref}，请先 snapshot。`);
    resolvePendingCreatedUrl(session, before?.url);
    const prepared = await evaluate<{
      ok: boolean;
      reason?: string;
      kind?: string;
      keepOpen?: boolean;
    }>(
      session.connection,
      session.target,
      `(() => {
        const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
        if (!el) return { ok: false, reason: "not_found" };
        const tag = el.tagName;
        const editable =
          tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
        if (!editable) return { ok: false, reason: "not_editable:" + tag };
        if (el.disabled || el.readOnly) return { ok: false, reason: "disabled_or_readonly:" + tag };
        el.scrollIntoView({ block: "center", inline: "center" });
        el.focus();
        if (tag === "SELECT") return { ok: true, kind: "select" };
        const role = (el.getAttribute("role") || "").toLowerCase();
        const hint = [el.className, el.id, el.getAttribute("name"), el.getAttribute("placeholder"), el.getAttribute("aria-label")]
          .filter(Boolean)
          .join(" ");
        const keepOpen =
          role === "combobox" ||
          el.getAttribute("aria-autocomplete") === "list" ||
          el.getAttribute("aria-expanded") === "true" ||
          /react-select|combobox|autocomplete|autocomplete__input|search/i.test(hint);
        if (el.isContentEditable === true && tag !== "INPUT" && tag !== "TEXTAREA") {
          const range = document.createRange();
          range.selectNodeContents(el);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          return { ok: true, kind: "contenteditable", keepOpen };
        }
        try { if (typeof el.select === "function") el.select(); } catch {}
        return { ok: true, kind: tag === "TEXTAREA" ? "textarea" : "input", keepOpen };
      })()`,
    );
    if (!prepared.ok) {
      throw new Error(
        `填写 ref=${ref} 失败（${prepared.reason ?? "unknown"}）：目标 ${label} 不是可输入字段；要点击它请使用 action=click。`,
      );
    }
    if (prepared.kind === "select") {
      await evaluate(
        session.connection,
        session.target,
        `(() => {
          const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
          if (!el) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
          if (setter) setter.call(el, ${JSON.stringify(text)});
          else el.value = ${JSON.stringify(text)};
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          el.blur();
          return true;
        })()`,
      );
    } else {
      // Use trusted CDP text insertion so framework-controlled inputs
      // (React/Vue controlled components listening for native input events)
      // actually update their state. Fall back to a DOM setter only if the
      // protocol call is unavailable.
      let inserted = false;
      try {
        await session.connection.send(
          "Input.insertText",
          { text },
          session.target.sessionId,
        );
        inserted = true;
      } catch {
        inserted = false;
      }
      await evaluate(
        session.connection,
        session.target,
        `(() => {
          const el = document.querySelector('[data-brp-ref="${Math.trunc(ref)}"]');
          if (!el) return false;
          if (!${inserted ? "true" : "false"}) {
            if (el.isContentEditable === true && el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") {
              el.textContent = ${JSON.stringify(text)};
            } else {
              const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
              if (setter) setter.call(el, ${JSON.stringify(text)});
              else el.value = ${JSON.stringify(text)};
            }
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          }
          if (!${prepared.keepOpen ? "true" : "false"}) {
            try { el.blur(); } catch {}
          }
          return true;
        })()`,
      );
    }
    rememberOwnedMarker(session, text, targetElement.fieldHint ?? "");
    if (prepared.keepOpen && !submit) {
      // Custom combobox/autocomplete inputs (react-select/headless UI) often
      // render no options until an actual keyboard interaction. A real
      // ArrowDown opens the menu so the following snapshot can expose the
      // options as clickable refs.
      await session.connection
        .send(
          "Input.dispatchKeyEvent",
          {
            type: "rawKeyDown",
            key: "ArrowDown",
            code: "ArrowDown",
            windowsVirtualKeyCode: 40,
            nativeVirtualKeyCode: 40,
          },
          session.target.sessionId,
        )
        .catch(() => undefined);
      await session.connection
        .send(
          "Input.dispatchKeyEvent",
          {
            type: "keyUp",
            key: "ArrowDown",
            code: "ArrowDown",
            windowsVirtualKeyCode: 40,
            nativeVirtualKeyCode: 40,
          },
          session.target.sessionId,
        )
        .catch(() => undefined);
      await sleep(250);
    }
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
      await sleep(350);
    }
    const screenshot = await capture(sessionId, session);
    const pageSnapshot = await snapshot(session);
    await emitStep(sessionId, {
      id: stepId,
      title: `填写 ${label}`,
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
      title: `填写 ${label}`,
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
  const pageSnapshot = await waitForRendered(session, 4_000);
  resolvePendingCreatedUrl(session, pageSnapshot.url);
  const screenshot = await capture(sessionId, session);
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
  if (session.liveTimer) clearTimeout(session.liveTimer);
  if (liveOwner.get(session.sessionId) === key) liveOwner.delete(session.sessionId);
  clearSharedGroupIfIdle(session.sessionId);
  if (session.bridgeMode) {
    session.connection.close();
    return;
  }
  await session.connection
    .send("Page.stopScreencast", {}, session.target.sessionId)
    .catch(() => undefined);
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
  connection: CdpLike;
  target: CdpTarget;
  bridgeMode?: boolean;
  liveTimer?: NodeJS.Timeout;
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
