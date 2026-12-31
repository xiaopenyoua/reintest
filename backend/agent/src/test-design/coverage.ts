import {
  TEST_DESIGN_BEHAVIOR_KINDS,
  type TestDesignBehavior,
  type TestDesignBehaviorKind,
  type TestDesignCapability,
  type TestDesignEntity,
  type TestDesignGap,
  type TestDesignMilestone,
  type TestDesignRequirementStatus,
  type TestDesignState,
  type TestDesignStatus,
} from "./types.js";

import { sessionWorkRelative } from "../storage-paths.js";

const CAPABILITY_TO_KIND: Record<TestDesignCapability, TestDesignBehaviorKind> = {
  create: "create",
  list: "read",
  update: "update",
  delete: "delete",
  calculation: "calculation",
  state_transition: "state_transition",
  cross_entity: "cross_entity",
  picker: "picker_prefill",
  conversion: "conversion",
  reversal: "reversal",
  validation: "validation",
  negative: "negative",
  search_filter: "search_filter",
  persistence: "persistence",
  unsaved_guard: "unsaved_guard",
  report: "report",
  auth_session: "auth_session",
};

const ACCEPTED_KINDS: Record<TestDesignBehaviorKind, TestDesignBehaviorKind[]> = {
  create: ["create"],
  read: ["read"],
  search_filter: ["search_filter"],
  update: ["update"],
  delete: ["delete"],
  state_transition: ["state_transition"],
  calculation: ["calculation"],
  validation: ["validation", "negative"],
  negative: ["negative", "validation"],
  persistence: ["persistence"],
  cross_entity: ["cross_entity"],
  picker_prefill: ["picker_prefill", "cross_entity"],
  conversion: ["conversion", "cross_entity"],
  reversal: ["reversal", "cross_entity"],
  unsaved_guard: ["unsaved_guard"],
  report: ["report"],
  auth_session: ["auth_session"],
  cleanup: ["cleanup"],
};

const PROBE_HINTS: Record<TestDesignBehaviorKind, string> = {
  create:
    "用唯一前缀（如 RT-${TIMESTAMP}-）创建一条记录并保存，记录精确 toast、跳转、编号与回显字段。",
  read: "打开列表/详情，记录表头、数据行/计数、空态与关键字段格式。",
  search_filter: "输入关键字执行 Filter/Search，记录结果计数与无结果空态，并清理自建记录。",
  update: "编辑自建记录的字段并保存，验证精确 toast 与重新加载后的回显。",
  delete: "对自建记录执行 Delete/Archive/Remove，记录提示文案、状态/视图变化。",
  state_transition:
    "对自建记录执行页面上的状态动作（如 Mark Sent/Approve/Convert/Archive→Restore），记录精确前后状态与 toast。",
  calculation:
    "用具体数值验证计算（数量×单价、多行项目、固定与百分比折扣、税、合计/余额），并验证保存/刷新后稳定。",
  validation:
    "提交空或非法输入（不留下垃圾记录），记录精确校验文案与阻止保存行为。",
  negative: "验证非法/越权/重复等负向场景的精确阻止结果与提示。",
  persistence: "保存记录后刷新页面或重新进入详情，验证值/状态持久保留。",
  cross_entity:
    "验证跨实体联动：父详情/关联列表/余额/状态/汇总与操作结果一致。",
  picker_prefill:
    "在行项目或关联选择器中点选本次自建的前置实体（不要只打字新建），验证自动带出名称/单价/描述/数量与合计重算。",
  conversion:
    "对自建记录执行 Convert/Clone/Duplicate 等动作，验证目标实体生成、预填字段、状态变化与清理链。",
  reversal:
    "删除/撤销改变父实体余额或状态的子记录（如付款/退款/扣减），验证父实体余额/状态恢复。",
  unsaved_guard:
    "在创建/编辑表单填入未保存值后尝试离开页面，记录是否出现未保存离开提醒（确认后安全离开）。",
  report: "用本次自建记录核对报表/Dashboard/汇总页显示的精确数值或行项。",
  auth_session:
    "验证入口跳转/自动登录、登录、退出、未登录访问受保护页等会话行为（凭据只走安全卡片）。",
  cleanup:
    "彻底清理本次自建数据（依赖反序；软删需 Purge），并复查 Active 与 Deleted/Archived 视图均无残留。",
};

