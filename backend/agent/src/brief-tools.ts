import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { behaviorGapSummary, type EvidenceBrief } from "@reintest/shared";
import { loadEvidenceBrief, saveEvidenceBrief } from "./evidence-brief.js";

function errorResult(message: string, details: Record<string, unknown> = {}) {
  return {
    content: [{ type: "text" as const, text: message }],
    details: { ok: false, ...details },
    isError: true,
  } as never;
}

const gradeSchema = Type.Union([
  Type.Literal("verified"),
  Type.Literal("code_inferred"),
  Type.Literal("unverified"),
]);

const refSchema = Type.Object({
  kind: Type.Union([
    Type.Literal("url"),
    Type.Literal("file"),
    Type.Literal("element"),
    Type.Literal("doc"),
    Type.Literal("api"),
  ]),
  value: Type.String({
    minLength: 1,
    maxLength: 1200,
    description: "URL、文件路径、元素角色/名称或 API 路径",
  }),
  page: Type.Optional(Type.String({ maxLength: 400 })),
});

const factSchema = Type.Object({
  id: Type.String({ description: "F1, F2, ..." }),
  grade: gradeSchema,
  claim: Type.String({
    minLength: 1,
    maxLength: 2000,
    description: "精确事实（路由、按钮/字段精确文案、校验提示、业务规则，<=400 字符最佳）",
  }),
  refs: Type.Array(refSchema, {
    maxItems: 3,
    description: "verified/code_inferred 至少 1 条引用；精确 UI 文案只能来自 verified",
  }),
});

const coverageSchema = Type.Object({
  area: Type.String({
    minLength: 1,
    description:
      "covered area key, e.g. entry_redirect / auth / navigation / crud_forms / search_empty_error / settings_permissions / repo_docs / test_data",
  }),
  status: Type.Union([
    Type.Literal("covered"),
    Type.Literal("partial"),
    Type.Literal("missing"),
  ]),
  refs: Type.Array(Type.String(), {
    description: "Supporting fact ids (e.g. F1,F2); covered requires >=1",
  }),
});

const behaviorSchema = Type.Object({
  id: Type.String({ description: "B1, B2, ..." }),
  area: Type.String({
    minLength: 1,
    maxLength: 240,
    description: "实体或流程名称（来自页面真实观察，例如 Invoice、Quote）",
  }),
  kind: Type.Union([
    Type.Literal("create"),
    Type.Literal("read"),
    Type.Literal("update"),
    Type.Literal("delete"),
    Type.Literal("state_transition"),
    Type.Literal("calculation"),
    Type.Literal("validation"),
    Type.Literal("search_filter"),
    Type.Literal("persistence"),
    Type.Literal("cross_entity"),
    Type.Literal("auth_session"),
    Type.Literal("cleanup"),
    Type.Literal("negative"),
  ]),
  status: Type.Union([
    Type.Literal("verified"),
    Type.Literal("partial"),
    Type.Literal("missing"),
  ]),
  claim: Type.String({
    minLength: 1,
    maxLength: 1200,
    description: "实际观察到的行为与精确结果（数值/状态/文案），<=400 字符最佳",
  }),
  refs: Type.Array(Type.String(), {
    description: "支撑该行为的事实 id（F1,F2,...）；verified 至少 1 条",
  }),
});

const unverifiedSchema = Type.Object({
  id: Type.String({ description: "U1, U2, ..." }),
  question: Type.String({ minLength: 1, maxLength: 1200 }),
  why: Type.String({ minLength: 1, maxLength: 800 }),
  neededFrom: Type.Union([
    Type.Literal("user"),
    Type.Literal("planner_probe"),
    Type.Literal("env"),
  ]),
});

const relationSchema = Type.Object({
  resource: Type.String({ minLength: 1 }),
  mutates: Type.Optional(Type.Array(Type.String())),
  dependsOn: Type.Optional(Type.Array(Type.String())),
  isolationScope: Type.Optional(
    Type.Union([
      Type.Literal("auth"),
      Type.Literal("session"),
      Type.Literal("none"),
    ]),
  ),
  orderIndex: Type.Optional(Type.Integer({ minimum: 0 })),
  reason: Type.String({ minLength: 1 }),
});

const suggestedDataSchema = Type.Object({
  prefix: Type.String({ minLength: 1, maxLength: 240 }),
  create: Type.Array(Type.String()),
  cleanup: Type.Array(Type.String()),
  destructive: Type.Array(Type.String()),
});

const saveBriefParams = Type.Object({
  v: Type.Optional(Type.Literal(1)),
  goal: Type.String({
    minLength: 1,
    maxLength: 1200,
    description: "用户目标与本次探索范围（<=300 字符最佳）",
  }),
  scope: Type.Object({
    in: Type.Array(Type.String()),
    out: Type.Array(Type.String()),
  }),
  coverage: Type.Array(coverageSchema, { minItems: 1, maxItems: 50 }),
  facts: Type.Array(factSchema, { minItems: 1, maxItems: 100 }),
  behaviors: Type.Optional(Type.Array(behaviorSchema, { maxItems: 100 })),
  unverified: Type.Optional(Type.Array(unverifiedSchema, { maxItems: 20 })),
  suggestedRelations: Type.Optional(
    Type.Array(relationSchema, { maxItems: 12 }),
  ),
  suggestedData: Type.Optional(suggestedDataSchema),
});

