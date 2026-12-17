import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { chromium, request, type BrowserContext } from "playwright";

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;
import { environments, executions, secrets } from "@reintest/db";
import { db } from "./db.js";
import { env } from "./env.js";
import { decryptSecret } from "./secret-crypto.js";

export class AuthSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthSetupError";
  }
}

export interface LoginSelectors {
  url?: string;
  usernameSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
}

export interface TestAccount {
  username: string;
  password: string;
  baseUrl: string;
  variables: Record<string, string>;
  login?: LoginSelectors;
}

const USERNAME_SELECTORS = [
  'input[type="email"]',
  'input[name*="user" i]',
  'input[name*="email" i]',
  'input[autocomplete="username"]',
  "#username",
  "#email",
];

const PASSWORD_SELECTORS = ['input[type="password"]', 'input[name*="pass" i]'];

export function stringifyEnvironmentVariables(
  value: Record<string, unknown> | null | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (key === "login") continue;
    if (
      typeof entry === "string" ||
      typeof entry === "number" ||
      typeof entry === "boolean"
    ) {
      out[key] = String(entry);
    } else if (entry !== null && entry !== undefined) {
      out[key] = JSON.stringify(entry);
    }
  }
  return out;
}

export interface ExecutionAuthContext {
  account: TestAccount | null;
  environmentVariables: Record<string, string>;
}

export async function loadExecutionAuthContext(
  executionId: string,
  projectId: string,
): Promise<ExecutionAuthContext> {
  const [execution] = await db
    .select({ environmentId: executions.environmentId })
    .from(executions)
    .where(eq(executions.id, executionId))
    .limit(1);
  if (!execution?.environmentId) {
    return { account: null, environmentVariables: {} };
  }
  const [environment] = await db
    .select()
    .from(environments)
    .where(
      and(
        eq(environments.id, execution.environmentId),
        eq(environments.projectId, projectId),
      ),
    )
    .limit(1);
  if (!environment) {
    return { account: null, environmentVariables: {} };
  }
  const variables = (environment.variables ?? {}) as Record<string, unknown> & {
    login?: LoginSelectors;
  };
  const environmentVariables = stringifyEnvironmentVariables(variables);
  if (environment.authType !== "basic" && environment.authType !== "test_account") {
    return { account: null, environmentVariables };
  }
  const rows = await db
    .select()
    .from(secrets)
    .where(eq(secrets.environmentId, environment.id));
  const usernameRow = rows.find((row) => row.kind === "username");
  const passwordRow = rows.find((row) => row.kind === "password");
  if (!usernameRow && !passwordRow) {
    throw new AuthSetupError(
      "环境配置为需要登录，但没有保存测试账号。请在项目 Setup 中添加测试账号。",
    );
  }
  if (!usernameRow || !passwordRow) {
    throw new AuthSetupError("测试账号不完整：缺少用户名或密码。");
  }
  return {
    account: {
      username: decryptSecret(
        usernameRow.ciphertext,
        usernameRow.iv,
        env.secretMasterKey,
      ),
      password: decryptSecret(
        passwordRow.ciphertext,
        passwordRow.iv,
        env.secretMasterKey,
      ),
      baseUrl: environment.baseUrl.replace(/\/+$/, ""),
      variables: environmentVariables,
      login: variables.login,
    },
    environmentVariables,
  };
}

const AUTH_CACHE_TTL_MS = Math.max(
  30_000,
  Number(process.env.AUTH_STATE_CACHE_TTL_MS ?? 30 * 60 * 1000) || 30 * 60 * 1000,
);

function authCacheKey(account: TestAccount): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        baseUrl: account.baseUrl,
        username: account.username,
        password: account.password,
        login: account.login ?? null,
      }),
    )
    .digest("hex");
}

function authCacheDir(): string {
  return join(tmpdir(), "reintest-auth-cache");
}

function authCacheFile(account: TestAccount): string {
  return join(authCacheDir(), `${authCacheKey(account)}.json`);
}

function stateCipherKey(): Buffer {
  return createHash("sha256").update(env.secretMasterKey).digest();
}

function encryptStorageState(state: StorageState): { data: string; iv: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", stateCipherKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(state), "utf8"),
    cipher.final(),
  ]);
  return {
    data: Buffer.concat([encrypted, cipher.getAuthTag()]).toString("base64"),
    iv: iv.toString("base64"),
  };
}

function decryptStorageState(data: string, iv: string): StorageState {
  const raw = Buffer.from(data, "base64");
  if (raw.length <= 16) throw new Error("invalid cached storage state");
  const tag = raw.subarray(raw.length - 16);
  const body = raw.subarray(0, raw.length - 16);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    stateCipherKey(),
    Buffer.from(iv, "base64"),
  );
  decipher.setAuthTag(tag);
  const json = Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  return JSON.parse(json) as StorageState;
}

