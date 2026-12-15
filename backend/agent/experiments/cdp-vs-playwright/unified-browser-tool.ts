/**
 * Prototype of the unified browser tool used only by the A/B experiment.
 * Actions: open | snapshot | click | type | screenshot.
 * Snapshots return stable element refs so the model never guesses selectors.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import {
  captureScreenshot,
  createTarget,
  disposeTarget,
  evaluate,
  getBrowser,
  navigate,
  type CdpTarget,
} from "../../src/cdp.js";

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
    text: clean(document.body?.innerText).slice(0, 5000),
    elements: nodes.map((el, index) => ({
      ref: index,
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      name: el.getAttribute("name"),
      type: el.getAttribute("type"),
      role: el.getAttribute("role"),
      href: el.getAttribute("href"),
      checked: typeof el.checked === "boolean" ? el.checked : null,
      text: clean(el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").slice(0, 120),
    })),
  };
})()`;

interface ElementRef {
  ref: number;
  tag: string;
  id: string | null;
  name: string | null;
  type: string | null;
  role: string | null;
  href: string | null;
  checked: boolean | null;
  text: string;
}

interface Snapshot {
  url: string;
  title: string;
  text: string;
  elements: ElementRef[];
}

const params = Type.Object({
  action: Type.Union([
    Type.Literal("open"),
    Type.Literal("snapshot"),
    Type.Literal("click"),
    Type.Literal("type"),
    Type.Literal("screenshot"),
  ]),
  url: Type.Optional(Type.String()),
  ref: Type.Optional(Type.Number()),
  text: Type.Optional(Type.String()),
  submit: Type.Optional(Type.Boolean()),
});

function summarize(snapshot: Snapshot): string {
  const elements = snapshot.elements
    .slice(0, 80)
    .map((element) => {
      const kind =
        element.role ?? element.tag + (element.type ? `[${element.type}]` : "");
      const label = element.text || element.id || element.name || "";
      return `@${element.ref} ${kind} ${label}${element.checked ? " (checked)" : ""}`;
    })
    .join("\n");
  return [
    `URL: ${snapshot.url}`,
    `Title: ${snapshot.title}`,
    `Elements:\n${elements || "(none)"}`,
    `Visible text:\n${snapshot.text.slice(0, 3000)}`,
  ].join("\n\n");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface UnifiedBrowser {
  tool: ToolDefinition<typeof params>;
  dispose(): Promise<void>;
}

export function createUnifiedBrowserTool(screenshotDir?: string): UnifiedBrowser {
  let target: CdpTarget | null = null;

  async function ensureTarget(): Promise<CdpTarget> {
    if (target) return target;
    const browser = await getBrowser();
    target = await createTarget(browser.connection);
    return target;
  }

  async function runSnapshot(): Promise<Snapshot> {
    const browser = await getBrowser();
    const current = await ensureTarget();
    return evaluate<Snapshot>(browser.connection, current, REF_SNAPSHOT);
  }

  const tool: ToolDefinition<typeof params> = {
    name: "browser",
    label: "Browser (CDP)",
    description:
      "Drive a real browser over CDP. Actions: open(url), snapshot(), click(ref), type(ref, text, submit?), screenshot(). Click/type accept element refs from the latest snapshot; never guess selectors.",
    parameters: params,
    async execute(_toolCallId, input) {
      try {
        const browser = await getBrowser();
        const current = await ensureTarget();
        switch (input.action) {
          case "open": {
            if (!input.url) throw new Error("open requires url");
            await navigate(browser.connection, current, input.url, 45_000);
            await sleep(800);
            const shot = await runSnapshot();
            return {
              content: [{ type: "text", text: summarize(shot) }],
              details: { ok: true, action: "open", url: shot.url, title: shot.title },
            };
          }
          case "click": {
            if (typeof input.ref !== "number") throw new Error("click requires ref");
            const result = await evaluate<{ ok: boolean; text?: string }>(
              browser.connection,
              current,
              `(() => {
                const el = document.querySelector('[data-exp-ref="${input.ref}"]');
                if (!el) return { ok: false };
                el.scrollIntoView({ block: "center" });
                el.click();
                return { ok: true, text: (el.innerText || el.value || "").slice(0, 120) };
              })()`,
            );
            if (!result.ok) throw new Error(`element ref ${input.ref} not found`);
            await sleep(800);
            const shot = await runSnapshot();
            return {
              content: [{ type: "text", text: summarize(shot) }],
              details: { ok: true, action: "click", ref: input.ref, text: result.text, url: shot.url },
            };
          }
          case "type": {
            if (typeof input.ref !== "number" || typeof input.text !== "string") {
              throw new Error("type requires ref and text");
            }
            const result = await evaluate<{ ok: boolean }>(
              browser.connection,
              current,
              `(() => {
                const el = document.querySelector('[data-exp-ref="${input.ref}"]');
                if (!el) return { ok: false };
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
                if (setter) setter.call(el, ${JSON.stringify(input.text)});
                else el.value = ${JSON.stringify(input.text)};
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
                return { ok: true };
              })()`,
            );
            if (!result.ok) throw new Error(`element ref ${input.ref} not found`);
            if (input.submit) {
              await evaluate(
                browser.connection,
                current,
                `(() => {
                  const el = document.querySelector('[data-exp-ref="${input.ref}"]');
                  const form = el && el.form;
                  if (form) { form.requestSubmit(); return true; }
                  return false;
                })()`,
              );
              await sleep(1_200);
            }
            const shot = await runSnapshot();
            return {
              content: [{ type: "text", text: summarize(shot) }],
              details: { ok: true, action: "type", ref: input.ref, url: shot.url },
            };
          }
          case "screenshot": {
            const dir = screenshotDir ?? "/tmp/reintest-unified-browser";
            await mkdir(dir, { recursive: true });
            const file = join(dir, `${Date.now()}.jpg`);
            await captureScreenshot(browser.connection, current, file);
            const shot = await runSnapshot();
            return {
              content: [
                {
                  type: "text",
                  text: `Screenshot saved: ${file}\n\n${summarize(shot)}`,
                },
              ],
              details: { ok: true, action: "screenshot", file, url: shot.url },
            };
          }
          case "snapshot":
          default: {
            const shot = await runSnapshot();
            return {
              content: [{ type: "text", text: summarize(shot) }],
              details: { ok: true, action: "snapshot", url: shot.url, title: shot.title },
            };
          }
        }
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `browser ${input.action} failed: ${
                error instanceof Error ? error.message : String(error)
              }`,
            },
          ],
          details: { ok: false, action: input.action },
          isError: true,
        } as never;
      }
    },
  };

  return {
    tool,
    async dispose() {
      if (!target) return;
      const browser = await getBrowser();
      await disposeTarget(browser.connection, target).catch(() => undefined);
      target = null;
    },
  };
}
