import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { eq } from "drizzle-orm";
import { agentSessions, projects } from "@reintest/db";
import { db } from "../../../src/db.js";
import { appendAgentEvent } from "../../../src/pending.js";
import { readWebPage } from "./web.js";
import {
  browserTargetForSession,
  openBrowser,
  readBrowser,
} from "../../../src/browser.js";
import { evaluate } from "../../../src/cdp.js";

async function projectExists(sessionId: string): Promise<boolean> {
  const [session] = await db
    .select({ projectId: agentSessions.projectId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  if (!session?.projectId) return false;
  const [project] = await db
    .select({ status: projects.status })
    .from(projects)
    .where(eq(projects.id, session.projectId))
    .limit(1);
  return Boolean(project && project.status !== "draft");
}

function compact(value: string, max = 12_000): string {
  return value.length > max ? `${value.slice(0, max)}\n…（已截断）` : value;
}

function linkLines(links: Array<{ text: string; href: string }>, max = 30): string {
  return links
    .slice(0, max)
    .map((link) => `- ${link.text || "(无文字)"} -> ${link.href}`)
    .join("\n");
}

const readPageParams = Type.Object({
  url: Type.String({ minLength: 1 }),
});

export function createReadWebPageTool(sessionId: string): ToolDefinition<typeof readPageParams> {
  return {
    name: "read_web_page",
    label: "Read a web page",
    description:
      "Fetch a public web page as text without opening a browser. Returns title, H1, headings, navigation links, language-switcher links, subpage links and visible text. Call this first whenever the user gives a URL, so questions and coverage options are based on the real page.",
    parameters: readPageParams,
    async execute(_toolCallId, params) {
      try {
        const page = await readWebPage(params.url);
        await appendAgentEvent(sessionId, "web_page_read", {
          url: page.url,
          requestedUrl: page.requestedUrl,
          title: page.title,
          h1: page.h1,
          languageLinks: page.languageLinks,
          subpageLinks: page.subpageLinks,
          linksCount: page.links.length,
          textPreview: page.textPreview.slice(0, 4_000),
        });
        const summary = [
          `URL: ${page.url}`,
          `HTTP: ${page.status}`,
          `Title: ${page.title || "(none)"}`,
          `H1: ${page.h1.join(" | ") || "(none)"}`,
          `Headings: ${page.headings.slice(0, 12).join(" | ") || "(none)"}`,
          `Language switcher links:\n${linkLines(page.languageLinks) || "(none)"}`,
          `Navigation links:\n${linkLines(page.navigationLinks) || "(none)"}`,
          `Subpage links:\n${linkLines(page.subpageLinks) || "(none)"}`,
          `Visible text:\n${compact(page.textPreview, 8_000)}`,
        ].join("\n\n");
        return {
          content: [{ type: "text", text: summary }],
          details: {
            url: page.url,
            title: page.title,
            languageLinks: page.languageLinks.length,
            subpages: page.subpageLinks.length,
          },
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `读取页面失败：${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          details: { ok: false, url: params.url },
          isError: true,
        } as never;
      }
    },
  };
}

const openParams = Type.Object({
  url: Type.String({ minLength: 1 }),
});

export function createBrowserOpenTool(sessionId: string): ToolDefinition<typeof openParams> {
  return {
    name: "browser_open",
    label: "Open the live browser",
    description:
      "Open the project URL in a real headless Chromium browser. The user sees live browser steps on the right Exploration panel. Returns a snapshot of the page (URL, title, H1, links, language switcher, buttons, visible text) so you can decide the next action.",
    parameters: openParams,
    async execute(_toolCallId, params) {
      if (await projectExists(sessionId)) {
        await appendAgentEvent(sessionId, "panel_state", {
          tab: "exploration",
          expanded: true,
        });
      }
      try {
        const page = await openBrowser(sessionId, params.url);
        const text = [
          `URL: ${page.url}`,
          `Title: ${page.title}`,
          `H1: ${page.h1.join(" | ")}`,
          `Language links:\n${linkLines(page.languageLinks)}`,
          `Links:\n${linkLines(page.links, 40)}`,
          `Buttons: ${page.buttons.slice(0, 30).join(" | ")}`,
          `Visible text:\n${compact(page.textPreview, 8_000)}`,
        ].join("\n\n");
        return {
          content: [{ type: "text", text }],
          details: { url: page.url, title: page.title },
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `打开浏览器失败：${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          details: { ok: false, url: params.url },
          isError: true,
        } as never;
      }
    },
  };
}

function clickExpression(target: string): string {
  return `(() => {
    const value = ${JSON.stringify(target)};
    const clean = (text) => (text || "").replace(/\\s+/g, " ").trim();
    let element = null;
    let text = value;
    if (value.startsWith("css=")) text = value.slice(4);
    else if (value.startsWith("text=")) text = value.slice(5);
    if (value.startsWith("#") || value.startsWith(".") || value.startsWith("[") || value.startsWith("css=")) {
      element = document.querySelector(text);
    } else {
      const candidates = Array.from(document.querySelectorAll("a, button, [role='button'], [role='link'], input[type='submit'], input[type='button'], summary, label"));
      element = candidates.find((item) =>
        clean(item.innerText || item.value || item.getAttribute("aria-label") || "").toLowerCase().includes(text.toLowerCase()),
      ) || null;
    }
    if (!element) return { ok: false, reason: "element not found" };
    element.scrollIntoView({ block: "center", inline: "center" });
    element.click();
    return { ok: true, text: clean(element.innerText || element.value || "").slice(0, 120) };
  })()`;
}

async function clickBrowser(sessionId: string, target: string) {
  const current = browserTargetForSession(sessionId);
  if (!current) throw new Error("browser is not open");
  const result = await evaluate<{ ok: boolean; reason?: string }>(
    current.connection,
    current.target,
    clickExpression(target),
  );
  if (!result.ok) throw new Error(result.reason ?? `element not found: ${target}`);
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  return readBrowser(sessionId);
}

const clickParams = Type.Object({
  target: Type.String({
    minLength: 1,
    description:
      "Visible link/button text (for example 'EN' or '中文'), or a CSS selector (#id, .class, [attr]). Prefer visible text from the last browser snapshot.",
  }),
});

export function createBrowserClickTool(sessionId: string): ToolDefinition<typeof clickParams> {
  return {
    name: "browser_click",
    label: "Click in the live browser",
    description:
      "Click a link, button or element in the open live browser, wait for the page to react, capture a screenshot, and return a fresh snapshot. Use this for language switchers and navigation.",
    parameters: clickParams,
    async execute(_toolCallId, params) {
      try {
        const page = await clickBrowser(sessionId, params.target);
        const text = [
          `Clicked: ${params.target}`,
          `URL: ${page.url}`,
          `Title: ${page.title}`,
          `H1: ${page.h1.join(" | ")}`,
          `Language links:\n${linkLines(page.languageLinks)}`,
          `Buttons: ${page.buttons.slice(0, 30).join(" | ")}`,
          `Visible text:\n${compact(page.textPreview, 8_000)}`,
        ].join("\n\n");
        return {
          content: [{ type: "text", text }],
          details: { url: page.url, title: page.title, clicked: params.target },
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `点击失败：${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          details: { ok: false, target: params.target },
          isError: true,
        } as never;
      }
    },
  };
}

const readParams = Type.Object({});

export function createBrowserReadTool(sessionId: string): ToolDefinition<typeof readParams> {
  return {
    name: "browser_read",
    label: "Read the live browser",
    description:
      "Capture the current page in the live browser and return its URL, title, H1, links, language switcher, buttons and visible text. Use this to verify the page after a click or navigation.",
    parameters: readParams,
    async execute() {
      try {
        const page = await readBrowser(sessionId);
        const text = [
          `URL: ${page.url}`,
          `Title: ${page.title}`,
          `H1: ${page.h1.join(" | ")}`,
          `Language links:\n${linkLines(page.languageLinks)}`,
          `Links:\n${linkLines(page.links, 40)}`,
          `Buttons: ${page.buttons.slice(0, 30).join(" | ")}`,
          `Visible text:\n${compact(page.textPreview, 8_000)}`,
        ].join("\n\n");
        return {
          content: [{ type: "text", text }],
          details: { url: page.url, title: page.title },
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `读取浏览器失败：${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
    },
  };
}
