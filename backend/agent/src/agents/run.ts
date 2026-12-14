import { randomUUID } from "node:crypto";
import type { AgentSummary } from "@reintest/shared";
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

  const unsubscribe = session.subscribe((event) => {
    if (event.type === "tool_execution_start") {
      const payload = event as {
        toolCallId?: string;
        toolName?: string;
        args?: unknown;
      };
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

  try {
    await session.prompt(input.task);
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
    unsubscribe();
    await session.dispose();
  }
}
