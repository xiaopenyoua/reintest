import type { AgentSummary } from "@reintest/shared";
import { fallbackAgents, pickOrchestrator } from "./agents/registry.js";
import { createRuntimeSession } from "./agents/create-session.js";
import { runSubagent } from "./agents/run.js";
import type { CreateRuntimeInput, RuntimeSession } from "./agents/runtime.js";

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
  /** Disable specialist delegation (single-agent test-generation turn). */
  disableDelegation?: boolean;
  /** Enable Codex native multi-agent tools for experiment arms. */
  nativeMultiAgent?: boolean;
  /** Deterministic gate consulted before every tool call (orchestrator budget). */
  toolCallGate?: CreateRuntimeInput["toolCallGate"];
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
  // Test-generation orchestration efficiency guard: repeated discovery loops can
  // exhaust a whole turn while coverage is already sufficient. Allow one
  // initial exploration plus focused supplements for remaining core behaviors;
  // the coverage reviewer gets one audit plus one post-gap-fill re-check;
  // other quick specialist reviews run at most once per orchestrator session.
  const delegationCounts = new Map<string, number>();
  const delegationLimits: Record<string, number> = {
    discovery: 4,
    "requirements-analyst": 1,
    "coverage-reviewer": 2,
    "data-designer": 1,
  };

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
    disableDelegation: options.disableDelegation,
    nativeMultiAgent: options.nativeMultiAgent,
    toolCallGate: options.toolCallGate,
    onDelegate: (child, task) => {
      const count = delegationCounts.get(child.key) ?? 0;
      const limit = delegationLimits[child.key];
      if (limit !== undefined && count >= limit) {
        return Promise.resolve({
          runId: "",
          agentKey: child.key,
          ok: false,
          status: "error" as const,
          summary: "",
          error: `本会话 ${child.key} 调用次数已达上限 ${limit} 次。请基于已有证据继续下一阶段（例如直接调用 planner 提交用例提案），不要重复委派同一专项 Agent。`,
          durationMs: 0,
        });
      }
      delegationCounts.set(child.key, count + 1);
      return runSubagent({
        sessionId: options.sessionId ?? "",
        workspaceId: definition.workspaceId,
        agents,
        definition: child,
        task,
        systemPromptSuffix: options.systemPromptSuffix,
        memorySuffixRefresh: options.memorySuffixRefresh,
        parentRunId: options.agentRunId ?? null,
        depth: 1,
      });
    },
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
