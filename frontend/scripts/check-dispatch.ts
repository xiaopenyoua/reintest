import {
  parseDispatch,
  summarizeDispatch,
} from "../src/agent-dispatch-data.ts";
import type { SessionEvent } from "@reintest/shared";

let seq = 0;
function event(
  type: string,
  payload: Record<string, unknown>,
  offsetMs: number,
): SessionEvent {
  seq += 1;
  return {
    seq,
    type,
    payload,
    createdAt: new Date(1_800_000_000_000 + offsetMs).toISOString(),
  };
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const modern = parseDispatch([
  event("run_started", { text: "测试登录" }, 0),
  event("agent_run_started", {
    runId: "main",
    agentKey: "orchestrator",
    agentName: "主 Agent",
    role: "orchestrator",
    runtime: "pi",
    parentRunId: null,
    depth: 0,
    task: "测试登录",
  }, 10),
  event("tool_start", {
    toolCallId: "t1",
    toolName: "read_web_page",
    agentKey: "orchestrator",
    agentRunId: "main",
  }, 20),
  event("tool_end", {
    toolCallId: "t1",
    toolName: "read_web_page",
    isError: false,
    agentKey: "orchestrator",
    agentRunId: "main",
  }, 30),
  event("tool_start", {
    toolCallId: "t2",
    toolName: "run_specialist",
    args: "planner: 生成计划",
    agentKey: "orchestrator",
    agentRunId: "main",
  }, 40),
  event("agent_run_started", {
    runId: "child",
    agentKey: "planner",
    agentName: "Planner · 计划",
    role: "planner",
    runtime: "pi",
    skills: ["natural-language-test-cases"],
    parentRunId: "main",
    depth: 1,
    task: "生成计划",
  }, 50),
  event("tool_start", {
    toolCallId: "t3",
    toolName: "read",
    args: "/Volumes/ssd/projects-work/reintest/backend/agent/skills/natural-language-test-cases/SKILL.md",
    agentKey: "planner",
    agentRunId: "child",
  }, 55),
  event("tool_end", {
    toolCallId: "t3",
    toolName: "read",
    isError: false,
    agentKey: "planner",
    agentRunId: "child",
  }, 57),
  event("skill_loaded", {
    skill: "natural-language-test-cases",
    toolCallId: "t3",
    agentKey: "planner",
    agentRunId: "child",
    detail: "模型通过 read 读取 SKILL.md",
  }, 58),
  event("tool_start", {
    toolCallId: "t4",
    toolName: "propose_test_plan",
    agentKey: "planner",
    agentRunId: "child",
  }, 60),
  event("agent_run_finished", {
    runId: "child",
    agentKey: "planner",
    status: "completed",
    durationMs: 900,
  }, 70),
  event("tool_end", {
    toolCallId: "t2",
    toolName: "run_specialist",
    isError: false,
    agentKey: "orchestrator",
    agentRunId: "main",
  }, 80),
  event("agent_run_finished", {
    runId: "main",
    agentKey: "orchestrator",
    status: "completed",
    durationMs: 1200,
  }, 90),
  event("run_finished", { stopReason: "completed" }, 95),
]);

assert(modern.runs.size === 2, `expected 2 runs, got ${modern.runs.size}`);
assert(modern.runs.get("main")?.status === "done", "main should be done");
assert(modern.runs.get("child")?.status === "done", "child should be done");
assert(modern.runs.get("child")?.parentRunId === "main", "child parent");
assert(modern.runs.get("main")?.tools.length === 2, "main tools");
assert(modern.runs.get("child")?.tools.length === 2, "child tools");
assert(
  modern.runs.get("child")?.skills[0] === "natural-language-test-cases",
  "child skills",
);
assert(
  modern.runs.get("child")?.tools[0]?.name === "skill" &&
    modern.runs.get("child")?.tools[0]?.args === "natural-language-test-cases",
  "skill_loaded renames the real read tool row to skill",
);
assert(
  modern.runs.get("child")?.tools[1]?.name === "propose_test_plan",
  "child tool order after skill trace",
);
assert(
  !modern.runs.get("main")?.tools.some((tool) => tool.name === "skill"),
  "skills must not be synthesized without a real read",
);
assert(modern.runs.get("main")?.skills.length === 0, "main skills default empty");

const legacy = parseDispatch([
  event("run_started", { text: "旧会话" }, 0),
  event("tool_start", {
    toolCallId: "old1",
    toolName: "run_specialist",
    args: "healer: 修复失败",
  }, 10),
  event("tool_end", {
    toolCallId: "old1",
    toolName: "run_specialist",
    isError: false,
  }, 20),
  event("run_finished", { stopReason: "completed" }, 30),
]);
assert(legacy.runs.size === 2, `legacy expected 2 runs, got ${legacy.runs.size}`);
assert([...legacy.runs.values()].some((run) => run.depth === 0 && run.status === "done"), "legacy main done");
assert(legacy.runs.get("legacy-old1")?.status === "done", "legacy child done");


// Multi-turn history: the parser keeps both turns; the UI scopes to the last.
const multi = parseDispatch([
  event("run_started", { text: "第一轮" }, 0),
  event("agent_run_started", {
    runId: "m1",
    agentKey: "orchestrator",
    agentName: "主 Agent",
    role: "orchestrator",
    runtime: "pi",
    parentRunId: null,
    depth: 0,
  }, 10),
  event("agent_run_finished", {
    runId: "m1",
    agentKey: "orchestrator",
    status: "completed",
  }, 20),
  event("run_finished", { stopReason: "completed" }, 30),
  event("run_started", { text: "第二轮" }, 40),
  event("agent_run_started", {
    runId: "m2",
    agentKey: "orchestrator",
    agentName: "主 Agent",
    role: "orchestrator",
    runtime: "pi",
    parentRunId: null,
    depth: 0,
  }, 50),
  event("agent_run_finished", {
    runId: "m2",
    agentKey: "orchestrator",
    status: "completed",
  }, 60),
  event("run_finished", { stopReason: "completed" }, 70),
]);
assert(multi.runs.size === 2, "multi-turn keeps both roots");

// A crash/replay gap without agent_run_finished must not spin forever.
const interrupted = parseDispatch([
  event("run_started", { text: "中断" }, 0),
  event("agent_run_started", {
    runId: "i1",
    agentKey: "orchestrator",
    agentName: "主 Agent",
    role: "orchestrator",
    runtime: "pi",
    parentRunId: null,
    depth: 0,
  }, 10),
  event("tool_start", {
    toolCallId: "it1",
    toolName: "read_web_page",
    agentKey: "orchestrator",
    agentRunId: "i1",
  }, 20),
  event("run_finished", { stopReason: "error", error: "boom" }, 30),
]);
assert(interrupted.runs.get("i1")?.status === "error", "unfinished run marked error");
assert(interrupted.runs.get("i1")?.tools[0]?.status === "done", "unfinished tool closed");

// tool_end can arrive without a matching tool_start (ordering gap).
const outOfOrder = parseDispatch([
  event("run_started", { text: "乱序" }, 0),
  event("agent_run_started", {
    runId: "o1",
    agentKey: "orchestrator",
    agentName: "主 Agent",
    role: "orchestrator",
    runtime: "pi",
    parentRunId: null,
    depth: 0,
  }, 10),
  event("tool_end", {
    toolCallId: "ot1",
    toolName: "echo",
    isError: false,
    detail: "ok",
    agentKey: "orchestrator",
    agentRunId: "o1",
  }, 20),
]);
assert(outOfOrder.runs.get("o1")?.tools[0]?.status === "done", "late tool_end");
assert(outOfOrder.runs.get("o1")?.tools[0]?.detail === "ok", "tool detail kept");

console.log("dispatch parser ok", {
  modern: summarizeDispatch(modern),
  legacy: summarizeDispatch(legacy),
});
