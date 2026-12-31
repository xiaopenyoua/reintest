/**
 * E2E test-case generation v2 — artifact-first domain model.
 *
 * The desired end result is a reviewable plan of end-to-end natural-language
 * test cases whose pass criteria were derived from evidence observed in the
 * real app. Everything in this module exists to make that artifact traceable
 * back to explicit milestones:
 *
 *   intake -> inventory -> probing -> cleanup -> coverage -> drafting -> review
 *
 * The state is persisted in the session workspace and exposed to the agent
 * through incremental tools (record_inventory / record_behaviors /
 * record_cleanup / get_test_design_status) instead of one large hand-written
 * evidence document.
 */

export const TEST_DESIGN_BEHAVIOR_KINDS = [
  "create",
  "read",
  "search_filter",
  "update",
  "delete",
  "state_transition",
  "calculation",
  "validation",
  "negative",
  "persistence",
  "cross_entity",
  "picker_prefill",
  "conversion",
  "reversal",
  "unsaved_guard",
  "report",
  "auth_session",
  "cleanup",
] as const;

export type TestDesignBehaviorKind = (typeof TEST_DESIGN_BEHAVIOR_KINDS)[number];

export const TEST_DESIGN_BEHAVIOR_STATUSES = [
  "verified",
  "partial",
  "blocked",
  "missing",
] as const;

export type TestDesignBehaviorStatus =
  (typeof TEST_DESIGN_BEHAVIOR_STATUSES)[number];

/** UI capabilities an entity or page was observed to expose. */
export const TEST_DESIGN_CAPABILITIES = [
  "create",
  "list",
  "update",
  "delete",
  "calculation",
  "state_transition",
  "cross_entity",
  "picker",
  "conversion",
  "reversal",
  "validation",
  "negative",
  "search_filter",
  "persistence",
  "unsaved_guard",
  "report",
  "auth_session",
] as const;

export type TestDesignCapability = (typeof TEST_DESIGN_CAPABILITIES)[number];

export interface TestDesignEntity {
  name: string;
  priority: "core" | "secondary";
  listRoute?: string;
  createRoute?: string;
  detailRoutePattern?: string;
  hasList?: boolean;
  hasCreate?: boolean;
  capabilities?: TestDesignCapability[];
  actions?: string[];
  skipReason?: string;
  notes?: string;
}

export interface TestDesignPage {
  route: string;
  title?: string;
  purpose?: string;
}

export interface TestDesignBehaviorEvidence {
  url?: string;
  observed?: string;
  before?: string;
  after?: string;
  values?: Record<string, string | number>;
  refs?: string[];
  toast?: string;
  screenshot?: string;
}

export type TestDesignSourceChannel =
  | "browser"
  | "repo"
  | "doc"
  | "run"
  | "user"
  | "inference";

export interface TestDesignSource {
  channel: TestDesignSourceChannel;
  /** Relative file path / URL / run id / behavior id, etc. */
  ref?: string;
  /** Who observed it: "main" or a native subagent thread id. */
  observer?: string;
}

export type TestDesignConfidence = "high" | "medium" | "low";

export interface TestDesignBehavior {
  id: string;
  entity: string;
  kind: TestDesignBehaviorKind;
  status: TestDesignBehaviorStatus;
  claim: string;
  expected?: string;
  evidence?: TestDesignBehaviorEvidence;
  /** Where the evidence came from; browser observation is required for verified. */
  source?: TestDesignSource;
  confidence?: TestDesignConfidence;
  tags?: string[];
  recordedAt: string;
}

export type TestDesignKnowledgeKind = "unknown" | "hypothesis" | "contradiction";
export type TestDesignKnowledgeStatus =
  | "open"
  | "confirmed"
  | "refuted"
  | "resolved"
  | "blocked";

export interface TestDesignKnowledgeItem {
  id: string;
  kind: TestDesignKnowledgeKind;
  statement: string;
  status: TestDesignKnowledgeStatus;
  /** Open blocking unknowns / open contradictions block the understanding gate. */
  blocking?: boolean;
  entity?: string;
  confidence?: TestDesignConfidence;
  source?: TestDesignSource;
  evidenceRefs?: string[];
  resolution?: string;
  updatedAt: string;
}

export interface TestDesignDraftSlice {
  id: string;
  entities: string[];
  focus?: string;
  families?: string[];
  assignee?: "self" | "subagent";
}

export interface TestDesignDraftStrategy {
  mode: "single" | "parallel";
  slices: TestDesignDraftSlice[];
  reason?: string;
}

export interface TestDesignUnderstanding {
  summary?: string;
  draftStrategy?: TestDesignDraftStrategy;
  updatedAt?: string;
}

