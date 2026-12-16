import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type { EnvironmentCredentials } from "../environment-context.js";
import { getStorageState, runProcess } from "../script-verify.js";

const PROBE = String.raw`
import asyncio
import json
import os

from playwright.async_api import async_playwright


async def main() -> None:
    urls = json.loads(os.environ["GROUND_URLS"])
    state = os.environ.get("STORAGE_STATE") or None
    out = []
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        context = await browser.new_context(
            viewport={"width": 1440, "height": 900},
            storage_state=state,
            locale=os.environ.get("PAGE_LOCALE") or None,
        )
        for target in urls:
            page = await context.new_page()
            page.set_default_timeout(12_000)
            item = {"url": target}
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
            except Exception as error:
                item["error"] = str(error)[:800]
            out.append(item)
            await page.close()
        await browser.close()
    print(json.dumps(out, ensure_ascii=False))


asyncio.run(main())
`;

const cache = new Map<string, { at: number; value: string }>();
const inFlight = new Map<string, Promise<string>>();

export interface GroundingInput {
  credentials: EnvironmentCredentials;
  steps: Array<{ description: string }>;
  observedUrls: string[];
  needsLoggedOut: boolean;
}

function candidateUrls(input: GroundingInput): string[] {
  const base = input.credentials.baseUrl.replace(/\/+$/, "");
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
      add(match[1] ?? "");
    }
  }
  for (const observed of input.observedUrls) {
    if (/^https?:\/\//i.test(observed)) urls.push(observed);
  }
  add("/");
  return [...new Set(urls.map((url) => url.replace(/\/+$/, "") || url))].slice(0, 4);
}

/**
 * Capture a compact ARIA + visible-text snapshot of the pages a case touches.
 * The generator uses this instead of guessing labels from plan prose, which is
 * the main source of locale and selector drift on any app.
 */
export async function groundCasePages(input: GroundingInput): Promise<string> {
  const urls = candidateUrls(input);
  if (!urls.length) return "";
  const key = `${input.credentials.id}|${input.needsLoggedOut ? "anon" : "auth"}|${urls.join("|")}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.value;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = (async () => {
    const env: Record<string, string> = {
      GROUND_URLS: JSON.stringify(urls),
    };
    if (!input.needsLoggedOut) {
      try {
        env.STORAGE_STATE = await getStorageState(input.credentials);
      } catch {
        // The probe still runs logged out; the writer will see the redirect.
      }
    }
    const { writeFile, unlink } = await import("node:fs/promises");
    const path = resolve(tmpdir(), `reintest-ground-${randomUUID()}.py`);
    await writeFile(path, PROBE, "utf8");
    try {
      const result = await runProcess("python3", [path], env, 90_000);
      if (result.code !== 0) return "";
      const pages = JSON.parse(result.output.trim()) as Array<Record<string, unknown>>;
      const evidence = pages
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
      cache.set(key, { at: Date.now(), value: evidence });
      return evidence;
    } catch {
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
