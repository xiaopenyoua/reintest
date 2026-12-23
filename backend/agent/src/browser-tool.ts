import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { eq } from "drizzle-orm";
import { agentSessions, projects } from "@reintest/db";
import { db } from "./db.js";
import { appendAgentEvent } from "./pending.js";
import {
  clickBrowserRef,
  openBrowser,
  readBrowser,
  typeBrowserRef,
  type PageSnapshot,
} from "./browser.js";

const params = Type.Object({
  action: Type.Union([
    Type.Literal("open"),
    Type.Literal("snapshot"),
    Type.Literal("click"),
    Type.Literal("type"),
    Type.Literal("screenshot"),
  ]),
  url: Type.Optional(Type.String({ description: "Required for action=open." })),
  ref: Type.Optional(
    Type.Number({ description: "Element ref from the latest snapshot; required for click/type." }),
  ),
  text: Type.Optional(Type.String({ description: "Text to enter for action=type." })),
  submit: Type.Optional(
    Type.Boolean({ description: "Submit the enclosing form after typing." }),
  ),
});

async function revealExplorationPanel(sessionId: string): Promise<void> {
  const [session] = await db
    .select({ projectId: agentSessions.projectId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  if (!session?.projectId) return;
  const [project] = await db
    .select({ status: projects.status })
    .from(projects)
    .where(eq(projects.id, session.projectId))
    .limit(1);
  if (!project || project.status === "draft") return;
  await appendAgentEvent(sessionId, "panel_state", {
    tab: "exploration",
    expanded: true,
  });
}

function formatSnapshot(snapshot: PageSnapshot): string {
  const elements = snapshot.elements
    .slice(0, 180)
    .map((element) => {
      const kind = element.role ?? element.tag + (element.type ? `[${element.type}]` : "");
      const label = element.text || element.id || element.name || element.href || "";
      return `@${element.ref} ${kind} ${label}${element.checked ? " (checked)" : ""}`;
    })
    .join("\n");
  const headings = snapshot.headings.slice(0, 10).join(" | ");
  return [
    `URL: ${snapshot.url}`,
    `Title: ${snapshot.title}`,
    snapshot.h1.length ? `H1: ${snapshot.h1.join(" | ")}` : "",
    headings ? `Headings: ${headings}` : "",
    `Elements (use @ref with action=click/type):\n${elements || "(none)"}`,
    `Visible text:\n${snapshot.textPreview.slice(0, 6000)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * The single browser tool for every agent. It drives the session's CDP page,
 * streams the same exploration steps/screenshots to the UI, and returns stable
 * element refs so the model never guesses selectors.
 */
export function createBrowserTool(
  sessionId: string,
  browserKey = sessionId,
  agentKey?: string,
): ToolDefinition<typeof params> {
  return {
    name: "browser",
    label: "Browser (CDP)",
    description:
      "Drive the session's live browser over CDP. Actions: open(url), snapshot(), click(ref), type(ref, text, submit?), screenshot(). Snapshots return stable element refs; click/type must use those refs. Steps and screenshots stream to the Exploration panel.",
    parameters: params,
    async execute(_toolCallId, input) {
      try {
        let snapshot: PageSnapshot;
        switch (input.action) {
          case "open":
            if (!input.url) throw new Error("action=open requires url");
            await revealExplorationPanel(sessionId).catch(() => undefined);
            snapshot = await openBrowser(sessionId, input.url, browserKey, agentKey);
            break;
          case "click":
            if (typeof input.ref !== "number") throw new Error("action=click requires ref");
            snapshot = await clickBrowserRef(sessionId, input.ref, browserKey);
            break;
          case "type":
            if (typeof input.ref !== "number" || typeof input.text !== "string") {
              throw new Error("action=type requires ref and text");
            }
            snapshot = await typeBrowserRef(
              sessionId,
              input.ref,
              input.text,
              input.submit === true,
              browserKey,
            );
            break;
          case "screenshot":
          case "snapshot":
          default:
            snapshot = await readBrowser(sessionId, browserKey);
            break;
        }
        return {
          content: [{ type: "text", text: formatSnapshot(snapshot) }],
          details: {
            ok: true,
            action: input.action,
            url: snapshot.url,
            title: snapshot.title,
            elements: snapshot.elements.length,
          },
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `浏览器操作 ${input.action} 失败：${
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
}
