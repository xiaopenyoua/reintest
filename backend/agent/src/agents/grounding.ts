import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { executions } from "@reintest/db";
import type { EnvironmentCredentials } from "../environment-context.js";
import { db } from "../db.js";
import { getStorageState } from "../script-verify.js";
import { reconCasePages } from "./page-recon.js";

const RUNNER_MIDSCENE_ROOT = fileURLToPath(
  new URL("../../../runner/midscene_run", import.meta.url),
);

const PROBE = String.raw`
import asyncio
import json
import os
from pathlib import Path

from playwright.async_api import async_playwright


async def main() -> None:
    urls = json.loads(os.environ["GROUND_URLS"])
    state = os.environ.get("STORAGE_STATE") or None
    out_dir = os.environ.get("GROUND_OUT_DIR") or ""
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        context = await browser.new_context(
            viewport={"width": 1440, "height": 900},
            storage_state=state,
            locale=os.environ.get("PAGE_LOCALE") or "zh-CN",
            ignore_https_errors=True,
        )
        for index, target in enumerate(urls):
            page = await context.new_page()
            page.set_default_timeout(12_000)
            item = {"type": "page", "index": index, "url": target}
            try:
                response = await page.goto(target, wait_until="domcontentloaded")
                item["status"] = response.status if response else None
                item["title"] = await page.title()
                try:
                    item["aria"] = (await page.locator("body").aria_snapshot())[:16000]
                except Exception as error:
                    item["ariaError"] = str(error)[:300]
                try:
                    item["text"] = (await page.locator("body").inner_text())[:4000]
                except Exception:
                    item["text"] = ""
                item["url"] = page.url
                if out_dir:
                    try:
                        Path(out_dir).mkdir(parents=True, exist_ok=True)
                        shot_path = str(Path(out_dir) / ("page-%d.png" % index))
                        await page.screenshot(path=shot_path)
                        item["screenshot"] = shot_path
                    except Exception:
                        pass
            except Exception as error:
                item["error"] = str(error)[:800]
            print(json.dumps(item, ensure_ascii=False), flush=True)
            await page.close()
        await browser.close()


asyncio.run(main())
`;

const cache = new Map<string, { at: number; value: string }>();
const inFlight = new Map<string, Promise<string>>();
const probeCache = new Map<string, { at: number; pages: PageProbe[] }>();
const probeInFlight = new Map<string, Promise<PageProbe[]>>();

export const PROBE_CACHE_TTL_MS = 120_000;

const MINIMAL_ENV_KEYS = [
  "PATH",
  "HOME",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "PLAYWRIGHT_BROWSERS_PATH",
  "PYTHONPATH",
  "DISPLAY",
  "USER",
  "SHELL",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
];

function minimalProcessEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of MINIMAL_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

const BLOCKED_PROBE_PATH =
  /(^|\/)(delete|remove|logout|log-out|reset|revoke|destroy|purge|signout|sign-out|archive)(\/|$|\?)/i;

/**
 * Same-origin read-only URL policy for page probes and fact verification.
 * Rejects cross-origin URLs, placeholders and destructive-looking paths.
 */