async function storageStateIsAlive(
  account: TestAccount,
  state: StorageState,
): Promise<boolean> {
  if (!state.cookies.length && !(state.origins ?? []).some((item) => (item.localStorage ?? []).length > 0)) {
    return false;
  }
  try {
    const client = await request.newContext({
      storageState: state,
      ignoreHTTPSErrors: true,
    });
    try {
      const response = await client.get(account.baseUrl, { timeout: 5_000 });
      if (!response.ok()) return false;
      try {
        const pathname = new URL(response.url()).pathname.toLowerCase();
        if (/(^|\/)(login|signin|sign-in|auth)(\/|$)/.test(pathname)) return false;
      } catch {
        // ignore URL parsing issues
      }
      const html = await response.text();
      if (/<input[^>]+type=["']password["']/i.test(html.slice(0, 300_000))) {
        return false;
      }
      return true;
    } finally {
      await client.dispose();
    }
  } catch {
    return false;
  }
}

export async function readCachedStorageState(
  account: TestAccount,
): Promise<StorageState | null> {
  if (!env.secretMasterKey) return null;
  const file = authCacheFile(account);
  try {
    const raw = JSON.parse(await readFile(file, "utf8")) as {
      data?: string;
      iv?: string;
      expiresAt?: number;
    };
    if (
      !raw.data ||
      !raw.iv ||
      typeof raw.expiresAt !== "number" ||
      raw.expiresAt <= Date.now()
    ) {
      await unlink(file).catch(() => undefined);
      return null;
    }
    const state = decryptStorageState(raw.data, raw.iv);
    if (!(await storageStateIsAlive(account, state))) {
      await unlink(file).catch(() => undefined);
      return null;
    }
    // Sliding expiry: keep active reruns warm without reviving dead sessions.
    await writeCachedStorageState(account, state).catch(() => undefined);
    return state;
  } catch {
    return null;
  }
}

async function writeCachedStorageState(
  account: TestAccount,
  state: StorageState,
): Promise<void> {
  if (!env.secretMasterKey) return;
  const dir = authCacheDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = authCacheFile(account);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(
    temp,
    JSON.stringify({
      ...encryptStorageState(state),
      expiresAt: Date.now() + AUTH_CACHE_TTL_MS,
    }),
    { mode: 0o600 },
  );
  await rename(temp, file);
}

export async function invalidateCachedStorageState(account: TestAccount): Promise<void> {
  await unlink(authCacheFile(account)).catch(() => undefined);
}

export async function loginAndCaptureStorageState(
  account: TestAccount,
): Promise<StorageState> {
  const loginUrl = account.login?.url || account.baseUrl;
  if (!loginUrl) throw new AuthSetupError("测试账号没有可用的登录地址。");

  const browser = await chromium.launch({ headless: env.headless });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    // The login URL may legitimately redirect to an SSO/Keycloak origin before
    // returning to the app. Do not abort cross-origin main-frame navigation:
    // doing so leaves the runner on a blank login page and breaks every
    // authenticated case for providers such as Keycloak.
    await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });

    const usernameSelector = account.login?.usernameSelector;
    const username = usernameSelector
      ? page.locator(usernameSelector).first()
      : page.locator(USERNAME_SELECTORS.join(", ")).first();
    const password = page
      .locator(account.login?.passwordSelector ?? PASSWORD_SELECTORS.join(", "))
      .first();

    try {
      await password.waitFor({ state: "visible", timeout: 15_000 });
    } catch {
      throw new AuthSetupError("登录页没有找到密码输入框，可能需要手动登录或 SSO。");
    }
    if (await username.count()) {
      await username.fill(account.username);
    }
    await password.fill(account.password);

    const submitSelector = account.login?.submitSelector;
    if (submitSelector) {
      await page.locator(submitSelector).first().click();
    } else {
      const submit = page
        .locator('button[type="submit"], input[type="submit"]')
        .first();
      if (await submit.count()) {
        await submit.click();
      } else {
        await password.press("Enter");
      }
    }

    // Wait for the login form to disappear (navigation or SPA route change)
    // instead of a fixed networkidle + 1s sleep: SSO redirects and polling
    // apps rarely reach networkidle, while a successful login hides the form
    // almost immediately.
    await password.waitFor({ state: "hidden", timeout: 15_000 }).catch(() => undefined);

    if (await password.isVisible().catch(() => false)) {
      throw new AuthSetupError("登录没有成功：登录表单仍然可见。");
    }
    const hasSession = (state: StorageState) =>
      state.cookies.length > 0 ||
      (state.origins ?? []).some((item) => (item.localStorage ?? []).length > 0);
    let state = await context.storageState();
    // The app may persist the session just after navigation; poll briefly for it.
    for (let attempt = 0; attempt < 25 && !hasSession(state); attempt += 1) {
      await page.waitForTimeout(100);
      state = await context.storageState();
    }
    if (!hasSession(state)) {
      throw new AuthSetupError("登录没有产生可复用的会话。");
    }
    await writeCachedStorageState(account, state).catch(() => undefined);
    return state;
  } finally {
    await browser.close();
  }
}
