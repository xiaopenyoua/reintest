/**
 * Minimal Evidence Brief contract (optimization #004 / research #07).
 *
 * Discovery records verified facts, coverage, unverified gaps, suggested
 * relations and data conventions in one small JSON document. The JSON is
 * validated server-side and handed to the case-generation stage as an artifact
 * (workspace file + session event), never mixed into long-term memory.
 */

export type EvidenceGrade = "verified" | "code_inferred" | "unverified";
export type CoverageStatus = "covered" | "partial" | "missing";
export type RefKind = "url" | "file" | "element" | "doc" | "api";
export type NeededFrom = "user" | "planner_probe" | "env";
export type IsolationScope = "auth" | "session" | "none";
export type BehaviorKind =
  | "create"
  | "read"
  | "update"
  | "delete"
  | "state_transition"
  | "calculation"
  | "validation"
  | "search_filter"
  | "persistence"
  | "cross_entity"
  | "auth_session"
  | "cleanup"
  | "negative";
export type BehaviorStatus = "verified" | "partial" | "missing";

export interface BriefRef {
  kind: RefKind;
  value: string;
  page?: string;
}

export interface BriefFact {
  id: string;
  grade: EvidenceGrade;
  claim: string;
  refs: BriefRef[];
}

export interface CoverageItem {
  area: string;
  status: CoverageStatus;
  refs: string[];
}

export interface UnverifiedItem {
  id: string;
  question: string;
  why: string;
  neededFrom: NeededFrom;
}

/**
 * A generic, evidence-backed behavior observation: what the app does for an
 * entity or workflow (create/update/delete, state transition, calculation,
 * validation, cross-entity linkage, persistence, cleanup, ...). Discovery
 * records what it actually exercised, and the case-generation/audit stages use
 * this matrix to make sure every verified behavior has a covering test case.
 */
export interface BriefBehavior {
  id: string;
  /** Entity or workflow name observed in the app (for example "Invoice", "Quote"). */
  area: string;
  kind: BehaviorKind;
  status: BehaviorStatus;
  claim: string;
  /** Supporting fact ids (F1, F2, ...); verified behaviors require >=1. */
  refs: string[];
}

export interface SuggestedRelation {
  resource: string;
  mutates?: string[];
  dependsOn?: string[];
  isolationScope?: IsolationScope;
  orderIndex?: number;
  reason: string;
}

export interface SuggestedData {
  prefix: string;
  create: string[];
  cleanup: string[];
  destructive: string[];
}

export interface EvidenceBrief {
  v: 1;
  goal: string;
  scope: { in: string[]; out: string[] };
  coverage: CoverageItem[];
  facts: BriefFact[];
  /** Generic behavior matrix observed by exploration; may be empty for old briefs. */
  behaviors?: BriefBehavior[];
  unverified: UnverifiedItem[];
  suggestedRelations: SuggestedRelation[];
  suggestedData: SuggestedData;
}

export interface EvidenceBriefStats {
  chars: number;
  factCount: number;
  verified: number;
  codeInferred: number;
  unverifiedFacts: number;
  refCount: number;
  coverageCovered: number;
  coveragePartial: number;
  coverageMissing: number;
  behaviorCount: number;
  behaviorsVerified: number;
  behaviorsPartial: number;
  behaviorsMissing: number;
}

export interface EvidenceBriefValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stats: EvidenceBriefStats;
}

export const BRIEF_LIMITS = {
  briefChars: 64_000,
  digestChars: 1_600,
  goalChars: 300,
  claimChars: 400,
  maxFacts: 100,
  maxRefsPerFact: 3,
  maxCoverage: 50,
  maxBehaviors: 100,
  behaviorClaimChars: 400,
  maxBehaviorRefs: 6,
  maxUnverified: 20,
  maxRelations: 12,
  refValueChars: 300,
} as const;

