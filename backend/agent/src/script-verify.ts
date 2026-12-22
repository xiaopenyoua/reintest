import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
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
        context = await browser.new_context(
            viewport={"width": 1440, "height": 900},
            locale=os.environ.get("PAGE_LOCALE") or "zh-CN",
        )
        page = await context.new_page()
        page.set_default_timeout(20_000)
        await page.goto(login_url, wait_until="domcontentloaded")
        username_selector = os.environ.get("LOGIN_USERNAME_SELECTOR") or 'input[name="email"], input[type="email"], #email, input[name="username"], #username'
        email = page.locator(username_selector).first
        if await email.count() == 0:
            email = page.get_by_label(re.compile(r"Email|邮箱|用户名|Username", re.I)).first
        if await email.count() == 0:
            email = page.get_by_placeholder(re.compile(r"Email|邮箱|用户名|Username", re.I)).first
        if await email.count() == 0:
            email = page.locator('input[type="text"]').first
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
        last_url = None
        stable = 0
        for _ in range(60):
            current = page.url
            still_auth = (
                "/login" in current
                or "/password" in current
                or "/protocol/openid-connect/auth" in current
                or "code=" in current
            )
            if still_auth:
                stable = 0
            elif current == last_url:
                stable += 1
                if stable >= 2:
                    break
            else:
                stable = 0
            last_url = current
            await asyncio.sleep(0.5)
        try:
            await page.wait_for_load_state("networkidle", timeout=8_000)
        except Exception:
            pass
        await context.storage_state(path=out)
        await browser.close()


asyncio.run(main())
`;

/**
 * Verification harness: executes a generated script's run_test() with
 * instrumentation that records what the page actually looked like at the
 * moment of failure (URL, title, visible text, ARIA snapshot, interactive
 * elements, console errors, failed requests, screenshot). The saved script is
 * never modified; an instrumented copy is compiled in memory.
 */
const VERIFY_HARNESS = String.raw`
import asyncio
import json
import os
import re
import sys
import time
import traceback
from pathlib import Path

RESULT_PATH = os.environ["VERIFY_RESULT_PATH"]
SCRIPT_PATH = os.environ["VERIFY_SCRIPT_PATH"]
OUT_DIR = Path(os.environ["VERIFY_OUTPUT_DIR"])

STATE = {"captured": False, "snapshot": None}

_ELEMENTS_JS = r"""
() => {
  const selector = 'a,button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[contenteditable="true"]';
  const nodes = Array.from(document.querySelectorAll(selector)).filter((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  });
  return nodes.slice(0, 60).map((el) => {
    const tag = (el.tagName || '').toLowerCase();
    const isInput = tag === 'input' || tag === 'textarea';
    const inner = isInput ? '' : String(el.innerText || '');
    const name = String(
      el.getAttribute('aria-label') || inner || el.getAttribute('placeholder') || el.getAttribute('title') || ''
    ).trim().replace(/\s+/g, ' ').slice(0, 80);
    return {
      tag: tag,
      role: el.getAttribute('role') || '',
      type: el.getAttribute('type') || '',
      name: name,
      placeholder: el.getAttribute('placeholder') || '',
      testId: el.getAttribute('data-testid') || el.getAttribute('data-test-id') || '',
      href: el.getAttribute('href') || ''
    };
  });
}
"""


def _short(value, limit):
    text = str(value or "")
    return text if len(text) <= limit else text[:limit] + "…"


async def _safe(coro, timeout=5.0):
    try:
        return await asyncio.wait_for(coro, timeout=timeout)
    except Exception:
        return None


