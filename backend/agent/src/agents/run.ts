import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { agentSessions } from "@reintest/db";
import type { AgentSummary } from "@reintest/shared";
import { db } from "../db.js";
import { appendAgentEvent } from "../pending.js";
import { createRuntimeSession } from "./create-session.js";
import { summarizeToolArgs, summarizeToolResult } from "./event-utils.js";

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
  parentRunId: string | null;
  depth?: number;
}

/**
 * Run one specialist or child agent in isolation, streaming its lifecycle and
 * tool activity into the session event log used by the live dispatch panel.
 */
export async function runSubagent(input: RunSubagentInput): Promise<string> {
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
    parentRunId: input.parentRunId,
    depth,
    task: taskPreview,
  });

  let session: Awaited<ReturnType<typeof createRuntimeSession>>;
  try {
    session = await createRuntimeSession({
      definition: input.definition,
      agents: input.agents,
      sessionId: input.sessionId,
      workspaceId: input.workspaceId,
      inMemory: true,
      systemPromptSuffix: input.systemPromptSuffix,
      depth,
    });
  } catch (error) {
    await safeAppend(input.sessionId, "agent_run_finished", {
      runId,
      agentKey: input.definition.key,
      status: "error",
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }

  let proposeCalled = false;
  let proposeError: string | null = null;

  const unsubscribe = session.subscribe((event) => {
    if (event.type === "tool_execution_start") {
      const payload = event as {
        toolCallId?: string;
        toolName?: string;
        args?: unknown;
      };
      if (payload.toolName === "propose_test_plan" && input.definition.key === "healer") {
        proposeCalled = true;
      }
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
      if (payload.toolName === "propose_test_plan" && input.definition.key === "healer") {
        proposeCalled = true;
        proposeError = payload.isError
          ? summarizeToolResult(payload.result).slice(0, 600)
          : null;
      }
      void safeAppend(input.sessionId, "tool_end", {
        toolCallId: payload.toolCallId ?? randomUUID(),
        toolName: payload.toolName ?? "",
        isError: Boolean(payload.isError),
        durationMs: payload.durationMs ?? null,
        detail: summarizeToolResult(payload.result),
        agentKey: input.definition.key,
        agentRunId: runId,
        depth,
      });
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
          ? `上一次 propose_test_plan 失败：${proposeError}`
          : "你还没有调用 propose_test_plan。";
        console.warn(
          `[agent] healer missing propose_test_plan, nudge ${attempt + 1}`,
          runId,
        );
        await runPrompt(
          `${detail}\n请立即调用一次 propose_test_plan，把修订后的自然语言用例写入计划（保留 caseKey、步骤顺序与只读约束）；不要只回复文字，也不要修改 Playwright Python 脚本。如果确实不需要修改用例，请只回复“无需修改用例”。`,
        );
      }
      if (!proposeCalled && !proposeError) {
        const last = session.getLastAssistantText() ?? "";
        if (!/无需修改用例/.test(last)) {
          throw new Error("healer_no_proposal");
        }
      }
    }
    const text = session.getLastAssistantText() ?? "";
    await safeAppend(input.sessionId, "agent_run_finished", {
      runId,
      agentKey: input.definition.key,
      status: "completed",
      durationMs: Date.now() - startedAt,
      summary: text.length > 1200 ? `${text.slice(0, 1200)}…` : text,
    });
    return text;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await safeAppend(input.sessionId, "agent_run_finished", {
      runId,
      agentKey: input.definition.key,
      status: "error",
      durationMs: Date.now() - startedAt,
      error: message,
    });
    throw error;
  } finally {
    clearInterval(abortPoll);
    unsubscribe();
    await session.dispose();
  }
}
