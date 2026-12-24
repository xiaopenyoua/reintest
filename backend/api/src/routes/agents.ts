import type { FastifyInstance, FastifyRequest } from "fastify";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import { and, eq, notInArray } from "drizzle-orm";
import { agents } from "@reintest/db";
import {
  AGENT_SKILL_CATALOG,
  AGENT_TOOL_CATALOG,
  DEFAULT_AGENTS,
  DEFAULT_AGENTS_VERSION,
  DEFAULT_EXECUTION_ORCHESTRATOR_TOOLS,
  defaultAgentByKey,
  skillsForAgentKey,
  type AgentCatalogResponse,
  type AgentModelCatalog,
  type AgentModelOption,
  type AgentSkillInfo,
  type AgentSubagentRef,
  type AgentSystem,
  type AgentSummary,
  type AgentToolInfo,
  type CreateAgentRequest,
  type UpdateAgentRequest,
} from "@reintest/shared";
import {
  discoverModels,
  resolveLlmProvider,
  type ModelCatalog,
  type LlmProviderConfig,
} from "@reintest/runtime-config";
import { db } from "../db.js";
import { logAudit } from "../audit.js";
import { requireWorkspaceRole } from "../auth.js";

const SubagentRefBody = Type.Object({
  key: Type.String({ minLength: 1, maxLength: 80 }),
  description: Type.String({ maxLength: 400 }),
});

const CreateAgentBody = Type.Object({
  key: Type.Optional(Type.String({ pattern: "^[a-z0-9][a-z0-9-]{0,60}$" })),
  system: Type.Optional(
    Type.Union([Type.Literal("generation"), Type.Literal("execution")]),
  ),
  name: Type.String({ minLength: 1, maxLength: 80 }),
  description: Type.Optional(Type.String({ maxLength: 400 })),
  model: Type.Optional(Type.Union([Type.String({ maxLength: 120 }), Type.Null()])),
  soul: Type.Optional(Type.String({ maxLength: 40_000 })),
  tools: Type.Optional(Type.Array(Type.String({ maxLength: 80 }))),
  subagents: Type.Optional(Type.Array(SubagentRefBody)),
});

const UpdateAgentBody = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  description: Type.Optional(Type.String({ maxLength: 400 })),
  model: Type.Optional(Type.Union([Type.String({ maxLength: 120 }), Type.Null()])),
  soul: Type.Optional(Type.String({ maxLength: 40_000 })),
  tools: Type.Optional(Type.Array(Type.String({ maxLength: 80 }))),
  subagents: Type.Optional(Type.Array(SubagentRefBody)),
  enabled: Type.Optional(Type.Boolean()),
  expectedVersion: Type.Optional(Type.Number({ minimum: 0 })),
});

const TOOL_NAMES = new Set(AGENT_TOOL_CATALOG.map((tool) => tool.name));