async def _capture_state(pages, console, page_errors, failed_requests):
    if STATE["captured"]:
        return STATE["snapshot"]
    STATE["captured"] = True
    page = None
    for candidate in reversed(pages):
        try:
            if not candidate.is_closed():
                page = candidate
                break
        except Exception:
            page = candidate
            break
    snapshot = {
        "pageUrl": None,
        "pageTitle": None,
        "pageText": None,
        "pageAria": None,
        "elements": [],
        "consoleErrors": list(console)[-10:],
        "pageErrors": list(page_errors)[-10:],
        "failedRequests": list(failed_requests)[-10:],
        "screenshotPath": None,
    }
    if page is not None:
        try:
            snapshot["pageUrl"] = page.url
        except Exception:
            pass
        try:
            snapshot["pageTitle"] = await _safe(page.title(), 4.0)
        except Exception:
            pass
        try:
            text = await _safe(page.locator("body").inner_text(timeout=3000), 4.0)
            snapshot["pageText"] = _short(text, 1200) if text else None
        except Exception:
            pass
        try:
            aria = await _safe(page.locator("body").aria_snapshot(), 5.0)
            snapshot["pageAria"] = _short(aria, 6000) if aria else None
        except Exception:
            pass
        try:
            elements = await _safe(page.evaluate(_ELEMENTS_JS), 5.0)
            if isinstance(elements, list):
                snapshot["elements"] = elements[:60]
        except Exception:
            pass
        try:
            OUT_DIR.mkdir(parents=True, exist_ok=True)
            shot = OUT_DIR / "failure-page.png"
            await _safe(page.screenshot(path=str(shot), type="png"), 5.0)
            if shot.exists():
                snapshot["screenshotPath"] = str(shot)
        except Exception:
            pass
    STATE["snapshot"] = snapshot
    return snapshot


def _anchors(source):
    found = []
    for line_number, line in enumerate(source.splitlines(), start=1):
        match = re.match(r"^\s*#\s*@@ts-step\s+(\{.*\})\s*$", line)
        if not match:
            continue
        try:
            data = json.loads(match.group(1))
        except Exception:
            continue
        if isinstance(data, dict):
            found.append({"line": line_number, "data": data})
    return found


def _failed_anchor(source, tb_text):
    anchors = _anchors(source)
    if not anchors:
        return None
    lines = [
        int(value)
        for value in re.findall(
            r'File "' + re.escape(SCRIPT_PATH) + r'", line (\d+)', tb_text or ""
        )
    ]
    if not lines:
        return anchors[0]["data"]
    line_number = max(lines)
    selected = anchors[0]["data"]
    for anchor in anchors:
        if anchor["line"] <= line_number:
            selected = anchor["data"]
        else:
            break
    return selected


