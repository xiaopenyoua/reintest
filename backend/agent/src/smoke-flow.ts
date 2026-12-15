import { eq } from "drizzle-orm";
import { agentSessions, environments, projects, repoSnapshots, sessionEvents } from "@reintest/db";
import { db } from "./db.js";
import { fallbackAgents, pickOrchestrator } from "./agents/registry.js";
import { createReintestSession } from "./session.js";
import { removeSessionWorkspace, workspaceContextForPrompt } from "./workspace.js";
import { removeSandbox } from "./sandbox.js";
import { closeBrowser } from "./browser.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const [project] = await db
  .select({
    id: projects.id,
    workspaceId: projects.workspaceId,
    name: projects.name,
    baseUrl: environments.baseUrl,
  })
  .from(projects)
  .innerJoin(repoSnapshots, eq(repoSnapshots.projectId, projects.id))
  .leftJoin(environments, eq(environments.projectId, projects.id))
  .where(eq(projects.name, "bookstack"))
  .limit(1);
if (!project) {
  console.log("[flow:smoke] skipped (no bookstack repository)");
  process.exit(0);
}

const [sessionRow] = await db
  .insert(agentSessions)
  .values({
    workspaceId: project.workspaceId,
    projectId: project.id,
    title: "smoke-flow",
    status: "idle",
  })
  .returning({ id: agentSessions.id });
assert(sessionRow, "failed to create smoke session");

const agents = fallbackAgents(project.workspaceId);
const orchestrator = pickOrchestrator(agents);
let session: Awaited<ReturnType<typeof createReintestSession>> | null = null;
let exitCode = 0;
try {
  const workspaceContext = await workspaceContextForPrompt(sessionRow.id);
  const suffix = [
    `Project: ${project.name}`,
    project.baseUrl ? `Environment base URL: ${project.baseUrl}` : "",
    workspaceContext,
  ]
    .filter(Boolean)
    .join("\n\n");
  session = await createReintestSession({
    sessionId: sessionRow.id,
    definition: orchestrator,
    agents,
    inMemory: true,
    systemPromptSuffix: suffix,
  });
  const toolNames: string[] = [];
  session.subscribe((event) => {
    if (event.type === "tool_execution_start") {
      toolNames.push(String((event as { toolName?: unknown }).toolName ?? ""));
    }
  });
  await session.prompt(
    [
      "请把代码仓勘察交给 discovery：使用 main 分支，查看 routes/web.php，返回 3 条路由（方法 + 路径）。",
      "不要打开浏览器，不要问我问题，直接完成并用中文总结。",
    ].join(""),
  );
  const answer = session.getLastAssistantText() ?? "";
  const events = await db
    .select({ type: sessionEvents.type, payload: sessionEvents.payload })
    .from(sessionEvents)
    .where(eq(sessionEvents.sessionId, sessionRow.id));
  const recordedTools = events
    .filter((event) => event.type === "tool_start")
    .map((event) => String((event.payload as { toolName?: unknown }).toolName ?? ""));
  const allTools = [...toolNames, ...recordedTools];
  assert(allTools.includes("run_specialist"), `orchestrator did not delegate: ${allTools}`);
  assert(allTools.includes("workspace_sync"), `workspace_sync not called: ${allTools}`);
  assert(
    allTools.some((name) => ["grep", "read", "bash"].includes(name)),
    `workspace inspection not called: ${allTools}`,
  );
  assert(answer.trim().length > 0, "orchestrator returned an empty answer");
  console.log("[flow:smoke] ok", {
    tools: [...new Set(allTools)],
    answer: answer.slice(0, 500),
  });
} catch (error) {
  exitCode = 1;
  console.error("[flow:smoke] failed", error);
} finally {
  if (session) await session.dispose().catch(() => undefined);
  await closeBrowser(sessionRow.id).catch(() => undefined);
  await removeSandbox(sessionRow.id).catch(() => undefined);
  await removeSessionWorkspace(sessionRow.id).catch(() => undefined);
  await db.delete(agentSessions).where(eq(agentSessions.id, sessionRow.id));
}
process.exit(exitCode);
