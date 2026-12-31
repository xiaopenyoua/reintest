import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Type } from "typebox";
import type { ToolDefinition } from "../tool-types.js";
import { appendAgentEvent } from "../pending.js";
import { ensureSessionWorkspace } from "../workspace.js";
import { sessionWorkRelative } from "../storage-paths.js";
import {
  TEST_DESIGN_BEHAVIOR_KINDS,
  TEST_DESIGN_BEHAVIOR_STATUSES,
  TEST_DESIGN_CAPABILITIES,
  emptyTestDesignState,
  type TestDesignBehavior,
  type TestDesignBehaviorKind,
  type TestDesignBehaviorStatus,
  type TestDesignCapability,
  type TestDesignConfidence,
  type TestDesignCleanupCheck,
  type TestDesignCleanupRecord,
  type TestDesignDraftStrategy,
  type TestDesignEntity,
  type TestDesignExplorationPlan,
  type TestDesignKnowledgeItem,
  type TestDesignKnowledgeKind,
  type TestDesignKnowledgeStatus,
  type TestDesignPage,
  type TestDesignSource,
  type TestDesignSourceChannel,
  type TestDesignState,
  type TestDesignStatus,
} from "./types.js";
import {
  computeTestDesignStatus,
  compactTestDesignStatus,
  evaluateExplorationPlan,
  sliceableCoreEntities,
} from "./coverage.js";
import { getBrowserNavRoutes } from "../browser-navigation.js";
import {
  TEST_DESIGN_DIR,
  TEST_DESIGN_STATE_RELATIVE_PATH,
  browserOwnedData,
  loadTestDesignState,
  loadTestDesignStateSync,
  saveTestDesignState,
} from "./state.js";

function okJson(payload: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ ok: true, ...payload }) }],
    details: { ok: true },
  } as never;
}

function errorJson(error: string, message: string, extra: Record<string, unknown> = {}) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ ok: false, error, message, ...extra }),
      },
    ],
    details: { ok: false, error },
    isError: true,
  } as never;
}

async function loadOrCreateState(
  sessionId: string,
  goal?: Record<string, unknown>,
): Promise<TestDesignState> {
  const existing = await loadTestDesignState(sessionId);
  if (existing) return existing;
  return emptyTestDesignState(
    sessionId,
    goal
      ? {
          request: typeof goal.request === "string" ? goal.request : "",
          baseUrl: typeof goal.baseUrl === "string" ? goal.baseUrl : undefined,
          scope: Array.isArray(goal.scope) ? goal.scope.map(String) : undefined,
          assumptions: Array.isArray(goal.assumptions)
            ? goal.assumptions.map(String)
            : undefined,
        }
      : undefined,
  );
}

const goalSchema = Type.Object({
  request: Type.Optional(Type.String({ maxLength: 1000 })),
  baseUrl: Type.Optional(Type.String({ maxLength: 1000 })),
  scope: Type.Optional(Type.Array(Type.String({ maxLength: 200 }), { maxItems: 30 })),
  assumptions: Type.Optional(Type.Array(Type.String({ maxLength: 300 }), { maxItems: 20 })),
});

const inventoryParams = Type.Object({
  goal: Type.Optional(goalSchema),
  auth: Type.Optional(
    Type.Object({
      required: Type.Boolean(),
      mode: Type.Optional(Type.String({ maxLength: 200 })),
      notes: Type.Optional(Type.String({ maxLength: 600 })),
    }),
  ),
  conventions: Type.Optional(Type.Array(Type.String({ maxLength: 300 }), { maxItems: 30 })),
  pages: Type.Optional(
    Type.Array(
      Type.Object({
        route: Type.String({ minLength: 1, maxLength: 500 }),
        title: Type.Optional(Type.String({ maxLength: 240 })),
        purpose: Type.Optional(Type.String({ maxLength: 300 })),
      }),
      { maxItems: 80 },
    ),
  ),
  entities: Type.Optional(
    Type.Array(
      Type.Object({
        name: Type.String({ minLength: 1, maxLength: 120 }),
        priority: Type.Optional(
          Type.Union([Type.Literal("core"), Type.Literal("secondary")]),
        ),
        listRoute: Type.Optional(Type.String({ maxLength: 500 })),
        createRoute: Type.Optional(Type.String({ maxLength: 500 })),
        detailRoutePattern: Type.Optional(Type.String({ maxLength: 500 })),
        hasList: Type.Optional(Type.Boolean()),
        hasCreate: Type.Optional(Type.Boolean()),
        actions: Type.Optional(Type.Array(Type.String({ maxLength: 120 }), { maxItems: 40 })),
        capabilities: Type.Optional(
          Type.Array(Type.String({ maxLength: 60 }), { maxItems: 30 }),
        ),
        skipReason: Type.Optional(Type.String({ maxLength: 400 })),
        notes: Type.Optional(Type.String({ maxLength: 600 })),
      }),
      { maxItems: 50 },
    ),
  ),
  mode: Type.Optional(
    Type.Union([Type.Literal("merge"), Type.Literal("replace")], {
      description: "merge (default) updates matching pages/entities; replace rewrites lists.",
    }),
  ),
});

function validationErrorResult(message: string, extra: Record<string, unknown> = {}) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ ok: false, ...extra, message }) }],
    details: { ok: false, ...extra },
    isError: true,
  } as never;
}