const GRADES = new Set<EvidenceGrade>(["verified", "code_inferred", "unverified"]);
const COVERAGE_STATUSES = new Set<string>(["covered", "partial", "missing"]);
const REF_KINDS = new Set<string>(["url", "file", "element", "doc", "api"]);
const NEEDED_FROM = new Set<string>(["user", "planner_probe", "env"]);
const ISOLATION_SCOPES = new Set<string>(["auth", "session", "none"]);
const BEHAVIOR_KINDS = new Set<string>([
  "create",
  "read",
  "update",
  "delete",
  "state_transition",
  "calculation",
  "validation",
  "search_filter",
  "persistence",
  "cross_entity",
  "auth_session",
  "cleanup",
  "negative",
]);
const BEHAVIOR_STATUSES = new Set<string>(["verified", "partial", "missing"]);

const SECRET_PATTERNS: RegExp[] = [
  /\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
];

const SECRET_ASSIGNMENT_PATTERN =
  /\b(password|passwd|pwd|token|secret|api[_-]?key)\s*[:=]\s*["']?([^\s"',;<>]{6,})/gi;

const SAFE_ASSIGNMENT_VALUES = new Set([
  "password",
  "passwords",
  "password[",
  "email",
  "username",
  "required",
  "input[name",
  "${test_password}",
  "${password}",
  "placeholder",
  "undefined",
  "null",
]);

export function findBriefSecretViolations(text: string): string[] {
  const hits: string[] = [];
  if (SECRET_PATTERNS[0]!.test(text)) hits.push("secret_token_pattern");
  if (SECRET_PATTERNS[1]!.test(text)) hits.push("private_key_pattern");
  if (SECRET_PATTERNS[2]!.test(text)) hits.push("aws_key_pattern");
  if (SECRET_PATTERNS[3]!.test(text)) hits.push("jwt_pattern");
  SECRET_ASSIGNMENT_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SECRET_ASSIGNMENT_PATTERN.exec(text))) {
    const key = (match[1] ?? "").toLowerCase();
    const value = (match[2] ?? "").toLowerCase();
    if (value.startsWith("$") || value.startsWith("<") || value.startsWith("{")) continue;
    if (SAFE_ASSIGNMENT_VALUES.has(value)) continue;
    if (value.includes("input[name")) continue;
    hits.push(`secret_assignment:${key}`);
    break;
  }
  return [...new Set(hits)];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function briefStats(brief: Partial<EvidenceBrief>): EvidenceBriefStats {
  const facts = Array.isArray(brief.facts) ? brief.facts : [];
  const verified = facts.filter((f) => f?.grade === "verified").length;
  const codeInferred = facts.filter((f) => f?.grade === "code_inferred").length;
  const unverifiedFacts = facts.filter((f) => f?.grade === "unverified").length;
  const refCount = facts.reduce(
    (sum, f) => sum + (Array.isArray(f?.refs) ? f.refs.length : 0),
    0,
  );
  const coverage = Array.isArray(brief.coverage) ? brief.coverage : [];
  let chars = 0;
  try {
    chars = JSON.stringify(brief).length;
  } catch {
    chars = 0;
  }
  const behaviors = Array.isArray(brief.behaviors) ? brief.behaviors : [];
  return {
    chars,
    factCount: facts.length,
    verified,
    codeInferred,
    unverifiedFacts,
    refCount,
    coverageCovered: coverage.filter((c) => c?.status === "covered").length,
    coveragePartial: coverage.filter((c) => c?.status === "partial").length,
    coverageMissing: coverage.filter((c) => c?.status === "missing").length,
    behaviorCount: behaviors.length,
    behaviorsVerified: behaviors.filter((b) => b?.status === "verified").length,
    behaviorsPartial: behaviors.filter((b) => b?.status === "partial").length,
    behaviorsMissing: behaviors.filter((b) => b?.status === "missing").length,
  };
}

const CORE_BEHAVIOR_KINDS: BehaviorKind[] = [
  "create",
  "update",
  "delete",
  "state_transition",
  "calculation",
  "validation",
  "search_filter",
  "persistence",
  "cross_entity",
  "cleanup",
];
const SHALLOW_BEHAVIOR_KINDS = new Set<BehaviorKind>([
  "read",
  "create",
  "search_filter",
  "validation",
  "persistence",
]);

