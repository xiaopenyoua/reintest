/**
 * Recording benchmark: Playwright context video vs CDP screencast.
 * Measures flow overhead, screenshot ability during recording, frame count,
 * encoded size and duration for the same BookStack flow.
 *
 * Run:
 *   cd backend/agent && npx tsx experiments/cdp-vs-playwright/video-bench.ts
 */
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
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

const execFileAsync = promisify(execFile);
const BASE = process.env.BENCH_BASE_URL ?? "http://localhost:8080";
const ITERATIONS = Number(process.env.VIDEO_ITERATIONS) || 3;

const REF_SNAPSHOT = `(() => {
  const nodes = Array.from(document.querySelectorAll("a, button, label")).slice(0, 200);
  nodes.forEach((el, index) => el.setAttribute("data-exp-ref", String(index)));
  return nodes.map((el, index) => ({
    ref: index,
    text: (el.innerText || el.value || "").replace(/\\s+/g, " ").trim().slice(0, 120),
    href: el.getAttribute("href"),
  }));
})()`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function now(): number {
  return Number(process.hrtime.bigint()) / 1e6;
}

async function probeVideo(path: string): Promise<{ duration: number; bytes: number }> {
  const info = await stat(path);
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration,size",
      "-of",
      "json",
      path,
    ]);
    const parsed = JSON.parse(stdout) as { format?: { duration?: string; size?: string } };
    return {
      duration: Number(parsed.format?.duration ?? 0),
      bytes: Number(parsed.format?.size ?? info.size),
    };
  } catch {
    return { duration: 0, bytes: info.size };
  }
}

