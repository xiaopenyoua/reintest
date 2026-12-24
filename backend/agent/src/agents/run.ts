import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { agentSessions } from "@reintest/db";
import type { AgentSummary } from "@reintest/shared";
import { db } from "../db.js";
import { appendAgentEvent } from "../pending.js";
import { projectMemoryIndexForPrompt } from "../project-context.js";
import { createRuntimeSession } from "./create-session.js";
import { summarizeToolArgs, summarizeToolResult } from "./event-utils.js";
import type {
  SubagentBriefRef,
  SubagentResult,
  SubagentStatus,
} from "./runtime.js";
import { createSkillReadTracker } from "./skills.js";
import {
  BudgetTracker,
  resolveBudgetConfig,
  type BudgetConfig,
} from "./budget.js";
import {
  PlannerGapGate,
  registerPlannerGapGate,
  resolveGapConfig,
  unregisterPlannerGapGate,
  type PlannerGapConfig,
} from "./gap-gate.js";
import { buildPartialSnapshot, buildPartialEvidenceBrief } from "./partial-snapshot.js";
import { saveEvidenceBrief } from "../evidence-brief.js";
import { coverageDigestForSession } from "./planner-context.js";
import { recordAgentEvalEvent } from "../eval.js";

const FINALIZE_TIMEOUT_TAG = "__finalize_timeout__";
const SUMMARY_TIMEOUT_TAG = "__summary_timeout__";
const FINALIZE_SUMMARY_PROMPT =
  "时间预算已到收尾阶段。请停止调用探索类工具，立即用简洁中文总结：已验证事实与证据、未验证/阻塞项、以及已保存的 Evidence Brief 路径（如有）。不要再次调用工具。";

function extractBriefFromResult(result: unknown): SubagentBriefRef | null {
  if (!result || typeof result !== "object") return null;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const text = (part as { text?: unknown }).text;
    if (typeof text !== "string") continue;
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (
        parsed.ok === true &&
        typeof parsed.briefId === "string" &&
        typeof parsed.path === "string"
      ) {
        return {
          briefId: parsed.briefId,
          path: parsed.path,
          digest: String(parsed.digest ?? ""),
          chars: Number(parsed.chars ?? 0),
        };
      }
    } catch {
      // not a JSON result
    }
  }
  return null;
}

function safeResolveBudgetConfig(agentKey: string): BudgetConfig {
  try {
    return resolveBudgetConfig(agentKey);
  } catch (error) {
    console.error("[agent] invalid budget env, falling back to defaults", error);
    return resolveBudgetConfig(agentKey, {});
  }
}

function safeResolveGapConfig(): PlannerGapConfig {
  try {
    return resolveGapConfig();
  } catch (error) {
    console.error("[agent] invalid planner gap env, falling back to defaults", error);
    return resolveGapConfig({});
  }
}

async function safeAppend(
  sessionId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    await appendAgentEvent(sessionId, type, payload);
  } catch (error) {
    console.error("[agent] failed to persist specialist event", type, error);
  }
}

/**
 * When a discovery run hits its time budget without saving an Evidence Brief,
 * deterministically build and save a partial Brief (from active project
 * memory) so the planner still receives structured, honestly-marked evidence.
 */
async function saveFallbackBrief(input: {
  definitionKey: string;
  existing: SubagentBriefRef | undefined;
  sessionId: string;
  runId: string;
  task: string;
  projectId?: string | null;
}): Promise<SubagentBriefRef | undefined> {
  if (input.existing || input.definitionKey !== "discovery") return input.existing;
  try {
    const partialBrief = await buildPartialEvidenceBrief({
      task: input.task,
      projectId: input.projectId ?? null,
    });
    const saved = await saveEvidenceBrief({
      sessionId: input.sessionId,
      agentRunId: input.runId,
      brief: partialBrief,
    });
    if (saved.ok) {
      return {
        briefId: saved.saved.briefId,
        path: saved.saved.path,
        digest: saved.saved.digest,
        chars: saved.saved.chars,
      };
    }
    console.warn("[agent] partial brief validation failed", saved.errors);
  } catch (error) {
    console.error("[agent] failed to save partial evidence brief", error);
  }
  return input.existing;
}

export interface RunSubagentInput {
  sessionId: string;
  workspaceId: string;
  agents: AgentSummary[];
  definition: AgentSummary;
  task: string;
  systemPromptSuffix?: string;
  /** Refresh the L0 memory index at subagent start (same-turn visibility). */
  memorySuffixRefresh?: {
    projectId: string;
    parts: {
      project?: string;
      environment?: string;
      repo?: string;
      workspace?: string;
    };
  };
  parentRunId: string | null;
  depth?: number;
}