export function createRecordInventoryTool(sessionId: string): ToolDefinition<typeof inventoryParams> {
  return {
    name: "record_inventory",
    label: "Record app inventory",
    description:
      "Milestone 2 (inventory): record what the app exposes — goal/baseUrl, auth, conventions, pages, and entities with priority (core|secondary), routes, create/list presence, observed Actions, and capabilities (calculation, state_transition, conversion, reversal, picker, validation, search_filter, persistence, unsaved_guard, report, etc.). Call after a broad navigation pass and update as new capabilities are discovered; the tool returns milestone/coverage gaps and next actions.",
    parameters: inventoryParams,
    async execute(_toolCallId, params) {
      const input = params as {
        goal?: Record<string, unknown>;
        auth?: { required: boolean; mode?: string; notes?: string };
        conventions?: string[];
        pages?: TestDesignPage[];
        entities?: Array<Record<string, unknown>>;
        mode?: "merge" | "replace";
      };
      const state = await loadOrCreateState(sessionId, input.goal);
      if (input.goal) {
        state.goal = {
          ...state.goal,
          ...(typeof input.goal.request === "string" ? { request: input.goal.request } : {}),
          ...(typeof input.goal.baseUrl === "string" ? { baseUrl: input.goal.baseUrl } : {}),
          ...(Array.isArray(input.goal.scope) ? { scope: input.goal.scope.map(String) } : {}),
          ...(Array.isArray(input.goal.assumptions)
            ? { assumptions: input.goal.assumptions.map(String) }
            : {}),
        };
      }
      if (input.auth !== undefined) {
        state.auth = {
          required: Boolean(input.auth.required),
          ...(input.auth.mode ? { mode: input.auth.mode.trim() } : {}),
          ...(input.auth.notes ? { notes: input.auth.notes.trim() } : {}),
        };
      }
      if (input.conventions !== undefined) {
        state.conventions = input.conventions.map((value) => value.trim()).filter(Boolean);
      }
      const mode = input.mode ?? "merge";
      if (mode === "replace") {
        if (input.pages) state.pages = [];
        if (input.entities) state.entities = [];
      }
      for (const page of input.pages ?? []) {
        const route = page.route.trim();
        if (!route) continue;
        const existing = state.pages.find((item) => item.route === route);
        if (existing) {
          if (page.title !== undefined) existing.title = page.title;
          if (page.purpose !== undefined) existing.purpose = page.purpose;
        } else {
          state.pages.push({
            route,
            ...(page.title ? { title: page.title } : {}),
            ...(page.purpose ? { purpose: page.purpose } : {}),
          });
        }
      }
      for (const raw of input.entities ?? []) {
        const name = String(raw.name ?? "").trim();
        if (!name) {
          return validationErrorResult("每一条 entity 必须有非空 name（稳定的实体/模块名）。");
        }
        const capabilityAliases: Record<string, string> = {
          read: "list",
          view: "list",
          detail: "list",
          details: "list",
          edit: "update",
          modify: "update",
          remove: "delete",
          archive: "delete",
          convert: "conversion",
          clone: "conversion",
          picker_prefill: "picker",
          selector: "picker",
          combobox: "picker",
          filter: "search_filter",
          filters: "search_filter",
          search: "search_filter",
          unsaved: "unsaved_guard",
          beforeunload: "unsaved_guard",
          navigation_guard: "unsaved_guard",
          reports: "report",
          auth: "auth_session",
          login: "auth_session",
          cross: "cross_entity",
          relations: "cross_entity",
        };
        const rawCapabilities = Array.isArray(raw.capabilities)
          ? [
              ...new Set(
                raw.capabilities
                  .map((value) => String(value).trim().toLowerCase())
                  .filter(Boolean)
                  .map((value) => capabilityAliases[value] ?? value),
              ),
            ]
          : undefined;
        if (rawCapabilities) {
          const invalid = rawCapabilities.filter(
            (capability) => !(TEST_DESIGN_CAPABILITIES as readonly string[]).includes(capability),
          );
          if (invalid.length > 0) {
            return validationErrorResult(
              `存在未知 capabilities：${invalid.join(", ")}；允许值：${TEST_DESIGN_CAPABILITIES.join(", ")}`,
              { error: "invalid_capabilities" },
            );
          }
        }
        const existingEntity = state.entities.find(
          (item) => item.name.trim().toLowerCase() === name.toLowerCase(),
        );
        const normalized: TestDesignEntity = {
          name,
          priority:
            raw.priority === "secondary"
              ? "secondary"
              : raw.priority === "core"
                ? "core"
                : existingEntity?.priority ?? "core",
          ...(typeof raw.listRoute === "string" ? { listRoute: raw.listRoute } : {}),
          ...(typeof raw.createRoute === "string" ? { createRoute: raw.createRoute } : {}),
          ...(typeof raw.detailRoutePattern === "string"
            ? { detailRoutePattern: raw.detailRoutePattern }
            : {}),
          ...(typeof raw.hasList === "boolean" ? { hasList: raw.hasList } : {}),
          ...(typeof raw.hasCreate === "boolean" ? { hasCreate: raw.hasCreate } : {}),
          ...(Array.isArray(raw.actions)
            ? { actions: raw.actions.map(String).map((v) => v.trim()).filter(Boolean) }
            : {}),
          ...(rawCapabilities
            ? { capabilities: rawCapabilities as TestDesignCapability[] }
            : {}),
          ...(typeof raw.skipReason === "string" && raw.skipReason.trim()
            ? { skipReason: raw.skipReason.trim() }
            : {}),
          ...(typeof raw.notes === "string" ? { notes: raw.notes } : {}),
        };
        const existing = existingEntity;
        if (existing) {
          Object.assign(existing, {
            ...existing,
            ...normalized,
            priority: normalized.priority,
          });
        } else {
          state.entities.push(normalized);
        }
      }
      const path = await saveTestDesignState(sessionId, state);
      const status = computeTestDesignStatus(state, browserOwnedData(sessionId), getBrowserNavRoutes(sessionId));
      return okJson({
        ...compactTestDesignStatus(status),
        path,
      });
    },
  };
}

const SOURCE_CHANNELS: TestDesignSourceChannel[] = [
  "browser",
  "repo",
  "doc",
  "run",
  "user",
  "inference",
];
const CONFIDENCES: TestDesignConfidence[] = ["high", "medium", "low"];

const sourceSchema = Type.Object({
  channel: Type.Union(SOURCE_CHANNELS.map((channel) => Type.Literal(channel))),
  ref: Type.Optional(Type.String({ maxLength: 400 })),
  observer: Type.Optional(Type.String({ maxLength: 120 })),
});

const behaviorEvidenceSchema = Type.Object({
  url: Type.Optional(Type.String({ maxLength: 1000 })),
  observed: Type.Optional(Type.String({ maxLength: 1200 })),
  before: Type.Optional(Type.String({ maxLength: 500 })),
  after: Type.Optional(Type.String({ maxLength: 500 })),
  values: Type.Optional(
    Type.Record(Type.String({ maxLength: 80 }), Type.Union([Type.String({ maxLength: 200 }), Type.Number()])),
  ),
  refs: Type.Optional(Type.Array(Type.String({ maxLength: 160 }), { maxItems: 20 })),
  toast: Type.Optional(Type.String({ maxLength: 300 })),
  screenshot: Type.Optional(Type.String({ maxLength: 300 })),
});

const behaviorsParams = Type.Object({
  behaviors: Type.Array(
    Type.Object({
      id: Type.Optional(Type.String({ minLength: 1, maxLength: 20 })),
      entity: Type.String({ minLength: 1, maxLength: 120 }),
      kind: Type.Union(TEST_DESIGN_BEHAVIOR_KINDS.map((kind) => Type.Literal(kind))),
      status: Type.Union(TEST_DESIGN_BEHAVIOR_STATUSES.map((status) => Type.Literal(status))),
      claim: Type.String({ minLength: 1, maxLength: 600 }),
      expected: Type.Optional(Type.String({ maxLength: 400 })),
      evidence: Type.Optional(behaviorEvidenceSchema),
      source: Type.Optional(sourceSchema),
      confidence: Type.Optional(
        Type.Union(CONFIDENCES.map((value) => Type.Literal(value))),
      ),
      tags: Type.Optional(Type.Array(Type.String({ maxLength: 60 }), { maxItems: 12 })),
    }),
    { minItems: 1, maxItems: 8 },
  ),
});

function evidenceIsPresent(evidence: TestDesignBehavior["evidence"]): boolean {
  if (!evidence) return false;
  return Boolean(
    evidence.url?.trim() ||
      evidence.observed?.trim() ||
      evidence.before?.trim() ||
      evidence.after?.trim() ||
      evidence.toast?.trim() ||
      evidence.refs?.length ||
      (evidence.values && Object.keys(evidence.values).length > 0),
  );
}

