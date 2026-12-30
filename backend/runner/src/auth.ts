import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { chromium, request, type BrowserContext } from "playwright";

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;
import { environments, executions, secrets } from "@reintest/db";
import {
  DEFAULT_ROLE_NAME,
  environmentRoleNames,
  filterScriptVariables,
  normalizeRoleKey,
  roleDisplayName,
} from "@reintest/shared";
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
  // 005: only allowlisted, non-secret scalar custom variables may enter the
  // runner payload / script environment. `login` and `sources` are never
  // exposed; legacy safe variables remain supported via the shared allowlist.
  return filterScriptVariables(value ?? {}).accepted;
}

export interface ExecutionAuthContext {
  /** Accounts keyed by normalizeRoleKey(roleName). */
  accounts: Record<string, TestAccount>;
  /** First configured role name (or "default" for legacy environments). */
  defaultRole: string;
  /** Configured role display names (legacy environments → ["default"]). */
  roles: string[];
  environmentVariables: Record<string, string>;
  /** Whether the environment is configured to require login credentials. */
  authRequired: boolean;
}

export interface ResolvedAccount {
  roleName: string;
  account: TestAccount | null;
}

function emptyAuthContext(roles: string[] = [DEFAULT_ROLE_NAME]): ExecutionAuthContext {
  return {
    accounts: {},
    defaultRole: roles[0] ?? DEFAULT_ROLE_NAME,
    roles,
    environmentVariables: {},
    authRequired: false,
  };
}

export function resolveAccountForRole(
  context: ExecutionAuthContext,
  caseRole?: string | null,
): ResolvedAccount {
  const configured = context.roles?.length ? context.roles : [context.defaultRole || DEFAULT_ROLE_NAME];
  const fallbackKey = normalizeRoleKey(context.defaultRole) || normalizeRoleKey(configured[0]) || DEFAULT_ROLE_NAME;
  const requestedKey = normalizeRoleKey(caseRole);
  let roleName = context.defaultRole || configured[0] || DEFAULT_ROLE_NAME;
  if (requestedKey) {
    const match = configured.find((name) => normalizeRoleKey(name) === requestedKey);
    if (match) {
      roleName = match;
    } else if (requestedKey.toLowerCase() === DEFAULT_ROLE_NAME) {
      // Legacy "default" request resolves to the environment's default role.
      roleName = fallbackKey === DEFAULT_ROLE_NAME
        ? DEFAULT_ROLE_NAME
        : configured.find((name) => normalizeRoleKey(name) === fallbackKey) ?? roleName;
    }
  }
  const account = context.accounts[normalizeRoleKey(roleName)] ?? null;
  if (!account && context.authRequired) {
    throw new AuthSetupError(
      `角色「${roleDisplayName(roleName)}」缺少测试账号。请在项目 Setup 中为该角色添加完整的用户名和密码。`,
    );
  }
  return { roleName, account };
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
    return emptyAuthContext();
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
    return emptyAuthContext();
  }
  const roles = environmentRoleNames(environment);
  const defaultRole = roles[0] ?? DEFAULT_ROLE_NAME;
  const variables = (environment.variables ?? {}) as Record<string, unknown> & {
    login?: LoginSelectors;
  };
  const environmentVariables = stringifyEnvironmentVariables(variables);
  if (environment.authType !== "basic" && environment.authType !== "test_account") {
    return {
      accounts: {},
      defaultRole,
      roles,
      environmentVariables,
      authRequired: false,
    };
  }
  const rows = await db
    .select()
    .from(secrets)
    .where(eq(secrets.environmentId, environment.id));
  const rowsByRole = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = normalizeRoleKey(row.role) || DEFAULT_ROLE_NAME;
    const bucket = rowsByRole.get(key) ?? [];
    bucket.push(row);
    rowsByRole.set(key, bucket);
  }
  const baseUrl = environment.baseUrl.replace(/\/+$/, "");
  const accounts: Record<string, TestAccount> = {};
  for (const roleName of roles) {
    const key = normalizeRoleKey(roleName) || DEFAULT_ROLE_NAME;
    const roleRows = rowsByRole.get(key) ?? [];
    const usernameRow = roleRows.find((row) => row.kind === "username");
    const passwordRow = roleRows.find((row) => row.kind === "password");
    // Skip roles that do not have a complete credential pair; the selected
    // role is validated later with a role-specific AuthSetupError.
    if (!usernameRow || !passwordRow) continue;
    accounts[key] = {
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
      baseUrl,
      variables: environmentVariables,
      login: variables.login,
    };
  }
  return {
    accounts,
    defaultRole,
    roles,
    environmentVariables,
    authRequired: true,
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
