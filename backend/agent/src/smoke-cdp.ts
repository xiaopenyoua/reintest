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

const html = `<!doctype html><html><head><title>CDP Smoke</title></head><body>
<h1>Hello CDP</h1>
<a id="link" href="#next">Next page</a>
<button id="button">Click me</button>
<div id="out">not clicked</div>
<script>
  document.getElementById('button').addEventListener('click', () => {
    document.getElementById('out').textContent = 'clicked';
  });
</script>
</body></html>`;

const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
const screenshotDir = await mkdtemp(join(tmpdir(), "reintest-cdp-smoke-"));
try {
  const browser = await getBrowser();
  const target = await createTarget(browser.connection);
  await navigate(browser.connection, target, url, 15_000);
  await new Promise((resolve) => setTimeout(resolve, 200));

  const title = await evaluate<string>(
    browser.connection,
    target,
    "document.title",
  );
  const h1 = await evaluate<string>(
    browser.connection,
    target,
    "document.querySelector('h1')?.textContent ?? ''",
  );
  assert(title === "CDP Smoke", `unexpected title: ${title}`);
  assert(h1 === "Hello CDP", `unexpected h1: ${h1}`);

  const clicked = await evaluate<boolean>(
    browser.connection,
    target,
    "(() => { document.getElementById('button').click(); return true; })()",
  );
  assert(clicked, "click failed");
  await new Promise((resolve) => setTimeout(resolve, 100));
  const out = await evaluate<string>(
    browser.connection,
    target,
    "document.getElementById('out')?.textContent ?? ''",
  );
  assert(out === "clicked", `unexpected click result: ${out}`);

  const screenshot = join(screenshotDir, "smoke.jpg");
  await captureScreenshot(browser.connection, target, screenshot);
  const info = await stat(screenshot);
  assert(info.size > 1000, `screenshot too small: ${info.size}`);

  await disposeTarget(browser.connection, target);
  await closeSharedBrowser();
  console.log("[cdp:smoke] ok", { title, h1, out, screenshotBytes: info.size });
} finally {
  await rm(screenshotDir, { recursive: true, force: true }).catch(() => undefined);
}
