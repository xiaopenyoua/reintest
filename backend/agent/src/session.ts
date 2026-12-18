import type { AgentSummary } from "@reintest/shared";
import { fallbackAgents, pickOrchestrator } from "./agents/registry.js";
import { createRuntimeSession } from "./agents/create-session.js";
import { runSubagent } from "./agents/run.js";
import type { RuntimeSession } from "./agents/runtime.js";

export type SpecialistRole = string;

export interface CreateSessionOptions {
  sessionFile?: string;
  runtimeSessionId?: string;
  inMemory?: boolean;
  systemPromptSuffix?: string;
  /** Database agent_sessions.id that gated tools attach pending actions to. */
  sessionId?: string;
  /** Agent definition to run. Defaults to the built-in orchestrator. */
  definition?: AgentSummary;
  /** All workspace agent definitions, used to resolve children. */
  agents?: AgentSummary[];
  /** Correlation id for the current run (used for dispatch events). */
  agentRunId?: string;
  /**
   * Lets subagents recompute the L0 project-memory index when they start, so
   * memories written earlier in the same turn are visible to them. `parts` is
   * the structured context suffix (project/environment/repo/workspace) so
   * roles such as the healer can drop irrelevant channels.
   */
  memorySuffixRefresh?: {
    projectId: string;
    parts: {
      project?: string;
      environment?: string;
      repo?: string;
      workspace?: string;
    };
  };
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
    onDelegate: (child, task) =>
      runSubagent({
        sessionId: options.sessionId ?? "",
        workspaceId: definition.workspaceId,
        agents,
        definition: child,
        task,
        systemPromptSuffix: options.systemPromptSuffix,
        memorySuffixRefresh: options.memorySuffixRefresh,
        parentRunId: options.agentRunId ?? null,
        depth: 1,
      }),
  });
}

/** Legacy helper: run one built-in specialist outside the orchestrator. */
export async function runSpecialist(
  sessionId: string,
  role: SpecialistRole,
  task: string,
  systemPromptSuffix?: string,
): Promise<string> {
  const agents = fallbackAgents("");
  const definition =
    agents.find((agent) => agent.key === role) ??
    agents.find((agent) => agent.key === "discovery");
  if (!definition) throw new Error(`Unknown specialist role: ${role}`);
  const result = await runSubagent({
    sessionId,
    workspaceId: definition.workspaceId,
    agents,
    definition,
    task,
    systemPromptSuffix,
    parentRunId: null,
    depth: 1,
  });
  if (!result.ok) {
    throw new Error(result.error ?? `Specialist ${role} failed with ${result.status}`);
  }
  return result.summary;
}
