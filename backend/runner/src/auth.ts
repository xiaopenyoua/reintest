import { and, eq } from "drizzle-orm";
import { chromium, type BrowserContext } from "playwright";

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

export async function loadTestAccountForExecution(
  executionId: string,
  projectId: string,
): Promise<TestAccount | null> {
  const [execution] = await db
    .select({ environmentId: executions.environmentId })
    .from(executions)
    .where(eq(executions.id, executionId))
    .limit(1);
  if (!execution?.environmentId) return null;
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
  if (!environment) return null;
  if (environment.authType !== "basic" && environment.authType !== "test_account") {
    return null;
  }
  const rows = await db
    .select()
    .from(secrets)
    .where(eq(secrets.environmentId, environment.id));
  const usernameRow = rows.find((row) => row.kind === "username");
  const passwordRow = rows.find((row) => row.kind === "password");
  if (!usernameRow && !passwordRow) {
    if (environment.authType === "basic" || environment.authType === "test_account") {
      throw new AuthSetupError(
        "环境配置为需要登录，但没有保存测试账号。请在项目 Setup 中添加测试账号。",
      );
    }
    return null;
  }
  if (!usernameRow || !passwordRow) {
    throw new AuthSetupError("测试账号不完整：缺少用户名或密码。");
  }
  const variables = (environment.variables ?? {}) as Record<string, unknown> & {
    login?: LoginSelectors;
  };
  return {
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
    variables: stringifyEnvironmentVariables(variables),
    login: variables.login,
  };
}

export async function loadEnvironmentVariablesForExecution(
  executionId: string,
  projectId: string,
): Promise<Record<string, string>> {
  const [execution] = await db
    .select({ environmentId: executions.environmentId })
    .from(executions)
    .where(eq(executions.id, executionId))
    .limit(1);
  if (!execution?.environmentId) return {};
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
  return stringifyEnvironmentVariables(
    (environment?.variables ?? {}) as Record<string, unknown>,
  );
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

    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(1_000);

    if (await password.isVisible().catch(() => false)) {
      throw new AuthSetupError("登录没有成功：登录表单仍然可见。");
    }
    const state = await context.storageState();
    const hasSession =
      state.cookies.length > 0 ||
      (state.origins ?? []).some((item) => (item.localStorage ?? []).length > 0);
    if (!hasSession) {
      throw new AuthSetupError("登录没有产生可复用的会话。");
    }
    return state;
  } finally {
    await browser.close();
  }
}
