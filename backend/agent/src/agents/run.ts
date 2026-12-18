import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { agentSessions } from "@reintest/db";
import type { AgentSummary } from "@reintest/shared";
import { db } from "../db.js";
import { appendAgentEvent } from "../pending.js";
import { projectMemoryIndexForPrompt } from "../project-context.js";
import { createRuntimeSession } from "./create-session.js";
import { summarizeToolArgs, summarizeToolResult } from "./event-utils.js";
import type { SubagentResult, SubagentStatus } from "./runtime.js";
import { createSkillReadTracker } from "./skills.js";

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
    session = await createRuntimeSession({
      definition: input.definition,
      agents: input.agents,
      sessionId: input.sessionId,
      workspaceId: input.workspaceId,
      agentRunId: runId,
      inMemory: true,
      systemPromptSuffix,
      depth,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await safeAppend(input.sessionId, "agent_run_finished", {
      runId,
      agentKey: input.definition.key,
      status: "error",
      durationMs: Date.now() - startedAt,
      error: message,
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
    if (event.type === "tool_execution_start") {
      const payload = event as {
        toolCallId?: string;
        toolName?: string;
        args?: unknown;
      };
      if (payload.toolName === "update_test_cases" && input.definition.key === "healer") {
        proposeCalled = true;
      }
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

  const timeoutMs =
    Number(
      input.definition.key === "healer"
        ? process.env.AGENT_HEALER_TIMEOUT_MS
        : process.env.AGENT_SPECIALIST_TIMEOUT_MS,
    ) ||
    (input.definition.key === "healer" ? 120_000 : 300_000);
  const deadline = startedAt + timeoutMs;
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

  const runPrompt = async (text: string): Promise<void> => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`${input.definition.key}_timeout`);
    const prompt = session.prompt(text);
    prompt.catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        rejectOnAbort = reject;
        timer = setTimeout(() => {
          void Promise.resolve(session.abort()).catch(() => undefined);
          reject(new Error(`${input.definition.key}_timeout`));
        }, remaining);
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
    await runPrompt(input.task);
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
      });
      return {
        runId,
        agentKey: input.definition.key,
        ok: false,
        status: "empty",
        summary: "",
        error,
        durationMs,
      };
    }
    await safeAppend(input.sessionId, "agent_run_finished", {
      runId,
      agentKey: input.definition.key,
      status: "completed",
      durationMs,
      summary: text.length > 1200 ? `${text.slice(0, 1200)}…` : text,
    });
    return {
      runId,
      agentKey: input.definition.key,
      ok: true,
      status: "completed",
      summary: text,
      durationMs,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status: SubagentStatus =
      message === "aborted"
        ? "aborted"
        : message.includes("_timeout")
          ? "timeout"
          : "error";
    const durationMs = Date.now() - startedAt;
    await safeAppend(input.sessionId, "agent_run_finished", {
      runId,
      agentKey: input.definition.key,
      status,
      durationMs,
      error: message,
    });
    return {
      runId,
      agentKey: input.definition.key,
      ok: false,
      status,
      summary: "",
      error: message,
      durationMs,
    };
  } finally {
    clearInterval(abortPoll);
    unsubscribe();
    await session.dispose();
  }
}