/**
 * Run one subagent in isolation, streaming its lifecycle and tool activity
 * into the session event log used by the live dispatch panel. The result is
 * always a structured outcome; callers never receive a bare empty string.
 */
export async function runSubagent(input: RunSubagentInput): Promise<SubagentResult> {
  const runId = randomUUID();
  const startedAt = Date.now();
  const depth = input.depth ?? 1;
  const taskPreview = input.task.length > 1200
    ? `${input.task.slice(0, 1200)}…`
    : input.task;

  const budgetConfig = safeResolveBudgetConfig(input.definition.key);
  let steerToSession: ((text: string) => Promise<void> | void) | null = null;
  const budget = new BudgetTracker(budgetConfig, {
    steer: (text) => steerToSession?.(text),
    emit: (type, payload) => {
      void safeAppend(input.sessionId, type, {
        agentKey: input.definition.key,
        agentRunId: runId,
        ...payload,
      });
    },
  });
  const stopSoftTimer = budget.startSoftTimer();

  let plannerGate: PlannerGapGate | null = null;
  if (
    input.definition.key === "planner" &&
    input.definition.system === "generation"
  ) {
    plannerGate = new PlannerGapGate({
      agentRunId: runId,
      sessionId: input.sessionId,
      agentKey: input.definition.key,
      config: safeResolveGapConfig(),
      emit: (type, payload) => {
        void safeAppend(input.sessionId, type, payload);
        void recordAgentEvalEvent({
          sessionId: input.sessionId,
          type: "brief.gap_check",
          payload: { event: type, ...payload },
        });
      },
    });
    registerPlannerGapGate(runId, plannerGate);
  }

  let brief: SubagentBriefRef | undefined;
  const toolNames: string[] = [];
  const tokenTotals = {
    input: 0,
    output: 0,
    cacheRead: 0,
    reasoning: 0,
    total: 0,
  };

  await safeAppend(input.sessionId, "agent_run_started", {
    runId,
    agentKey: input.definition.key,
    agentName: input.definition.name,
    role: input.definition.key,
    runtime: input.definition.runtime,
    model: input.definition.model,
    version: input.definition.version,
    tools: input.definition.tools,
    skills: input.definition.skills,
    parentRunId: input.parentRunId,
    depth,
    task: taskPreview,
  });

  let session: Awaited<ReturnType<typeof createRuntimeSession>>;
  try {
    let systemPromptSuffix = input.systemPromptSuffix;
    if (input.memorySuffixRefresh) {
      const memoryIndex = await projectMemoryIndexForPrompt(
        input.memorySuffixRefresh.projectId,
      ).catch(() => "");
      const { parts } = input.memorySuffixRefresh;
      // The healer works from failure evidence, not repository/workspace dumps.
      const ordered =
        input.definition.key === "healer"
          ? [parts.project, parts.environment]
          : [parts.project, parts.environment, parts.repo, parts.workspace];
      systemPromptSuffix = [...ordered.filter(Boolean), memoryIndex]
        .filter(Boolean)
        .join("\n\n");
    }
    if (
      input.definition.key === "planner" &&
      input.definition.system === "generation"
    ) {
      const digest = await coverageDigestForSession(input.sessionId).catch(
        () => "",
      );
      if (digest) {
        systemPromptSuffix = [systemPromptSuffix, digest]
          .filter(Boolean)
          .join("\n\n");
      }
    }
    session = await createRuntimeSession({
      definition: input.definition,
      agents: input.agents,
      sessionId: input.sessionId,
      workspaceId: input.workspaceId,
      agentRunId: runId,
      inMemory: true,
      systemPromptSuffix,
      depth,
      toolCallGate: (toolName, toolInput) => {
        const gapDecision = plannerGate?.gate(toolName, toolInput);
        if (gapDecision) return gapDecision;
        return budget.gate(toolName, toolInput);
      },
    });
    steerToSession = (text) => session.steer?.(text) ?? undefined;
  } catch (error) {
    stopSoftTimer();
    if (plannerGate) unregisterPlannerGapGate(runId);
    const message = error instanceof Error ? error.message : String(error);
    await safeAppend(input.sessionId, "agent_run_finished", {
      runId,
      agentKey: input.definition.key,
      status: "error",
      durationMs: Date.now() - startedAt,
      error: message,
      budget: budget.snapshot(),
      tokens: tokenTotals,
    });
    return {
      runId,
      agentKey: input.definition.key,
      ok: false,
      status: "error",
      summary: "",
      error: message,
      durationMs: Date.now() - startedAt,
    };
  }

  const skillReadTracker = createSkillReadTracker(input.definition.key);

  let proposeCalled = false;
  let proposeError: string | null = null;

  const unsubscribe = session.subscribe((event) => {
    if (event.type === "message_end") {
      const message = (event as { message?: unknown }).message as
        | { usage?: Record<string, unknown> }
        | undefined;
      const usage = message?.usage;
      if (usage) {
        const num = (key: string): number => {
          const value = usage[key];
          return typeof value === "number" && Number.isFinite(value)
            ? value
            : 0;
        };
        const input = num("input");
        const output = num("output");
        tokenTotals.input += input;
        tokenTotals.output += output;
        tokenTotals.cacheRead += num("cacheRead");
        tokenTotals.reasoning += num("reasoning");
        tokenTotals.total +=
          num("totalTokens") ||
          num("total") ||
          input + output;
      }
      return;
    }
    if (event.type === "tool_execution_start") {
      const payload = event as {
        toolCallId?: string;
        toolName?: string;
        args?: unknown;
      };
      if (payload.toolName === "update_test_cases" && input.definition.key === "healer") {
        proposeCalled = true;
      }
      if (payload.toolName) toolNames.push(payload.toolName);
      skillReadTracker.start(
        payload.toolCallId ?? "",
        payload.toolName ?? "",
        payload.args,
      );
      void safeAppend(input.sessionId, "tool_start", {
        toolCallId: payload.toolCallId ?? randomUUID(),
        toolName: payload.toolName ?? "",
        args: summarizeToolArgs(payload.toolName ?? "", payload.args),
        agentKey: input.definition.key,
        agentRunId: runId,
        depth,
      });
      return;
    }
    if (event.type === "tool_execution_end") {
      const payload = event as {
        toolCallId?: string;
        toolName?: string;
        isError?: boolean;
        durationMs?: number;
        result?: unknown;
      };
      if (payload.toolName === "update_test_cases" && input.definition.key === "healer") {
        proposeCalled = true;
        proposeError = payload.isError
          ? summarizeToolResult(payload.result).slice(0, 600)
          : null;
      }
      if (payload.toolName === "save_evidence_brief" && !payload.isError) {
        const captured = extractBriefFromResult(payload.result);
        if (captured) brief = captured;
      }
      const toolCallId = payload.toolCallId ?? randomUUID();
      void safeAppend(input.sessionId, "tool_end", {
        toolCallId,
        toolName: payload.toolName ?? "",
        isError: Boolean(payload.isError),
        durationMs: payload.durationMs ?? null,
        detail: summarizeToolResult(payload.result),
        agentKey: input.definition.key,
        agentRunId: runId,
        depth,
      });
      const loadedSkill = skillReadTracker.end(
        payload.toolCallId ?? "",
        Boolean(payload.isError),
      );
      if (loadedSkill) {
        void safeAppend(input.sessionId, "skill_loaded", {
          skill: loadedSkill,
          toolCallId,
          agentKey: input.definition.key,
          agentRunId: runId,
          depth,
          source: "read_tool",
          detail: "模型通过 read 读取 SKILL.md",
        });
      }
    }
  });

  const hasTimeLimit = budgetConfig.timeoutMs > 0;
  const overallDeadline = hasTimeLimit
    ? startedAt + budgetConfig.timeoutMs
    : Number.POSITIVE_INFINITY;
  const finalizeDeadline = hasTimeLimit
    ? startedAt + budgetConfig.finalizeAtMs
    : Number.POSITIVE_INFINITY;
  let rejectOnAbort: ((error: Error) => void) | null = null;
  const abortPoll = setInterval(() => {
    void (async () => {
      const rows = await db
        .select({ stopReason: agentSessions.stopReason })
        .from(agentSessions)
        .where(eq(agentSessions.id, input.sessionId))
        .limit(1)
        .catch(() => null);
      if (rows?.[0]?.stopReason !== "abort_requested") return;
      await Promise.resolve(session.abort()).catch(() => undefined);
      rejectOnAbort?.(new Error("aborted"));
    })();
  }, 1_500);
  abortPoll.unref?.();

  const runPrompt = async (
    text: string,
    opts: { deadline?: number; timeoutTag?: string } = {},
  ): Promise<void> => {
    const limit = Math.min(
      overallDeadline,
      opts.deadline ?? finalizeDeadline,
    );
    const remaining = limit - Date.now();
    const tag = opts.timeoutTag ?? FINALIZE_TIMEOUT_TAG;
    if (Number.isFinite(limit) && remaining <= 0) throw new Error(tag);
    const prompt = session.prompt(text);
    prompt.catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        rejectOnAbort = reject;
        if (Number.isFinite(limit)) {
          timer = setTimeout(() => {
            void Promise.resolve(session.abort()).catch(() => undefined);
            reject(new Error(tag));
          }, remaining);
        }
        prompt.then(
          () => resolve(),
          (error) => reject(error),
        );
      });
    } finally {
      rejectOnAbort = null;
      if (timer) clearTimeout(timer);
    }
  };

  try {
    let finalizeTimedOut = false;
    try {
      await runPrompt(input.task, {
        deadline: finalizeDeadline,
        timeoutTag: FINALIZE_TIMEOUT_TAG,
      });
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      if (raw === FINALIZE_TIMEOUT_TAG) {
        finalizeTimedOut = true;
        budget.markTimeout();
        console.warn(
          `[agent] ${input.definition.key} reached soft deadline, entering wrap-up window`,
          runId,
        );
        void safeAppend(input.sessionId, "agent_budget_wrap_up", {
          agentKey: input.definition.key,
          agentRunId: runId,
          elapsedMs: Date.now() - startedAt,
          graceMs: budgetConfig.summaryGraceMs,
        });
      } else {
        throw error;
      }
    }

    if (finalizeTimedOut) {
      let wrapText = "";
      if (budgetConfig.summaryGraceMs > 0) {
        await runPrompt(FINALIZE_SUMMARY_PROMPT, {
          deadline: overallDeadline,
          timeoutTag: SUMMARY_TIMEOUT_TAG,
        }).catch(() => undefined);
        wrapText = (session.getLastAssistantText() ?? "").trim();
      }
      const durationMs = Date.now() - startedAt;
      let summary = wrapText;
      const partial = true;
      brief = await saveFallbackBrief({
        definitionKey: input.definition.key,
        existing: brief,
        sessionId: input.sessionId,
        runId,
        task: input.task,
        projectId: input.memorySuffixRefresh?.projectId ?? null,
      });
      if (!summary) {
        summary = await buildPartialSnapshot({
          agentKey: input.definition.key,
          task: input.task,
          sessionId: input.sessionId,
          projectId: input.memorySuffixRefresh?.projectId ?? null,
          toolNames,
        });
      }
      const error = `${input.definition.key}_timeout`;
      await safeAppend(input.sessionId, "agent_run_finished", {
        runId,
        agentKey: input.definition.key,
        status: "timeout",
        durationMs,
        error,
        summary: summary.length > 1200 ? `${summary.slice(0, 1200)}…` : summary,
        partial,
        budgetHit: budget.budgetHit,
        budget: budget.snapshot(),
        tokens: tokenTotals,
        ...(brief ? { brief } : {}),
        ...(plannerGate ? { gap: plannerGate.snapshot() } : {}),
      });
      return {
        runId,
        agentKey: input.definition.key,
        ok: false,
        status: "timeout",
        summary,
        error,
        durationMs,
        ...(brief ? { brief } : {}),
        ...(partial ? { partial: true } : {}),
        budgetHit: budget.budgetHit,
      };
    }

    // The model sometimes writes the revised cases in prose but forgets the
    // only tool that persists them. Enforce it deterministically instead of
    // silently finishing a repair that never enters the plan.
    if (input.definition.key === "healer") {
      for (let attempt = 0; attempt < 2 && (!proposeCalled || proposeError); attempt += 1) {
        const detail = proposeError
          ? `上一次 update_test_cases 失败：${proposeError}`
          : "你还没有调用 update_test_cases。";
        console.warn(
          `[agent] healer missing update_test_cases, nudge ${attempt + 1}`,
          runId,
        );
        await runPrompt(
          `${detail}\n请立即调用一次 update_test_cases，提交修订后的自然语言用例（cases 数组，保留 caseKey 与断言覆盖）；如需同步修复脚本，随后调用 save_test_code 保存与修订步骤对应的脚本（保留原有 awaited expect() 断言，不要改变用例测试目标）。如果确实不需要修改用例或脚本，请只回复“无需修改用例”。`,
        );
      }
      if (!proposeCalled && !proposeError) {
        const last = session.getLastAssistantText() ?? "";
        if (!/无需修改用例/.test(last)) {
          throw new Error("healer_no_proposal");
        }
      }
    }
    let text = (session.getLastAssistantText() ?? "").trim();
    // A child that finishes without a final text leaves the parent guessing.
    // Ask once for a summary, then report an explicit empty outcome.
    if (!text) {
      await runPrompt(
        "请用简洁的文字总结你已完成的工作、关键证据与结论。不要调用工具，只输出总结。",
      ).catch(() => undefined);
      text = (session.getLastAssistantText() ?? "").trim();
    }
    const durationMs = Date.now() - startedAt;
    if (!text) {
      const error = "subagent completed without a final text summary";
      await safeAppend(input.sessionId, "agent_run_finished", {
        runId,
        agentKey: input.definition.key,
        status: "empty",
        durationMs,
        error,
        budgetHit: budget.budgetHit,
        budget: budget.snapshot(),
        tokens: tokenTotals,
        ...(brief ? { brief } : {}),
        ...(plannerGate ? { gap: plannerGate.snapshot() } : {}),
      });
      return {
        runId,
        agentKey: input.definition.key,
        ok: false,
        status: "empty",
        summary: "",
        error,
        durationMs,
        ...(brief ? { brief } : {}),
        budgetHit: budget.budgetHit,
      };
    }
    await safeAppend(input.sessionId, "agent_run_finished", {
      runId,
      agentKey: input.definition.key,
      status: "completed",
      durationMs,
      summary: text.length > 1200 ? `${text.slice(0, 1200)}…` : text,
      budgetHit: budget.budgetHit,
      budget: budget.snapshot(),
      tokens: tokenTotals,
      ...(brief ? { brief } : {}),
      ...(plannerGate ? { gap: plannerGate.snapshot() } : {}),
    });
    return {
      runId,
      agentKey: input.definition.key,
      ok: true,
      status: "completed",
      summary: text,
      durationMs,
      ...(brief ? { brief } : {}),
      budgetHit: budget.budgetHit,
    };
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const isTimeout =
      rawMessage === FINALIZE_TIMEOUT_TAG ||
      rawMessage === SUMMARY_TIMEOUT_TAG ||
      rawMessage.includes("_timeout");
    const message = isTimeout
      ? `${input.definition.key}_timeout`
      : rawMessage;
    const status: SubagentStatus =
      rawMessage === "aborted"
        ? "aborted"
        : isTimeout
          ? "timeout"
          : "error";
    if (status === "timeout") budget.markTimeout();
    const durationMs = Date.now() - startedAt;
    let summary = "";
    let partial = false;
    if (status === "timeout") {
      partial = true;
      brief = await saveFallbackBrief({
        definitionKey: input.definition.key,
        existing: brief,
        sessionId: input.sessionId,
        runId,
        task: input.task,
        projectId: input.memorySuffixRefresh?.projectId ?? null,
      });
      summary = await buildPartialSnapshot({
        agentKey: input.definition.key,
        task: input.task,
        sessionId: input.sessionId,
        projectId: input.memorySuffixRefresh?.projectId ?? null,
        toolNames,
      });
    }
    await safeAppend(input.sessionId, "agent_run_finished", {
      runId,
      agentKey: input.definition.key,
      status,
      durationMs,
      error: message,
      ...(summary
        ? {
            summary:
              summary.length > 1200 ? `${summary.slice(0, 1200)}…` : summary,
          }
        : {}),
      ...(partial ? { partial: true } : {}),
      budgetHit: budget.budgetHit,
      budget: budget.snapshot(),
      tokens: tokenTotals,
      ...(brief ? { brief } : {}),
      ...(plannerGate ? { gap: plannerGate.snapshot() } : {}),
    });
    return {
      runId,
      agentKey: input.definition.key,
      ok: false,
      status,
      summary,
      error: message,
      durationMs,
      ...(brief ? { brief } : {}),
      ...(partial ? { partial: true } : {}),
      budgetHit: budget.budgetHit,
    };
  } finally {
    stopSoftTimer();
    clearInterval(abortPoll);
    if (plannerGate) {
      try {
        plannerGate.finish();
      } catch (error) {
        console.error("[agent] failed to finish planner gap gate", error);
      }
      unregisterPlannerGapGate(runId);
    }
    unsubscribe();
    await session.dispose();
  }
}