/**
 * Deterministic breadth hints derived from the recorded behavior matrix. These
 * are advisory (an app may legitimately lack a behavior family), but they make
 * obvious holes visible to orchestration so a focused discovery pass can probe
 * them instead of guessing from coverage labels alone.
 */
export function behaviorGapSummary(brief: EvidenceBrief): {
  missingKinds: BehaviorKind[];
  shallowAreas: string[];
  lifecycleAreas: string[];
  coverageGaps: string[];
} {
  const behaviors = Array.isArray(brief.behaviors) ? brief.behaviors : [];
  const observedKinds = new Set(
    behaviors
      .filter((b) => b && b.status !== "missing")
      .map((b) => b.kind),
  );
  const missingKinds = CORE_BEHAVIOR_KINDS.filter((kind) => !observedKinds.has(kind));
  const byArea = new Map<string, BehaviorKind[]>();
  for (const b of behaviors) {
    if (!b || !b.area) continue;
    const list = byArea.get(b.area) ?? [];
    list.push(b.kind);
    byArea.set(b.area, list);
  }
  const shallowAreas = [...byArea.entries()]
    .filter(([, kinds]) => kinds.length > 0 && kinds.every((kind) => SHALLOW_BEHAVIOR_KINDS.has(kind)))
    .map(([area]) => area)
    .slice(0, 6);
  const lifecycleAreas = [...byArea.entries()]
    .filter(([, kinds]) =>
      kinds.some((kind) => kind === "create" || kind === "update") &&
      !kinds.some((kind) => kind === "state_transition"),
    )
    .map(([area]) => area)
    .slice(0, 6);
  const coverageGaps = (Array.isArray(brief.coverage) ? brief.coverage : [])
    .filter((item) => item && item.status !== "covered")
    .map((item) => `${item.area}=${item.status}`)
    .slice(0, 6);
  return { missingKinds, shallowAreas, lifecycleAreas, coverageGaps };
}