export function createRecordBehaviorsTool(sessionId: string): ToolDefinition<typeof behaviorsParams> {
  return {
    name: "record_behaviors",
    label: "Record behavior evidence",
    description:
      "Milestone 3 (probing): append or update verified/partial/blocked/missing behavior evidence incrementally. Send 1–6 behaviors per call (max 8) with concise claims/evidence to keep each response short. Each behavior names an inventory entity, a generic kind (create/read/update/delete/state_transition/calculation/validation/search_filter/persistence/cross_entity/picker_prefill/conversion/reversal/unsaved_guard/report/auth_session/cleanup/negative), status, exact claim and concrete evidence (URL, observed values, before/after, toast, refs). Verified behaviors require evidence. Returns assigned ids, remaining coverage gaps, cleanup status and next actions.",
    parameters: behaviorsParams,
    async execute(_toolCallId, params) {
      const state = await loadOrCreateState(sessionId);
      const incoming = (params as { behaviors?: Array<Record<string, unknown>> }).behaviors ?? [];
      if (incoming.length === 0) {
        return validationErrorResult("behaviors 不能为空。");
      }
      if (incoming.length > 8) {
        return validationErrorResult(
          `单次 record_behaviors 最多 8 条（收到 ${incoming.length} 条）；请分成多次提交（建议每次 3–6 条），避免模型单次输出过长被截断。`,
          { error: "too_many_behaviors" },
        );
      }
      const saved: Array<{ id: string; entity: string; kind: string; status: string }> = [];
      for (const [index, raw] of incoming.entries()) {
        const entity = String(raw.entity ?? "").trim();
        const kind = String(raw.kind ?? "").trim() as TestDesignBehaviorKind;
        const status = String(raw.status ?? "").trim() as TestDesignBehaviorStatus;
        const claim = String(raw.claim ?? "").trim();
        if (!entity) {
          return validationErrorResult(`behaviors[${index}].entity 必填。`);
        }
        if (!(TEST_DESIGN_BEHAVIOR_KINDS as readonly string[]).includes(kind)) {
          return validationErrorResult(
            `behaviors[${index}].kind 非法：${kind}；允许值：${TEST_DESIGN_BEHAVIOR_KINDS.join(", ")}`,
          );
        }
        if (!(TEST_DESIGN_BEHAVIOR_STATUSES as readonly string[]).includes(status)) {
          return validationErrorResult(`behaviors[${index}].status 必须是 ${TEST_DESIGN_BEHAVIOR_STATUSES.join("|")}。`);
        }
        if (!claim) {
          return validationErrorResult(`behaviors[${index}].claim 必填（精确观察到的行为结果）。`);
        }
        const evidence = raw.evidence as TestDesignBehavior["evidence"] | undefined;
        if (status === "verified" && !evidenceIsPresent(evidence)) {
          return validationErrorResult(
            `behaviors[${index}] (${entity}/${kind}) 标记 verified 但没有 evidence；请提供 url、observed、before/after、values、toast 或 refs 等具体证据。`,
            { error: "evidence_required" },
          );
        }
        if (status === "blocked" && !claim) {
          return validationErrorResult(`behaviors[${index}] 标记 blocked 时必须在 claim 中说明阻塞原因。`);
        }
        const source = raw.source as TestDesignSource | undefined;
        if (
          status === "verified" &&
          source?.channel &&
          source.channel !== "browser"
        ) {
          return validationErrorResult(
            `behaviors[${index}] (${entity}/${kind}) 来源为 ${source.channel}，verified 必须有真实浏览器观察证据；请改为 status:"partial" 并说明待浏览器复核，或先在浏览器验证后再记录 verified。`,
            { error: "browser_evidence_required" },
          );
        }
        const requestedId = typeof raw.id === "string" ? raw.id.trim() : "";
        const existing = requestedId
          ? state.behaviors.find((item) => item.id === requestedId)
          : state.behaviors.find(
              (item) =>
                item.entity.trim().toLowerCase() === entity.toLowerCase() &&
                item.kind === kind &&
                item.claim.trim() === claim,
            );
        const nextNumber =
          state.behaviors.reduce((max, item) => {
            const num = Number(item.id.replace(/^B/i, ""));
            return Number.isFinite(num) ? Math.max(max, num) : max;
          }, 0) + 1;
        const id = existing?.id ?? (requestedId || `B${nextNumber}`);
        const record: TestDesignBehavior = {
          id,
          entity,
          kind,
          status,
          claim,
          ...(typeof raw.expected === "string" && raw.expected.trim()
            ? { expected: raw.expected.trim() }
            : {}),
          ...(evidence ? { evidence } : {}),
          ...(source ? { source } : {}),
          ...(typeof raw.confidence === "string" &&
          (CONFIDENCES as string[]).includes(raw.confidence)
            ? { confidence: raw.confidence as TestDesignConfidence }
            : {}),
          ...(Array.isArray(raw.tags)
            ? { tags: raw.tags.map(String).map((v) => v.trim()).filter(Boolean) }
            : {}),
          recordedAt: new Date().toISOString(),
        };
        if (existing) {
          Object.assign(existing, record);
        } else {
          state.behaviors.push(record);
        }
        saved.push({ id, entity, kind, status });
      }
      const path = await saveTestDesignState(sessionId, state);
      const status = computeTestDesignStatus(state, browserOwnedData(sessionId), getBrowserNavRoutes(sessionId));
      return okJson({
        path,
        saved,
        counts: {
          behaviors: state.behaviors.length,
          verified: state.behaviors.filter((b) => b.status === "verified").length,
          gaps: status.gaps.length,
        },
        gaps: status.gaps.slice(0, 12),
        cleanup: status.cleanup,
        nextActions: status.nextActions.slice(0, 8),
      });
    },
  };
}

const cleanupParams = Type.Object({
  action: Type.Union([
    Type.Literal("register"),
    Type.Literal("verify"),
    Type.Literal("blocked"),
  ]),
  records: Type.Optional(
    Type.Array(
      Type.Object({
        marker: Type.String({ minLength: 1, maxLength: 200 }),
        entity: Type.Optional(Type.String({ maxLength: 120 })),
        name: Type.Optional(Type.String({ maxLength: 240 })),
        url: Type.Optional(Type.String({ maxLength: 500 })),
      }),
      { maxItems: 40 },
    ),
  ),
  checks: Type.Optional(
    Type.Array(
      Type.Object({
        marker: Type.String({ minLength: 1, maxLength: 200 }),
        view: Type.String({ minLength: 1, maxLength: 240 }),
        present: Type.Boolean(),
        evidence: Type.Optional(Type.String({ maxLength: 400 })),
      }),
      { maxItems: 80 },
    ),
  ),
  views: Type.Optional(Type.Array(Type.String({ maxLength: 240 }), { maxItems: 20 })),
  notes: Type.Optional(Type.String({ maxLength: 800 })),
});

