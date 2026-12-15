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
} from "./cdp.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const CONCURRENCY = Number(process.env.SMOKE_CONCURRENCY) || 20;
const dir = await mkdtemp(join(tmpdir(), "reintest-concurrency-"));
const started = Date.now();
try {
  const browser = await getBrowser();
  const results = await Promise.all(
    Array.from({ length: CONCURRENCY }, async (_, index) => {
      const html = `<!doctype html><title>session-${index}</title><h1>session-${index}</h1><p>isolated</p>`;
      const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
      const target = await createTarget(browser.connection);
      try {
        await navigate(browser.connection, target, url, 20_000);
        const title = await evaluate<string>(browser.connection, target, "document.title");
        assert(title === `session-${index}`, `context ${index} saw ${title}`);
        const file = join(dir, `${index}.jpg`);
        await captureScreenshot(browser.connection, target, file);
        const info = await stat(file);
        assert(info.size > 1000, `screenshot ${index} too small`);
        return title;
      } finally {
        await disposeTarget(browser.connection, target);
      }
    }),
  );
  assert(results.length === CONCURRENCY, "not every context completed");
  console.log("[concurrency:smoke] ok", {
    contexts: CONCURRENCY,
    wallMs: Date.now() - started,
    first: results[0],
    last: results[results.length - 1],
  });
} finally {
  await closeSharedBrowser().catch(() => undefined);
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}
