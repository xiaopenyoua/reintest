/**
 * Engine benchmark: CDP vs Playwright on the same BookStack flow.
 *
 * Measures per-phase latency for:
 *   navigate -> ref snapshot -> click by ref -> screenshot -> navigate -> snapshot
 *
 * Run:
 *   cd backend/agent && npx tsx experiments/cdp-vs-playwright/engine-bench.ts
 */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  captureScreenshot,
  closeSharedBrowser,
  createTarget,
  disposeTarget,
  evaluate,
  getBrowser,
  navigate,
  type CdpTarget,
} from "../../src/cdp.js";

const BASE = process.env.BENCH_BASE_URL ?? "http://localhost:8080";
const ITERATIONS = Number(process.env.BENCH_ITERATIONS) || 8;
const WARMUP = 1;

const REF_SNAPSHOT = `(() => {
  const clean = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const nodes = Array.from(document.querySelectorAll(
    "a, button, input, select, textarea, label, [role='button'], [role='link'], [role='checkbox']"
  )).filter(visible).slice(0, 160);
  nodes.forEach((el, index) => el.setAttribute("data-exp-ref", String(index)));
  return {
    url: location.href,
    title: document.title,
    text: clean(document.body?.innerText).slice(0, 4000),
    elements: nodes.map((el, index) => ({
      ref: index,
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      name: el.getAttribute("name"),
      type: el.getAttribute("type"),
      role: el.getAttribute("role"),
      href: el.getAttribute("href"),
      checked: typeof el.checked === "boolean" ? el.checked : null,
      text: clean(el.innerText || el.value || el.getAttribute("aria-label") || "").slice(0, 120),
    })),
  };
})()`;

interface RefSnapshot {
  url: string;
  title: string;
  text: string;
  elements: Array<{
    ref: number;
    tag: string;
    id: string | null;
    name: string | null;
    type: string | null;
    checked: boolean | null;
    text: string;
  }>;
}

interface PhaseTimes {
  session: number;
  navigateLogin: number;
  snapshotLogin: number;
  clickRemember: number;
  screenshot: number;
  navigatePassword: number;
  snapshotPassword: number;
  navigateHome: number;
  snapshotHome: number;
}

function now(): number {
  return Number(process.hrtime.bigint()) / 1e6;
}

function stats(values: number[]): { mean: number; median: number; p95: number; min: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    mean: Number(mean.toFixed(1)),
    median: Number(pick(0.5).toFixed(1)),
    p95: Number(pick(0.95).toFixed(1)),
    min: Number(sorted[0].toFixed(1)),
  };
}