export function validateEvidenceBrief(input: unknown): EvidenceBriefValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const b = input as Partial<EvidenceBrief> | null;

  if (!isRecord(b)) {
    return {
      ok: false,
      errors: ["brief_not_object"],
      warnings,
      stats: briefStats({}),
    };
  }

  if (b.v !== 1) errors.push("invalid_version");

  if (typeof b.goal !== "string" || b.goal.trim().length === 0) {
    errors.push("missing_goal");
  } else if (b.goal.length > BRIEF_LIMITS.goalChars) {
    errors.push(`goal_too_long:${b.goal.length}`);
  }

  if (!isRecord(b.scope) || !isStringArray(b.scope.in) || !isStringArray(b.scope.out)) {
    errors.push("invalid_scope");
  }

  const factIds = new Set<string>();
  if (!Array.isArray(b.facts) || b.facts.length === 0) {
    errors.push("missing_facts");
  } else if (b.facts.length > BRIEF_LIMITS.maxFacts) {
    errors.push(`too_many_facts:${b.facts.length}>${BRIEF_LIMITS.maxFacts}`);
  }

  if (Array.isArray(b.facts)) {
    for (const raw of b.facts) {
      if (!isRecord(raw)) {
        errors.push("fact_not_object");
        continue;
      }
      const f = raw as unknown as BriefFact;
      if (typeof f.id !== "string" || !/^F\d+$/.test(f.id)) {
        errors.push(`invalid_fact_id:${String(f.id)}`);
      } else if (factIds.has(f.id)) {
        errors.push(`duplicate_fact_id:${f.id}`);
      } else {
        factIds.add(f.id);
      }
      if (!GRADES.has(f.grade)) {
        errors.push(`invalid_grade:${String(f.id)}=${String(f.grade)}`);
      }
      if (typeof f.claim !== "string" || f.claim.trim().length === 0) {
        errors.push(`missing_claim:${String(f.id)}`);
      } else if (f.claim.length > BRIEF_LIMITS.claimChars) {
        errors.push(`claim_too_long:${String(f.id)}=${f.claim.length}`);
      }
      if (!Array.isArray(f.refs)) {
        errors.push(`missing_refs_array:${String(f.id)}`);
        continue;
      }
      if (f.refs.length > BRIEF_LIMITS.maxRefsPerFact) {
        errors.push(`too_many_refs:${String(f.id)}=${f.refs.length}`);
      }
      if ((f.grade === "verified" || f.grade === "code_inferred") && f.refs.length === 0) {
        errors.push(`missing_ref:${String(f.id)}:${String(f.grade)}`);
      }
      for (const ref of f.refs) {
        if (!isRecord(ref)) {
          errors.push(`ref_not_object:${String(f.id)}`);
          continue;
        }
        if (!REF_KINDS.has(String(ref.kind))) {
          errors.push(`invalid_ref_kind:${String(f.id)}=${String(ref.kind)}`);
        }
        if (typeof ref.value !== "string" || ref.value.trim().length === 0) {
          errors.push(`empty_ref_value:${String(f.id)}`);
        } else if (ref.value.length > BRIEF_LIMITS.refValueChars) {
          errors.push(`ref_value_too_long:${String(f.id)}=${ref.value.length}`);
        } else if (
          ref.kind === "url" &&
          !/^https?:\/\/[^\s]+$/i.test(ref.value)
        ) {
          errors.push(`invalid_url_ref:${String(f.id)}=${ref.value}`);
        }
        if (
          ref.page !== undefined &&
          (typeof ref.page !== "string" || ref.page.length > 120)
        ) {
          errors.push(`invalid_ref_page:${String(f.id)}`);
        }
      }
      if (
        f.grade === "code_inferred" &&
        typeof f.claim === "string" &&
        /H1|「[^」]+」|按钮|button|label|checkbox|提示/i.test(f.claim)
      ) {
        warnings.push(`code_inferred_ui_literal:${f.id}`);
      }
      if (f.grade === "unverified" && f.refs.length > 0) {
        warnings.push(`unverified_fact_has_refs:${f.id}`);
      }
    }
  }

  if (Array.isArray(b.coverage)) {
    if (b.coverage.length === 0) errors.push("empty_coverage");
    if (b.coverage.length > BRIEF_LIMITS.maxCoverage) {
      errors.push(`too_many_coverage_items:${b.coverage.length}`);
    }
    const seenAreas = new Set<string>();
    for (const raw of b.coverage) {
      if (!isRecord(raw)) {
        errors.push("coverage_not_object");
        continue;
      }
      const c = raw as unknown as CoverageItem;
      if (typeof c.area !== "string" || c.area.trim().length === 0) {
        errors.push("coverage_missing_area");
      } else if (seenAreas.has(c.area)) {
        errors.push(`duplicate_coverage_area:${c.area}`);
      } else {
        seenAreas.add(c.area);
      }
      if (!COVERAGE_STATUSES.has(String(c.status))) {
        errors.push(`invalid_coverage_status:${String(c.area)}=${String(c.status)}`);
      }
      if (!isStringArray(c.refs)) {
        errors.push(`coverage_refs_not_array:${String(c.area)}`);
      } else {
        if (c.status === "covered" && c.refs.length === 0) {
          errors.push(`covered_without_refs:${String(c.area)}`);
        }
        for (const refId of c.refs) {
          if (!factIds.has(refId)) {
            errors.push(`coverage_unknown_fact:${String(c.area)}=${refId}`);
          }
        }
      }
    }
  } else {
    errors.push("missing_coverage");
  }

  if (b.behaviors !== undefined) {
    if (!Array.isArray(b.behaviors)) {
      errors.push("invalid_behaviors");
    } else {
      if (b.behaviors.length > BRIEF_LIMITS.maxBehaviors) {
        errors.push(`too_many_behaviors:${b.behaviors.length}>${BRIEF_LIMITS.maxBehaviors}`);
      }
      const seenBehaviors = new Set<string>();
      for (const raw of b.behaviors) {
        if (!isRecord(raw)) {
          errors.push("behavior_not_object");
          continue;
        }
        const item = raw as unknown as BriefBehavior;
        if (typeof item.id !== "string" || !/^B\d+$/.test(item.id)) {
          errors.push(`invalid_behavior_id:${String(item.id)}`);
        } else if (seenBehaviors.has(item.id)) {
          errors.push(`duplicate_behavior_id:${item.id}`);
        } else {
          seenBehaviors.add(item.id);
        }
        if (typeof item.area !== "string" || item.area.trim().length === 0) {
          errors.push(`missing_behavior_area:${String(item.id)}`);
        } else if (item.area.length > 120) {
          errors.push(`behavior_area_too_long:${String(item.id)}`);
        }
        if (!BEHAVIOR_KINDS.has(String(item.kind))) {
          errors.push(`invalid_behavior_kind:${String(item.id)}=${String(item.kind)}`);
        }
        if (!BEHAVIOR_STATUSES.has(String(item.status))) {
          errors.push(`invalid_behavior_status:${String(item.id)}=${String(item.status)}`);
        }
        if (typeof item.claim !== "string" || item.claim.trim().length === 0) {
          errors.push(`missing_behavior_claim:${String(item.id)}`);
        } else if (item.claim.length > BRIEF_LIMITS.behaviorClaimChars) {
          errors.push(`behavior_claim_too_long:${String(item.id)}=${item.claim.length}`);
        }
        if (!isStringArray(item.refs)) {
          errors.push(`behavior_refs_not_array:${String(item.id)}`);
        } else {
          if (item.refs.length > BRIEF_LIMITS.maxBehaviorRefs) {
            errors.push(`too_many_behavior_refs:${String(item.id)}=${item.refs.length}`);
          }
          if (item.status === "verified" && item.refs.length === 0) {
            errors.push(`behavior_verified_without_refs:${String(item.id)}`);
          }
          for (const refId of item.refs) {
            if (!factIds.has(refId)) {
              errors.push(`behavior_unknown_fact:${String(item.id)}=${refId}`);
            }
          }
        }
      }
      if (b.behaviors.length === 0) warnings.push("no_behaviors_observed");
    }
  } else {
    warnings.push("missing_behaviors");
  }

  if (!Array.isArray(b.unverified)) {
    errors.push("missing_unverified");
  } else {
    if (b.unverified.length > BRIEF_LIMITS.maxUnverified) {
      errors.push(`too_many_unverified:${b.unverified.length}`);
    }
    const seen = new Set<string>();
    for (const raw of b.unverified) {
      if (!isRecord(raw)) {
        errors.push("unverified_not_object");
        continue;
      }
      const u = raw as { id?: unknown; question?: unknown; why?: unknown; neededFrom?: unknown };
      if (typeof u.id !== "string" || !/^U\d+$/.test(u.id)) {
        errors.push(`invalid_unverified_id:${String(u.id)}`);
      } else if (seen.has(u.id)) {
        errors.push(`duplicate_unverified_id:${u.id}`);
      } else {
        seen.add(u.id);
      }
      if (typeof u.question !== "string" || u.question.trim().length === 0) {
        errors.push(`missing_unverified_question:${String(u.id)}`);
      } else if (u.question.length > 300) {
        errors.push(`unverified_question_too_long:${String(u.id)}`);
      }
      if (typeof u.why !== "string" || u.why.trim().length === 0) {
        errors.push(`missing_unverified_why:${String(u.id)}`);
      } else if (u.why.length > 200) {
        errors.push(`unverified_why_too_long:${String(u.id)}`);
      }
      if (typeof u.neededFrom !== "string" || !NEEDED_FROM.has(u.neededFrom)) {
        errors.push(`invalid_neededFrom:${String(u.id)}=${String(u.neededFrom)}`);
      }
    }
  }

  if (!Array.isArray(b.suggestedRelations)) {
    errors.push("missing_suggestedRelations");
  } else if (b.suggestedRelations.length > BRIEF_LIMITS.maxRelations) {
    errors.push(`too_many_relations:${b.suggestedRelations.length}`);
  } else {
    for (const raw of b.suggestedRelations) {
      if (!isRecord(raw)) {
        errors.push("relation_not_object");
        continue;
      }
      const r = raw as {
        resource?: unknown;
        mutates?: unknown;
        dependsOn?: unknown;
        isolationScope?: unknown;
        orderIndex?: unknown;
        reason?: unknown;
      };
      if (typeof r.resource !== "string" || r.resource.trim().length === 0) {
        errors.push("relation_missing_resource");
      }
      if (r.mutates !== undefined && !isStringArray(r.mutates)) {
        errors.push("relation_invalid_mutates");
      }
      if (r.dependsOn !== undefined && !isStringArray(r.dependsOn)) {
        errors.push("relation_invalid_dependsOn");
      }
      if (
        r.isolationScope !== undefined &&
        (typeof r.isolationScope !== "string" || !ISOLATION_SCOPES.has(r.isolationScope))
      ) {
        errors.push(`relation_invalid_isolationScope:${String(r.isolationScope)}`);
      }
      if (
        r.orderIndex !== undefined &&
        (typeof r.orderIndex !== "number" ||
          !Number.isInteger(r.orderIndex) ||
          r.orderIndex < 0)
      ) {
        errors.push("relation_invalid_orderIndex");
      }
      if (typeof r.reason !== "string" || r.reason.trim().length === 0) {
        errors.push("relation_missing_reason");
      }
    }
  }

  if (!isRecord(b.suggestedData)) {
    errors.push("missing_suggestedData");
  } else {
    const d = b.suggestedData as Record<string, unknown>;
    if (typeof d.prefix !== "string" || d.prefix.trim().length === 0) {
      errors.push("missing_data_prefix");
    } else if (d.prefix.length > 60) {
      errors.push("data_prefix_too_long");
    }
    for (const key of ["create", "cleanup", "destructive"]) {
      if (!isStringArray(d[key])) errors.push(`invalid_data_${key}`);
    }
  }

  const chars = JSON.stringify(b).length;
  if (chars > BRIEF_LIMITS.briefChars) {
    errors.push(`brief_too_long:${chars}>${BRIEF_LIMITS.briefChars}`);
  }

  const secretText = JSON.stringify(b);
  for (const hit of findBriefSecretViolations(secretText)) {
    errors.push(`secret_detected:${hit}`);
  }

  const stats = briefStats(b);
  if (stats.factCount > 0 && stats.verified === 0) warnings.push("no_verified_facts");
  if (stats.coverageMissing > 0) warnings.push(`coverage_missing:${stats.coverageMissing}`);
  if (stats.unverifiedFacts > 0) warnings.push(`unverified_facts:${stats.unverifiedFacts}`);
  if (Array.isArray(b.behaviors) && b.behaviors.length > 0) {
    const behaviors = b.behaviors as unknown as BriefBehavior[];
    const hasWriteBehavior = behaviors.some(
      (item) =>
        item?.status === "verified" &&
        [
          "create",
          "update",
          "delete",
          "state_transition",
          "calculation",
          "cross_entity",
        ].includes(String(item.kind)),
    );
    const hasCleanup = behaviors.some(
      (item) => item?.kind === "cleanup" && item?.status !== "missing",
    );
    if (hasWriteBehavior && !hasCleanup) {
      warnings.push("cleanup_behavior_not_recorded");
    }
  }

  return { ok: errors.length === 0, errors, warnings, stats };
}