function toSummary(row: typeof agents.$inferSelect): AgentSummary {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    key: row.key,
    system: row.system === "execution" ? "execution" : "generation",
    name: row.name,
    description: row.description,
    runtime: "codex",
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

function sortAgents(rows: AgentSummary[]): AgentSummary[] {
  const order = new Map(DEFAULT_AGENTS.map((agent, index) => [agent.key, index]));
  return [...rows].sort((a, b) => {
    if (a.system !== b.system) return a.system === "generation" ? -1 : 1;
    if (a.isOrchestrator !== b.isOrchestrator) return a.isOrchestrator ? -1 : 1;
    const ai = order.get(a.key) ?? 100;
    const bi = order.get(b.key) ?? 100;
    if (ai !== bi) return ai - bi;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

function fallbackLlmModels(provider: LlmProviderConfig): AgentModelOption[] {
  try {
    const path = fileURLToPath(
      new URL("../../../agent/config/models.json", import.meta.url),
    );
    const parsed = JSON.parse(readFileSync(path, "utf8")) as {
      providers?: Record<
        string,
        { models?: Array<{ id?: string; name?: string }> }
      >;
    };
    const models = parsed.providers?.reintest?.models ?? [];
    const options = models
      .filter((model) => typeof model.id === "string" && model.id.trim())
      .map((model) => ({
        value: model.id!.trim(),
        label: model.name ? `${model.name}（${model.id}）` : model.id!,
      }));
    if (
      provider.defaultModel &&
      !options.some((option) => option.value === provider.defaultModel)
    ) {
      options.push({
        value: provider.defaultModel,
        label: provider.defaultModel,
      });
    }
    return options;
  } catch {
    return provider.defaultModel
      ? [{ value: provider.defaultModel, label: provider.defaultModel }]
      : [];
  }
}

function buildModelCatalog(
  provider: LlmProviderConfig,
  catalog: ModelCatalog,
  fallback: AgentModelOption[],
): AgentModelCatalog {
  const models: AgentModelOption[] = [
    {
      value: "",
      label: provider.defaultModel
        ? `默认模型（${provider.defaultModel}）`
        : "默认模型",
    },
  ];
  const seen = new Set([""]);
  const add = (option: AgentModelOption) => {
    if (!option.value || seen.has(option.value)) return;
    seen.add(option.value);
    models.push(option);
  };
  if (catalog.status === "ok") {
    for (const model of catalog.models) {
      add({
        value: model.id,
        label: model.name ? `${model.name}（${model.id}）` : model.id,
      });
    }
  }
  for (const option of fallback) add(option);
  if (provider.defaultModel) {
    add({ value: provider.defaultModel, label: provider.defaultModel });
  }

  return {
    defaultModel: provider.defaultModel,
    models,
    discovery: catalog.status,
    discoveryDetail:
      catalog.status === "ok"
        ? `已从 ${catalog.baseUrlHost || "配置的地址"} 获取 ${catalog.models.length} 个模型`
        : catalog.status === "error"
          ? `模型列表获取失败：${catalog.error ?? "未知错误"}；已回退到默认模型与内置列表`
          : "未配置可用的 base URL / token；使用默认模型与内置列表",
  };
}

async function modelCatalog(refresh = false): Promise<AgentModelCatalog> {
  const provider = resolveLlmProvider();
  const catalog = await discoverModels(provider, { refresh });
  return buildModelCatalog(provider, catalog, fallbackLlmModels(provider));
}

function createsSubagentCycle(
  rows: AgentSummary[],
  key: string,
  subagents: AgentSubagentRef[],
): boolean {
  const edges = new Map(
    rows.map((row) => [row.key, row.subagents.map((ref) => ref.key)]),
  );
  edges.set(
    key,
    subagents.map((ref) => ref.key),
  );
  const state = new Map<string, 0 | 1 | 2>();
  const visit = (node: string): boolean => {
    const current = state.get(node) ?? 0;
    if (current === 1) return true;
    if (current === 2) return false;
    state.set(node, 1);
    for (const next of edges.get(node) ?? []) {
      if (visit(next)) return true;
    }
    state.set(node, 2);
    return false;
  };
  for (const node of edges.keys()) {
    if (visit(node)) return true;
  }
  return false;
}

function normalizeTools(tools: string[] | undefined): string[] | undefined {
  if (tools === undefined) return undefined;
  const seen = new Set<string>();
  for (const name of tools) {
    if (TOOL_NAMES.has(name)) seen.add(name);
  }
  return [...seen];
}

function normalizeSubagents(
  refs: AgentSubagentRef[] | undefined,
  selfKey: string,
  existing: Map<string, AgentSummary>,
  selfIsOrchestrator = false,
  selfSystem: AgentSystem = "generation",
): AgentSubagentRef[] | undefined {
  if (refs === undefined) return undefined;
  const seen = new Set<string>();
  const result: AgentSubagentRef[] = [];
  for (const ref of refs) {
    if (!ref.key || ref.key === selfKey || seen.has(ref.key)) continue;
    const target = existing.get(ref.key);
    if (!target || !target.enabled) continue;
    if (target.system !== selfSystem) continue;
    if (target.isOrchestrator && !selfIsOrchestrator) continue;
    seen.add(ref.key);
    result.push({
      key: ref.key,
      description: ref.description.trim() || target.description,
    });
  }
  return result;
}

async function ensureWorkspaceAgents(
  workspaceId: string,
  createdBy?: string | null,
): Promise<void> {
  const existing = await db
    .select()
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
          system: agent.system,
          name: agent.name,
          description: agent.description,
          runtime: agent.runtime,
          soul: agent.soul,
          tools: agent.tools,
          subagents: agent.subagents,
          isOrchestrator: agent.isOrchestrator,
          isBuiltin: true,
          version: DEFAULT_AGENTS_VERSION,
          createdBy: createdBy ?? null,
        })),
      )
      .onConflictDoNothing();
  }
  await db
    .delete(agents)
    .where(
      and(
        eq(agents.workspaceId, workspaceId),
        eq(agents.isBuiltin, true),
        eq(agents.isCustomized, false),
        notInArray(
          agents.key,
          DEFAULT_AGENTS.map((agent) => agent.key),
        ),
      ),
    )
    .catch(() => undefined);
  for (const row of existing) {
    const latest = defaultAgentByKey(row.key);
    if (!latest || !row.isBuiltin) continue;
    // Keep builtin system assignment current even for user-customized rows.
    const patch: Partial<typeof agents.$inferInsert> = {};
    if (row.system !== latest.system) patch.system = latest.system;
    if (!row.isCustomized && row.version !== DEFAULT_AGENTS_VERSION) {
      patch.name = latest.name;
      patch.description = latest.description;
      patch.runtime = latest.runtime;
      patch.soul = latest.soul;
      patch.tools = latest.tools;
      patch.subagents = latest.subagents;
      patch.isOrchestrator = latest.isOrchestrator;
      patch.version = DEFAULT_AGENTS_VERSION;
    }
    if (Object.keys(patch).length) {
      await db
        .update(agents)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(agents.id, row.id));
    }
  }
}

