import type { AgentSummary } from "@reintest/shared";
import { fallbackAgents, pickOrchestrator } from "./agents/registry.js";
import { createRuntimeSession } from "./agents/create-session.js";
import type { CreateRuntimeInput, RuntimeSession } from "./agents/runtime.js";

export interface CreateSessionOptions {
  sessionFile?: string;
  runtimeSessionId?: string;
  inMemory?: boolean;
  systemPromptSuffix?: string;
  /** Database agent_sessions.id that gated tools attach pending actions to. */
  sessionId?: string;
  /** Agent definition to run. Defaults to the built-in orchestrator. */
  definition?: AgentSummary;
  /** All workspace agent definitions (used for prompt/roster metadata). */
  agents?: AgentSummary[];
  /** Correlation id for the current run (used for dispatch events). */
  agentRunId?: string;
  /** Enable Codex native multi-agent tools (spawn/wait/close) for on-demand read-only subagents. */
  nativeMultiAgent?: boolean;
  /** Turn is a failure-repair (heal) request handled by the main agent. */
  healMode?: boolean;
  /** Deterministic gate consulted before every tool call (budget / test-design rules). */
  toolCallGate?: CreateRuntimeInput["toolCallGate"];
}

export async function createReintestSession(
  options: CreateSessionOptions = {},
): Promise<RuntimeSession> {
  const agents = options.agents ?? fallbackAgents("");
  const definition = options.definition ?? pickOrchestrator(agents);
  return createRuntimeSession({
    definition,
    agents,
    sessionId: options.sessionId ?? "",
    workspaceId: definition.workspaceId,
    agentRunId: options.agentRunId,
    sessionFile: options.sessionFile,
    runtimeSessionId: options.runtimeSessionId,
    inMemory: options.inMemory,
    systemPromptSuffix: options.systemPromptSuffix,
    depth: 0,
    nativeMultiAgent: options.nativeMultiAgent,
    healMode: options.healMode,
    toolCallGate: options.toolCallGate,
  });
}