async def main():
    source = Path(SCRIPT_PATH).read_text(encoding="utf-8")
    started = time.time()
    console = []
    page_errors = []
    failed_requests = []
    pages = []

    try:
        import playwright.async_api as pw_api
    except Exception as exc:
        Path(RESULT_PATH).write_text(json.dumps({
            "status": "failed",
            "errorType": type(exc).__name__,
            "errorMessage": _short(exc, 2000),
            "traceback": traceback.format_exc()[-6000:],
            "failedStep": None,
            "snapshot": None,
            "durationMs": int((time.time() - started) * 1000),
        }, ensure_ascii=False), encoding="utf-8")
        return

    orig_new_context = pw_api.Browser.new_context
    orig_new_page = pw_api.BrowserContext.new_page
    orig_browser_new_page = pw_api.Browser.new_page
    orig_context_close = pw_api.BrowserContext.close
    orig_browser_close = pw_api.Browser.close

    async def patched_browser_new_context(self, *args, **kwargs):
        kwargs.setdefault("locale", os.environ.get("PAGE_LOCALE") or "zh-CN")
        return await orig_new_context(self, *args, **kwargs)

    def attach(page):
        pages.append(page)
        try:
            page.on("console", lambda msg: console.append("%s: %s" % (msg.type, _short(msg.text, 240))) if msg.type == "error" else None)
            page.on("pageerror", lambda err: page_errors.append(_short(err, 240)))
            page.on("requestfailed", lambda req: failed_requests.append("%s %s %s" % (req.method, _short(req.url, 160), _short(req.failure, 120))))
        except Exception:
            pass
        return page

    async def patched_new_page(self, *args, **kwargs):
        return attach(await orig_new_page(self, *args, **kwargs))

    async def patched_browser_new_page(self, *args, **kwargs):
        return attach(await orig_browser_new_page(self, *args, **kwargs))

    async def patched_context_close(self, *args, **kwargs):
        if sys.exc_info()[0] is not None:
            await _capture_state(pages, console, page_errors, failed_requests)
        return await orig_context_close(self, *args, **kwargs)

    async def patched_browser_close(self, *args, **kwargs):
        if sys.exc_info()[0] is not None:
            await _capture_state(pages, console, page_errors, failed_requests)
        return await orig_browser_close(self, *args, **kwargs)

    pw_api.Browser.new_context = patched_browser_new_context
    pw_api.BrowserContext.new_page = patched_new_page
    pw_api.Browser.new_page = patched_browser_new_page
    pw_api.BrowserContext.close = patched_context_close
    pw_api.Browser.close = patched_browser_close

    cleaned_lines = []
    for line in source.splitlines():
        if re.match(r"^\s*asyncio\.run\(\s*run_test\(\)\s*\)", line):
            indent = line[: len(line) - len(line.lstrip())]
            cleaned_lines.append(indent + "pass  # reintest verify harness invokes run_test()")
        elif re.match(r"^\s*if\s+__name__\s*==\s*['\"]__main__['\"]\s*:\s*$", line):
            indent = line[: len(line) - len(line.lstrip())]
            cleaned_lines.append(indent + "if False:")
        else:
            cleaned_lines.append(line)
    cleaned = "\n".join(cleaned_lines) + "\n"
    namespace = {"__name__": "__main__", "__file__": SCRIPT_PATH}
    payload = {
        "status": "passed",
        "errorType": None,
        "errorMessage": None,
        "traceback": None,
        "failedStep": None,
        "snapshot": None,
        "durationMs": 0,
    }
    try:
        exec(compile(cleaned, SCRIPT_PATH, "exec"), namespace)
        run_test = namespace.get("run_test")
        if not callable(run_test):
            raise RuntimeError("script has no callable run_test()")
        await run_test()
    except BaseException as exc:
        tb_text = traceback.format_exc()
        snapshot = await _capture_state(pages, console, page_errors, failed_requests)
        payload.update({
            "status": "failed",
            "errorType": type(exc).__name__,
            "errorMessage": _short(exc, 2000),
            "traceback": tb_text[-6000:],
            "failedStep": _failed_anchor(source, tb_text),
            "snapshot": snapshot,
        })
    payload["durationMs"] = int((time.time() - started) * 1000)
    Path(RESULT_PATH).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    if payload["status"] != "passed":
        print(payload.get("traceback") or payload.get("errorMessage") or "verification failed", file=sys.stderr, flush=True)
        sys.exit(1)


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