function inferKindsFromActions(actions: string[] | undefined): TestDesignBehaviorKind[] {
  const result = new Set<TestDesignBehaviorKind>();
  for (const raw of actions ?? []) {
    const action = raw.trim().toLowerCase();
    if (!action || /\b(switch|toggle|checkbox)\b|开关/.test(action)) continue;
    if (/\b(edit|update)\b|编辑|修改/.test(action)) result.add("update");
    if (/\b(delete|purge|archive|remove|destroy|trash|void)\b|删除|归档|作废/.test(action)) {
      result.add("delete");
    }
    if (/\b(convert|clone|duplicate|merge|copy)\b|转换|克隆|复制|合并/.test(action)) {
      result.add("conversion");
    }
    if (
      /\b(approve|mark|sent|send|paid|pay|cancel|refund|restore|publish|schedule|activate|deactivate)\b|审批|标记|发送|撤回|退款|恢复|发布|停用|启用/.test(
        action,
      )
    ) {
      result.add("state_transition");
    }
  }
  return [...result];
}

function requiredKindsForEntity(entity: TestDesignEntity): TestDesignBehaviorKind[] {
  if (entity.priority === "secondary") {
    if (entity.skipReason?.trim()) return [];
    const kinds = new Set<TestDesignBehaviorKind>();
    if (
      entity.hasList ||
      entity.listRoute ||
      (entity.capabilities ?? []).includes("list")
    ) {
      kinds.add("read");
    }
    return [...kinds];
  }
  const kinds = new Set<TestDesignBehaviorKind>();
  const capabilities = new Set(entity.capabilities ?? []);
  if (entity.hasCreate !== false && (entity.hasCreate || entity.createRoute || capabilities.has("create"))) {
    kinds.add("create");
  }
  if (entity.hasList !== false && (entity.hasList || entity.listRoute || capabilities.has("list"))) {
    kinds.add("read");
  }
  for (const kind of ["update", "delete", "calculation", "state_transition"] as const) {
    if (capabilities.has(kind)) kinds.add(kind);
  }
  for (const kind of inferKindsFromActions(entity.actions)) {
    if (kind === "update" || kind === "delete" || kind === "state_transition") {
      kinds.add(kind);
    }
  }
  return [...kinds];
}

/**
 * Cross-cutting capabilities are verified once for the whole app instead of
 * being repeated on every entity that mentions them. This keeps the required
 * behavior matrix focused on distinct business rules (the cases we want to
 * generate) while still forcing real verification of each capability family.
 */
function requiredGlobalKinds(entities: TestDesignEntity[]): Array<{
  label: string;
  kind: TestDesignBehaviorKind;
  accepted: TestDesignBehaviorKind[];
  probe: string;
}> {
  const core = entities.filter((entity) => entity.priority === "core");
  const capabilities = new Set<TestDesignCapability>();
  for (const entity of entities) {
    for (const capability of entity.capabilities ?? []) capabilities.add(capability);
  }
  const actions = entities.flatMap((entity) => entity.actions ?? []).map((a) => a.toLowerCase());
  const hasAction = (pattern: RegExp) => actions.some((action) => pattern.test(action));
  const rules: Array<{
    label: string;
    kind: TestDesignBehaviorKind;
    accepted: TestDesignBehaviorKind[];
    probe: string;
  }> = [];
  if (capabilities.has("picker")) {
    rules.push({
      label: "全局/选择器预填",
      kind: "picker_prefill",
      accepted: ["picker_prefill", "cross_entity"],
      probe: PROBE_HINTS.picker_prefill,
    });
  }
  if (capabilities.has("conversion") || hasAction(/convert|clone|duplicate|merge|转换|克隆/)) {
    rules.push({
      label: "全局/实体转换",
      kind: "conversion",
      accepted: ["conversion", "cross_entity"],
      probe: PROBE_HINTS.conversion,
    });
  }
  if (capabilities.has("reversal")) {
    rules.push({
      label: "全局/删除回退",
      kind: "reversal",
      accepted: ["reversal", "cross_entity"],
      probe: PROBE_HINTS.reversal,
    });
  }
  if (capabilities.has("unsaved_guard")) {
    rules.push({
      label: "全局/未保存离开",
      kind: "unsaved_guard",
      accepted: ["unsaved_guard"],
      probe: PROBE_HINTS.unsaved_guard,
    });
  }
  if (capabilities.has("report") || entities.some((entity) => /report/i.test(entity.name))) {
    rules.push({
      label: "全局/报表汇总",
      kind: "report",
      accepted: ["report"],
      probe: PROBE_HINTS.report,
    });
  }
  if (core.some((entity) => (entity.capabilities ?? []).includes("create") || entity.hasCreate || entity.createRoute)) {
    rules.push({
      label: "全局/校验与负向",
      kind: "validation",
      accepted: ["validation", "negative"],
      probe: PROBE_HINTS.validation,
    });
  }
  if (
    capabilities.has("search_filter") ||
    entities.some((entity) => entity.hasList || entity.listRoute)
  ) {
    rules.push({
      label: "全局/搜索筛选",
      kind: "search_filter",
      accepted: ["search_filter"],
      probe: PROBE_HINTS.search_filter,
    });
  }
  if (capabilities.has("cross_entity")) {
    rules.push({
      label: "全局/跨实体一致",
      kind: "cross_entity",
      accepted: ["cross_entity", "conversion", "reversal", "picker_prefill"],
      probe: PROBE_HINTS.cross_entity,
    });
  }
  return rules;
}