export function createRecordCleanupTool(sessionId: string): ToolDefinition<typeof cleanupParams> {
  return {
    name: "record_cleanup",
    label: "Record cleanup verification",
    description:
      "Milestone 4 (cleanup gate): register exploration-created records, then verify with checks for every marker/view (Active and Deleted/Archived views; include Purge when soft-delete is default) using action:'verify'. Verification only passes when every known marker (registered records + browser-observed typed markers) has at least one check with present:false and no check shows present:true. Use action:'blocked' with notes only when no cleanup path exists. create_test_cases is blocked until cleanup is verified or explicitly blocked.",
    parameters: cleanupParams,
    async execute(_toolCallId, params) {
      const input = params as {
        action: "register" | "verify" | "blocked";
        records?: TestDesignCleanupRecord[];
        checks?: TestDesignCleanupCheck[];
        views?: string[];
        notes?: string;
      };
      const state = await loadOrCreateState(sessionId);
      const owned = browserOwnedData(sessionId);
      const addMarkers = (records: TestDesignCleanupRecord[]) => {
        for (const record of records) {
          const marker = record.marker.trim();
          if (!marker) continue;
          const exists = state.cleanup.records.some(
            (item) => item.marker.trim().toLowerCase() === marker.toLowerCase(),
          );
          if (!exists) {
            state.cleanup.records.push({ ...record, marker });
          }
        }
      };
      if (input.records) addMarkers(input.records);

      if (input.action === "register") {
        const path = await saveTestDesignState(sessionId, state);
        const status = computeTestDesignStatus(state, owned, getBrowserNavRoutes(sessionId));
        return okJson({
          path,
          cleanup: status.cleanup,
          nextActions: [
            "完成所有写入探测后，清理自建记录（软删则 Purge），逐个视图检查其消失，再调用 record_cleanup(action:'verify', checks:[{marker,view,present:false,...}])。",
          ],
        });
      }

      if (input.action === "blocked") {
        if (!input.notes?.trim()) {
          return validationErrorResult(
            "action:'blocked' 必须提供 notes，写明具体记录、已尝试的入库/视图路径与阻塞原因。",
          );
        }
        state.cleanup.status = "blocked";
        state.cleanup.notes = input.notes.trim();
        state.cleanup.checks = input.checks ?? state.cleanup.checks;
        if (input.views) state.cleanup.views = input.views;
        state.cleanup.checkedAt = new Date().toISOString();
        const path = await saveTestDesignState(sessionId, state);
        const status = computeTestDesignStatus(state, owned, getBrowserNavRoutes(sessionId));
        return okJson({ path, cleanup: status.cleanup, nextActions: status.nextActions.slice(0, 6) });
      }

      // verify
      const checks = input.checks ?? [];
      if (checks.length === 0) {
        return validationErrorResult(
          "清理验证需要 checks：对每个自建标记在每个检查视图（Active、Deleted/Archived 等）记录 {marker, view, present}，例如 {marker:'rt-2026...', view:'Clients Active list', present:false, evidence:'No records found'}。",
          { error: "cleanup_checks_required" },
        );
      }
      const markerSet = new Map<string, string>();
      for (const record of state.cleanup.records) {
        markerSet.set(record.marker.trim().toLowerCase(), record.marker);
      }
      for (const marker of owned.markers) {
        if (!markerSet.has(marker.toLowerCase())) markerSet.set(marker.toLowerCase(), marker);
      }
      for (const check of checks) {
        const key = check.marker.trim().toLowerCase();
        if (key && !markerSet.has(key)) {
          markerSet.set(key, check.marker);
        }
      }
      addMarkers(checks.map((check) => ({ marker: check.marker })));
      const present = checks.filter((check) => check.present === true);
      if (present.length > 0) {
        return validationErrorResult(
          `仍有自建数据出现在页面上，清理未通过：${present
            .map((check) => `${check.marker} @ ${check.view}`)
            .join("；")}。请继续删除/Purge 并重新检查。`,
          { error: "cleanup_residue_present", present },
        );
      }
      const fresh = input.checks ?? checks;
      const covered = new Map<string, string[]>();
      for (const check of fresh) {
        const key = check.marker.trim().toLowerCase();
        if (!covered.has(key)) covered.set(key, []);
        covered.get(key)!.push(check.view);
      }
      const missing = [...markerSet.entries()].filter(
        ([key]) => !(covered.get(key)?.length),
      );
      if (missing.length > 0) {
        return validationErrorResult(
          `清理验证不完整：以下标记没有 present:false 检查记录：${missing
            .map(([, original]) => original)
            .join(", ")}。请在每个相关列表/生命周期视图复查后重新调用 record_cleanup(action:'verify')。`,
          { error: "cleanup_checks_incomplete", missing: missing.map(([, original]) => original) },
        );
      }
      state.cleanup.status = "verified";
      state.cleanup.checks = fresh;
      state.cleanup.views = input.views ?? [...new Set(fresh.map((check) => check.view))];
      state.cleanup.verifiedMarkers = [...markerSet.keys()];
      if (input.notes?.trim()) state.cleanup.notes = input.notes.trim();
      else delete state.cleanup.notes;
      state.cleanup.checkedAt = new Date().toISOString();
      const path = await saveTestDesignState(sessionId, state);
      const status = computeTestDesignStatus(state, owned, getBrowserNavRoutes(sessionId));
      return okJson({
        path,
        cleanup: status.cleanup,
        milestones: status.milestones,
        nextActions: status.nextActions.slice(0, 8),
      });
    },
  };
}

const statusParams = Type.Object({
  includeBehaviors: Type.Optional(
    Type.Boolean({
      description: "Include the behavior ledger rows (default true).",
    }),
  ),
});

export function createGetTestDesignStatusTool(sessionId: string): ToolDefinition<typeof statusParams> {
  return {
    name: "get_test_design_status",
    label: "Get test design status",
    description:
      "Single source of truth for the test-design workflow: computed milestones, inventory entities, behavior evidence ledger, required-but-missing behavior gaps with suggested probes, cleanup gate status (including browser-observed owned markers/URLs), case traceability (uncovered verified behaviors / invalid behaviorRefs) and nextActions. Call often instead of keeping track manually.",
    parameters: statusParams,
    async execute(_toolCallId, params) {
      const state = await loadOrCreateState(sessionId);
      const status = computeTestDesignStatus(state, browserOwnedData(sessionId), getBrowserNavRoutes(sessionId));
      const compact = compactTestDesignStatus(status);
      if (params.includeBehaviors === false) {
        return okJson({ ...compact, behaviors: undefined });
      }
      return okJson(compact);
    },
  };
}

const KNOWLEDGE_KINDS: TestDesignKnowledgeKind[] = [
  "unknown",
  "hypothesis",
  "contradiction",
];
const KNOWLEDGE_STATUSES: TestDesignKnowledgeStatus[] = [
  "open",
  "confirmed",
  "refuted",
  "resolved",
  "blocked",
];

const understandingParams = Type.Object({
  summary: Type.Optional(
    Type.String({
      maxLength: 1200,
      description:
        "Concise understanding summary: modules, business rules, roles, key flows, and what still needs care before drafting.",
    }),
  ),
  knowledge: Type.Optional(
    Type.Array(
      Type.Object({
        id: Type.Optional(Type.String({ minLength: 1, maxLength: 20 })),
        kind: Type.Union(KNOWLEDGE_KINDS.map((kind) => Type.Literal(kind))),
        statement: Type.String({ minLength: 1, maxLength: 400 }),
        status: Type.Optional(
          Type.Union(KNOWLEDGE_STATUSES.map((status) => Type.Literal(status))),
        ),
        blocking: Type.Optional(Type.Boolean()),
        entity: Type.Optional(Type.String({ maxLength: 120 })),
        confidence: Type.Optional(
          Type.Union(CONFIDENCES.map((value) => Type.Literal(value))),
        ),
        source: Type.Optional(sourceSchema),
        evidenceRefs: Type.Optional(
          Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 }),
        ),
        resolution: Type.Optional(Type.String({ maxLength: 400 })),
      }),
      { maxItems: 12 },
    ),
  ),
  draftStrategy: Type.Optional(
    Type.Object({
      mode: Type.Union([Type.Literal("single"), Type.Literal("parallel")]),
      reason: Type.Optional(Type.String({ maxLength: 400 })),
      slices: Type.Array(
        Type.Object({
          id: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
          entities: Type.Array(Type.String({ minLength: 1, maxLength: 120 }), {
            minItems: 1,
            maxItems: 12,
          }),
          focus: Type.Optional(Type.String({ maxLength: 200 })),
          families: Type.Optional(
            Type.Array(Type.String({ maxLength: 60 }), { maxItems: 20 }),
          ),
          assignee: Type.Optional(
            Type.Union([Type.Literal("self"), Type.Literal("subagent")]),
          ),
        }),
        { maxItems: 12 },
      ),
    }),
  ),
});

const MAX_KNOWLEDGE_ITEMS = 60;