/**
 * Exploration-phase work split. Slices are produced by the claim protocol:
 * read-only subagents each claim a set of core entities, and the main agent
 * merges the claims into a mutually exclusive plan before dispatching probes.
 */
export interface TestDesignExplorationSlice {
  id: string;
  entities: string[];
  rationale?: string;
  dependsOn?: string[];
  assignee?: "self" | "subagent";
}

export interface TestDesignExplorationPlan {
  mode: "single" | "parallel";
  slices: TestDesignExplorationSlice[];
  reason?: string;
  updatedAt?: string;
}

export interface TestDesignCleanupRecord {
  marker: string;
  entity?: string;
  name?: string;
  url?: string;
}

export interface TestDesignCleanupCheck {
  marker: string;
  view: string;
  present: boolean;
  evidence?: string;
}

export interface TestDesignCleanupState {
  status: "pending" | "verified" | "blocked";
  records: TestDesignCleanupRecord[];
  checks: TestDesignCleanupCheck[];
  views?: string[];
  notes?: string;
  verifiedMarkers?: string[];
  checkedAt?: string;
}

export interface TestDesignGoal {
  request: string;
  baseUrl?: string;
  scope?: string[];
  assumptions?: string[];
}

export interface TestDesignCaseTrace {
  caseKey: string;
  title: string;
  category?: string;
  priority?: string;
  role?: string | null;
  behaviorRefs: string[];
  mutates?: string[];
  updatedAt: string;
}

export interface TestDesignState {
  version: 1;
  sessionId: string;
  goal: TestDesignGoal;
  auth?: {
    required: boolean;
    mode?: string;
    notes?: string;
  };
  conventions?: string[];
  pages: TestDesignPage[];
  entities: TestDesignEntity[];
  behaviors: TestDesignBehavior[];
  knowledge: TestDesignKnowledgeItem[];
  understanding: TestDesignUnderstanding;
  explorationPlan?: TestDesignExplorationPlan;
  cleanup: TestDesignCleanupState;
  cases: TestDesignCaseTrace[];
  updatedAt: string;
}

export interface TestDesignRequirementStatus {
  entity: string;
  kind: TestDesignBehaviorKind;
  status: "covered" | "blocked" | "partial" | "missing";
  behaviors: string[];
  reason?: string;
}

export interface TestDesignGap {
  entity: string;
  kind: TestDesignBehaviorKind;
  reason: string;
  suggestedProbe: string;
}

export interface TestDesignMilestone {
  id:
    | "intake"
    | "inventory"
    | "probing"
    | "cleanup"
    | "understanding"
    | "drafting"
    | "review";
  status: "pending" | "passed" | "blocked";
  reason: string;
}

export interface TestDesignUnderstandingStatus {
  status: "pending" | "blocked" | "passed";
  summary?: string;
  blockers: string[];
  openBlocking: number;
  openContradictions: number;
  openUnknowns: number;
  draftStrategy?: TestDesignDraftStrategy;
  reason: string;
}

export interface TestDesignStatus {
  state: TestDesignState;
  milestones: TestDesignMilestone[];
  understanding: TestDesignUnderstandingStatus;
  requirements: TestDesignRequirementStatus[];
  gaps: TestDesignGap[];
  cleanup: {
    status: "not_required" | "pending" | "verified" | "blocked";
    ownedMarkers: string[];
    ownedUrls: string[];
    pendingMarkers: string[];
    stale: boolean;
    views: string[];
    notes?: string;
  };
  caseCoverage: {
    total: number;
    verifiedBehaviors: number;
    coveredBehaviors: string[];
    uncoveredBehaviors: string[];
    invalidBehaviorRefs: Array<{ caseKey: string; behaviorRef: string }>;
  };
  inventory: {
    navigationRoutes: string[];
    unmappedNavRoutes: Array<{ route: string; title?: string }>;
  };
  explorationPlan: {
    recorded: boolean;
    mode?: "single" | "parallel";
    slices: number;
    coreEntities: number;
    uncovered: string[];
    duplicated: string[];
    unknownEntities: string[];
    crossSliceDependencies: string[];
  };
  nextActions: string[];
}

export function emptyTestDesignState(
  sessionId: string,
  goal?: Partial<TestDesignGoal>,
): TestDesignState {
  return {
    version: 1,
    sessionId,
    goal: {
      request: goal?.request ?? "",
      ...(goal?.baseUrl ? { baseUrl: goal.baseUrl } : {}),
      ...(goal?.scope ? { scope: goal.scope } : {}),
      ...(goal?.assumptions ? { assumptions: goal.assumptions } : {}),
    },
    pages: [],
    entities: [],
    behaviors: [],
    knowledge: [],
    understanding: {},
    cleanup: {
      status: "pending",
      records: [],
      checks: [],
    },
    cases: [],
    updatedAt: new Date().toISOString(),
  };
}