export function verifyRedactor(
  credentials: EnvironmentCredentials,
): (text: string) => string {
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
      PAGE_LOCALE: process.env.PAGE_LOCALE || "zh-CN",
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

export interface VerifyElementInfo {
  tag?: string;
  role?: string;
  type?: string;
  name?: string;
  placeholder?: string;
  testId?: string;
  href?: string;
}

export interface VerifyDiagnostics {
  /** Deterministic failure family used for repair routing. */
  kind: "script" | "assertion" | "environment" | "timeout" | "unknown";
  errorType: string | null;
  errorMessage: string | null;
  traceback: string | null;
  failedStepIndex: number | null;
  failedStepType: string | null;
  failedStepDesc: string | null;
  pageUrl: string | null;
  pageTitle: string | null;
  pageText: string | null;
  pageAria: string | null;
  elements: VerifyElementInfo[];
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  screenshotPath: string | null;
  durationMs: number | null;
  attempts: number;
}

export interface ScriptVerificationInput {
  caseKey: string;
  code: string;
  credentials: EnvironmentCredentials;
  needsLoggedOut: boolean;
  /** Optional output directory for failure artifacts (screenshot). */
  artifactDir?: string;
}

export interface ScriptVerificationResult {
  ok: boolean;
  output: string;
  failureKind?: VerifyDiagnostics["kind"];
  diagnostics?: VerifyDiagnostics;
}

const TRANSIENT_PATTERNS = [
  /net::ERR_[A-Z_]+/i,
  /\bERR_CONNECTION\b/i,
  /\bECONNREFUSED\b/i,
  /\bECONNRESET\b/i,
  /\bENOTFOUND\b/i,
  /ERR_EMPTY_RESPONSE/i,
  /ERR_NAME_NOT_RESOLVED/i,
  /socket hang up/i,
  /Target page, context or browser has been closed/i,
  /Browser has been closed/i,
  /browser has disconnected/i,
  /Page crashed/i,
  /Navigation timeout/i,
  /Timeout \d+ms exceeded\.\s*\n?Call log:\s*\n\s*- navigating to/i,
  /waiting until "domcontentloaded"/i,
];

const ASSERTION_PATTERNS = [
  /AssertionError/i,
  /expect\((?:.*)\)\.to_/i,
  /to_be_visible|to_be_hidden|to_have_text|to_contain_text|to_have_url|to_have_title|to_be_attached|to_be_checked|to_be_enabled|to_be_disabled|to_have_count|to_have_value/i,
  /Locator expected to/i,
  /Page title expected to/i,
  /Page url expected to/i,
];

export function classifyVerificationFailure(
  errorType: string | null | undefined,
  errorMessage: string | null | undefined,
  traceback: string | null | undefined,
): VerifyDiagnostics["kind"] {
  const text = `${errorType ?? ""}\n${errorMessage ?? ""}\n${traceback ?? ""}`;
  if (TRANSIENT_PATTERNS.some((pattern) => pattern.test(text))) {
    return "environment";
  }
  // Selector parsing errors surface inside AssertionError wrappers but are
  // script defects (malformed selector/regex), not product/expectation issues.
  if (
    /InvalidSelectorError|while parsing selector|syntaxError.*selector|selector.*syntax error/i.test(
      text,
    )
  ) {
    return "script";
  }
  if (
    /^TimeoutError$/.test(errorType ?? "") &&
    /locator\.(click|fill|wait_for|press|select_option|check)|locator\.wait_for/i.test(text)
  ) {
    return "script";
  }
  if (
    /strict mode violation|resolved to \d+ elements|waiting for (get_by_|locator\()/i.test(
      text,
    )
  ) {
    return "script";
  }
  if (ASSERTION_PATTERNS.some((pattern) => pattern.test(text))) {
    return "assertion";
  }
  if (/^TimeoutError$/.test(errorType ?? "")) {
    return "timeout";
  }
  if (
    /^[A-Za-z]*Error$/.test(errorType ?? "") &&
    !/AssertionError/.test(errorType ?? "")
  ) {
    return "script";
  }
  return "unknown";
}

function formatDiagnosticsOutput(diagnostics: VerifyDiagnostics): string {
  const lines: string[] = [];
  const step =
    diagnostics.failedStepIndex !== null
      ? `step #${diagnostics.failedStepIndex}${
          diagnostics.failedStepType ? ` (${diagnostics.failedStepType})` : ""
        }: ${diagnostics.failedStepDesc ?? ""}`
      : "step: unknown";
  lines.push(`failure kind: ${diagnostics.kind}`);
  lines.push(step);
  lines.push(
    `error: ${diagnostics.errorType ?? "Error"}: ${diagnostics.errorMessage ?? ""}`,
  );
  if (diagnostics.pageUrl) {
    lines.push(
      `page: ${diagnostics.pageUrl}${diagnostics.pageTitle ? ` · title=${diagnostics.pageTitle}` : ""}`,
    );
  }
  if (diagnostics.traceback) {
    lines.push("traceback (tail):");
    lines.push(diagnostics.traceback.slice(-2500));
  }
  return lines.join("\n");
}

async function runVerifyAttempt(input: {
  scriptPath: string;
  harnessPath: string;
  outputDir: string;
  resultPath: string;
  env: Record<string, string>;
  timeoutMs: number;
}): Promise<{
  code: number | null;
  output: string;
  raw: Record<string, unknown> | null;
}> {
  const result = await runProcess(
    "python3",
    [input.harnessPath],
    {
      ...input.env,
      VERIFY_SCRIPT_PATH: input.scriptPath,
      VERIFY_RESULT_PATH: input.resultPath,
      VERIFY_OUTPUT_DIR: input.outputDir,
    },
    input.timeoutMs,
  );
  let raw: Record<string, unknown> | null = null;
  try {
    raw = JSON.parse(await readFile(input.resultPath, "utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    raw = null;
  }
  return { code: result.code, output: result.output, raw };
}

/**
 * Run a freshly generated script once against the real environment before the
 * run starts. On failure the harness captures the page state at the moment the
 * script failed (URL/title/text/ARIA/elements/screenshot) so the repair pass
 * can fix locators from real evidence instead of guessing.
 */
export async function verifyGeneratedScript(
  input: ScriptVerificationInput,
): Promise<ScriptVerificationResult> {
  const dir = await mkdtemp(resolve(tmpdir(), "reintest-verify-"));
  const redact = verifyRedactor(input.credentials);
  try {
    await mkdir(dir, { recursive: true });
    const scriptPath = resolve(dir, "generated-test.py");
    const harnessPath = resolve(dir, "verify-harness.py");
    const resultPath = resolve(dir, "verify-result.json");
    const outputDir = input.artifactDir
      ? resolve(input.artifactDir)
      : resolve(dir, "artifacts");
    await writeFile(scriptPath, input.code, "utf8");
    await writeFile(harnessPath, VERIFY_HARNESS, "utf8");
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
        const message = redact(
          `login setup failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        const diagnostics: VerifyDiagnostics = {
          kind: "environment",
          errorType: "LoginSetupError",
          errorMessage: message,
          traceback: null,
          failedStepIndex: null,
          failedStepType: null,
          failedStepDesc: null,
          pageUrl: null,
          pageTitle: null,
          pageText: null,
          pageAria: null,
          elements: [],
          consoleErrors: [],
          pageErrors: [],
          failedRequests: [],
          screenshotPath: null,
          durationMs: 0,
          attempts: 1,
        };
        return {
          ok: false,
          output: message,
          failureKind: "environment",
          diagnostics,
        };
      }
    }
    const timestamp = new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, "")
      .slice(0, 14);
    const built = buildRunnerEnv({
      baseUrl: input.credentials.baseUrl,
      loginUrl: input.credentials.loginUrl,
      username: input.credentials.username,
      password: input.credentials.password,
      storageStatePath,
      variables: input.credentials.variables,
      hostEnv: process.env,
      testTimestamp: timestamp,
    });
    const maxAttempts = 2;
    let last: {
      code: number | null;
      output: string;
      raw: Record<string, unknown> | null;
    } = { code: 1, output: "", raw: null };
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      last = await runVerifyAttempt({
        scriptPath,
        harnessPath,
        outputDir,
        resultPath,
        env: built.env,
        timeoutMs: Math.max(
          60_000,
          Number(process.env.VERIFY_TIMEOUT_MS) || 150_000,
        ),
      });
      const raw = last.raw;
      if (!raw) {
        // Harness crashed before writing a result (timeout/kill/py failure).
        if (attempt < maxAttempts && /killed|timeout/i.test(last.output)) {
          continue;
        }
        const message = redact(
          `verification process failed: ${last.output.slice(-2000) || `exit ${last.code}`}`,
        );
        const diagnostics: VerifyDiagnostics = {
          kind: /timeout/i.test(message) ? "timeout" : "environment",
          errorType: "VerifyProcessError",
          errorMessage: message,
          traceback: last.output.slice(-4000) || null,
          failedStepIndex: null,
          failedStepType: null,
          failedStepDesc: null,
          pageUrl: null,
          pageTitle: null,
          pageText: null,
          pageAria: null,
          elements: [],
          consoleErrors: [],
          pageErrors: [],
          failedRequests: [],
          screenshotPath: null,
          durationMs: null,
          attempts: attempt,
        };
        return {
          ok: false,
          output: message,
          failureKind: diagnostics.kind,
          diagnostics,
        };
      }
      if (raw.status === "passed") {
        return { ok: true, output: "" };
      }
      const snapshot = (raw.snapshot ?? null) as Record<string, unknown> | null;
      const step = (raw.failedStep ?? null) as Record<string, unknown> | null;
      const errorType = (raw.errorType as string | null) ?? null;
      const errorMessage = redact(
        ((raw.errorMessage as string | null) ?? "").slice(0, 2000),
      );
      const traceback = redact(
        ((raw.traceback as string | null) ?? "").slice(-5000),
      );
      const kind = classifyVerificationFailure(errorType, errorMessage, traceback);
      const diagnostics: VerifyDiagnostics = {
        kind,
        errorType,
        errorMessage,
        traceback,
        failedStepIndex:
          step && typeof step.i === "number" ? (step.i as number) : null,
        failedStepType:
          step && typeof step.type === "string" ? (step.type as string) : null,
        failedStepDesc:
          step && typeof step.desc === "string"
            ? redact((step.desc as string).slice(0, 400))
            : null,
        pageUrl:
          snapshot && typeof snapshot.pageUrl === "string"
            ? redact(snapshot.pageUrl as string)
            : null,
        pageTitle:
          snapshot && typeof snapshot.pageTitle === "string"
            ? redact((snapshot.pageTitle as string).slice(0, 300))
            : null,
        pageText:
          snapshot && typeof snapshot.pageText === "string"
            ? redact((snapshot.pageText as string).slice(0, 1500))
            : null,
        pageAria:
          snapshot && typeof snapshot.pageAria === "string"
            ? redact((snapshot.pageAria as string).slice(0, 6000))
            : null,
        elements:
          snapshot && Array.isArray(snapshot.elements)
            ? (snapshot.elements as VerifyElementInfo[]).slice(0, 40)
            : [],
        consoleErrors:
          snapshot && Array.isArray(snapshot.consoleErrors)
            ? (snapshot.consoleErrors as string[]).map(redact)
            : [],
        pageErrors:
          snapshot && Array.isArray(snapshot.pageErrors)
            ? (snapshot.pageErrors as string[]).map(redact)
            : [],
        failedRequests:
          snapshot && Array.isArray(snapshot.failedRequests)
            ? (snapshot.failedRequests as string[]).map(redact)
            : [],
        screenshotPath:
          snapshot && typeof snapshot.screenshotPath === "string"
            ? (snapshot.screenshotPath as string)
            : null,
        durationMs:
          typeof raw.durationMs === "number" ? (raw.durationMs as number) : null,
        attempts: attempt,
      };
      // Transient environment/network failures are retried once before they
      // are reported; they must not trigger script rewrites.
      if (kind === "environment" && attempt < maxAttempts) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000));
        continue;
      }
      return {
        ok: false,
        output: formatDiagnosticsOutput(diagnostics),
        failureKind: kind,
        diagnostics,
      };
    }
    return {
      ok: false,
      output: redact(last.output.slice(-4000) || "verification failed"),
      failureKind: "unknown",
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