function behaviorMatchesEntity(behavior: TestDesignBehavior, entity: TestDesignEntity): boolean {
  const entityName = entity.name.trim().toLowerCase();
  const area = behavior.entity.trim().toLowerCase();
  if (area === entityName) return true;
  if (entityName && (area.includes(entityName) || entityName.includes(area))) return true;
  return false;
}

function requirementFor(
  entity: TestDesignEntity,
  kind: TestDesignBehaviorKind,
  behaviors: TestDesignBehavior[],
): TestDesignRequirementStatus {
  const accepted = ACCEPTED_KINDS[kind];
  const matching = behaviors.filter(
    (behavior) =>
      behaviorMatchesEntity(behavior, entity) &&
      accepted.includes(behavior.kind),
  );
  const verified = matching.filter((b) => b.status === "verified");
  if (verified.length > 0) {
    return { entity: entity.name, kind, status: "covered", behaviors: verified.map((b) => b.id) };
  }
  const blocked = matching.filter((b) => b.status === "blocked");
  if (blocked.length > 0) {
    return {
      entity: entity.name,
      kind,
      status: "blocked",
      behaviors: blocked.map((b) => b.id),
      reason: blocked[blocked.length - 1]?.claim,
    };
  }
  const partial = matching.filter((b) => b.status === "partial");
  if (partial.length > 0) {
    return {
      entity: entity.name,
      kind,
      status: "partial",
      behaviors: partial.map((b) => b.id),
      reason: partial[partial.length - 1]?.claim,
    };
  }
  return { entity: entity.name, kind, status: "missing", behaviors: [] };
}

/** Core entities an exploration slice plan has to account for. */
export function sliceableCoreEntities(
  state: TestDesignState,
): TestDesignEntity[] {
  return state.entities.filter(
    (entity) =>
      entity.priority === "core" && !entity.skipReason?.trim() && entity.name.trim(),
  );
}

const entityKey = (name: string) => name.trim().toLowerCase();

export interface ExplorationPlanEvaluation {
  recorded: boolean;
  mode?: "single" | "parallel";
  slices: number;
  coreEntities: number;
  uncovered: string[];
  duplicated: string[];
  unknownEntities: string[];
  crossSliceDependencies: string[];
}

/**
 * Evaluate the claim-based exploration split: every core entity must be claimed
 * by exactly one slice (no module probed twice, none skipped), slice entities
 * must exist in the inventory, and cross-slice `dependsOn` edges are reported
 * so the main agent can order probes and keep coupled entities together.
 */
export function evaluateExplorationPlan(
  state: TestDesignState,
): ExplorationPlanEvaluation {
  const core = sliceableCoreEntities(state);
  const coreNames = new Set(core.map((entity) => entity.name.trim()));
  const knownNames = new Set(state.entities.map((entity) => entityKey(entity.name)));
  const plan = state.explorationPlan;
  if (!plan || plan.slices.length === 0) {
    return {
      recorded: false,
      slices: 0,
      coreEntities: core.length,
      uncovered: core.map((entity) => entity.name.trim()),
      duplicated: [],
      unknownEntities: [],
      crossSliceDependencies: [],
    };
  }
  const claims = new Map<string, string[]>();
  const unknownEntities: string[] = [];
  for (const slice of plan.slices) {
    for (const raw of slice.entities) {
      const name = raw.trim();
      if (!name) continue;
      if (!knownNames.has(entityKey(name))) {
        if (!unknownEntities.includes(name)) unknownEntities.push(name);
        continue;
      }
      const owners = claims.get(entityKey(name)) ?? [];
      owners.push(slice.id);
      claims.set(entityKey(name), owners);
    }
  }
  const uncovered = core
    .map((entity) => entity.name.trim())
    .filter((name) => (claims.get(entityKey(name)) ?? []).length === 0);
  const duplicated = [...claims.entries()]
    .filter(([, owners]) => owners.length > 1)
    .map(([key]) => {
      const entity = state.entities.find(
        (candidate) => entityKey(candidate.name) === key,
      );
      const owners = claims.get(key) ?? [];
      return `${entity?.name.trim() ?? key}(${owners.join("/")})`;
    });
  const sliceOf = new Map<string, string>();
  for (const slice of plan.slices) {
    for (const raw of slice.entities) {
      sliceOf.set(entityKey(raw), slice.id);
    }
  }
  const crossSliceDependencies: string[] = [];
  for (const slice of plan.slices) {
    for (const raw of slice.dependsOn ?? []) {
      const target = entityKey(raw);
      const targetSlice = sliceOf.get(target);
      if (targetSlice && targetSlice !== slice.id) {
        const label = `${slice.id} → ${target.trim()}（在 ${targetSlice}）`;
        if (!crossSliceDependencies.includes(label)) crossSliceDependencies.push(label);
      }
    }
  }
  return {
    recorded: true,
    mode: plan.mode,
    slices: plan.slices.length,
    coreEntities: core.length,
    uncovered,
    duplicated,
    unknownEntities,
    crossSliceDependencies,
  };
}