export function createRecordUnderstandingTool(
  sessionId: string,
): ToolDefinition<typeof understandingParams> {
  return {
    name: "record_understanding",
    label: "Record understanding & knowledge",
    description:
      "Milestone 5 (understanding gate): record the comprehension summary, open unknowns / hypotheses / contradictions (knowledge, K1...), and the drafting strategy (draftStrategy.mode single|parallel with slices covering every core entity). Open blocking unknowns and open contradictions block create_test_cases until resolved/refuted/blocked. Returns understanding gate status and nextActions.",
    parameters: understandingParams,
    async execute(_toolCallId, params) {
      const state = await loadOrCreateState(sessionId);
      const incoming =
        (params as { knowledge?: Array<Record<string, unknown>> }).knowledge ?? [];
      if (incoming.length > 12) {
        return validationErrorResult("单次 record_understanding 最多 12 条 knowledge。", {
          error: "too_many_knowledge",
        });
      }
      const nextNumber =
        state.knowledge.reduce((max, item) => {
          const num = Number(String(item.id).replace(/^K/i, ""));
          return Number.isFinite(num) ? Math.max(max, num) : max;
        }, 0) + 1;
      let assigned = nextNumber;
      const saved: Array<{ id: string; kind: string; status: string }> = [];
      for (const [index, raw] of incoming.entries()) {
        const statement = String(raw.statement ?? "").trim();
        if (!statement) {
          return validationErrorResult(`knowledge[${index}].statement 必填。`);
        }
        const kind = String(raw.kind ?? "").trim() as TestDesignKnowledgeKind;
        if (!(KNOWLEDGE_KINDS as string[]).includes(kind)) {
          return validationErrorResult(
            `knowledge[${index}].kind 必须是 ${KNOWLEDGE_KINDS.join("|")}。`,
          );
        }
        const status = String(raw.status ?? "open").trim() as TestDesignKnowledgeStatus;
        if (!(KNOWLEDGE_STATUSES as string[]).includes(status)) {
          return validationErrorResult(
            `knowledge[${index}].status 必须是 ${KNOWLEDGE_STATUSES.join("|")}。`,
          );
        }
        if (status === "blocked" && !String(raw.resolution ?? "").trim()) {
          return validationErrorResult(
            `knowledge[${index}] 标记 blocked 时请在 resolution 中写明阻塞原因。`,
          );
        }
        const requestedId = typeof raw.id === "string" ? raw.id.trim() : "";
        const existing = requestedId
          ? state.knowledge.find((item) => item.id === requestedId)
          : state.knowledge.find(
              (item) => item.kind === kind && item.statement.trim() === statement,
            );
        const id = existing?.id ?? (requestedId || `K${assigned++}`);
        const record: TestDesignKnowledgeItem = {
          id,
          kind,
          statement,
          status,
          ...(typeof raw.blocking === "boolean"
            ? { blocking: raw.blocking }
            : { blocking: kind === "contradiction" }),
          ...(typeof raw.entity === "string" && raw.entity.trim()
            ? { entity: raw.entity.trim() }
            : {}),
          ...(typeof raw.confidence === "string" &&
          (CONFIDENCES as string[]).includes(raw.confidence)
            ? { confidence: raw.confidence as TestDesignConfidence }
            : {}),
          ...(raw.source && typeof raw.source === "object"
            ? { source: raw.source as TestDesignSource }
            : {}),
          ...(Array.isArray(raw.evidenceRefs)
            ? { evidenceRefs: raw.evidenceRefs.map(String).filter(Boolean) }
            : {}),
          ...(typeof raw.resolution === "string" && raw.resolution.trim()
            ? { resolution: raw.resolution.trim() }
            : {}),
          updatedAt: new Date().toISOString(),
        };
        if (existing) {
          Object.assign(existing, record);
        } else {
          state.knowledge.push(record);
        }
        saved.push({ id, kind, status });
      }
      if (typeof (params as { summary?: unknown }).summary === "string") {
        const summary = String((params as { summary: string }).summary).trim();
        if (summary) {
          state.understanding.summary = summary.slice(0, 1200);
        }
      }
      const rawStrategy = (params as { draftStrategy?: Record<string, unknown> })
        .draftStrategy;
      if (rawStrategy) {
        const slicesRaw = Array.isArray(rawStrategy.slices)
          ? (rawStrategy.slices as Array<Record<string, unknown>>)
          : [];
        const mode = rawStrategy.mode === "parallel" ? "parallel" : "single";
        const slices = slicesRaw.map((slice, index) => ({
          id:
            typeof slice.id === "string" && slice.id.trim()
              ? slice.id.trim()
              : `S${index + 1}`,
          entities: Array.isArray(slice.entities)
            ? slice.entities.map(String).map((value) => value.trim()).filter(Boolean)
            : [],
          ...(typeof slice.focus === "string" && slice.focus.trim()
            ? { focus: slice.focus.trim() }
            : {}),
          ...(Array.isArray(slice.families)
            ? { families: slice.families.map(String).filter(Boolean) }
            : {}),
          assignee:
            slice.assignee === "subagent" || slice.assignee === "self"
              ? slice.assignee
              : mode === "parallel"
                ? ("subagent" as const)
                : ("self" as const),
        }));
        const strategy: TestDesignDraftStrategy = {
          mode,
          slices,
          ...(typeof rawStrategy.reason === "string" && rawStrategy.reason.trim()
            ? { reason: rawStrategy.reason.trim() }
            : {}),
        };
        state.understanding.draftStrategy = strategy;
      }
      state.understanding.updatedAt = new Date().toISOString();
      // Bound the knowledge ledger: keep open items and the most recent
      // closed items when over the cap.
      if (state.knowledge.length > MAX_KNOWLEDGE_ITEMS) {
        const open = state.knowledge.filter((item) => item.status === "open");
        const closed = state.knowledge
          .filter((item) => item.status !== "open")
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        state.knowledge = [
          ...open,
          ...closed,
        ].slice(0, MAX_KNOWLEDGE_ITEMS);
      }
      const path = await saveTestDesignState(sessionId, state);
      const status = computeTestDesignStatus(
        state,
        browserOwnedData(sessionId),
        getBrowserNavRoutes(sessionId),
      );
      return okJson({
        path,
        saved,
        understanding: status.understanding,
        knowledge: state.knowledge
          .filter((item) => item.status === "open")
          .slice(0, 12)
          .map((item) => ({
            id: item.id,
            kind: item.kind,
            statement: item.statement.slice(0, 200),
            blocking: item.blocking === true,
            ...(item.entity ? { entity: item.entity } : {}),
          })),
        milestones: status.milestones,
        nextActions: status.nextActions.slice(0, 10),
      });
    },
  };
}

const slicePlanParams = Type.Object({
  mode: Type.Union([Type.Literal("single"), Type.Literal("parallel")]),
  reason: Type.Optional(Type.String({ maxLength: 400 })),
  slices: Type.Array(
    Type.Object({
      id: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
      entities: Type.Array(Type.String({ minLength: 1, maxLength: 120 }), {
        minItems: 1,
        maxItems: 8,
      }),
      rationale: Type.Optional(Type.String({ maxLength: 300 })),
      dependsOn: Type.Optional(
        Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 8 }),
      ),
      assignee: Type.Optional(
        Type.Union([Type.Literal("self"), Type.Literal("subagent")]),
      ),
    }),
    { minItems: 1, maxItems: 8 },
  ),
});

/**
 * Records the merged result of the claim protocol: read-only subagents each
 * claimed a set of core entities, and the main agent merged those claims here.
 * The plan is validated deterministically — every core entity must be claimed
 * exactly once and only inventory-known entities may appear — so a split that
 * skips modules or probes one module twice is rejected instead of silently
 * wasting the exploration budget.
 */
