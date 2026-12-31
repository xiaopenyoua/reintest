import type { AgentSummary } from "@reintest/shared";

export type RuntimeListener = (event: RuntimeEvent) => void;

/**
 * Normalized session event. Pi already emits these shapes; the Claude adapter
 * synthesizes them from SDK messages so the worker and the live dispatch
 * panel can treat both runtimes identically.
 */
export type RuntimeEvent =
  | { type: "message_end"; message: unknown }
  | { type: "message_delta"; delta: string }
  | {
      type: "activity";
      activity: "thinking";
      phase: "start" | "delta" | "end";
      id: string;
      delta?: string;
      text?: string;
      durationMs?: number;
    }
  | {
      type: "message_update";
      assistantMessageEvent?: { type?: string; delta?: string };
    }
  | {
      type: "tool_execution_start";
      toolCallId: string;
      toolName: string;
      args?: unknown;
      parentToolCallId?: string;
    }
  | {
      type: "tool_execution_end";
      toolCallId: string;
      toolName: string;
      isError: boolean;
      durationMs?: number;
      result?: unknown;
      parentToolCallId?: string;
      threadId?: string;
    }
  | { type: "heartbeat"; threadId?: string }
  | { type: "notice"; code: string; message: string }
  | { type: "agent_settled"; aborted: boolean };

export interface RuntimeSession {
  prompt(text: string): Promise<void>;
  subscribe(listener: RuntimeListener): () => void;
  abort(): Promise<void> | void;
  /** Queue a steering message while the agent is running (optional). */
  steer?(text: string): Promise<void> | void;
  getLastAssistantText(): string;
  /** Runtime-native session id: Pi session id or Claude SDK session_id. */
  getRuntimeSessionId(): string | null;
  /** Pi only: session file used to resume. */
  getSessionFile(): string | null;
  dispose(): Promise<void>;
}

export interface CreateRuntimeInput {
  definition: AgentSummary;
  agents: AgentSummary[];
  sessionId: string;
  workspaceId: string;
  /** Correlation id for this agent run; isolates browser state per run. */
  agentRunId?: string;
  sessionFile?: string;
  runtimeSessionId?: string;
  inMemory?: boolean;
  systemPromptSuffix?: string;
  /** 0 = orchestrator, 1 = specialist. */
  depth?: number;
  /** Enable Codex native multi-agent tools (spawn/wait/close) for on-demand read-only subagents. */
  nativeMultiAgent?: boolean;
  /** Turn is a failure-repair (heal) request handled by the main agent. */
  healMode?: boolean;
  /** Deterministic gate consulted before every tool call (budget / gap rules). */
  toolCallGate?: (
    toolName: string,
    input: unknown,
  ) => { block: true; reason: string; terminate?: boolean } | undefined;
}

/**
 * Enabled non-orchestrator agents registered in the workspace (metadata helper
 * used by checks and settings; runtime delegation now uses Codex native
 * subagents instead of a platform roster).
 */
export function resolveAvailableAgents(input: {
  definition: AgentSummary;
  agents: AgentSummary[];
}): AgentSummary[] {
  const enabled = input.agents.filter(
    (agent) =>
      agent.enabled &&
      !agent.isOrchestrator &&
      agent.system === input.definition.system &&
      agent.key !== input.definition.key,
  );
  const byKey = new Map(enabled.map((agent) => [agent.key, agent]));
  const ordered: AgentSummary[] = [];
  const seen = new Set<string>();
  for (const ref of input.definition.subagents) {
    if (seen.has(ref.key)) continue;
    const target = byKey.get(ref.key);
    if (!target) continue;
    seen.add(ref.key);
    ordered.push({
      ...target,
      description: ref.description || target.description,
    });
  }
  for (const agent of enabled) {
    if (seen.has(agent.key)) continue;
    seen.add(agent.key);
    ordered.push(agent);
  }
  return ordered;
}

/** Compile the system prompt for one turn (soul + skill reminder + context). */
export function buildSystemPrompt(input: {
  definition: AgentSummary;
  systemPromptSuffix?: string;
}): string {
  const skillHint = input.definition.skills?.length
    ? "\n\n## Skills\nBefore starting domain work, check <available_skills>; when the task matches a skill description, read its SKILL.md with the read tool and follow it."
    : "";
  return [
    input.definition.soul,
    skillHint,
    input.systemPromptSuffix ? `\n\n${input.systemPromptSuffix}` : "",
  ]
    .filter(Boolean)
    .join("");
}
