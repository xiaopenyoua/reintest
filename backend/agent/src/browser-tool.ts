import { Type } from "typebox";
import type { ToolDefinition } from "./tool-types.js";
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
  role: Type.Optional(
    Type.String({
      description:
        'Environment role to authenticate as for action=open (e.g. "admin" or "member"). Switches the browser to that role\'s saved credentials; use it to verify role-specific permissions.',
    }),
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
    .slice(0, 220)
    .map((element) => {
      const kind =
        element.role ??
        (element.clickable
          ? "clickable"
          : element.tag + (element.type ? `[${element.type}]` : ""));
      const label = element.text || element.id || element.name || element.href || "";
      return `@${element.ref} ${kind} ${label}${element.checked ? " (checked)" : ""}`;
    })
    .join("\n");
  const headings = snapshot.headings.slice(0, 10).join(" | ");
  const alerts = (snapshot.alerts ?? [])
    .slice(0, 5)
    .map((alert) => alert.slice(0, 240))
    .join(" | ");
  return [
    `URL: ${snapshot.url}`,
    `Title: ${snapshot.title}`,
    snapshot.h1.length ? `H1: ${snapshot.h1.join(" | ")}` : "",
    headings ? `Headings: ${headings}` : "",
    alerts ? `Alerts: ${alerts}` : "",
    `Elements (use @ref with action=click/type):\n${elements || "(none)"}`,
    `Visible text:\n${snapshot.textPreview.slice(0, 5200)}`,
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
    label: "Browser",
    description:
      "Drive the session's live browser (Browser Use transport with CDP fallback). Actions: open(url, role?), snapshot(), click(ref), type(ref, text, submit?), screenshot(). Snapshots return stable element refs; click/type must use those refs (numbers, not '@ref' strings). Pass role to open (e.g. role:\"member\") to switch the browser login to that environment role's saved account. Steps and screenshots stream to the Exploration panel.",
    parameters: params,
    async execute(_toolCallId, input, _signal, _onUpdate, ctx) {
      try {
        const raw = input as Record<string, unknown>;
        const rawAction = String(raw.action ?? "").trim();
        const actionParts = rawAction.split(/\s+/);
        const action = actionParts[0] ?? "";
        const toolCtx = ctx && typeof ctx === "object" ? (ctx as Record<string, unknown>) : {};
        // Native subagent threads may drive the live app on their own slice,
        // so exploration reaches real business behaviour (creation,
        // calculation, state transitions) instead of page shells only. Every
        // marker they type is recorded in the session-wide ownership set, and
        // destructive clicks stay behind the owned-marker guard in browser.ts.
        // Role switching stays blocked: it swaps the login for the whole
        // session, so it must be decided by the parent agent.
        const restrictReadOnly = toolCtx.restrictReadOnly === true;
        if (restrictReadOnly && typeof raw.role === "string" && raw.role.trim()) {
          throw new Error(
            "native subagent browser cannot switch account role; ask the parent agent to do it",
          );
        }
        const ctxThreadId =
          typeof toolCtx.threadId === "string" ? toolCtx.threadId : "";
        const ctxPrimaryThreadId =
          typeof toolCtx.primaryThreadId === "string" ? toolCtx.primaryThreadId : "";
        const effectiveBrowserKey =
          ctxThreadId && ctxPrimaryThreadId && ctxThreadId !== ctxPrimaryThreadId
            ? `${browserKey}:${ctxThreadId}`
            : browserKey;
        if (raw.ref === undefined && actionParts[1]) raw.ref = actionParts[1];
        if (raw.ref === undefined && typeof raw.target === "string") raw.ref = raw.target;
        if (raw.ref === undefined && typeof raw.element === "string") raw.ref = raw.element;
        const refValue =
          typeof raw.ref === "number"
            ? raw.ref
            : typeof raw.ref === "string"
              ? (() => {
                  const match = raw.ref.match(/@?(\d+)/);
                  return match ? Number(match[1]) : NaN;
                })()
              : NaN;
        let snapshot: PageSnapshot;
        switch (action) {
          case "open":
            if (typeof raw.url !== "string" || !raw.url) throw new Error("action=open requires url");
            await revealExplorationPanel(sessionId).catch(() => undefined);
            const role = typeof raw.role === "string" ? raw.role : undefined;
            snapshot = await openBrowser(
              sessionId,
              raw.url,
              effectiveBrowserKey,
              agentKey,
              role,
            );
            break;
          case "click":
            if (!Number.isFinite(refValue)) throw new Error("action=click requires ref (number, e.g. 43)");
            snapshot = await clickBrowserRef(sessionId, refValue, effectiveBrowserKey);
            break;
          case "type":
            if (!Number.isFinite(refValue) || typeof raw.text !== "string") {
              throw new Error("action=type requires ref (number) and text");
            }
            snapshot = await typeBrowserRef(
              sessionId,
              refValue,
              raw.text,
              raw.submit === true,
              effectiveBrowserKey,
            );
            break;
          case "screenshot":
          case "snapshot":
          default:
            snapshot = await readBrowser(sessionId, effectiveBrowserKey);
            break;
        }
        return {
          content: [{ type: "text", text: formatSnapshot(snapshot) }],
          details: {
            ok: true,
            action,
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
              text: `浏览器操作 ${String((input as { action?: unknown }).action ?? "")} 失败：${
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
