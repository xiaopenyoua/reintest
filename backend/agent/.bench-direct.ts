import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { agentSessions, projects } from "@reintest/db";
import { db } from "./src/db.js";
import { loadWorkspaceAgents, pickOrchestrator } from "./src/agents/registry.js";
import { createReintestSession } from "./src/session.js";
import { loadEnvironmentContext } from "./src/environment-context.js";
import { projectMemoryIndexForPrompt } from "./src/project-context.js";
import { workspaceContextForPrompt } from "./src/workspace.js";
import { appendAgentEvent } from "./src/pending.js";
const sessionId = process.env.BENCH_SESSION_ID!;
const projectId = process.env.BENCH_PROJECT_ID!;
const workspaceId = process.env.BENCH_WORKSPACE_ID!;
const environmentId = process.env.BENCH_ENV_ID!;
const prompt = process.env.BENCH_PROMPT ?? "帮我测试 https://react.invoicing.co/demo 这个示例项目";
async function main() {
  const rows = await db.select().from(agentSessions).where(eq(agentSessions.id, sessionId)).limit(1);
  if (!rows[0]) throw new Error("session not found");
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  await db.update(agentSessions).set({ status: "running", stopReason: null, updatedAt: new Date() }).where(eq(agentSessions.id, sessionId));
  await appendAgentEvent(sessionId, "run_started", { kind: "user_message", text: prompt });
  const agents = await loadWorkspaceAgents(workspaceId);
  const orchestrator = pickOrchestrator(agents);
  const agentRunId = randomUUID();
  await appendAgentEvent(sessionId, "agent_run_started", { runId: agentRunId, agentKey: orchestrator.key, agentName: orchestrator.name, role: "orchestrator", runtime: "pi", model: orchestrator.model, version: orchestrator.version, tools: orchestrator.tools, skills: orchestrator.skills, parentRunId: null, depth: 0, task: prompt.slice(0, 1200) });
  const environmentContext = await loadEnvironmentContext(projectId, environmentId).catch(() => null);
  const workspaceContext = await workspaceContextForPrompt(sessionId).catch(() => "");
  const projectMemory = await projectMemoryIndexForPrompt(projectId);
  const baseSuffixParts = { project: project ? `Project: ${project.name}` : undefined, environment: environmentContext?.text || undefined, workspace: workspaceContext || undefined };
  const baseSuffix = Object.values(baseSuffixParts).filter(Boolean).join("\n\n");
  const suffix = [baseSuffix, projectMemory].filter(Boolean).join("\n\n");
  console.log(`[direct] orchestrator=${orchestrator.key} prompt=${prompt}`);
  const session = await createReintestSession({ systemPromptSuffix: suffix || undefined, memorySuffixRefresh: { projectId, parts: baseSuffixParts }, sessionId, definition: orchestrator, agents, agentRunId });
  let lastAssistant = "";
  session.subscribe((event) => {
    if (event.type === "message_end") {
      const message = (event as { message?: { role?: string; content?: Array<{ text?: string }> } }).message;
      if (message?.role === "assistant") { const text = (message.content ?? []).map((p) => p.text ?? "").join(""); if (text) lastAssistant = text; console.log(`[direct] assistant: ${text.slice(0, 300)}`); }
    } else if (event.type === "tool_execution_start") { console.log(`[direct] tool: ${event.toolName}`); }
    else if (event.type === "agent_settled") { console.log("[direct] settled"); }
  });
  const timeout = setTimeout(() => { console.error("[direct] timeout; aborting"); void session.abort(); }, 50 * 60 * 1000);
  timeout.unref();
  await session.prompt(prompt);
  clearTimeout(timeout);
  console.log("[direct] DONE\n" + lastAssistant.slice(0, 2000));
  await db.update(agentSessions).set({ status: "idle", updatedAt: new Date() }).where(eq(agentSessions.id, sessionId));
  await appendAgentEvent(sessionId, "agent_run_finished", { runId: agentRunId, agentKey: orchestrator.key, status: "completed", durationMs: 0 });
  await appendAgentEvent(sessionId, "run_finished", { stopReason: "completed" });
  await session.dispose();
  process.exit(0);
}
main().catch((e) => { console.error("[direct] FAILED", e); process.exit(1); });