export function computeTestDesignStatus(
  state: TestDesignState,
  owned: { markers: string[]; urls: string[] },
  navRoutes: Array<{ route: string; title?: string }> = [],
): TestDesignStatus {
  const requirements: TestDesignRequirementStatus[] = [];
  for (const entity of state.entities) {
    for (const kind of requiredKindsForEntity(entity)) {
      requirements.push(requirementFor(entity, kind, state.behaviors));
    }
  }
  for (const rule of requiredGlobalKinds(state.entities)) {
    const matching = state.behaviors.filter((behavior) =>
      rule.accepted.includes(behavior.kind),
    );
    const verified = matching.filter((behavior) => behavior.status === "verified");
    const blocked = matching.filter((behavior) => behavior.status === "blocked");
    const partial = matching.filter((behavior) => behavior.status === "partial");
    if (verified.length > 0) {
      requirements.push({
        entity: rule.label,
        kind: rule.kind,
        status: "covered",
        behaviors: verified.map((behavior) => behavior.id),
      });
    } else if (blocked.length > 0) {
      requirements.push({
        entity: rule.label,
        kind: rule.kind,
        status: "blocked",
        behaviors: blocked.map((behavior) => behavior.id),
        reason: blocked[blocked.length - 1]?.claim,
      });
    } else if (partial.length > 0) {
      requirements.push({
        entity: rule.label,
        kind: rule.kind,
        status: "partial",
        behaviors: partial.map((behavior) => behavior.id),
        reason: partial[partial.length - 1]?.claim,
      });
    } else {
      requirements.push({
        entity: rule.label,
        kind: rule.kind,
        status: "missing",
        behaviors: [],
      });
    }
  }
  const normalizeRoute = (value: string | undefined): string | null => {
    const raw = (value ?? "").trim();
    if (!raw) return null;
    let pathname = raw;
    try {
      pathname = new URL(raw, "http://local.invalid").pathname;
    } catch {
      // raw path
    }
    const normalized = pathname.replace(/\/+$/, "") || "/";
    return normalized.startsWith("/") ? normalized : null;
  };
  const entityRoutes = state.entities.flatMap((entity) =>
    [entity.listRoute, entity.createRoute, entity.detailRoutePattern]
      .map(normalizeRoute)
      .filter((route): route is string => Boolean(route)),
  );
  const unmappedNavRoutes = navRoutes.filter((item) => {
    const route = normalizeRoute(item.route);
    if (!route || route === "/" || route === "/dashboard") return false;
    return !entityRoutes.some(
      (entityRoute) =>
        route === entityRoute ||
        route.startsWith(`${entityRoute}/`) ||
        entityRoute.startsWith(`${route}/`),
    );
  });
  const gaps: TestDesignGap[] = requirements
    .filter((requirement) => requirement.status === "missing" || requirement.status === "partial")
    .map((requirement) => ({
      entity: requirement.entity,
      kind: requirement.kind,
      reason:
        requirement.status === "partial"
          ? `仅 partial：${requirement.reason ?? "证据不完整"}`
          : "缺少已验证的行为证据",
      suggestedProbe: PROBE_HINTS[requirement.kind],
    }));
  const explorationPlan = evaluateExplorationPlan(state);

  const recordMarkers = state.cleanup.records.map((record) => record.marker);
  const ownedMarkers = owned.markers;
  const markerKey = (marker: string) => marker.trim().toLowerCase();
  const markerDisplay = new Map<string, string>();
  for (const marker of [...recordMarkers, ...ownedMarkers]) {
    const key = markerKey(marker);
    if (key && !markerDisplay.has(key)) markerDisplay.set(key, marker.trim());
  }
  const effectiveMarkers = [...markerDisplay.keys()];
  const hasWriteProof = state.behaviors.some(
    (behavior) =>
      behavior.status === "verified" &&
      ["create", "update", "delete", "state_transition", "conversion", "reversal"].includes(
        behavior.kind,
      ),
  );
  const verifiedMarkers = new Set(
    (state.cleanup.verifiedMarkers ?? []).map(markerKey),
  );
  const pendingMarkerKeys = effectiveMarkers.filter(
    (marker) => state.cleanup.status !== "verified" || !verifiedMarkers.has(marker),
  );
  const pendingMarkers = pendingMarkerKeys.map(
    (key) => markerDisplay.get(key) ?? key,
  );
  let cleanupStatus: TestDesignStatus["cleanup"]["status"];
  if (state.cleanup.status === "blocked") {
    cleanupStatus = "blocked";
  } else if (
    state.cleanup.status === "verified" &&
    pendingMarkerKeys.length === 0 &&
    (state.cleanup.checks.length > 0 || effectiveMarkers.length === 0)
  ) {
    cleanupStatus = "verified";
  } else if (
    effectiveMarkers.length === 0 &&
    recordMarkers.length === 0 &&
    !hasWriteProof
  ) {
    cleanupStatus = "not_required";
  } else {
    cleanupStatus = "pending";
  }
  const stale = state.cleanup.status === "verified" && pendingMarkerKeys.length > 0;

  const openUnknowns = state.knowledge.filter(
    (item) => item.kind === "unknown" && item.status === "open",
  );
  const openBlockingUnknowns = openUnknowns.filter((item) => item.blocking === true);
  const openContradictions = state.knowledge.filter(
    (item) => item.kind === "contradiction" && item.status === "open",
  );
  const openBlocking = openBlockingUnknowns.length + openContradictions.length;
  const understandingBlockers: string[] = [];
  if (state.entities.length === 0) understandingBlockers.push("尚未记录应用清单");
  if (state.behaviors.length === 0) understandingBlockers.push("尚未记录任何行为证据");
  if (gaps.length > 0) understandingBlockers.push(`还有 ${gaps.length} 个必需行为缺口`);
  if (unmappedNavRoutes.length > 0) {
    understandingBlockers.push(`${unmappedNavRoutes.length} 个主导航页面尚未纳入清单`);
  }
  if (cleanupStatus === "pending" || stale) understandingBlockers.push("清理闸门未通过");
  if (openBlocking > 0) {
    understandingBlockers.push(`${openBlocking} 个未解决的阻塞未知项/矛盾`);
  }
  const understandingSummary = state.understanding.summary?.trim() ?? "";
  if (!understandingSummary) {
    understandingBlockers.push("尚未记录理解总结（record_understanding.summary）");
  }
  const draftStrategy = state.understanding.draftStrategy;
  const coreEntities = state.entities.filter((entity) => entity.priority === "core");
  if (coreEntities.length > 0) {
    if (!draftStrategy || draftStrategy.slices.length === 0) {
      understandingBlockers.push("尚未记录起草策略（record_understanding.draftStrategy.slices）");
    } else {
      const sliceEntities = new Set(
        draftStrategy.slices.flatMap((slice) => slice.entities.map((name) => name.trim())),
      );
      const uncoveredCore = coreEntities
        .map((entity) => entity.name)
        .filter((name) => !sliceEntities.has(name));
      if (uncoveredCore.length > 0) {
        understandingBlockers.push(`起草切片未覆盖 core 实体：${uncoveredCore.join("、")}`);
      }
      if (draftStrategy.slices.some((slice) => slice.entities.length === 0)) {
        understandingBlockers.push("存在没有任何实体的起草切片");
      }
    }
  }
  const understandingStatus: "pending" | "blocked" | "passed" =
    openBlocking > 0
      ? "blocked"
      : understandingBlockers.length === 0
        ? "passed"
        : "pending";
  const understandingReason =
    understandingStatus === "passed"
      ? `理解闸门通过：${draftStrategy?.mode === "parallel" ? "按切片并行起草" : "按切片起草"}（${draftStrategy?.slices.length ?? 0} 个切片）`
      : understandingBlockers.join("；");

  const behaviorIds = new Set(state.behaviors.map((behavior) => behavior.id));
  const referenced = new Set<string>();
  const invalidBehaviorRefs: Array<{ caseKey: string; behaviorRef: string }> = [];
  for (const item of state.cases) {
    for (const ref of item.behaviorRefs ?? []) {
      if (!behaviorIds.has(ref)) {
        invalidBehaviorRefs.push({ caseKey: item.caseKey, behaviorRef: ref });
      } else {
        referenced.add(ref);
      }
    }
  }
  const verifiedBehaviors = state.behaviors
    .filter((behavior) => behavior.status === "verified")
    .map((behavior) => behavior.id);
  const coveredBehaviors = verifiedBehaviors.filter((id) => referenced.has(id));
  const uncoveredBehaviors = verifiedBehaviors.filter((id) => !referenced.has(id));

  const milestones: TestDesignMilestone[] = [
    {
      id: "intake",
      status:
        state.goal.request.trim() || state.pages.length > 0 || state.entities.length > 0
          ? "passed"
          : "pending",
      reason: "理解用户目标、项目环境与阻塞假设",
    },
    {
      id: "inventory",
      status: state.entities.length > 0 ? "passed" : "pending",
      reason:
        state.entities.length > 0
          ? `已记录 ${state.entities.length} 个实体/模块`
          : "尚未记录主要页面与实体清单",
    },
    {
      id: "probing",
      status: gaps.length === 0 && state.behaviors.length > 0 ? "passed" : "pending",
      reason:
        gaps.length > 0
          ? `还有 ${gaps.length} 个必需行为缺口`
          : state.behaviors.length > 0
            ? `已记录 ${state.behaviors.length} 条行为证据`
            : "尚未记录任何行为证据",
    },
    {
      id: "cleanup",
      status:
        cleanupStatus === "verified" || cleanupStatus === "not_required"
          ? "passed"
          : cleanupStatus === "blocked"
            ? "blocked"
            : "pending",
      reason:
        cleanupStatus === "verified"
          ? "自建探索数据已清理并验证消失"
          : cleanupStatus === "not_required"
            ? "无需清理（未创建数据）"
            : cleanupStatus === "blocked"
              ? state.cleanup.notes || "清理被阻塞"
              : `仍有 ${pendingMarkerKeys.length || effectiveMarkers.length} 个自建记录待验证清理`,
    },
    {
      id: "understanding",
      status:
        understandingStatus === "passed"
          ? "passed"
          : understandingStatus === "blocked"
            ? "blocked"
            : "pending",
      reason: understandingReason,
    },
    {
      id: "drafting",
      status: state.cases.length > 0 ? "passed" : "pending",
      reason:
        state.cases.length > 0
          ? `已提交 ${state.cases.length} 条用例`
          : "尚未提交待审用例提案",
    },
    {
      id: "review",
      status:
        state.cases.length > 0 &&
        uncoveredBehaviors.length === 0 &&
        invalidBehaviorRefs.length === 0
          ? "passed"
          : "pending",
      reason:
        state.cases.length === 0
          ? "等待用例提案"
          : uncoveredBehaviors.length > 0
            ? `${uncoveredBehaviors.length} 条 verified 行为尚未被用例引用`
            : invalidBehaviorRefs.length > 0
              ? `${invalidBehaviorRefs.length} 个 behaviorRefs 不存在`
              : "覆盖追踪完整，可做最终审阅",
    },
  ];

  const nextActions: string[] = [];
  if (state.goal.request.trim() === "") {
    nextActions.push("在 record_inventory 中填写 goal.request/baseUrl，记录本次探索目标与范围。");
  }
  if (state.entities.length === 0) {
    nextActions.push(
      "先用 browser 打开入口与主要导航，读取页面/表单/Actions，再调用 record_inventory 记录 pages、core/secondary 实体、actions 与 capabilities。",
    );
  }
  const coreForPlan = sliceableCoreEntities(state);
  if (coreForPlan.length >= 3) {
    if (!explorationPlan.recorded) {
      nextActions.push(
        `有 ${coreForPlan.length} 个 core 实体（${coreForPlan
          .slice(0, 8)
          .map((entity) => entity.name.trim())
          .join("、")}）。探测量大时用认领制切分：先派 2–4 个只读子 Agent，brief 附同一份实体清单，要求各自返回 {claim, rationale, dependsOn, unknowns}；收齐认领后用 record_slice_plan 记录（工具校验 core 实体覆盖完整且不重复），再按最终切片派探测子 Agent。`,
      );
    } else {
      const problems: string[] = [];
      if (explorationPlan.uncovered.length > 0) {
        problems.push(`未被任何切片认领：${explorationPlan.uncovered.join("、")}`);
      }
      if (explorationPlan.duplicated.length > 0) {
        problems.push(`被多个切片重复认领：${explorationPlan.duplicated.join("、")}`);
      }
      if (explorationPlan.unknownEntities.length > 0) {
        problems.push(`切片引用了清单外的实体：${explorationPlan.unknownEntities.join("、")}`);
      }
      if (problems.length > 0) {
        nextActions.push(`探索切片计划有缺口（${problems.join("；")}），请重新调用 record_slice_plan 修正。`);
      } else if (explorationPlan.crossSliceDependencies.length > 0) {
        nextActions.push(
          `切片间存在跨片依赖（${explorationPlan.crossSliceDependencies
            .slice(0, 6)
            .join("；")}）：先探测被依赖的切片，或把关联实体并入同一切片以免漏掉跨实体行为。`,
        );
      }
    }
  }
  if (gaps.length > 0) {
    for (const gap of gaps.slice(0, 8)) {
      nextActions.push(
        `探测 ${gap.entity} 的 ${gap.kind}：${gap.suggestedProbe} 完成后用 record_behaviors 记录（无法验证则记录 status=blocked 并说明原因）。`,
      );
    }
    if (gaps.length > 8) nextActions.push(`另有 ${gaps.length - 8} 个行为缺口，见 gaps 数组。`);
  }
  if (unmappedNavRoutes.length > 0) {
    nextActions.push(
      `发现主导航页面尚未纳入清单：${unmappedNavRoutes
        .slice(0, 10)
        .map((item) => `${item.route}${item.title ? `（${item.title}）` : ""}`)
        .join("、")}${unmappedNavRoutes.length > 10 ? " 等" : ""}。请用 record_inventory 为每个主导航模块补充实体（core/secondary、listRoute、actions/capabilities）或明确 skipReason；全量测试不得遗漏可访问模块。`,
    );
  }
  if (cleanupStatus === "pending") {
    const markers = (pendingMarkers.length
      ? pendingMarkers
      : effectiveMarkers.map((key) => markerDisplay.get(key) ?? key)
    ).slice(0, 6);
    nextActions.push(
      `清理闸门未通过：清理所有本次自建数据（含软删后的 Purge 与 Deleted/Archived 视图复查）后调用 record_cleanup(action:"verify", checks:[...])；${markers.length ? `当前待验证标记/记录：${markers.join(", ")}。` : "如未创建数据，可记录 views 复查与 checks 声明。"}`,
    );
  } else if (cleanupStatus === "blocked") {
    nextActions.push(
      `清理当前标记为 blocked（${state.cleanup.notes ?? "未说明原因"}）；如找到 Purge/Lifecycle 入口请继续清理并改回 verified，否则在最终总结与用例清理说明中明确遗留。`,
    );
  }
  const openKnowledge = state.knowledge
    .filter((item) => item.status === "open")
    .slice(0, 8);
  if (understandingStatus === "blocked" && openBlocking > 0) {
    nextActions.push(
      `理解闸门被阻塞：先用 record_understanding 解决未决未知/矛盾（status=resolved/confirmed/refuted 并写 resolution；确实无法解决且不影响用例设计时标 status=blocked 并说明原因，或把 blocking 设为 false）：${openKnowledge
        .filter((item) => item.blocking === true || item.kind === "contradiction")
        .slice(0, 5)
        .map((item) => `${item.id}(${item.kind}): ${item.statement.slice(0, 80)}`)
        .join("；")}。`,
    );
  } else if (understandingStatus !== "passed" && state.entities.length > 0) {
    nextActions.push(
      `理解闸门尚未通过（${understandingBlockers.join("；")}）。请在证据与清理闭合后调用 record_understanding：填写 summary（功能/规则/权限/关键流程的理解结论）、记录剩余未知项/矛盾/假设（status=open 且 blocking=true 会阻塞起草），并给出 draftStrategy（mode single/parallel 与覆盖全部 core 实体的 slices）。`,
    );
  }
  if (understandingStatus === "passed" && state.cases.length === 0 && state.entities.length > 0) {
    if (draftStrategy?.mode === "parallel") {
      nextActions.push(
        `理解闸门已通过。按 draftStrategy.slices（${draftStrategy.slices
          .map((slice) => `${slice.id}:${slice.entities.join("/")}${slice.assignee ? `(${slice.assignee})` : ""}`)
          .join("；")}）派生 2–3 个只读起草子 Agent（原生子 Agent 工具）：每个子 Agent 读取当前会话 work/.reintest/test-design-state.json 与探索笔记，只用 verified behavior id，返回候选用例 JSON 数组（不调用 create_test_cases），用 wait 回收后由你合并去重并调用 create_test_cases 提交。`,
      );
    } else {
      nextActions.push(
        "理解闸门已通过：读取 natural-language-test-cases skill，按 draftStrategy.slices 起草并调用 create_test_cases 提交带 behaviorRefs 的用例提案（可分批合并）。",
      );
    }
  }
  if (state.cases.length > 0 && uncoveredBehaviors.length > 0) {
    nextActions.push(
      `用 update_test_cases/create_test_cases 为未覆盖的 verified 行为补充或更新用例：${uncoveredBehaviors.slice(0, 10).join(", ")}${uncoveredBehaviors.length > 10 ? " …" : ""}。`,
    );
  }
  if (state.cases.length > 0 && invalidBehaviorRefs.length > 0) {
    nextActions.push(
      `修正无效的 behaviorRefs：${invalidBehaviorRefs
        .slice(0, 6)
        .map((item) => `${item.caseKey}->${item.behaviorRef}`)
        .join(", ")}。`,
    );
  }
  if (milestones.every((milestone) => milestone.status === "passed")) {
    nextActions.push("所有里程碑已完成：读取 coverage-audit skill 做最终自查并用 render_a2ui 呈现审阅摘要。");
  }

  return {
    state,
    milestones,
    understanding: {
      status: understandingStatus,
      ...(understandingSummary ? { summary: understandingSummary } : {}),
      blockers: understandingBlockers,
      openBlocking,
      openContradictions: openContradictions.length,
      openUnknowns: openUnknowns.length,
      ...(draftStrategy ? { draftStrategy } : {}),
      reason: understandingReason,
    },
    requirements,
    gaps,
    cleanup: {
      status: cleanupStatus,
      ownedMarkers,
      ownedUrls: owned.urls,
      pendingMarkers,
      stale,
      views: state.cleanup.views ?? [],
      ...(state.cleanup.notes ? { notes: state.cleanup.notes } : {}),
    },
    caseCoverage: {
      total: state.cases.length,
      verifiedBehaviors: verifiedBehaviors.length,
      coveredBehaviors,
      uncoveredBehaviors,
      invalidBehaviorRefs,
    },
    inventory: {
      navigationRoutes: navRoutes.map((item) => item.route),
      unmappedNavRoutes,
    },
    explorationPlan: explorationPlan,
    nextActions,
  };
}

