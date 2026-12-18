import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  buildMinimalHostEnv,
  buildRedactor,
  buildRunnerEnv,
  collectSecretValues,
} from "@reintest/shared";
import type { EnvironmentCredentials } from "./environment-context.js";

const LOGIN_HELPER = String.raw`
import asyncio
import os
import re
import sys

from playwright.async_api import async_playwright


async def main() -> None:
    base = os.environ["BASE_URL"].rstrip("/")
    login_url = os.environ.get("LOGIN_URL") or base + "/login"
    username = os.environ["TEST_USERNAME"]
    password = os.environ["TEST_PASSWORD"]
    out = os.environ["STORAGE_STATE_OUT"]
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": 1440, "height": 900})
        page = await context.new_page()
        page.set_default_timeout(20_000)
        await page.goto(login_url, wait_until="domcontentloaded")
        username_selector = os.environ.get("LOGIN_USERNAME_SELECTOR") or 'input[name="email"], input[type="email"], #email'
        email = page.locator(username_selector).first
        if await email.count() == 0:
            email = page.get_by_label(re.compile(r"Email|邮箱|用户名|Username", re.I)).first
        await email.fill(username)
        password_selector = os.environ.get("LOGIN_PASSWORD_SELECTOR") or 'input[name="password"], input[type="password"], #password'
        secret = page.locator(password_selector).first
        if await secret.count() == 0:
            secret = page.get_by_label(re.compile(r"Password|密码", re.I)).first
        await secret.fill(password)
        submit_selector = os.environ.get("LOGIN_SUBMIT_SELECTOR") or ""
        if submit_selector:
            submit = page.locator(submit_selector).first
        else:
            submit = page.locator('button[type="submit"], input[type="submit"]').first
        if await submit.count() == 0:
            submit = page.get_by_role(
                "button", name=re.compile(r"Log ?In|Sign ?In|登录", re.I)
            ).first
        await submit.click()
        await page.wait_for_url(
            lambda url: "/login" not in url and "/password" not in url,
            timeout=30_000,
        )
        await context.storage_state(path=out)
        await browser.close()


asyncio.run(main())
`;

const storageStatePromises = new Map<
  string,
  { promise: Promise<string>; expiresAt: number }
>();
const VERIFY_STATE_TTL_MS = Math.max(
  30_000,
  Number(process.env.VERIFY_STATE_CACHE_TTL_MS ?? 30 * 60 * 1000) || 30 * 60 * 1000,
);

function verifyStateKey(credentials: EnvironmentCredentials): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        id: credentials.id,
        baseUrl: credentials.baseUrl,
        loginUrl: credentials.loginUrl,
        username: credentials.username,
        password: credentials.password,
        login: credentials.login ?? null,
      }),
    )
    .digest("hex");
}

function verifyRedactor(credentials: EnvironmentCredentials): (text: string) => string {
  return buildRedactor(
    collectSecretValues({
      baseUrl: credentials.baseUrl,
      loginUrl: credentials.loginUrl,
      username: credentials.username,
      password: credentials.password,
      variables: credentials.variables,
      hostEnv: process.env,
    }),
  );
}

export async function getStorageState(
  credentials: EnvironmentCredentials,
): Promise<string> {
  return loginState(credentials, credentials.id);
}

export async function getIsolatedStorageState(
  credentials: EnvironmentCredentials,
): Promise<string> {
  return loginState(credentials, `isolated-${Date.now()}-${Math.random()}`);
}

