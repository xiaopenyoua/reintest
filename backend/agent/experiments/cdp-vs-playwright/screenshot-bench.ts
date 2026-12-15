/**
 * Screenshot cost: CDP variants vs Playwright.
 * Run: cd backend/agent && npx tsx experiments/cdp-vs-playwright/screenshot-bench.ts
 */
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import {
  closeSharedBrowser,
  createTarget,
  disposeTarget,
  getBrowser,
  navigate,
} from "../../src/cdp.js";

const BASE = process.env.BENCH_BASE_URL ?? "http://localhost:8080";
const ITERATIONS = Number(process.env.SHOT_ITERATIONS) || 12;

function now(): number {
  return Number(process.hrtime.bigint()) / 1e6;
}

function stats(values: number[]): { mean: number; median: number; p95: number } {
  if (!values.length) return { mean: 0, median: 0, p95: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    mean: Number((sorted.reduce((sum, value) => sum + value, 0) / sorted.length).toFixed(1)),
    median: Number(sorted[Math.floor(sorted.length * 0.5)]!.toFixed(1)),
    p95: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!.toFixed(1)),
  };
}

async function main(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "shot-bench-"));
  const browser: Browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const page: Page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  const cdpBrowser = await getBrowser();
  const target = await createTarget(cdpBrowser.connection);
  await navigate(cdpBrowser.connection, target, `${BASE}/login`, 30_000);

  const results: Record<string, { times: number[]; sizes: number[] }> = {
    playwright: { times: [], sizes: [] },
    cdpCurrent: { times: [], sizes: [] },
    cdpOptimize: { times: [], sizes: [] },
    cdpNoSurface: { times: [], sizes: [] },
    cdpNoWrite: { times: [], sizes: [] },
  };

  async function cdpShot(
    key: keyof typeof results,
    params: Record<string, unknown>,
    write: boolean,
  ): Promise<void> {
    const started = now();
    const shot = await cdpBrowser.connection.send<{ data: string }>(
      "Page.captureScreenshot",
      params,
      target.sessionId,
    );
    if (write) {
      const buffer = Buffer.from(shot.data, "base64");
      await writeFile(join(dir, `${key}.jpg`), buffer);
      results[key]!.sizes.push(buffer.length);
    }
    results[key]!.times.push(now() - started);
  }

  try {
    for (let index = 0; index < ITERATIONS; index += 1) {
      let started = now();
      const pwBuffer = await page.screenshot({ type: "jpeg", quality: 72 });
      results.playwright!.times.push(now() - started);
      results.playwright!.sizes.push(pwBuffer.length);

      await cdpShot(
        "cdpCurrent",
        { format: "jpeg", quality: 72, fromSurface: true, captureBeyondViewport: false },
        true,
      );
      await cdpShot(
        "cdpOptimize",
        {
          format: "jpeg",
          quality: 72,
          fromSurface: true,
          captureBeyondViewport: false,
          optimizeForSpeed: true,
        },
        true,
      );
      await cdpShot(
        "cdpNoSurface",
        { format: "jpeg", quality: 72, fromSurface: false, captureBeyondViewport: false },
        true,
      );
      await cdpShot(
        "cdpNoWrite",
        { format: "jpeg", quality: 72, fromSurface: true, captureBeyondViewport: false },
        false,
      );
      process.stdout.write(".");
    }
    process.stdout.write("\n");
  } finally {
    await disposeTarget(cdpBrowser.connection, target).catch(() => undefined);
    await closeSharedBrowser().catch(() => undefined);
    await browser.close().catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  const output = Object.fromEntries(
    Object.entries(results).map(([key, value]) => [
      key,
      {
        ms: stats(value.times),
        bytes: stats(value.sizes),
      },
    ]),
  );
  console.log(JSON.stringify({ base: BASE, iterations: ITERATIONS, variants: output }, null, 2));
  if (process.env.SHOT_OUT) {
    await writeFile(process.env.SHOT_OUT, JSON.stringify(output, null, 2));
  }
}

void main().catch((error) => {
  console.error("[screenshot-bench] failed", error);
  process.exit(1);
});
