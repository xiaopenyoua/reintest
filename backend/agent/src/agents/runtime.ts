import { DEFAULT_AGENTS, type AgentSummary } from "@reintest/shared";
import { agentSkillTexts } from "./skills.js";

export type RuntimeListener = (event: RuntimeEvent) => void;

/**
 * Normalized session event. Pi already emits these shapes; the Claude adapter
 * synthesizes them from SDK messages so the worker and the live dispatch
 * panel can treat both runtimes identically.
 */
export type RuntimeEvent =
  | { type: "message_end"; message: unknown }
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
  getLastAssistantText(): string;
  /** Runtime-native session id: Pi session id or Claude SDK session_id. */
  getRuntimeSessionId(): string | null;
  /** Pi only: session file used to resume. */
  getSessionFile(): string | null;
  dispose(): Promise<void>;
}

export interface DelegateHandler {
  (child: AgentSummary, task: string): Promise<string>;
}

export interface CreateRuntimeInput {
  definition: AgentSummary;
  agents: AgentSummary[];
  sessionId: string;
  workspaceId: string;
  sessionFile?: string;
  runtimeSessionId?: string;
  inMemory?: boolean;
  systemPromptSuffix?: string;
  /** 0 = orchestrator, 1 = specialist; specialists cannot delegate further. */
  depth?: number;
  onDelegate?: DelegateHandler;
}

export const MAX_DELEGATION_DEPTH = 1;

export function canDelegate(input: {
  definition: AgentSummary;
  agents: AgentSummary[];
  depth?: number;
}): boolean {
  return (
    (input.depth ?? 0) < MAX_DELEGATION_DEPTH &&
    input.definition.subagents.length > 0
  );
}

export function resolveChildren(input: {
  definition: AgentSummary;
  agents: AgentSummary[];
}): AgentSummary[] {
  const byKey = new Map(input.agents.map((agent) => [agent.key, agent]));
  const children: AgentSummary[] = [];
  const seen = new Set<string>();
  for (const ref of input.definition.subagents) {
    if (seen.has(ref.key) || ref.key === input.definition.key) continue;
    const target = byKey.get(ref.key);
    if (!target?.enabled) continue;
    seen.add(ref.key);
    children.push(target);
  }
  return children;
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
}): string {
  const depth = input.depth ?? 0;
  const childKeys = input.children.map((child) => child.key);
  const defaultRoster =
    DEFAULT_AGENTS.find((agent) => agent.isOrchestrator)?.subagents ?? [];
  const isDefaultOrchestrator =
    depth === 0 &&
    childKeys.length === DEFAULT_SPECIALIST_KEYS.length &&
    childKeys.every((key, index) => key === DEFAULT_SPECIALIST_KEYS[index]) &&
    input.definition.subagents.length === defaultRoster.length &&
    input.definition.subagents.every(
      (ref, index) => ref.description === defaultRoster[index]?.description,
    );
  const roster =
    depth !== 0 || isDefaultOrchestrator
      ? ""
      : input.children.length
        ? `\n\n## Current specialist roster\n${input.children
            .map((child) => `- ${child.key}: ${child.description || child.name}`)
            .join("\n")}\nUse run_specialist with exactly one of these keys.`
        : "\n\nNo specialist agents are configured. Do the work yourself with your available tools; do not claim to delegate.";
  const skillBlocks = agentSkillTexts(input.definition.key)
    .map(
      (skill) =>
        `\n\n# Skill: ${skill.name} (${skill.key})\n\n${skill.text}\n\nFollow this skill whenever the task matches its description.`,
    )
    .join("");
  return [
    input.definition.soul,
    input.systemPromptSuffix ? `\n\n${input.systemPromptSuffix}` : "",
    roster,
    skillBlocks,
  ]
    .filter(Boolean)
    .join("");
}

const DEFAULT_SPECIALIST_KEYS = ["discovery", "planner", "generator", "healer"];
