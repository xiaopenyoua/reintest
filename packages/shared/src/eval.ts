/**
 * Shared evaluation observability contracts (optimization 002).
 * Service-specific writers persist these types into eval_* tables.
 */

export const EVAL_EVENT_TYPES = [
  "run.dispatched",
  "memory.injected",
  "codegen.case_finished",
  "chain.ready",
  "runner.case_finished",
  "memory.proposed",
  "memory.reviewed",
  "pending.asked",
  "brief.emitted",
  "brief.gap_check",
  "plan.proposed",
  "data.created",
  "data.cleaned",
] as const;

export type EvalEventType = (typeof EVAL_EVENT_TYPES)[number];

export interface EvalEventInput {
  experimentId?: string | null;
  executionId?: string | null;
  sessionId?: string | null;
  caseKey?: string | null;
  type: EvalEventType;
  payload: Record<string, unknown>;
}

export interface EvalExperimentInput {
  workspaceId: string;
  tag: string;
  name?: string;
  gitSha?: string;
  fixtureId?: string;
  fixtureVersion?: number;
  modelConfig?: Record<string, unknown>;
  config?: Record<string, unknown>;
}

export interface EvalCodegenRunInput {
  executionId: string;
  caseKey: string;
  caseResultId?: string | null;
  reused: boolean;
  semanticHash?: string | null;
  model?: string | null;
  initialStaticOk?: boolean | null;
  staticAttempts?: number;
  firstVerifyOk?: boolean | null;
  repairRounds?: number;
  finalOk: boolean;
  tokens?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    reasoning?: number;
    total?: number;
  } | null;
  stages?: unknown[];
  durationMs?: number | null;
  errorClass?: string | null;
  error?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export const EVAL_METRIC_IDS = [
  "S1_group_count",
  "S5_failure_rate",
  "S6_script_regeneration_count",
  "S8_run_source_mix",
  "G1_first_verify_pass_rate",
  "G2_repair_rounds",
  "G3_script_reuse_rate",
  "G4_codegen_duration",
  "G5_generation_tokens",
  "G6_static_validation_reject_rate",
  "M1_memory_truncation_rate",
  "M3_memory_proposal_reject_rate",
  "M4_requery_rate",
  "M5_duplicate_case_rate",
  "M6_discovery_timeout_rate",
  "X1_experiment_attribution",
  "X4_token_usage",
  "X5_flaky_count",
] as const;

export type EvalMetricId = (typeof EVAL_METRIC_IDS)[number];

export interface EvalMetricValue {
  id: EvalMetricId;
  value: number | null;
  numerator?: number | null;
  denominator?: number | null;
  computability: "full" | "partial" | "missing";
  source: string;
  caveats?: string[];
}

export interface EvalSummaryResponse {
  capturedAt: string;
  workspaceId: string;
  experimentTag: string | null;
  sample: {
    executions: number;
    caseResults: number;
    codegenRuns: number;
    events: number;
  };
  metrics: EvalMetricValue[];
  datasets: {
    experiments: number;
    eventTypes: Record<string, number>;
    runSources: Record<string, number>;
  };
}
