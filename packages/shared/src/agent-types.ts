import type { AgentSkillInfo } from "./agent-skills.js";

export type AgentRuntimeId = "pi";

export type AgentToolCategory = "platform" | "web" | "code" | "system";

export interface AgentSubagentRef {
  /** Agent key this agent may delegate to. */
  key: string;
  /** When the model should delegate to this child. */
  description: string;
}

export interface AgentSummary {
  id: string;
  workspaceId: string;
  key: string;
  name: string;
  description: string;
  runtime: AgentRuntimeId;
  model: string | null;
  /** System prompt — the agent's "soul". */
  soul: string;
  tools: string[];
  /** Skill keys currently injected into this agent's system prompt. */
  skills: string[];
  subagents: AgentSubagentRef[];
  isOrchestrator: boolean;
  isBuiltin: boolean;
  enabled: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentToolInfo {
  name: string;
  label: string;
  description: string;
  category: AgentToolCategory;
}

export interface AgentModelOption {
  /** Empty string means "use the provider default model". */
  value: string;
  label: string;
  description?: string;
}

export interface AgentModelCatalog {
  /** Configured default model; agents with model=null inherit it. */
  defaultModel: string | null;
  models: AgentModelOption[];
  discovery: "ok" | "error" | "unconfigured";
  discoveryDetail?: string;
}

export interface AgentCatalogResponse {
  agents: AgentSummary[];
  tools: AgentToolInfo[];
  skills: AgentSkillInfo[];
  models: AgentModelCatalog;
}

export interface CreateAgentRequest {
  key?: string;
  name: string;
  description?: string;
  model?: string | null;
  soul?: string;
  tools?: string[];
  subagents?: AgentSubagentRef[];
}

export interface UpdateAgentRequest {
  name?: string;
  description?: string;
  model?: string | null;
  soul?: string;
  tools?: string[];
  subagents?: AgentSubagentRef[];
  enabled?: boolean;
  /** Optimistic concurrency: reject the write if the stored version differs. */
  expectedVersion?: number;
}

/** Payload of the durable `agent_run_started` session event. */
export interface AgentRunStartedPayload {
  runId: string;
  agentKey: string;
  agentName: string;
  role: string;
  runtime: AgentRuntimeId;
  model?: string | null;
  version?: number;
  configHash?: string;
  parentRunId: string | null;
  depth: number;
  task?: string;
}

/** Payload of the durable `agent_run_finished` session event. */
export interface AgentRunFinishedPayload {
  runId: string;
  agentKey: string;
  status: "completed" | "error" | "aborted";
  durationMs?: number;
  summary?: string;
  error?: string;
}