export function createSaveEvidenceBriefTool(
  sessionId: string,
  agentRunId?: string | null,
): ToolDefinition<typeof saveBriefParams> {
  return {
    name: "save_evidence_brief",
    label: "Save Evidence Brief",
    description: [
      "Save the structured Evidence Brief for this exploration round. Call it after the main-area sweep, and optionally again before your final summary (later saves supersede earlier ones).",
      "The brief is a JSON contract validated server-side (limit 64,000 chars, max 100 facts, max 100 behaviors, max 50 coverage). On error, fix the listed fields and call it again.",
      "Required: v=1, goal, scope{in,out}, coverage[{area,status:covered|partial|missing,refs}], facts[{id:F1,grade:verified|code_inferred|unverified,claim,refs[{kind,value,page?}]}].",
      "Use verified for facts observed this round, code_inferred for repository-only inferences (no UI literal claims), unverified for guesses. verified/code_inferred facts need ≥1 ref. Coverage 'covered' needs ≥1 fact id.",
      "Strongly required for full-app exploration: behaviors[{id:B1,area,kind:create|read|update|delete|state_transition|calculation|validation|search_filter|persistence|cross_entity|auth_session|cleanup|negative,status:verified|partial|missing,claim,refs:[fact ids]}]. Every behavior you actually exercised (safe write, calculation, state change, cleanup, ...) should be recorded with its exact observed result; verified needs ≥1 fact id.",
      "Optional: unverified[{id:U1,question,why,neededFrom:user|planner_probe|env}], suggestedRelations[{resource,mutates?,dependsOn?,isolationScope?,orderIndex?,reason}], suggestedData{prefix,create,cleanup,destructive}.",
      "Never include passwords, tokens, cookies or secrets.",
    ].join(" "),
    parameters: saveBriefParams,
    async execute(_toolCallId, params) {
      const raw = params as Record<string, unknown>;
      const brief: EvidenceBrief = {
        v: 1,
        goal: String(raw.goal ?? ""),
        scope: (raw.scope as EvidenceBrief["scope"]) ?? { in: [], out: [] },
        coverage: (raw.coverage as EvidenceBrief["coverage"]) ?? [],
        facts: (raw.facts as EvidenceBrief["facts"]) ?? [],
        behaviors: (raw.behaviors as EvidenceBrief["behaviors"]) ?? [],
        unverified: (raw.unverified as EvidenceBrief["unverified"]) ?? [],
        suggestedRelations:
          (raw.suggestedRelations as EvidenceBrief["suggestedRelations"]) ?? [],
        suggestedData:
          (raw.suggestedData as EvidenceBrief["suggestedData"]) ?? {
            prefix: "DISC-${TIMESTAMP}-",
            create: [],
            cleanup: [],
            destructive: [],
          },
      };
      try {
        const result = await saveEvidenceBrief({
          sessionId,
          agentRunId: agentRunId || "run",
          brief,
        });
        if (!result.ok) {
          return errorResult(
            JSON.stringify({
              ok: false,
              error: "Evidence Brief validation failed",
              errors: result.errors,
              warnings: result.warnings,
              stats: result.stats,
              hint: "Fix only the listed fields and call save_evidence_brief again. Keep claims <=400 chars and the whole JSON <=48000 chars; reduce facts/behaviors if over budget.",
            }),
            { errors: result.errors },
          );
        }
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                ok: true,
                ...result.saved,
                behaviorGaps: behaviorGapSummary(brief),
                hint:
                  "Brief saved. Include brief.path and brief.digest in your final summary so the next stage can read the full brief. If time/budget remains and behaviorGaps lists missing kinds, shallow areas or uncovered coverage areas that exist in this UI, continue with a minimal safe probe for each and save the updated brief.",
              }),
            },
          ],
          details: { ok: true, ...result.saved },
        };
      } catch (error) {
        return errorResult(
          `Failed to save Evidence Brief: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}

const getBriefParams = Type.Object({
  briefId: Type.Optional(
    Type.String({ description: "Specific brief id; omit to read the latest brief in this session." }),
  ),
});

export function createGetEvidenceBriefTool(
  sessionId: string,
): ToolDefinition<typeof getBriefParams> {
  return {
    name: "get_evidence_brief",
    label: "Get Evidence Brief",
    description:
      "Read a stored Evidence Brief from the session event log by briefId (or the latest one). Use this when reading the workspace brief file fails.",
    parameters: getBriefParams,
    async execute(_toolCallId, params) {
      try {
        const stored = await loadEvidenceBrief(sessionId, params.briefId);
        if (!stored) {
          return errorResult(
            `No Evidence Brief found in this session${
              params.briefId ? ` for briefId ${params.briefId}` : ""
            }.`,
          );
        }
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ ok: true, ...stored }),
            },
          ],
          details: { ok: true, briefId: stored.briefId },
        };
      } catch (error) {
        return errorResult(
          `Failed to load Evidence Brief: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}