export function createRecordSlicePlanTool(
  sessionId: string,
): ToolDefinition<typeof slicePlanParams> {
  return {
    name: "record_slice_plan",
    label: "Record exploration slice plan",
    description:
      "Record the merged exploration split after read-only subagents claim core entities. Every core entity must be claimed by exactly one slice and slice entities must exist in record_inventory. Returns uncovered/duplicated/unknown entities and cross-slice dependencies to fix before dispatching probing subagents.",
    parameters: slicePlanParams,
    async execute(_toolCallId, params) {
      const state = await loadOrCreateState(sessionId);
      const core = sliceableCoreEntities(state);
      if (core.length === 0) {
        return validationErrorResult(
          "尚未记录 core 实体，无法切分探索任务。请先调用 record_inventory。",
          { error: "inventory_missing" },
        );
      }
      const raw = params as {
        mode?: unknown;
        reason?: unknown;
        slices?: Array<Record<string, unknown>>;
      };
      const mode = raw.mode === "single" ? "single" : "parallel";
      const incoming = Array.isArray(raw.slices) ? raw.slices : [];
      if (incoming.length === 0) {
        return validationErrorResult("slices 至少需要 1 个切片。");
      }
      const knownNames = new Set(
        state.entities.map((entity) => entity.name.trim().toLowerCase()),
      );
      const slices: TestDesignExplorationPlan["slices"] = [];
      let nextIndex = 1;
      for (const [index, slice] of incoming.entries()) {
        const entities = (Array.isArray(slice.entities) ? slice.entities : [])
          .map((value) => String(value).trim())
          .filter(Boolean);
        if (entities.length === 0) {
          return validationErrorResult(`slices[${index}].entities 不能为空。`);
        }
        for (const entity of entities) {
          if (!knownNames.has(entity.toLowerCase())) {
            return validationErrorResult(
              `slices[${index}] 引用了清单外的实体「${entity}」。可用实体：${state.entities
                .map((candidate) => candidate.name.trim())
                .filter(Boolean)
                .slice(0, 20)
                .join("、")}。`,
              { error: "unknown_entity", entity },
            );
          }
        }
        const requestedId =
          typeof slice.id === "string" && slice.id.trim() ? slice.id.trim() : "";
        slices.push({
          id: requestedId || `E${nextIndex++}`,
          entities,
          ...(typeof slice.rationale === "string" && slice.rationale.trim()
            ? { rationale: slice.rationale.trim() }
            : {}),
          ...(Array.isArray(slice.dependsOn)
            ? {
                dependsOn: slice.dependsOn
                  .map((value) => String(value).trim())
                  .filter(Boolean),
              }
            : {}),
          assignee:
            slice.assignee === "self" || slice.assignee === "subagent"
              ? slice.assignee
              : mode === "parallel"
                ? ("subagent" as const)
                : ("self" as const),
        });
      }
      const plan: TestDesignExplorationPlan = {
        mode,
        slices,
        ...(typeof raw.reason === "string" && raw.reason.trim()
          ? { reason: raw.reason.trim() }
          : {}),
        updatedAt: new Date().toISOString(),
      };
      const evaluation = evaluateExplorationPlan({
        ...state,
        explorationPlan: plan,
      });
      const problems: string[] = [];
      if (evaluation.uncovered.length > 0) {
        problems.push(
          `以下 core 实体没有被任何切片认领：${evaluation.uncovered.join("、")}（每个 core 实体必须恰好被一个切片认领，否则会漏测）。`,
        );
      }
      if (evaluation.duplicated.length > 0) {
        problems.push(
          `以下实体被多个切片重复认领：${evaluation.duplicated.join("、")}（重复探测会浪费预算，请只保留一个切片）。`,
        );
      }
      if (problems.length > 0) {
        return validationErrorResult(problems.join(" "), {
          error: "invalid_slice_plan",
          uncovered: evaluation.uncovered,
          duplicated: evaluation.duplicated,
          coreEntities: core.map((entity) => entity.name.trim()),
        });
      }
      state.explorationPlan = plan;
      const path = await saveTestDesignState(sessionId, state);
      const status = computeTestDesignStatus(
        state,
        browserOwnedData(sessionId),
        getBrowserNavRoutes(sessionId),
      );
      return okJson({
        path,
        plan,
        coreEntities: core.map((entity) => entity.name.trim()),
        crossSliceDependencies: evaluation.crossSliceDependencies,
        nextActions: [
          ...(evaluation.crossSliceDependencies.length > 0
            ? [
                `切片间存在跨片依赖（${evaluation.crossSliceDependencies
                  .slice(0, 6)
                  .join("；")}）：先探测被依赖的切片，或把关联实体并入同一切片，避免漏掉跨实体行为。`,
              ]
            : []),
          mode === "parallel"
            ? `按计划派生探测子 Agent：每个子 Agent 只负责自己认领的实体（${slices
                .map((slice) => `${slice.id}:${slice.entities.join("/")}`)
                .join("；")}），只读勘察用原生子 Agent 工具，写探测与 record_behaviors 仍由你在主线程完成。`
            : "按单切片顺序探测，并用 record_behaviors 记录已验证行为。",
          ...status.nextActions.slice(0, 6),
        ],
      });
    },
  };
}

/**
 * Deterministic gate consulted by the worker before test-design tools run.
 * The gate reads the state synchronously because runtime tool gates are sync.
 */
export function gateTestDesignToolCall(
  sessionId: string,
  toolName: string,
  _input: unknown,
): { block: true; reason: string; terminate?: boolean } | undefined {
  if (toolName !== "create_test_cases" && toolName !== "update_test_cases") {
    return undefined;
  }
  const state = loadTestDesignStateSync(sessionId);
  if (!state) {
    if (toolName === "update_test_cases") {
      // Legacy sessions / heal flows without a test-design state keep working.
      return undefined;
    }
    return {
      block: true,
      reason:
        "test_design_state_missing：提交用例前必须先按 web-app-exploration / behavior-probing 流程建立探索状态。请先调用 record_inventory（页面/实体/能力）、record_behaviors（已验证行为与证据）、record_cleanup（清理验证），再用 get_test_design_status 确认里程碑后提交 create_test_cases。",
    };
  }
  const status = computeTestDesignStatus(state, browserOwnedData(sessionId), getBrowserNavRoutes(sessionId));
  if (state.entities.length === 0 && state.pages.length === 0) {
    return {
      block: true,
      reason:
        "inventory_missing：请先勘察入口与主要导航，并用 record_inventory 记录 pages、core/secondary 实体、actions 与 capabilities；get_test_design_status 会返回需探测的行为缺口。",
    };
  }
  if (status.inventory.unmappedNavRoutes.length > 0) {
    const routes = status.inventory.unmappedNavRoutes
      .slice(0, 10)
      .map((item) => `${item.route}${item.title ? `（${item.title}）` : ""}`)
      .join("、");
    return {
      block: true,
      reason: `inventory_navigation_incomplete：发现主导航页面尚未纳入测试设计清单：${routes}${status.inventory.unmappedNavRoutes.length > 10 ? " 等" : ""}。请先用 record_inventory 为每个可访问主导航模块补充实体（core/secondary、listRoute、actions/capabilities）或写明 skipReason，全量测试不得遗漏可访问模块。`,
    };
  }
  if (status.cleanup.status === "pending") {
    const markers = status.cleanup.pendingMarkers.slice(0, 8);
    return {
      block: true,
      reason: `cleanup_gate_pending：开始写用例前必须先清理本次探索创建的全部数据并验证消失（Active 与 Deleted/Archived 视图；软删需 Purge）。${
        markers.length ? `待验证标记：${markers.join(", ")}。` : ""
      }请清理后调用 record_cleanup(action:"verify", checks:[{marker,view,present:false,...}])；如确实无入口，使用 action:"blocked" 并写明原因。get_test_design_status 可查看完整清理状态。`,
    };
  }
  const mustCoverGaps = toolName === "create_test_cases" || state.cases.length === 0;
  if (mustCoverGaps && status.gaps.length > 0) {
    const lines = status.gaps
      .slice(0, 10)
      .map((gap) => `- ${gap.entity}/${gap.kind}: ${gap.suggestedProbe}`)
      .join("\n");
    return {
      block: true,
      reason: `behavior_gaps_open：还有 ${status.gaps.length} 个必需行为缺口未验证。请用 browser 探测（安全写入自建数据并清理），再用 record_behaviors 记录 verified 或 blocked（写明阻塞原因）：\n${lines}${status.gaps.length > 10 ? `\n… 另有 ${status.gaps.length - 10} 个，见 get_test_design_status` : ""}`,
    };
  }
  if (mustCoverGaps && status.understanding.status !== "passed") {
    return {
      block: true,
      reason: `understanding_gate_${status.understanding.status}：起草前理解尚未充分：${status.understanding.blockers.join("；")}。请先调用 record_understanding 写入 summary、记录并解决阻塞的未知项/矛盾（knowledge），并给出覆盖全部 core 实体的 draftStrategy（mode single/parallel 与 slices）；再用 get_test_design_status 确认。`,
    };
  }
  return undefined;
}

