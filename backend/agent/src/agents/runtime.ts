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
    }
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

export type SubagentStatus = "completed" | "error" | "timeout" | "aborted" | "empty";

export interface SubagentBriefRef {
  briefId: string;
  path: string;
  digest: string;
  chars: number;
}

export interface SubagentResult {
  runId: string;
  agentKey: string;
  ok: boolean;
  status: SubagentStatus;
  summary: string;
  error?: string;
  durationMs: number;
  /** Evidence Brief saved by this run (discovery handoff to planning). */
  brief?: SubagentBriefRef;
  /** True when the summary/snapshot is a budget-limited partial result. */
  partial?: boolean;
  budgetHit?: string;
}

export interface DelegateHandler {
  (child: AgentSummary, task: string): Promise<SubagentResult>;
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
  /** 0 = orchestrator, 1 = specialist; specialists cannot delegate further. */
  depth?: number;
  /** Disable specialist delegation injection for single-agent test-generation turns. */
  disableDelegation?: boolean;
  /** Enable Codex native multi-agent tools (multi_agent_v1) for experiment arms. */
  nativeMultiAgent?: boolean;
  /** Deterministic gate consulted before every tool call (budget / gap rules). */
  toolCallGate?: (
    toolName: string,
    input: unknown,
  ) => { block: true; reason: string; terminate?: boolean } | undefined;
  onDelegate?: DelegateHandler;
}

export const MAX_DELEGATION_DEPTH = 1;

/**
 * Enabled subagents the main agent can discover and delegate to.
 *
 * The workspace agent registry is the source of truth: any enabled
 * non-orchestrator agent is available, including agents added after the
 * orchestrator was created. The orchestrator's `subagents` refs only decide
 * display order/description hints; they are not a hardcoded role whitelist.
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

export function canDelegate(input: {
  definition: AgentSummary;
  agents: AgentSummary[];
  depth?: number;
}): boolean {
  return (
    (input.depth ?? 0) < MAX_DELEGATION_DEPTH &&
    resolveAvailableAgents(input).length > 0
  );
}

/**
 * Compile the system prompt for one turn. The roster is regenerated from the
 * currently enabled children so the prompt cannot drift from the tool schema.
 */
export function buildSystemPrompt(input: {
  definition: AgentSummary;
  children: AgentSummary[];
  systemPromptSuffix?: string;
  depth?: number;
  nativeMultiAgent?: boolean;
}): string {
  const depth = input.depth ?? 0;
  const roster =
    depth === 0 && input.children.length
      ? `\n\n## Available subagents\nThese subagents are discovered from the workspace registry. Use list_agents for details and run_specialist to delegate one or several tasks:\n${input.children
          .map(
            (child) =>
              `- ${child.key}: ${child.description || child.name}`,
          )
          .join("\n")}`
      : depth === 0 && !input.nativeMultiAgent
        ? "\n\nNo subagents are currently enabled in this workspace. Do the work yourself with your available tools; do not claim to delegate."
        : "";
  const skillHint = input.definition.skills?.length
    ? "\n\n## Skills\nBefore starting domain work, check <available_skills>; when the task matches a skill description, read its SKILL.md with the read tool and follow it."
    : "";
  return [
    input.definition.soul,
    skillHint,
    input.systemPromptSuffix ? `\n\n${input.systemPromptSuffix}` : "",
    roster,
  ]
    .filter(Boolean)
    .join("");
}