async function loadAgentRows(workspaceId: string) {
  const rows = await db
    .select()
    .from(agents)
    .where(eq(agents.workspaceId, workspaceId));
  return sortAgents(rows.map(toSummary));
}

async function loadWorkspaceCatalog(
  workspaceId: string,
  refreshModels = false,
): Promise<AgentCatalogResponse> {
  await ensureWorkspaceAgents(workspaceId);
  return {
    agents: await loadAgentRows(workspaceId),
    tools: AGENT_TOOL_CATALOG as AgentToolInfo[],
    skills: AGENT_SKILL_CATALOG as AgentSkillInfo[],
    models: await modelCatalog(refreshModels),
  };
}

function assertWriteRole(request: FastifyRequest, workspaceId: string) {
  return requireWorkspaceRole(request.auth!, workspaceId, ["owner", "admin"]);
}

export async function agentRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/workspaces/:workspaceId/agents", async (request, reply) => {
    const auth = request.auth!;
    const { workspaceId } = request.params as { workspaceId: string };
    const membership = requireWorkspaceRole(auth, workspaceId, [
      "owner",
      "admin",
      "member",
      "viewer",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });
    const query = request.query as { refreshModels?: string };
    return loadWorkspaceCatalog(
      workspaceId,
      query.refreshModels === "1" || query.refreshModels === "true",
    );
  });

  app.post(
    "/v1/workspaces/:workspaceId/agents",
    { schema: { body: CreateAgentBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { workspaceId } = request.params as { workspaceId: string };
      const membership = assertWriteRole(request, workspaceId);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const body = request.body as CreateAgentRequest;

      await ensureWorkspaceAgents(workspaceId, auth.user.id);
      const existing = await loadAgentRows(workspaceId);
      const existingByKey = new Map(existing.map((agent) => [agent.key, agent]));

      const requestedKey = body.key?.trim();
      const key = requestedKey || slugifyAgentKey(body.name);
      if (!key) return reply.code(400).send({ error: "invalid_key" });
      if (existingByKey.has(key)) {
        return reply.code(409).send({ error: "agent_key_exists" });
      }
      if (key === "orchestrator") {
        return reply.code(409).send({ error: "reserved_key" });
      }

      const system: AgentSystem = body.system ?? "generation";
      const tools =
        normalizeTools(body.tools) ??
        [...(system === "execution"
          ? DEFAULT_EXECUTION_ORCHESTRATOR_TOOLS
          : DEFAULT_AGENTS[0]!.tools)];
      const subagents =
        normalizeSubagents(
          body.subagents,
          key,
          existingByKey,
          false,
          system,
        ) ?? [];
      if (body.soul !== undefined && !body.soul.trim()) {
        return reply.code(400).send({ error: "invalid_soul" });
      }
      if (createsSubagentCycle(existing, key, subagents)) {
        return reply.code(400).send({ error: "subagent_cycle" });
      }

      const [created] = await db
        .insert(agents)
        .values({
          workspaceId,
          key,
          system,
          name: body.name.trim(),
          description: (body.description ?? "").trim(),
          runtime: "codex",
          model: body.model?.trim() || null,
          soul:
            body.soul?.trim() ||
            `You are ${body.name.trim()}, an agent inside Reintest. Follow the instructions from the orchestrator and use only the tools you are given.`,
          tools,
          subagents,
          isOrchestrator: false,
          isBuiltin: false,
          createdBy: auth.user.id,
        })
        .returning();
      if (!created) return reply.code(500).send({ error: "create_failed" });

      void logAudit({
        workspaceId,
        actorId: auth.user.id,
        action: "agent.create",
        resource: `agent:${created.id}`,
        metadata: { key },
      });

      return reply.code(201).send(toSummary(created));
    },
  );

  app.patch(
    "/v1/workspaces/:workspaceId/agents/:agentId",
    { schema: { body: UpdateAgentBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { workspaceId, agentId } = request.params as {
        workspaceId: string;
        agentId: string;
      };
      const membership = assertWriteRole(request, workspaceId);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const body = request.body as UpdateAgentRequest;

      const [row] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, agentId), eq(agents.workspaceId, workspaceId)))
        .limit(1);
      if (!row) return reply.code(404).send({ error: "not_found" });
      if (
        body.expectedVersion !== undefined &&
        body.expectedVersion !== row.version
      ) {
        return reply.code(409).send({ error: "version_conflict" });
      }
      if (body.soul !== undefined && !body.soul.trim()) {
        return reply.code(400).send({ error: "invalid_soul" });
      }

      const others = (await loadAgentRows(workspaceId)).filter(
        (agent) => agent.id !== agentId,
      );
      const othersByKey = new Map(others.map((agent) => [agent.key, agent]));

      const tools = normalizeTools(body.tools);
      const subagents = normalizeSubagents(
        body.subagents,
        row.key,
        othersByKey,
        row.isOrchestrator,
        row.system === "execution" ? "execution" : "generation",
      );
      if (
        subagents !== undefined &&
        createsSubagentCycle(others, row.key, subagents)
      ) {
        return reply.code(400).send({ error: "subagent_cycle" });
      }

      const customized =
        body.name !== undefined ||
        body.description !== undefined ||
        body.soul !== undefined ||
        tools !== undefined ||
        subagents !== undefined;
      const [updated] = await db
        .update(agents)
        .set({
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.description !== undefined
            ? { description: body.description.trim() }
            : {}),
          ...(body.model !== undefined ? { model: body.model?.trim() || null } : {}),
          ...(body.soul !== undefined ? { soul: body.soul } : {}),
          ...(tools !== undefined ? { tools } : {}),
          ...(subagents !== undefined ? { subagents } : {}),
          ...(body.enabled !== undefined && !row.isOrchestrator
            ? { enabled: body.enabled }
            : {}),
          ...(customized ? { isCustomized: true } : {}),
          version: row.version + 1,
          updatedAt: new Date(),
        })
        .where(
          body.expectedVersion !== undefined
            ? and(eq(agents.id, agentId), eq(agents.version, body.expectedVersion))
            : eq(agents.id, agentId),
        )
        .returning();
      if (!updated) {
        return reply
          .code(body.expectedVersion !== undefined ? 409 : 500)
          .send({
            error:
              body.expectedVersion !== undefined
                ? "version_conflict"
                : "update_failed",
          });
      }

      void logAudit({
        workspaceId,
        actorId: auth.user.id,
        action: "agent.update",
        resource: `agent:${agentId}`,
        metadata: { key: row.key, version: updated.version },
      });

      return toSummary(updated);
    },
  );

  app.delete(
    "/v1/workspaces/:workspaceId/agents/:agentId",
    async (request, reply) => {
      const auth = request.auth!;
      const { workspaceId, agentId } = request.params as {
        workspaceId: string;
        agentId: string;
      };
      const membership = assertWriteRole(request, workspaceId);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const [row] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, agentId), eq(agents.workspaceId, workspaceId)))
        .limit(1);
      if (!row) return reply.code(404).send({ error: "not_found" });
      if (row.isBuiltin || row.isOrchestrator) {
        return reply.code(409).send({ error: "builtin_agent" });
      }

      await db.transaction(async (tx) => {
        await tx.delete(agents).where(eq(agents.id, agentId));
        const rows = await tx
          .select()
          .from(agents)
          .where(eq(agents.workspaceId, workspaceId));
        for (const other of rows) {
          const filtered = (other.subagents ?? []).filter((ref) => ref.key !== row.key);
          if (filtered.length !== (other.subagents ?? []).length) {
            await tx
              .update(agents)
              .set({
                subagents: filtered,
                version: other.version + 1,
                updatedAt: new Date(),
              })
              .where(eq(agents.id, other.id));
          }
        }
      });

      void logAudit({
        workspaceId,
        actorId: auth.user.id,
        action: "agent.delete",
        resource: `agent:${agentId}`,
        metadata: { key: row.key },
      });

      return { ok: true };
    },
  );

  app.post(
    "/v1/workspaces/:workspaceId/agents/:agentId/reset",
    async (request, reply) => {
      const auth = request.auth!;
      const { workspaceId, agentId } = request.params as {
        workspaceId: string;
        agentId: string;
      };
      const membership = assertWriteRole(request, workspaceId);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const [row] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, agentId), eq(agents.workspaceId, workspaceId)))
        .limit(1);
      if (!row) return reply.code(404).send({ error: "not_found" });
      const fallback = defaultAgentByKey(row.key);
      if (!row.isBuiltin || !fallback) {
        return reply.code(409).send({ error: "not_builtin" });
      }

      const [updated] = await db
        .update(agents)
        .set({
          system: fallback.system,
          name: fallback.name,
          description: fallback.description,
          runtime: "codex",
          model: null,
          soul: fallback.soul,
          tools: fallback.tools,
          subagents: fallback.subagents,
          enabled: true,
          isCustomized: false,
          version: row.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(agents.id, agentId))
        .returning();
      if (!updated) return reply.code(500).send({ error: "reset_failed" });

      void logAudit({
        workspaceId,
        actorId: auth.user.id,
        action: "agent.reset",
        resource: `agent:${agentId}`,
        metadata: { key: row.key, version: updated.version },
      });

      return toSummary(updated);
    },
  );
}

function slugifyAgentKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9一-龥]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}
