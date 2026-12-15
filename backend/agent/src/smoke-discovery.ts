import { eq } from "drizzle-orm";
import { agentSessions, projects, repoSnapshots, sessionEvents } from "@reintest/db";
import { db } from "./db.js";
import { runSpecialist } from "./session.js";
import { removeSessionWorkspace, workspaceContextForPrompt } from "./workspace.js";
import { removeSandbox } from "./sandbox.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const [repo] = await db
  .select({
    projectId: repoSnapshots.projectId,
    workspaceId: projects.workspaceId,
    branch: repoSnapshots.defaultBranch,
  })
  .from(repoSnapshots)
  .innerJoin(projects, eq(projects.id, repoSnapshots.projectId))
  .limit(1);
if (!repo) {
  console.log("[discovery:smoke] skipped (no linked repository)");
  process.exit(0);
}

const [session] = await db
  .insert(agentSessions)
  .values({
    workspaceId: repo.workspaceId,
    projectId: repo.projectId,
    title: "smoke-discovery",
    status: "idle",
  })
  .returning({ id: agentSessions.id });
assert(session, "failed to create smoke session");

let exitCode = 0;
try {
  const suffix = await workspaceContextForPrompt(session.id);
  const answer = await runSpecialist(
    session.id,
    "discovery",
    [
      `项目已关联代码仓，分支用 ${repo.branch}。`,
      "请先调用 workspace_sync 下载代码；然后用 bash 执行 `git rev-parse --abbrev-ref HEAD` 确认分支；",
      "再用 grep/read 在工作目录里查找 routes/web.php 的路由定义，列出其中 3 条路由（方法 + 路径）。不要打开浏览器。",
    ].join(""),
    suffix,
  );
  const events = await db
    .select({ type: sessionEvents.type, payload: sessionEvents.payload })
    .from(sessionEvents)
    .where(eq(sessionEvents.sessionId, session.id));
  const toolNames = events
    .filter((event) => event.type === "tool_start")
    .map((event) => String((event.payload as { toolName?: unknown }).toolName ?? ""));
  assert(toolNames.includes("workspace_sync"), `workspace_sync not called: ${toolNames}`);
  assert(toolNames.includes("bash"), `bash (sandbox) not called: ${toolNames}`);
  assert(
    toolNames.some((name) => ["grep", "read"].includes(name)),
    `no workspace inspection tool called: ${toolNames}`,
  );
  assert(answer.trim().length > 0, "discovery returned an empty answer");
  console.log("[discovery:smoke] ok", {
    tools: toolNames,
    answer: answer.slice(0, 600),
  });
} catch (error) {
  exitCode = 1;
  console.error("[discovery:smoke] failed", error);
} finally {
  await db.delete(agentSessions).where(eq(agentSessions.id, session.id));
  await removeSessionWorkspace(session.id).catch(() => undefined);
  await removeSandbox(session.id).catch(() => undefined);
}
process.exit(exitCode);