function clip(text: string, max: number): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > max ? `${single.slice(0, Math.max(0, max - 1))}…` : single;
}

function refTag(ref: BriefRef): string {
  return `${ref.kind}:${clip(ref.value, 56)}`;
}

/** Deterministic <=1,200-char digest: navigation + high-signal verified facts. */
export function renderBriefDigest(
  brief: EvidenceBrief,
  opts: { briefId: string; path?: string; max?: number },
): string {
  const max = opts.max ?? BRIEF_LIMITS.digestChars;
  const stats = briefStats(brief);
  const verified = brief.facts.filter((f) => f.grade === "verified");
  const inferred = brief.facts.filter((f) => f.grade === "code_inferred");
  const tail = `\nRead full brief: ${opts.path ?? opts.briefId}`;
  let budget = max - tail.length;
  const lines: string[] = [];
  const push = (line: string): boolean => {
    if (line.length > budget) return false;
    lines.push(line);
    budget -= line.length + 1;
    return true;
  };

  // Structural lines (scope, coverage, behavior gaps, unverified probes) are
  // what orchestration acts on, so reserve space for them before fact samples.
  push(
    `EvidenceBrief ${opts.briefId} v1 | facts=${stats.factCount} verified=${stats.verified} inferred=${stats.codeInferred} unverifiedItems=${brief.unverified.length}`,
  );
  push(`Goal: ${clip(brief.goal, 160)}`);
  push(`Coverage: ${clip(brief.coverage.map((c) => `${c.area}=${c.status}`).join(", "), 240)}`);
  const behaviors = Array.isArray(brief.behaviors) ? brief.behaviors : [];
  if (behaviors.length) {
    const bstats = {
      verified: behaviors.filter((b) => b.status === "verified").length,
      partial: behaviors.filter((b) => b.status === "partial").length,
      missing: behaviors.filter((b) => b.status === "missing").length,
    };
    push(
      `Behaviors(${behaviors.length}): verified=${bstats.verified} partial=${bstats.partial} missing=${bstats.missing}`,
    );
    const gaps = behaviorGapSummary(brief);
    if (
      gaps.missingKinds.length ||
      gaps.shallowAreas.length ||
      gaps.lifecycleAreas.length ||
      gaps.coverageGaps.length
    ) {
      push(
        `BehaviorGaps: kinds=${gaps.missingKinds.join(",") || "-"}; shallowAreas=${
          gaps.shallowAreas.join(",") || "-"
        }; lifecycleAreas=${gaps.lifecycleAreas.join(",") || "-"}; coverage=${
          gaps.coverageGaps.join(",") || "-"
        }`,
      );
    }
  }
  if (brief.unverified.length === 0) {
    push("Unverified: none");
  } else {
    const probes = [...brief.unverified]
      .sort((a, b) => Number(b.neededFrom === "planner_probe") - Number(a.neededFrom === "planner_probe"))
      .slice(0, 3);
    push(
      `Unverified(${brief.unverified.length}): ${clip(
        probes.map((u) => `${u.id}:${clip(u.question, 70)}(${u.neededFrom})`).join("; "),
        300,
      )}`,
    );
  }
  push(
    `Data: prefix=${clip(brief.suggestedData.prefix, 50)}; cleanup=${clip(
      brief.suggestedData.cleanup.slice(0, 2).join(" / ") || "-",
      100,
    )}; destructive=${clip(brief.suggestedData.destructive.slice(0, 1).join(" / ") || "-", 80)}`,
  );
  if (brief.suggestedRelations.length > 0) {
    push(
      `Relations(suggested): ${clip(
        brief.suggestedRelations
          .slice(0, 2)
          .map(
            (r) =>
              `${r.resource} mutates=${(r.mutates ?? []).join(",") || "-"} dependsOn=${
                (r.dependsOn ?? []).join(",") || "-"
              } iso=${r.isolationScope ?? "-"} order=${r.orderIndex ?? "-"}`,
          )
          .join("; "),
        210,
      )}`,
    );
  }
  push(
    `Scope: in=[${clip(brief.scope.in.join("; "), 90)}] out=[${clip(brief.scope.out.join("; "), 70)}]`,
  );
  for (const f of verified.slice(0, 5)) {
    if (!push(`- ${f.id} [${f.refs.slice(0, 1).map(refTag).join("")}] ${clip(f.claim, 138)}`)) break;
  }
  if (verified.length > 5) push(`- +${verified.length - 5} more verified facts in full brief`);
  for (const f of inferred.slice(0, 2)) {
    if (!push(`- ${f.id} [inferred ${f.refs.slice(0, 1).map(refTag).join("")}] ${clip(f.claim, 100)}`)) break;
  }
  const result = `${lines.join("\n")}${tail}`;
  return result.length > max ? result.slice(0, max) : result;
}