async function playwrightRun(withVideo: boolean): Promise<{
  flowMs: number;
  screenshotMs: number;
  screenshotCount: number;
  video?: { bytes: number; duration: number };
}> {
  const browser: Browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const dir = await mkdtemp(join(tmpdir(), "video-pw-"));
  let context: BrowserContext | null = null;
  let page: Page | null = null;
  try {
    context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      ...(withVideo
        ? { recordVideo: { dir, size: { width: 1280, height: 720 } } }
        : {}),
    });
    page = await context.newPage();
    let screenshotMs = 0;
    let screenshotCount = 0;
    const started = now();
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await sleep(300);
    let t = now();
    await page.screenshot({ path: join(dir, "step-1.jpg"), type: "jpeg", quality: 72 });
    screenshotMs += now() - t;
    screenshotCount += 1;

    const nodes = (await page.evaluate(REF_SNAPSHOT)) as Array<{
      ref: number;
      text: string;
      href: string | null;
    }>;
    const reset = nodes.find(
      (node) => (node.href ?? "").includes("/password/email") || /忘记密码|forgot/i.test(node.text),
    );
    if (reset) {
      await page.locator(`[data-exp-ref="${reset.ref}"]`).click({ timeout: 10_000 });
      await page.waitForURL(/\/password\/email/, { timeout: 10_000 }).catch(() => undefined);
    }
    await sleep(500);
    t = now();
    await page.screenshot({ path: join(dir, "step-2.jpg"), type: "jpeg", quality: 72 });
    screenshotMs += now() - t;
    screenshotCount += 1;

    await page.goto(`${BASE}/password/email`, { waitUntil: "domcontentloaded" });
    await sleep(300);
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    await sleep(300);
    t = now();
    await page.screenshot({ path: join(dir, "step-3.jpg"), type: "jpeg", quality: 72 });
    screenshotMs += now() - t;
    screenshotCount += 1;
    const flowMs = now() - started;

    let video;
    if (withVideo && page.video()) {
      const videoPath = await page.video()!.path();
      await context.close();
      context = null;
      const probed = await probeVideo(videoPath);
      video = { bytes: probed.bytes, duration: Number(probed.duration.toFixed(2)) };
    }
    return { flowMs, screenshotMs, screenshotCount, video };
  } finally {
    await context?.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function cdpRun(withVideo: boolean): Promise<{
  flowMs: number;
  screenshotMs: number;
  screenshotCount: number;
  video?: { bytes: number; duration: number; frames: number; encodeMs: number };
}> {
  const dir = await mkdtemp(join(tmpdir(), "video-cdp-"));
  const browser = await getBrowser();
  const target: CdpTarget = await createTarget(browser.connection);
  let frames = 0;
  let frameBytes = 0;
  let frameIndex = 0;
  const handler = (params: Record<string, unknown>, sessionId?: string) => {
    const data = typeof params.data === "string" ? params.data : "";
    if (sessionId !== target.sessionId || !data) return;
    const buffer = Buffer.from(data, "base64");
    frames += 1;
    frameBytes += buffer.length;
    frameIndex += 1;
    void writeFile(join(dir, `frame-${String(frameIndex).padStart(5, "0")}.jpg`), buffer);
    const frameSession = Number(params.sessionId);
    if (Number.isFinite(frameSession)) {
      void browser.connection
        .send("Page.screencastFrameAck", { sessionId: frameSession }, target.sessionId)
        .catch(() => undefined);
    }
  };
  let unsubscribe: (() => void) | null = null;
  try {
    if (withVideo) {
      unsubscribe = browser.connection.on("Page.screencastFrame", handler);
      await browser.connection.send(
        "Page.startScreencast",
        { format: "jpeg", quality: 70, maxWidth: 1280, maxHeight: 720, everyNthFrame: 1 },
        target.sessionId,
      );
    }
    let screenshotMs = 0;
    let screenshotCount = 0;
    const started = now();
    await navigate(browser.connection, target, `${BASE}/login`, 30_000);
    await sleep(300);
    let t = now();
    await captureScreenshot(browser.connection, target, join(dir, "step-1.jpg"));
    screenshotMs += now() - t;
    screenshotCount += 1;

    const nodes = await evaluate<
      Array<{ ref: number; text: string; href: string | null }>
    >(browser.connection, target, REF_SNAPSHOT);
    const reset = nodes.find(
      (node) => (node.href ?? "").includes("/password/email") || /忘记密码|forgot/i.test(node.text),
    );
    if (reset) {
      await evaluate(
        browser.connection,
        target,
        `(() => {
          const el = document.querySelector('[data-exp-ref="${reset.ref}"]');
          if (el) el.click();
          return Boolean(el);
        })()`,
      );
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const url = await evaluate<string>(browser.connection, target, "location.href");
        if (url.includes("/password/email")) break;
        await sleep(100);
      }
    }
    await sleep(500);
    t = now();
    await captureScreenshot(browser.connection, target, join(dir, "step-2.jpg"));
    screenshotMs += now() - t;
    screenshotCount += 1;

    await navigate(browser.connection, target, `${BASE}/password/email`, 30_000);
    await sleep(300);
    await navigate(browser.connection, target, `${BASE}/`, 30_000);
    await sleep(300);
    t = now();
    await captureScreenshot(browser.connection, target, join(dir, "step-3.jpg"));
    screenshotMs += now() - t;
    screenshotCount += 1;
    const flowMs = now() - started;

    let video;
    if (withVideo) {
      await browser.connection
        .send("Page.stopScreencast", {}, target.sessionId)
        .catch(() => undefined);
      unsubscribe?.();
      unsubscribe = null;
      await sleep(200);
      const files = (await readdir(dir)).filter((file) => file.startsWith("frame-"));
      let encodeMs = 0;
      let bytes = 0;
      let duration = 0;
      if (files.length) {
        const output = join(dir, "screencast.webm");
        const encodeStarted = now();
        await execFileAsync("ffmpeg", [
          "-y",
          "-framerate",
          "10",
          "-i",
          join(dir, "frame-%05d.jpg"),
          "-c:v",
          "libvpx-vp9",
          "-b:v",
          "1M",
          output,
        ]).catch(() => undefined);
        encodeMs = now() - encodeStarted;
        const probed = await probeVideo(output).catch(() => ({ duration: 0, bytes: 0 }));
        bytes = probed.bytes;
        duration = Number(probed.duration.toFixed(2));
      }
      video = { bytes, duration, frames, encodeMs };
    }
    return { flowMs, screenshotMs, screenshotCount, video };
  } finally {
    unsubscribe?.();
    await disposeTarget(browser.connection, target).catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function mean(values: number[]): number {
  return Number((values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1)).toFixed(1));
}

async function main(): Promise<void> {
  const results: Record<string, unknown> = {};
  const pwBaseline: Awaited<ReturnType<typeof playwrightRun>>[] = [];
  const pwVideo: Awaited<ReturnType<typeof playwrightRun>>[] = [];
  const cdpBaseline: Awaited<ReturnType<typeof cdpRun>>[] = [];
  const cdpVideo: Awaited<ReturnType<typeof cdpRun>>[] = [];

  for (let index = 0; index < ITERATIONS; index += 1) {
    pwBaseline.push(await playwrightRun(false));
    pwVideo.push(await playwrightRun(true));
    cdpBaseline.push(await cdpRun(false));
    cdpVideo.push(await cdpRun(true));
    process.stdout.write(".");
  }
  process.stdout.write("\n");

  results.playwright = {
    noVideoFlowMs: mean(pwBaseline.map((run) => run.flowMs)),
    videoFlowMs: mean(pwVideo.map((run) => run.flowMs)),
    overheadMs: mean(
      pwVideo.map((run, index) => run.flowMs - (pwBaseline[index]?.flowMs ?? run.flowMs)),
    ),
    screenshots: mean(pwVideo.map((run) => run.screenshotCount)),
    videoBytes: mean(pwVideo.map((run) => run.video?.bytes ?? 0)),
    videoDuration: mean(pwVideo.map((run) => run.video?.duration ?? 0)),
  };
  results.cdp = {
    noVideoFlowMs: mean(cdpBaseline.map((run) => run.flowMs)),
    videoFlowMs: mean(cdpVideo.map((run) => run.flowMs)),
    overheadMs: mean(
      cdpVideo.map((run, index) => run.flowMs - (cdpBaseline[index]?.flowMs ?? run.flowMs)),
    ),
    screenshots: mean(cdpVideo.map((run) => run.screenshotCount)),
    frames: mean(cdpVideo.map((run) => run.video?.frames ?? 0)),
    videoBytes: mean(cdpVideo.map((run) => run.video?.bytes ?? 0)),
    videoDuration: mean(cdpVideo.map((run) => run.video?.duration ?? 0)),
    encodeMs: mean(cdpVideo.map((run) => run.video?.encodeMs ?? 0)),
  };
  results.iterations = ITERATIONS;
  console.log(JSON.stringify(results, null, 2));
  if (process.env.VIDEO_OUT) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(process.env.VIDEO_OUT, JSON.stringify(results, null, 2));
  }
  await closeSharedBrowser().catch(() => undefined);
}

void main().catch((error) => {
  console.error("[video-bench] failed", error);
  process.exit(1);
});
