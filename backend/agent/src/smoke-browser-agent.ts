import { access, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { and, desc, eq } from "drizzle-orm";
import { agentSessions, environments, projects, sessionEvents } from "@reintest/db";
import { db } from "./db.js";
import { runSpecialist } from "./session.js";
import { closeBrowser } from "./browser.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const [project] = await db
  .select({
    id: projects.id,
    workspaceId: projects.workspaceId,
    baseUrl: environments.baseUrl,
    environmentId: environments.id,
  })
  .from(projects)
  .innerJoin(environments, eq(environments.projectId, projects.id))
  .where(eq(projects.name, "bookstack"))
  .orderBy(desc(environments.createdAt))
  .limit(1);
if (!project) {
  console.log("[browser-agent:smoke] skipped (no bookstack project/environment)");
  process.exit(0);
}

const [session] = await db
  .insert(agentSessions)
  .values({
    workspaceId: project.workspaceId,
    projectId: project.id,
    environmentId: project.environmentId,
    title: "smoke-browser-agent",
    status: "idle",
  })
  .returning({ id: agentSessions.id });
assert(session, "failed to create smoke session");

let exitCode = 0;
try {
  const base = project.baseUrl.replace(/\/$/, "");
  const answer = await runSpecialist(
    session.id,
    "discovery",
    [
      `使用 browser 工具打开 ${base}/login。`,
      "先 snapshot，然后按元素 ref 点击“忘记密码?”链接。",
      "报告跳转后的 URL、页面标题和 H1；不要提问，不要用选择器猜测。",
    ].join(""),
    `项目环境：${base}\n请只做这一次页面验证。`,
  );

  const events = await db
    .select({ type: sessionEvents.type, payload: sessionEvents.payload })
    .from(sessionEvents)
    .where(
      and(
        eq(sessionEvents.sessionId, session.id),
        eq(sessionEvents.type, "browser_step"),
      ),
    );
  const toolEvents = await db
    .select({ payload: sessionEvents.payload })
    .from(sessionEvents)
    .where(
      and(
        eq(sessionEvents.sessionId, session.id),
        eq(sessionEvents.type, "tool_start"),
      ),
    );
  const panelEvents = await db
    .select({ payload: sessionEvents.payload })
    .from(sessionEvents)
    .where(
      and(
        eq(sessionEvents.sessionId, session.id),
        eq(sessionEvents.type, "panel_state"),
      ),
    );
  assert(panelEvents.length > 0, "browser open did not reveal the Exploration panel");
  const tools = toolEvents.map((event) =>
    String((event.payload as { toolName?: unknown }).toolName ?? ""),
  );
  assert(tools.filter((name) => name === "browser").length >= 2, `browser tool not used: ${tools}`);
  assert(!tools.some((name) => /browser_|read_web_page/.test(name)), `legacy tools used: ${tools}`);
  assert(events.length >= 2, `no browser_step events: ${events.length}`);
  const screenshot = events
    .map((event) => (event.payload as { screenshot?: unknown }).screenshot)
    .find((value): value is string => typeof value === "string");
  assert(screenshot, "browser_step has no screenshot");
  const dir = fileURLToPath(new URL("../data/exploration/", import.meta.url));
  await access(`${dir}${session.id}/${screenshot}`);
  assert(/重置|reset/i.test(answer), `unexpected answer: ${answer.slice(0, 200)}`);
  console.log("[browser-agent:smoke] ok", {
    tools: [...new Set(tools)],
    steps: events.length,
    screenshot,
    answer: answer.slice(0, 300),
  });
} catch (error) {
  exitCode = 1;
  console.error("[browser-agent:smoke] failed", error);
} finally {
  await closeBrowser(session.id).catch(() => undefined);
  await db.delete(agentSessions).where(eq(agentSessions.id, session.id));
  const dir = fileURLToPath(new URL(`../data/exploration/${session.id}`, import.meta.url));
  const files = await readdir(dir).catch(() => []);
  for (const file of files) {
    await rm(`${dir}/${file}`, { force: true }).catch(() => undefined);
  }
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}
process.exit(exitCode);