/**
 * Helper for the worker: when inventory contains several core entities, steer
 * the agent to fan out read-only exploration to native subagents (business
 * question / module split, never information-source split).
 */
export function testDesignParallelExplorationHint(sessionId: string):
  | { coreEntities: number; names: string[] }
  | undefined {
  const state = loadTestDesignStateSync(sessionId);
  if (!state) return undefined;
  const core = state.entities.filter(
    (entity) => entity.priority === "core" && !entity.skipReason?.trim(),
  );
  if (core.length < 3) return undefined;
  return {
    coreEntities: core.length,
    names: core.slice(0, 8).map((entity) => entity.name),
  };
}

/**
 * Helper for the worker: has the deterministic understanding gate passed while
 * no case proposal exists yet? Used to steer the agent into the drafting phase.
 */
export function testDesignDraftingHint(sessionId: string):
  | { gatePassed: true; mode: "single" | "parallel"; slices: number }
  | undefined {
  const state = loadTestDesignStateSync(sessionId);
  if (!state || state.cases.length > 0) return undefined;
  const status = computeTestDesignStatus(
    state,
    browserOwnedData(sessionId),
    getBrowserNavRoutes(sessionId),
  );
  if (status.understanding.status !== "passed") return undefined;
  return {
    gatePassed: true,
    mode: status.understanding.draftStrategy?.mode ?? "single",
    slices: status.understanding.draftStrategy?.slices.length ?? 0,
  };
}

export interface SubmittedCaseTraceInput {
  caseKey: string;
  title: string;
  category?: string;
  priority?: string;
  role?: string | null;
  description?: string | null;
  behaviorRefs?: string[];
  mutates?: string[];
  steps?: Array<{ type: string; description: string }>;
}

export async function recordSubmittedCases(
  sessionId: string,
  cases: SubmittedCaseTraceInput[],
): Promise<void> {
  const state = await loadTestDesignState(sessionId);
  if (!state) return;
  for (const item of cases) {
    if (!item?.caseKey) continue;
    const existing = state.cases.find((entry) => entry.caseKey === item.caseKey);
    const next = {
      caseKey: item.caseKey,
      title: item.title,
      ...(item.category ? { category: item.category } : {}),
      ...(item.priority ? { priority: item.priority } : {}),
      ...(item.role !== undefined
        ? { role: item.role }
        : existing?.role !== undefined
          ? { role: existing.role }
          : {}),
      behaviorRefs: item.behaviorRefs ?? existing?.behaviorRefs ?? [],
      ...(item.mutates ? { mutates: item.mutates } : {}),
      updatedAt: new Date().toISOString(),
    };
    if (existing) Object.assign(existing, next);
    else state.cases.push(next);
  }
  await saveTestDesignState(sessionId, state);
}

/** Write competitor-style per-case Markdown artifacts into the workspace. */
export async function writeTestCaseArtifacts(
  sessionId: string,
  cases: SubmittedCaseTraceInput[],
): Promise<string[]> {
  if (!cases.length) return [];
  const workspace = await ensureSessionWorkspace(sessionId);
  const dir = join(workspace, TEST_DESIGN_DIR, "test-cases");
  await mkdir(dir, { recursive: true });
  const written: string[] = [];
  for (const item of cases) {
    const safeKey = item.caseKey.replace(/[^A-Za-z0-9._-]/g, "_");
    if (!safeKey) continue;
    const frontmatter = [
      "---",
      `caseKey: ${JSON.stringify(item.caseKey)}`,
      `category: ${JSON.stringify(item.category ?? "")}`,
      `priority: ${JSON.stringify(item.priority ?? "Medium")}`,
      ...(item.role ? [`role: ${JSON.stringify(item.role)}`] : []),
      `behaviorRefs: [${(item.behaviorRefs ?? []).map((ref) => JSON.stringify(ref)).join(", ")}]`,
      `mutates: [${(item.mutates ?? []).map((ref) => JSON.stringify(ref)).join(", ")}]`,
      "---",
    ].join("\n");
    const steps = (item.steps ?? [])
      .map((step, index) => `${index + 1}. [${step.type}] ${step.description}`)
      .join("\n");
    const body = [
      frontmatter,
      "",
      `# ${item.title}`,
      "",
      item.description?.trim() || "",
      "",
      "## Steps",
      "",
      steps,
      "",
    ].join("\n");
    const relative = sessionWorkRelative(
      sessionId,
      `${TEST_DESIGN_DIR}/test-cases/${safeKey}.md`,
    );
    await writeFile(join(dir, `${safeKey}.md`), body, "utf8");
    written.push(relative);
    await appendAgentEvent(sessionId, "test_case_file", {
      caseKey: item.caseKey,
      path: relative,
      chars: body.length,
    });
  }
  return written;
}

const PASS_CRITERION_CHECK = /^\s*(?:\*\*)?\s*通过标准[（(]What counts as a pass[）)]\s*[:：]/;
const WRITE_KINDS = new Set([
  "create",
  "update",
  "delete",
  "state_transition",
  "conversion",
  "reversal",
]);
const CLEANUP_TEXT_PATTERN =
  /清理|清除|删除|归档|恢复|移除|不再出现|无记录|No records found|Successfully (deleted|purged|archived)|Purge|Cleanup/i;