export function checkProbeUrlPolicy(
  rawUrl: string,
  credentials: Pick<EnvironmentCredentials, "baseUrl" | "loginUrl">,
): { ok: true; url: string } | { ok: false; reason: string } {
  const raw = rawUrl.trim();
  if (!raw) return { ok: false, reason: "empty_url" };
  if (/\$\{/.test(raw)) return { ok: false, reason: "placeholder_url" };
  let base: URL;
  try {
    base = new URL(credentials.baseUrl);
  } catch {
    return { ok: false, reason: "invalid_base_url" };
  }
  let candidate: URL;
  try {
    candidate = new URL(raw, base);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (candidate.protocol !== "http:" && candidate.protocol !== "https:") {
    return { ok: false, reason: "unsupported_protocol" };
  }
  const origins = new Set([base.origin]);
  if (credentials.loginUrl) {
    try {
      origins.add(new URL(credentials.loginUrl).origin);
    } catch {
      // ignore malformed loginUrl
    }
  }
  if (!origins.has(candidate.origin)) {
    return { ok: false, reason: "cross_origin" };
  }
  if (BLOCKED_PROBE_PATH.test(candidate.pathname)) {
    return { ok: false, reason: "destructive_path" };
  }
  return { ok: true, url: candidate.toString() };
}

export interface PageProbe {
  url: string;
  finalUrl: string;
  status: number | null;
  title: string;
  text: string;
  aria: string;
  error?: string;
}

/** Reusable Playwright probe for narrow page-fact verification. */
export async function probePages(input: {
  credentials: EnvironmentCredentials;
  urls: string[];
  fresh?: boolean;
  timeoutMs?: number;
  needsLoggedOut?: boolean;
}): Promise<PageProbe[]> {
  const urls = input.urls.map((url) => url.trim()).filter(Boolean).slice(0, 4);
  if (!urls.length) return [];
  const cacheKey = `${input.credentials.id}|${
    input.needsLoggedOut ? "anon" : "auth"
  }|${urls.join("|")}`;
  if (!input.fresh) {
    const cached = probeCache.get(cacheKey);
    if (cached && Date.now() - cached.at < PROBE_CACHE_TTL_MS) {
      return cached.pages.map((page) => ({ ...page }));
    }
  }
  const pending = probeInFlight.get(cacheKey);
  if (pending) return pending;
  const run = (async () => {
    const env: Record<string, string> = {
      GROUND_URLS: JSON.stringify(urls),
      PAGE_LOCALE: process.env.PAGE_LOCALE || "zh-CN",
    };
    if (
      !input.needsLoggedOut &&
      input.credentials.username &&
      input.credentials.password
    ) {
      try {
        env.STORAGE_STATE = await getStorageState(input.credentials);
      } catch {
        // fall back to an anonymous probe
      }
    }
    const path = resolve(tmpdir(), `reintest-probe-${randomUUID()}.py`);
    await writeFile(path, PROBE, "utf8");
    const rawPages: ProbePage[] = [];
    try {
      await runGroundingProbe(path, env, input.timeoutMs ?? 45_000, (page) => {
        rawPages.push(page);
      });
    } finally {
      await unlink(path).catch(() => undefined);
    }
    const pages: PageProbe[] = rawPages.map((page) => ({
      url: String(page.url ?? ""),
      finalUrl: String(page.url ?? ""),
      status: page.status ?? null,
      title: String(page.title ?? ""),
      text: String(page.text ?? ""),
      aria: String(page.aria ?? ""),
      ...(page.error ? { error: String(page.error) } : {}),
    }));
    if (pages.length) probeCache.set(cacheKey, { at: Date.now(), pages });
    return pages;
  })().finally(() => {
    probeInFlight.delete(cacheKey);
  });
  probeInFlight.set(cacheKey, run);
  return run;
}

export interface GroundingInput {
  credentials: EnvironmentCredentials;
  steps: Array<{ description: string; type?: string }>;
  observedUrls: string[];
  needsLoggedOut: boolean;
  executionId?: string;
  caseKey?: string;
  title?: string;
  goal?: string;
  /** page-scout execution agent soul/model used for interactive reconnaissance. */
  soul?: string | null;
  model?: string | null;
}

interface GroundingStatsPage {
  url: string;
  title?: string;
  status?: number | null;
  screenshotPath?: string;
  error?: string;
  at: string;
  elementCount?: number;
  elements?: unknown[];
  viewport?: { width: number; height: number } | null;
}

interface ProbePage {
  type?: string;
  index?: number;
  url?: string;
  status?: number | null;
  title?: string;
  aria?: string;
  text?: string;
  error?: string;
  screenshot?: string;
}

function candidateUrls(input: GroundingInput): string[] {
  const rawBase = input.credentials.baseUrl.trim();
  const base = rawBase.replace(/\/+$/, "");
  const urls: string[] = [];
  const add = (path: string) => {
    const clean = path.trim();
    if (!clean) return;
    if (/^https?:\/\//i.test(clean)) {
      urls.push(clean);
      return;
    }
    const normalized = clean.startsWith("/") ? clean : `/${clean}`;
    urls.push(`${base}${normalized}`);
  };
  for (const step of input.steps) {
    for (const match of step.description.matchAll(
      /\$\{BASE_URL\}([^\s"'，。；、)】]*)/g,
    )) {
      const suffix = match[1] ?? "";
      if (suffix) add(suffix);
      else if (rawBase) urls.push(rawBase);
    }
  }
  for (const observed of input.observedUrls) {
    if (/^https?:\/\//i.test(observed)) urls.push(observed);
  }
  if (rawBase) urls.push(rawBase);
  return [...new Set(urls)].slice(0, 4);
}

async function writeGroundingStats(
  executionId: string | undefined,
  caseKey: string | undefined,
  patch: Record<string, unknown>,
): Promise<void> {
  if (!executionId || !caseKey) return;
  const payload = { ...patch, updatedAt: new Date().toISOString() };
  await db
    .execute(
      sql`
        update executions
        set stats = jsonb_set(
          coalesce(stats, '{}'::jsonb),
          '{grounding}',
          coalesce(stats -> 'grounding', '{}'::jsonb) || jsonb_build_object(
            ${caseKey}::text,
            coalesce(stats -> 'grounding' -> ${caseKey}, '{}'::jsonb) || ${JSON.stringify(payload)}::jsonb
          ),
          true
        ),
        updated_at = now()
        where id = ${executionId}
      `,
    )
    .catch((error) => {
      console.error("[grounding] failed to persist stats", error);
    });
}

function runGroundingProbe(
  scriptPath: string,
  env: Record<string, string>,
  timeoutMs: number,
  onPage: (page: ProbePage) => void,
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((done) => {
    const child = spawn("python3", [scriptPath], {
      env: { ...minimalProcessEnv(), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let buffer = "";
    let stderr = "";
    let settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done({ code, stderr });
    };
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (!line) continue;
        try {
          const parsed = JSON.parse(line) as ProbePage;
          if (parsed && parsed.type === "page") onPage(parsed);
        } catch {
          // ignore non-json output
        }
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    child.on("error", () => finish(1));
    child.on("close", (code) => finish(code));
  });
}

/**
 * Capture a compact ARIA + visible-text snapshot of the pages a case touches.
 * The generator uses this instead of guessing labels from plan prose, which is
 * the main source of locale and selector drift on any app.
 */
export async function groundCasePages(input: GroundingInput): Promise<string> {
  const rawUrls = candidateUrls(input);
  const urls = rawUrls
    .map((url) => checkProbeUrlPolicy(url, input.credentials))
    .filter((result): result is { ok: true; url: string } => result.ok)
    .map((result) => result.url);
  if (!urls.length) return "";
  const stepSignature = input.steps.map((step) => step.description).join("\n");
  const key = `${input.credentials.id}|${input.needsLoggedOut ? "anon" : "auth"}|${
    input.caseKey ?? ""
  }|${stepSignature}|${urls.join("|")}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < PROBE_CACHE_TTL_MS) return cached.value;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = (async () => {
    const executionId = input.executionId;
    const caseKey = input.caseKey;
    const safeKey = (caseKey ?? "").replace(/[^a-zA-Z0-9._-]/g, "_");
    const outDir =
      executionId && safeKey
        ? resolve(RUNNER_MIDSCENE_ROOT, "executions", executionId, "grounding", safeKey)
        : "";
    if (outDir) await mkdir(outDir, { recursive: true }).catch(() => undefined);
    const startedAt = new Date().toISOString();
    // Primary path: page-scout style stepwise live reconnaissance in a real
    // browser (actually opens pages, clicks/fills safely, and records the
    // observed elements per natural-language step). Static URL probing is the
    // fallback only when the interactive engine cannot start.
    const mapReconPages = (pages: Array<{
      url: string;
      title?: string;
      status?: number | null;
      screenshotPath?: string;
      error?: string;
      at: string;
      elementCount?: number;
      elements?: unknown[];
      viewport?: { width: number; height: number } | null;
    }>): GroundingStatsPage[] =>
      pages.map((page) => ({
        url: page.url,
        title: page.title,
        status: page.status ?? null,
        screenshotPath: page.screenshotPath,
        error: page.error,
        at: page.at,
        elementCount:
          typeof page.elementCount === "number"
            ? page.elementCount
            : Array.isArray(page.elements)
              ? page.elements.length
              : 0,
        elements: Array.isArray(page.elements) ? page.elements.slice(0, 180) : [],
        viewport: page.viewport ?? null,
      }));
    const mapReconActions = (
      actions: Array<{
        step: number;
        op: string;
        description: string;
        ok: boolean;
        skipped?: boolean;
        error?: string;
        note?: string;
        before?: { url: string; title?: string; screenshotPath?: string };
        after?: { url: string; title?: string; screenshotPath?: string };
        target?: { locator?: string; box?: { x: number; y: number; width: number; height: number } };
      }>,
    ) =>
      actions.map((action) => ({
        step: action.step,
        stepDescription: input.steps[action.step]?.description ?? null,
        op: action.op,
        description: action.description,
        ok: action.ok,
        skipped: action.skipped ?? false,
        error: action.error ?? null,
        note: action.note ?? null,
        beforeUrl: action.before?.url ?? null,
        beforeTitle: action.before?.title ?? null,
        afterUrl: action.after?.url ?? null,
        afterTitle: action.after?.title ?? null,
        beforeScreenshotPath: action.before?.screenshotPath ?? null,
        afterScreenshotPath: action.after?.screenshotPath ?? null,
        locator: action.target?.locator ?? null,
        box: action.target?.box ?? null,
      }));
    const baseReconStats = {
      mode: "stepwise",
      title: input.title ?? null,
      steps: input.steps.map((step, index) => ({
        index,
        type: step.type ?? "action",
        description: step.description,
      })),
      startedAt,
    };
    try {
      const recon = await reconCasePages({
        credentials: input.credentials,
        caseKey: input.caseKey ?? "case",
        title: input.title ?? input.caseKey ?? "test case",
        goal: input.goal ?? "",
        steps: input.steps,
        needsLoggedOut: input.needsLoggedOut,
        executionId,
        outDir: outDir || undefined,
        soul: input.soul,
        model: input.model,
        timeoutMs: Math.max(
          45_000,
          Number(process.env.RECON_TIMEOUT_MS) || 90_000,
        ),
        onProgress: async (state) => {
          if (!executionId || !caseKey) return;
          await writeGroundingStats(executionId, caseKey, {
            ...baseReconStats,
            status: state.status,
            pages: mapReconPages(state.pages),
            actions: mapReconActions(state.actions),
            activeIndex: state.activeIndex,
            finishedAt: state.status === "running" ? null : new Date().toISOString(),
            error: state.error ?? null,
          });
        },
      });
      if (recon?.evidence) {
        if (executionId && caseKey) {
          await writeGroundingStats(executionId, caseKey, {
            ...baseReconStats,
            status: "done",
            pages: mapReconPages(recon.pages),
            actions: mapReconActions(recon.actions),
            activeIndex: recon.pages.length ? recon.pages.length - 1 : -1,
            effectiveBaseUrl: recon.effectiveBaseUrl ?? null,
            entryUrl: recon.entryUrl ?? null,
            startedAt,
            finishedAt: new Date().toISOString(),
            error: recon.blocked ? "部分步骤被阻塞" : null,
          });
        }
        cache.set(key, { at: Date.now(), value: recon.evidence });
        return recon.evidence;
      }
    } catch (error) {
      console.error(
        "[grounding] stepwise recon failed, falling back to static probe:",
        error instanceof Error ? error.message : String(error),
      );
    }
    const env: Record<string, string> = {
      GROUND_URLS: JSON.stringify(urls),
      PAGE_LOCALE: process.env.PAGE_LOCALE || "zh-CN",
    };
    if (outDir) env.GROUND_OUT_DIR = outDir;
    if (
      !input.needsLoggedOut &&
      input.credentials.username &&
      input.credentials.password
    ) {
      try {
        env.STORAGE_STATE = await getStorageState(input.credentials);
      } catch {
        // The probe still runs logged out; the writer will see the redirect.
      }
    }
    const path = resolve(tmpdir(), `reintest-ground-${randomUUID()}.py`);
    await writeFile(path, PROBE, "utf8");
    if (executionId && caseKey) {
      await writeGroundingStats(executionId, caseKey, {
        status: "running",
        pages: [],
        activeIndex: -1,
        startedAt,
        finishedAt: null,
        error: null,
      });
    }
    const probePages: ProbePage[] = [];
    const statPages: GroundingStatsPage[] = [];
    let writeChain: Promise<void> = Promise.resolve();
    try {
      const result = await runGroundingProbe(path, env, 90_000, (raw) => {
        probePages.push(raw);
        const page: GroundingStatsPage = {
          url: String(raw.url ?? ""),
          title: raw.title ?? undefined,
          status: raw.status ?? null,
          screenshotPath: raw.screenshot ?? undefined,
          error: raw.error ?? undefined,
          at: new Date().toISOString(),
        };
        statPages.push(page);
        writeChain = writeChain
          .then(() =>
            writeGroundingStats(executionId, caseKey, {
              status: "running",
              pages: statPages.map((item) => ({ ...item })),
              activeIndex: statPages.length - 1,
            }),
          )
          .catch(() => undefined);
      });
      await writeChain;
      const evidence = probePages
        .map((page) => {
          const lines = [
            `PAGE ${String(page.url ?? "")} · status=${String(page.status ?? "?")} · title=${String(page.title ?? "")}`,
          ];
          if (page.error) lines.push(`ERROR ${String(page.error)}`);
          if (page.text) lines.push(`VISIBLE TEXT:\n${String(page.text).slice(0, 1800)}`);
          if (page.aria) lines.push(`ARIA:\n${String(page.aria).slice(0, 9000)}`);
          return lines.join("\n");
        })
        .join("\n\n---\n\n")
        .slice(0, 20_000);
      if (executionId && caseKey) {
        await writeGroundingStats(executionId, caseKey, {
          status: statPages.length ? "done" : "skipped",
          pages: statPages.map((item) => ({ ...item })),
          activeIndex: statPages.length ? statPages.length - 1 : -1,
          finishedAt: new Date().toISOString(),
          error: result.code === 0 ? null : "页面取证进程异常退出",
        });
      }
      if (evidence) cache.set(key, { at: Date.now(), value: evidence });
      return evidence;
    } catch {
      if (executionId && caseKey) {
        await writeGroundingStats(executionId, caseKey, {
          status: "error",
          pages: statPages.map((item) => ({ ...item })),
          finishedAt: new Date().toISOString(),
          error: "页面取证失败",
        });
      }
      return "";
    } finally {
      await unlink(path).catch(() => undefined);
    }
  })().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, run);
  return run;
}