async function loginState(
  credentials: EnvironmentCredentials,
  cacheKey: string,
): Promise<string> {
  const key =
    cacheKey === credentials.id
      ? verifyStateKey(credentials)
      : `${cacheKey}:${verifyStateKey(credentials)}`;
  const existing = storageStatePromises.get(key);
  if (existing && existing.expiresAt > Date.now()) return existing.promise;
  const promise = (async () => {
    const stateDir = resolve(tmpdir(), "reintest-verify-state", key);
    await mkdir(stateDir, { recursive: true });
    const out = resolve(stateDir, "storage-state.json");
    const helper = resolve(stateDir, "login-state.py");
    await writeFile(helper, LOGIN_HELPER, "utf8");
    const env: Record<string, string> = {
      ...buildMinimalHostEnv(process.env),
      BASE_URL: credentials.baseUrl,
      LOGIN_URL: credentials.loginUrl ?? "",
      TEST_USERNAME: credentials.username ?? "",
      TEST_PASSWORD: credentials.password ?? "",
      STORAGE_STATE_OUT: out,
    };
    if (credentials.login?.usernameSelector) {
      env.LOGIN_USERNAME_SELECTOR = credentials.login.usernameSelector;
    }
    if (credentials.login?.passwordSelector) {
      env.LOGIN_PASSWORD_SELECTOR = credentials.login.passwordSelector;
    }
    if (credentials.login?.submitSelector) {
      env.LOGIN_SUBMIT_SELECTOR = credentials.login.submitSelector;
    }
    const result = await runProcess("python3", [helper], env, 60_000);
    if (result.code !== 0) {
      const redact = verifyRedactor(credentials);
      throw new Error(`login state failed: ${redact(result.output).slice(-1200)}`);
    }
    return out;
  })();
  storageStatePromises.set(key, {
    promise,
    expiresAt: Date.now() + VERIFY_STATE_TTL_MS,
  });
  void promise.catch(() => storageStatePromises.delete(key));
  return promise;
}

export function runProcess(
  command: string,
  args: string[],
  extraEnv: Record<string, string>,
  timeoutMs: number,
): Promise<{ code: number | null; output: string }> {
  return new Promise((done) => {
    const child = spawn(command, args, {
      env: { ...buildMinimalHostEnv(process.env), ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const append = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > 20_000) output = output.slice(-20_000);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      done({ code: 1, output: `${output}\n${String(error)}` });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, output });
    });
  });
}

export interface ScriptVerificationInput {
  caseKey: string;
  code: string;
  credentials: EnvironmentCredentials;
  needsLoggedOut: boolean;
}

export interface ScriptVerificationResult {
  ok: boolean;
  output: string;
}

/**
 * Run a freshly generated script once against the real environment before the
 * run starts. This follows Playwright's generator -> healer loop: broken
 * locators and script errors are caught and repaired at generation time
 * instead of becoming a false product failure in the report.
 */
export async function verifyGeneratedScript(
  input: ScriptVerificationInput,
): Promise<ScriptVerificationResult> {
  const dir = await mkdtemp(resolve(tmpdir(), "reintest-verify-"));
  try {
    await mkdir(dir, { recursive: true });
    const scriptPath = resolve(dir, "generated-test.py");
    await writeFile(scriptPath, input.code, "utf8");
    let storageStatePath: string | null = null;
    if (
      !input.needsLoggedOut &&
      input.credentials.username &&
      input.credentials.password
    ) {
      try {
        storageStatePath = /logout|登出|sign\s*out/i.test(input.caseKey)
          ? await getIsolatedStorageState(input.credentials)
          : await getStorageState(input.credentials);
      } catch (error) {
        const redact = verifyRedactor(input.credentials);
        return {
          ok: false,
          output: redact(
            `login setup failed: ${error instanceof Error ? error.message : String(error)}`,
          ),
        };
      }
    }
    const built = buildRunnerEnv({
      baseUrl: input.credentials.baseUrl,
      loginUrl: input.credentials.loginUrl,
      username: input.credentials.username,
      password: input.credentials.password,
      storageStatePath,
      variables: input.credentials.variables,
      hostEnv: process.env,
    });
    const redact = verifyRedactor(input.credentials);
    const result = await runProcess(
      "python3",
      [scriptPath],
      built.env,
      120_000,
    );
    return { ok: result.code === 0, output: redact(result.output) };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