async function cdpIteration(): Promise<{ times: PhaseTimes; clickOk: boolean; title: string }> {
  const times: PhaseTimes = {
    session: 0,
    navigateLogin: 0,
    snapshotLogin: 0,
    clickRemember: 0,
    screenshot: 0,
    navigatePassword: 0,
    snapshotPassword: 0,
    navigateHome: 0,
    snapshotHome: 0,
  };
  const start = now();
  const browser = await getBrowser();
  const target: CdpTarget = await createTarget(browser.connection);
  times.session = now() - start;

  let clickOk = false;
  let title = "";
  const dir = await mkdtemp(join(tmpdir(), "bench-cdp-"));
  try {
    let t = now();
    await navigate(browser.connection, target, `${BASE}/login`, 30_000);
    times.navigateLogin = now() - t;

    t = now();
    const snapshot = await evaluate<RefSnapshot>(browser.connection, target, REF_SNAPSHOT);
    times.snapshotLogin = now() - t;
    title = snapshot.title;

    const reset = snapshot.elements.find(
      (element) =>
        (element.href ?? "").includes("/password/email") ||
        /忘记密码|forgot/i.test(element.text),
    );
    t = now();
    if (reset) {
      const result = await evaluate<{ ok: boolean }>(
        browser.connection,
        target,
        `(() => {
          const el = document.querySelector('[data-exp-ref="${reset.ref}"]');
          if (!el) return { ok: false };
          el.click();
          return { ok: true };
        })()`,
      );
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const url = await evaluate<string>(browser.connection, target, "location.href");
        if (url.includes("/password/email")) {
          clickOk = result.ok;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    times.clickRemember = now() - t;

    t = now();
    await captureScreenshot(browser.connection, target, join(dir, "shot.jpg"));
    times.screenshot = now() - t;

    t = now();
    await navigate(browser.connection, target, `${BASE}/password/email`, 30_000);
    times.navigatePassword = now() - t;

    t = now();
    await evaluate<RefSnapshot>(browser.connection, target, REF_SNAPSHOT);
    times.snapshotPassword = now() - t;

    t = now();
    await navigate(browser.connection, target, `${BASE}/`, 30_000);
    times.navigateHome = now() - t;

    t = now();
    await evaluate<RefSnapshot>(browser.connection, target, REF_SNAPSHOT);
    times.snapshotHome = now() - t;
  } finally {
    await disposeTarget(browser.connection, target).catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
  return { times, clickOk, title };
}

async function playwrightIteration(
  browser: Browser,
): Promise<{ times: PhaseTimes; clickOk: boolean; title: string; videoBytes: number }> {
  const times: PhaseTimes = {
    session: 0,
    navigateLogin: 0,
    snapshotLogin: 0,
    clickRemember: 0,
    screenshot: 0,
    navigatePassword: 0,
    snapshotPassword: 0,
    navigateHome: 0,
    snapshotHome: 0,
  };
  const dir = await mkdtemp(join(tmpdir(), "bench-pw-"));
  let context: BrowserContext | null = null;
  let page: Page | null = null;
  let clickOk = false;
  let title = "";
  try {
    let t = now();
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    times.session = now() - t;

    t = now();
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    times.navigateLogin = now() - t;

    t = now();
    const snapshot = (await page.evaluate(REF_SNAPSHOT)) as RefSnapshot;
    times.snapshotLogin = now() - t;
    title = snapshot.title;

    const reset = snapshot.elements.find(
      (element) =>
        (element.href ?? "").includes("/password/email") ||
        /忘记密码|forgot/i.test(element.text),
    );
    t = now();
    if (reset) {
      await page.locator(`[data-exp-ref="${reset.ref}"]`).click({ timeout: 10_000 });
      await page.waitForURL(/\/password\/email/, { timeout: 10_000 }).catch(() => undefined);
      clickOk = page.url().includes("/password/email");
    }
    times.clickRemember = now() - t;

    t = now();
    await page.screenshot({ path: join(dir, "shot.jpg"), type: "jpeg", quality: 72 });
    times.screenshot = now() - t;

    t = now();
    await page.goto(`${BASE}/password/email`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    times.navigatePassword = now() - t;

    t = now();
    await page.evaluate(REF_SNAPSHOT);
    times.snapshotPassword = now() - t;

    t = now();
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    times.navigateHome = now() - t;

    t = now();
    await page.evaluate(REF_SNAPSHOT);
    times.snapshotHome = now() - t;
  } finally {
    await context?.close().catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
  return { times, clickOk, title, videoBytes: 0 };
}

function summarize(label: string, runs: Array<{ times: PhaseTimes; clickOk: boolean }>) {
  const phases = Object.keys(runs[0]!.times) as Array<keyof PhaseTimes>;
  const result: Record<string, unknown> = {
    engine: label,
    iterations: runs.length,
    clickSuccessRate: Number(
      (runs.filter((run) => run.clickOk).length / runs.length).toFixed(2),
    ),
  };
  const phaseStats: Record<string, ReturnType<typeof stats>> = {};
  for (const phase of phases) {
    phaseStats[phase] = stats(runs.map((run) => run.times[phase]));
  }
  result.phasesMs = phaseStats;
  return result;
}

async function main(): Promise<void> {
  const cdpRuns: Array<{ times: PhaseTimes; clickOk: boolean }> = [];
  const pwRuns: Array<{ times: PhaseTimes; clickOk: boolean }> = [];
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    for (let index = 0; index < ITERATIONS + WARMUP; index += 1) {
      const cdp = await cdpIteration();
      const pw = await playwrightIteration(browser);
      if (index < WARMUP) continue;
      cdpRuns.push({ times: cdp.times, clickOk: cdp.clickOk });
      pwRuns.push({ times: pw.times, clickOk: pw.clickOk });
      process.stdout.write(`.`);
    }
    process.stdout.write("\n");
  } finally {
    await browser.close().catch(() => undefined);
    await closeSharedBrowser().catch(() => undefined);
  }

  const output = {
    base: BASE,
    iterations: ITERATIONS,
    cdp: summarize("cdp", cdpRuns),
    playwright: summarize("playwright", pwRuns),
  };
  console.log(JSON.stringify(output, null, 2));
  if (process.env.BENCH_OUT) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(process.env.BENCH_OUT, JSON.stringify(output, null, 2));
  }
}

void main().catch((error) => {
  console.error("[engine-bench] failed", error);
  process.exit(1);
});
