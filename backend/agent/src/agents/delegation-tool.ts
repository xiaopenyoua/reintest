import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { AgentSummary } from "@reintest/shared";
import type { SubagentResult } from "./runtime.js";

const MAX_TASKS_DEFAULT = 8;
const CONCURRENCY_DEFAULT = 4;

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export const DELEGATION_MAX_TASKS = positiveInt(
  process.env.AGENT_DELEGATION_MAX_TASKS,
  MAX_TASKS_DEFAULT,
);

function delegationConcurrency(): number {
  return positiveInt(process.env.AGENT_DELEGATION_CONCURRENCY, CONCURRENCY_DEFAULT);
}

function findAgent(
  candidates: AgentSummary[],
  name: string,
): AgentSummary | undefined {
  const needle = name.trim().toLowerCase();
  if (!needle) return undefined;
  return candidates.find(
    (agent) =>
      agent.key.toLowerCase() === needle ||
      agent.name.toLowerCase() === needle,
  );
}

function agentCatalog(candidates: AgentSummary[]): string {
  if (!candidates.length) return "(no enabled subagents)";
  return candidates
    .map(
      (agent) =>
        `- ${agent.key} (${agent.name}): ${agent.description || "no description"}`,
    )
    .join("\n");
}

function errorResult(message: string, details: Record<string, unknown> = {}) {
  return {
    content: [{ type: "text", text: JSON.stringify({ ok: false, error: message }) }],
    details: { ok: false, ...details },
    isError: true,
  } as never;
}

export function createListAgentsTool(candidates: AgentSummary[]): ToolDefinition {
  return {
    name: "list_agents",
    label: "List available subagents",
    description:
      "List the specialist subagents currently enabled in this workspace with their key, description, tools and model. Use this to choose the specialist(s) matching the task.",
    parameters: Type.Object({}),
    async execute() {
      const agents = candidates.map((agent) => ({
        key: agent.key,
        name: agent.name,
        description: agent.description,
        tools: agent.tools,
        model: agent.model,
      }));
      return {
        content: [{ type: "text", text: JSON.stringify({ agents }) }],
        details: { ok: true, count: agents.length },
      } as never;
    },
  };
}

interface DelegationTask {
  agent: string;
  task: string;
  label?: string;
}

const delegationParams = Type.Object({
  agent: Type.Optional(
    Type.String({
      minLength: 1,
      description: "Subagent key (from list_agents) for a single delegation.",
    }),
  ),
  task: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 12_000,
      description: "Task brief for a single delegation.",
    }),
  ),
  tasks: Type.Optional(
    Type.Array(
      Type.Object({
        agent: Type.String({ minLength: 1 }),
        task: Type.String({ minLength: 1, maxLength: 12_000 }),
        label: Type.Optional(Type.String({ maxLength: 80 })),
      }),
      {
        minItems: 1,
        maxItems: DELEGATION_MAX_TASKS,
        description:
          "Several independent delegations to run in parallel. Results are returned in the same order.",
      },
    ),
  ),
});

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from(
    { length: Math.min(Math.max(limit, 1), items.length) },
    async () => {
      while (true) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        results[index] = await worker(items[index]!, index);
      }
    },
  );
  await Promise.all(runners);
  return results;
}

export function createDelegationTool(
  candidates: AgentSummary[],
  dispatch: (agentKey: string, task: string) => Promise<SubagentResult>,
): ToolDefinition {
  return {
    name: "run_specialist",
    label: "Delegate to subagent",
    description:
      [
        "Delegate work to one or more isolated specialist subagents discovered from the workspace registry. Each subagent has its own specialization, tools and model.",
        "Call list_agents when you need the current catalog. Single task: {agent, task}. Parallel tasks: {tasks:[{agent, task, label?}]}.",
        "Choose the subagent(s) based on the task; you may do work yourself with your tools instead, or run independent tasks in parallel.",
        "Results are returned as JSON in input order with status completed | error | timeout | aborted | empty.",
        `Available subagents:\n${agentCatalog(candidates)}`,
      ].join("\n"),
    parameters: delegationParams,
    async execute(_toolCallId, rawParams) {
      const params = rawParams as {
        agent?: string;
        task?: string;
        tasks?: DelegationTask[];
      };
      const single = params.agent !== undefined || params.task !== undefined;
      const multi = Array.isArray(params.tasks) && params.tasks.length > 0;
      if (single && multi) {
        return errorResult("Provide either {agent, task} or {tasks}, not both.");
      }
      if (!single && !multi) {
        return errorResult("Provide {agent, task} or {tasks:[{agent, task}]}.");
      }
      const rawTasks: DelegationTask[] = multi
        ? params.tasks!
        : [{ agent: String(params.agent ?? ""), task: String(params.task ?? "") }];
      if (rawTasks.length > DELEGATION_MAX_TASKS) {
        return errorResult(
          `Too many parallel tasks (${rawTasks.length}); maximum is ${DELEGATION_MAX_TASKS}.`,
        );
      }

      const resolved: Array<{
        index: number;
        agent: AgentSummary;
        task: string;
        label?: string;
      }> = [];
      const invalid: Array<{ index: number; agent: string; error: string }> = [];
      rawTasks.forEach((item, index) => {
        const task = String(item.task ?? "").trim();
        const requested = String(item.agent ?? "").trim();
        const agent = findAgent(candidates, requested);
        if (!task) {
          invalid.push({ index, agent: requested, error: "task is empty" });
        } else if (!agent) {
          invalid.push({
            index,
            agent: requested,
            error: `unknown or disabled subagent; available: ${candidates
              .map((candidate) => candidate.key)
              .join(", ") || "(none)"}`,
          });
        } else {
          resolved.push({ index, agent, task, label: item.label });
        }
      });
      if (invalid.length) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: false,
                error: "Invalid delegation request",
                invalid,
                availableAgents: candidates.map((agent) => agent.key),
              }),
            },
          ],
          details: { ok: false, invalid },
          isError: true,
        } as never;
      }

      const results = new Array<Record<string, unknown>>(rawTasks.length);
      const limit = delegationConcurrency();
      try {
        await mapWithConcurrency(resolved, limit, async (item) => {
          let outcome: SubagentResult;
          try {
            outcome = await dispatch(item.agent.key, item.task);
          } catch (error) {
            outcome = {
              runId: "",
              agentKey: item.agent.key,
              ok: false,
              status: "error",
              summary: "",
              error: error instanceof Error ? error.message : String(error),
              durationMs: 0,
            };
          }
          results[item.index] = {
            ...(item.label ? { label: item.label } : {}),
            agent: outcome.agentKey || item.agent.key,
            ok: outcome.ok,
            status: outcome.status,
            summary: outcome.summary,
            ...(outcome.error ? { error: outcome.error } : {}),
            ...(outcome.brief ? { brief: outcome.brief } : {}),
            ...(outcome.partial ? { partial: true } : {}),
            ...(outcome.budgetHit && outcome.budgetHit !== "none"
              ? { budgetHit: outcome.budgetHit }
              : {}),
            runId: outcome.runId || undefined,
            durationMs: outcome.durationMs,
          };
        });
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error),
        );
      }
      const ok = results.every((result) => result.ok === true);
      const payload = { ok, results };
      return {
        content: [{ type: "text", text: JSON.stringify(payload) }],
        details: { ok, count: results.length },
      } as never;
    },
  };
}