export function compactTestDesignStatus(status: TestDesignStatus) {
  return {
    milestones: status.milestones,
    understanding: status.understanding,
    knowledge: status.state.knowledge
      .filter((item) => item.status === "open")
      .slice(0, 12)
      .map((item) => ({
        id: item.id,
        kind: item.kind,
        statement: item.statement.slice(0, 200),
        status: item.status,
        blocking: item.blocking === true,
        ...(item.entity ? { entity: item.entity } : {}),
        ...(item.confidence ? { confidence: item.confidence } : {}),
      })),
    entities: status.state.entities.map((entity) => ({
      name: entity.name,
      priority: entity.priority,
      hasCreate: entity.hasCreate ?? Boolean(entity.createRoute),
      hasList: entity.hasList ?? Boolean(entity.listRoute),
      capabilities: entity.capabilities ?? [],
      actions: entity.actions ?? [],
      ...(entity.skipReason ? { skipReason: entity.skipReason } : {}),
    })),
    counts: {
      pages: status.state.pages.length,
      entities: status.state.entities.length,
      behaviors: status.state.behaviors.length,
      verifiedBehaviors: status.state.behaviors.filter((b) => b.status === "verified").length,
      knowledge: status.state.knowledge.length,
      gaps: status.gaps.length,
      cases: status.caseCoverage.total,
    },
    behaviors: status.state.behaviors.map((behavior) => ({
      id: behavior.id,
      entity: behavior.entity,
      kind: behavior.kind,
      status: behavior.status,
      claim: behavior.claim.slice(0, 180),
    })),
    requirements: status.requirements,
    gaps: status.gaps,
    cleanup: status.cleanup,
    caseCoverage: status.caseCoverage,
    inventory: status.inventory,
    nextActions: status.nextActions,
    path: sessionWorkRelative(status.state.sessionId, ".reintest/test-design-state.json"),
  };
}

export function validateBehaviorKind(value: unknown): value is TestDesignBehaviorKind {
  return (
    typeof value === "string" &&
    (TEST_DESIGN_BEHAVIOR_KINDS as readonly string[]).includes(value)
  );
}
