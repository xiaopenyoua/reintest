import { and, eq } from "drizzle-orm";
import { agents } from "@reintest/db";
import {
  DEFAULT_AGENTS,
  DEFAULT_AGENTS_VERSION,
  skillsForAgentKey,
  type AgentSummary,
} from "@reintest/shared";
import { db } from "../db.js";

type AgentRow = typeof agents.$inferSelect;

function toDefinition(row: AgentRow): AgentSummary {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    key: row.key,
    name: row.name,
    description: row.description,
    runtime: "pi",
    model: row.model,
    soul: row.soul,
    tools: Array.isArray(row.tools) ? row.tools : [],
    skills: skillsForAgentKey(row.key),
    subagents: Array.isArray(row.subagents) ? row.subagents : [],
    isOrchestrator: row.isOrchestrator,
    isBuiltin: row.isBuiltin,
    enabled: row.enabled,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Definitions used when the database is unreachable or not migrated yet. */
export function fallbackAgents(workspaceId: string): AgentSummary[] {
  const epoch = new Date(0).toISOString();
  return DEFAULT_AGENTS.map((agent) => ({
    id: `default:${agent.key}`,
    workspaceId,
    key: agent.key,
    name: agent.name,
    description: agent.description,
    runtime: agent.runtime,
    model: null,
    soul: agent.soul,
    tools: agent.tools,
    skills: skillsForAgentKey(agent.key),
    subagents: agent.subagents,
    isOrchestrator: agent.isOrchestrator,
    isBuiltin: true,
    enabled: true,
    version: DEFAULT_AGENTS_VERSION,
    createdAt: epoch,
    updatedAt: epoch,
  }));
}

function sortAgents(rows: AgentSummary[]): AgentSummary[] {
  const order = new Map(DEFAULT_AGENTS.map((agent, index) => [agent.key, index]));
  return [...rows].sort((a, b) => {
    if (a.isOrchestrator !== b.isOrchestrator) return a.isOrchestrator ? -1 : 1;
    const ai = order.get(a.key) ?? 100;
    const bi = order.get(b.key) ?? 100;
    if (ai !== bi) return ai - bi;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export async function ensureWorkspaceAgents(workspaceId: string): Promise<void> {
  const existing = await db
    .select({
      key: agents.key,
      version: agents.version,
      isBuiltin: agents.isBuiltin,
      isCustomized: agents.isCustomized,
    })
    .from(agents)
    .where(eq(agents.workspaceId, workspaceId));
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const missing = DEFAULT_AGENTS.filter((agent) => !byKey.has(agent.key));
  if (missing.length) {
    await db
      .insert(agents)
      .values(
        missing.map((agent) => ({
          workspaceId,
          key: agent.key,
          name: agent.name,
          description: agent.description,
          runtime: agent.runtime,
          soul: agent.soul,
          tools: agent.tools,
          subagents: agent.subagents,
          isOrchestrator: agent.isOrchestrator,
          isBuiltin: true,
          version: DEFAULT_AGENTS_VERSION,
        })),
      )
      .onConflictDoNothing();
  }

  // Roll prompt/tool fixes forward. User-edited built-ins are marked
  // is_customized and left untouched, regardless of their optimistic version.
  const stale = DEFAULT_AGENTS.filter((agent) => {
    const row = byKey.get(agent.key);
    return (
      row?.isBuiltin &&
      !row.isCustomized &&
      row.version !== DEFAULT_AGENTS_VERSION
    );
  });
  for (const agent of stale) {
    await db
      .update(agents)
      .set({
        name: agent.name,
        description: agent.description,
        runtime: agent.runtime,
        soul: agent.soul,
        tools: agent.tools,
        subagents: agent.subagents,
        isOrchestrator: agent.isOrchestrator,
        version: DEFAULT_AGENTS_VERSION,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(agents.workspaceId, workspaceId),
          eq(agents.key, agent.key),
          eq(agents.isBuiltin, true),
          eq(agents.isCustomized, false),
        ),
      );
  }
}

/**
 * Load the agent definitions for a workspace. Falls back to the built-in
 * defaults so an unmigrated database never takes the worker down.
 */
export async function loadWorkspaceAgents(workspaceId: string): Promise<AgentSummary[]> {
  try {
    await ensureWorkspaceAgents(workspaceId);
    const rows = await db
      .select()
      .from(agents)
      .where(eq(agents.workspaceId, workspaceId));
    if (!rows.length) return fallbackAgents(workspaceId);
    return sortAgents(rows.map(toDefinition));
  } catch (error) {
    console.warn("[agent] falling back to built-in agent definitions", error);
    return fallbackAgents(workspaceId);
  }
}

export function pickOrchestrator(list: AgentSummary[]): AgentSummary {
  const fallback =
    fallbackAgents(list[0]?.workspaceId ?? "").find((agent) => agent.isOrchestrator) ??
    fallbackAgents(list[0]?.workspaceId ?? "")[0]!;
  return (
    list.find((agent) => agent.isOrchestrator && agent.enabled) ??
    list.find((agent) => agent.key === "orchestrator" && agent.enabled) ??
    fallback
  );
}