function normalizeSimilarityText(text: string | undefined): string {
  return (text ?? "")
    .toLowerCase()
    .replace(/rt-\$?\{?timestamp\}?-[a-z0-9-]*/gi, " ")
    .replace(/\$\{timestamp\}/gi, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function similarityBigrams(text: string): Set<string> {
  const normalized = text.replace(/\s+/g, "");
  const out = new Set<string>();
  if (!normalized) return out;
  if (normalized.length === 1) out.add(normalized);
  for (let index = 0; index < normalized.length - 1; index += 1) {
    out.add(normalized.slice(index, index + 2));
  }
  return out;
}

function textSimilarity(left: string | undefined, right: string | undefined): number {
  const a = normalizeSimilarityText(left);
  const b = normalizeSimilarityText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const setA = similarityBigrams(a);
  const setB = similarityBigrams(b);
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const gram of setA) if (setB.has(gram)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

function caseFlowText(item: CaseContractInput): string {
  return [
    item.description ?? "",
    ...(item.steps ?? []).map((step) => `${step.type}:${step.description}`),
  ].join("\n");
}

function nearDuplicateReason(
  incoming: CaseContractInput,
  other: {
    key?: string;
    title?: string;
    description?: string;
    steps?: Array<{ type: string; description: string }>;
    behaviorRefs?: string[];
  },
): string | null {
  const titleSim = textSimilarity(incoming.title, other.title);
  if (titleSim >= 0.96) return `标题几乎相同（相似度 ${titleSim.toFixed(2)}）`;
  const flowSim = textSimilarity(caseFlowText(incoming), caseFlowText(other as CaseContractInput));
  const descSim = textSimilarity(incoming.description, other.description);
  if (titleSim >= 0.92 && flowSim >= 0.75) {
    return `标题与步骤高度相似（标题 ${titleSim.toFixed(2)} / 流程 ${flowSim.toFixed(2)}）`;
  }
  if (flowSim >= 0.95 && descSim >= 0.9) {
    return `步骤与通过标准几乎重复（流程 ${flowSim.toFixed(2)} / 描述 ${descSim.toFixed(2)}）`;
  }
  return null;
}

export interface CaseContractInput {
  key?: string;
  caseKey?: string;
  title?: string;
  description?: string;
  behaviorRefs?: string[];
  mutates?: string[];
  steps?: Array<{ type: string; description: string }>;
}

/**
 * TestDesign contract validation that spans state + case content:
 * traceability (behaviorRefs exist and are present for new cases), pass
 * criterion prefix, unique-prefix data, and cleanup assertions for writes.
 */
export async function validateCaseContract(input: {
  sessionId: string;
  agentKey: string;
  mode: "create" | "update";
  cases: CaseContractInput[];
}): Promise<string | null> {
  const strict = input.agentKey === "orchestrator";
  if (!strict) return null;
  const state = await loadTestDesignState(input.sessionId);
  const behaviorById = new Map(
    (state?.behaviors ?? []).map((behavior) => [behavior.id, behavior]),
  );
  const verifiedIds = (state?.behaviors ?? [])
    .filter((behavior) => behavior.status === "verified")
    .map((behavior) => behavior.id);
  const acceptedIncoming: CaseContractInput[] = [];
  for (const [index, item] of input.cases.entries()) {
    const label = item.key || item.caseKey || `cases[${index}]`;
    const selfKey = (item.caseKey ?? item.key ?? "").trim();
    for (const other of state?.cases ?? []) {
      if (input.mode === "update" && other.caseKey === selfKey) continue;
      const reason = nearDuplicateReason(item, {
        key: other.caseKey,
        title: other.title,
        behaviorRefs: other.behaviorRefs,
      });
      if (reason) {
        return `${label}: 与现有用例 ${other.caseKey}「${other.title}」近似重复（${reason}）；请合并为一条完整 E2E 场景、改为不同前置/角色/数据变体/预期结果的独立场景，或用 update_test_cases 更新该用例，禁止用近似重复凑数量。`;
      }
    }
    for (const other of acceptedIncoming) {
      const otherKey = (other.caseKey ?? other.key ?? "").trim();
      if (input.mode === "update" && otherKey === selfKey) continue;
      const reason = nearDuplicateReason(item, other);
      if (reason) {
        return `${label}: 与同批用例 ${otherKey || "?"}「${other.title ?? ""}」近似重复（${reason}）；请合并或改写为独立业务场景，禁止用近似重复凑数量。`;
      }
    }
    acceptedIncoming.push(item);
    if (item.description !== undefined && !PASS_CRITERION_CHECK.test(item.description)) {
      return `${label}: description 必须以「通过标准（What counts as a pass）：」开头并写整条用例的最终可观察判定条件。`;
    }
    const goalBaseUrl = state?.goal.baseUrl?.trim() ?? "";
    let goalOrigin = "";
    try {
      goalOrigin = goalBaseUrl ? new URL(goalBaseUrl).origin : "";
    } catch {
      goalOrigin = "";
    }
    if (goalOrigin) {
      const allCaseText = [
        item.title ?? "",
        item.description ?? "",
        ...(item.steps ?? []).map((step) => step.description),
      ].join("\n");
      if (allCaseText.includes(goalOrigin)) {
        return `${label}: 用例中不得硬编码环境绝对地址 ${goalOrigin}；请使用 \${BASE_URL} 占位符拼接页面路由。`;
      }
    }
    const existingTrace =
      input.mode === "update"
        ? state?.cases.find(
            (entry) =>
              entry.caseKey === (item.caseKey ?? item.key ?? "").trim(),
          )
        : undefined;
    const refs = item.behaviorRefs ?? existingTrace?.behaviorRefs ?? [];
    if (state && state.behaviors.length > 0) {
      if (refs.length === 0 && input.mode === "create") {
        return `${label}: 缺少 behaviorRefs。请引用本会话已验证的行为编号（例如 ${verifiedIds.slice(0, 8).join(", ") || "B1"}），让每条用例可追溯到 record_behaviors 的证据，并确保所有 verified 行为都被用例覆盖。`;
      }
      const invalid = refs.filter((ref) => !behaviorById.has(ref));
      if (invalid.length > 0) {
        return `${label}: behaviorRefs 引用了不存在的编号 ${invalid.join(", ")}；可用编号：${[...behaviorById.keys()].slice(0, 30).join(", ")}。请先用 get_test_design_status 查看行为台账。`;
      }
      const unverified = refs.filter(
        (ref) => behaviorById.get(ref)?.status !== "verified",
      );
      if (unverified.length > 0) {
        return `${label}: behaviorRefs 只能引用 verified 行为，当前引用了未验证编号 ${unverified
          .map((ref) => `${ref}(${behaviorById.get(ref)?.status ?? "unknown"})`)
          .join(", ")}；请改为已验证行为编号，或先在 record_behaviors 补齐并验证证据。`;
      }
    }
    const refKinds = refs
      .map((ref) => behaviorById.get(ref)?.kind)
      .filter((kind): kind is TestDesignBehaviorKind => Boolean(kind));
    const isWrite =
      (item.mutates?.length ?? 0) > 0 ||
      refKinds.some((kind) => WRITE_KINDS.has(kind));
    if (isWrite && item.steps && item.steps.length > 0) {
      const allText = `${item.description ?? ""}\n${item.steps
        .map((step) => step.description)
        .join("\n")}`;
      if (!/TIMESTAMP/i.test(allText)) {
        return `${label}: 写入类用例必须使用唯一前缀占位符（例如 RT-\${TIMESTAMP}-）创建可识别测试数据，避免污染既有数据。`;
      }
      const cleanupAssertion = item.steps.some(
        (step) =>
          step.type === "assertion" && CLEANUP_TEXT_PATTERN.test(step.description),
      );
      const cleanupAction = item.steps.some(
        (step) =>
          step.type === "action" && CLEANUP_TEXT_PATTERN.test(step.description),
      );
      if (!cleanupAssertion || !cleanupAction) {
        return `${label}: 写入类用例必须包含显式清理 action（删除/Purge/归档等；软删需进一步 Purge）与清理后的 assertion（Active 及 Deleted/Archived 视图均不再出现/恢复原状）。`;
      }
    }
  }
  return null;
}
