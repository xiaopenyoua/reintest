import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const membershipRole = pgEnum("membership_role", [
  "owner",
  "admin",
  "member",
  "viewer",
]);
export const projectStatus = pgEnum("project_status", ["draft", "created", "archived"]);
export const pendingKind = pgEnum("pending_kind", ["confirm", "question", "secret"]);
export const pendingStatus = pgEnum("pending_status", [
  "proposed",
  "confirmed",
  "rejected",
  "expired",
  "executing",
  "succeeded",
  "failed",
]);
export const planStatus = pgEnum("plan_status", ["draft", "proposed", "applied", "archived"]);
export const executionStatus = pgEnum("execution_status", [
  "dispatching",
  "running",
  "completed",
  "failed",
  "cancelled",
]);
export const caseStatus = pgEnum("case_status", [
  "pending",
  "running",
  "passed",
  "failed",
  "skipped",
]);
export const artifactKind = pgEnum("artifact_kind", [
  "screenshot",
  "html",
  "report",
  "trace",
  "log",
  "yaml",
  "json",
  "video",
]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
};

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    keycloakSub: text("keycloak_sub").notNull(),
    email: text("email"),
    name: text("name"),
    avatarUrl: text("avatar_url"),
    ...timestamps,
  },
  (t) => [uniqueIndex("users_keycloak_sub_uq").on(t.keycloakSub)],
);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps,
});

export const memberships = pgTable(
  "memberships",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: membershipRole("role").notNull().default("member"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").notNull().default("frontend"),
    status: projectStatus("status").notNull().default("draft"),
    instructions: text("instructions"),
    settings: jsonb("settings").$type<Record<string, unknown>>().default({}).notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("projects_workspace_idx").on(t.workspaceId)],
);

export const environments = pgTable(
  "environments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    baseUrl: text("base_url").notNull(),
    authType: text("auth_type").notNull().default("none"),
    variables: jsonb("variables").$type<Record<string, unknown>>().default({}).notNull(),
    /** Multi-role accounts defined inside this environment: [{ name, description? }] */
    roles: jsonb("roles")
      .$type<Array<{ name: string; description?: string }>>()
      .default([])
      .notNull(),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("environments_project_idx").on(t.projectId)],
);

export const secrets = pgTable(
  "secrets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    environmentId: uuid("environment_id").references(() => environments.id, {
      onDelete: "cascade",
    }),
    /** Environment role this credential belongs to ("default" = legacy single account). */
    role: text("role").notNull().default("default"),
    kind: text("kind").notNull(),
    ciphertext: text("ciphertext").notNull(),
    iv: text("iv").notNull(),
    last4: text("last4"),
    ...timestamps,
  },
  (t) => [
    index("secrets_workspace_idx").on(t.workspaceId),
    index("secrets_env_role_idx").on(t.environmentId, t.role),
  ],
);

export const repoConnections = pgTable("repo_connections", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  provider: text("provider").notNull().default("gitea"),
  baseUrl: text("base_url").notNull(),
  tokenCiphertext: text("token_ciphertext"),
  status: text("status").notNull().default("active"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps,
});

export const repoSnapshots = pgTable(
  "repo_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    repoFullName: text("repo_full_name").notNull(),
    defaultBranch: text("default_branch").notNull(),
    commitSha: text("commit_sha").notNull(),
    tree: jsonb("tree").$type<unknown>(),
    summary: jsonb("summary").$type<Record<string, unknown>>(),
    ...timestamps,
  },
  (t) => [index("repo_snapshots_project_idx").on(t.projectId)],
);

export const agentSessions = pgTable(
  "agent_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    environmentId: uuid("environment_id").references(() => environments.id, {
      onDelete: "set null",
    }),
    title: text("title"),
    model: text("model"),
    runtime: text("runtime").notNull().default("codex"),
    runtimeSessionId: text("runtime_session_id"),
    agentSnapshot: jsonb("agent_snapshot").$type<Record<string, unknown>>(),
    runtimeSessionFile: text("runtime_session_file"),
    status: text("status").notNull().default("idle"),
    stopReason: text("stop_reason"),
    lastSeq: integer("last_seq").notNull().default(0),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("agent_sessions_project_idx").on(t.projectId)],
);

export const agents = pgTable(
  "agents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    system: text("system").notNull().default("generation"),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    runtime: text("runtime").notNull().default("codex"),
    model: text("model"),
    soul: text("soul").notNull().default(""),
    tools: jsonb("tools").$type<string[]>().default([]).notNull(),
    subagents: jsonb("subagents")
      .$type<Array<{ key: string; description: string }>>()
      .default([])
      .notNull(),
    isOrchestrator: boolean("is_orchestrator").notNull().default(false),
    isBuiltin: boolean("is_builtin").notNull().default(false),
    isCustomized: boolean("is_customized").notNull().default(false),
    enabled: boolean("enabled").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("agents_workspace_key_uq").on(t.workspaceId, t.key),
    index("agents_workspace_idx").on(t.workspaceId),
    uniqueIndex("agents_one_orchestrator_per_system_uq")
      .on(t.workspaceId, t.system)
      .where(sql`"is_orchestrator" = true`),
    check("agents_system_ck", sql`"system" in ('generation', 'execution')`),
    check("agents_runtime_ck", sql`"runtime" = 'codex'`),
    check("agents_tools_array_ck", sql`jsonb_typeof("tools") = 'array'`),
    check("agents_subagents_array_ck", sql`jsonb_typeof("subagents") = 'array'`),
  ],
);

export const sessionEvents = pgTable(
  "session_events",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => agentSessions.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    actor: text("actor"),
    schemaVersion: integer("schema_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.seq] }),
    index("session_events_created_idx").on(t.createdAt),
  ],
);

export const pendingActions = pgTable(
  "pending_actions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => agentSessions.id, { onDelete: "cascade" }),
    assistantMessageId: text("assistant_message_id"),
    toolCallId: text("tool_call_id").notNull(),
    toolName: text("tool_name").notNull(),
    kind: pendingKind("kind").notNull(),
    args: jsonb("args").$type<Record<string, unknown>>().notNull(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    display: jsonb("display").$type<Record<string, unknown>>(),
    status: pendingStatus("status").notNull().default("proposed"),
    version: integer("version").notNull().default(0),
    attempt: integer("attempt").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    effectRef: text("effect_ref"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("pending_actions_session_tool_uq").on(t.sessionId, t.toolCallId),
    uniqueIndex("pending_actions_one_proposed_uq")
      .on(t.sessionId)
      .where(sql`"status" = 'proposed'`),
    index("pending_actions_session_status_idx").on(t.sessionId, t.status),
  ],
);

export const toolAttempts = pgTable(
  "tool_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => agentSessions.id, { onDelete: "cascade" }),
    assistantMessageId: text("assistant_message_id"),
    toolCallId: text("tool_call_id").notNull(),
    toolName: text("tool_name").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").notNull().default("started"),
    effectRef: text("effect_ref"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("tool_attempts_idempotency_uq").on(t.idempotencyKey)],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    scope: text("scope").notNull(),
    key: text("key").notNull(),
    status: text("status").notNull().default("started"),
    response: jsonb("response").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.scope, t.key] })],
);

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    activeVersion: integer("active_version").notNull().default(0),
    activeHash: text("active_hash"),
    ...timestamps,
  },
  (t) => [uniqueIndex("plans_project_uq").on(t.projectId)],
);

export const planVersions = pgTable(
  "plan_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    hash: text("hash").notNull(),
    strategy: jsonb("strategy").$type<Record<string, unknown>>(),
    variables: jsonb("variables").$type<Record<string, unknown>>(),
    status: planStatus("status").notNull().default("draft"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("plan_versions_plan_version_uq").on(t.planId, t.version)],
);

export const testCases = pgTable(
  "test_cases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    planVersionId: uuid("plan_version_id")
      .notNull()
      .references(() => planVersions.id, { onDelete: "cascade" }),
    caseKey: text("case_key").notNull(),
    semanticHash: text("semantic_hash"),
    slug: text("slug"),
    title: text("title").notNull(),
    description: text("description"),
    priority: text("priority"),
    categorySlug: text("category_slug"),
    /** Environment role required to execute this case (null → environment default role). */
    role: text("role"),
    runSettings: jsonb("run_settings").$type<Record<string, unknown>>(),
    generatedCode: text("generated_code"),
    codeGeneratedAt: timestamp("code_generated_at", { withTimezone: true }),
    /**
     * Script artifact state (optimization 002): missing | generated_unverified
     * | validated | failed | environment_blocked.
     */
    scriptStatus: text("script_status"),
    scriptFailureKind: text("script_failure_kind"),
    scriptDiagnostics: jsonb("script_diagnostics").$type<Record<string, unknown>>(),
    scriptCodeHash: text("script_code_hash"),
    scriptValidatedAt: timestamp("script_validated_at", { withTimezone: true }),
    scriptValidationEnv: text("script_validation_env"),
    isIntegration: boolean("is_integration").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("test_cases_version_key_uq").on(t.planVersionId, t.caseKey)],
);

export const testCaseSteps = pgTable(
  "test_case_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    testCaseId: uuid("test_case_id")
      .notNull()
      .references(() => testCases.id, { onDelete: "cascade" }),
    stepIndex: integer("step_index").notNull(),
    stepId: text("step_id"),
    type: text("type").notNull(),
    description: text("description").notNull(),
    inputSpec: jsonb("input_spec").$type<Record<string, unknown>>(),
  },
  (t) => [uniqueIndex("test_case_steps_case_index_uq").on(t.testCaseId, t.stepIndex)],
);

export const evalExperiments = pgTable(
  "eval_experiments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    name: text("name").notNull(),
    gitSha: text("git_sha").notNull().default("unknown"),
    fixtureId: text("fixture_id").notNull().default("adhoc"),
    fixtureVersion: integer("fixture_version").notNull().default(1),
    modelConfig: jsonb("model_config")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("eval_experiments_workspace_tag_uq").on(t.workspaceId, t.tag)],
);

export const executions = pgTable(
  "executions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    environmentId: uuid("environment_id").references(() => environments.id, {
      onDelete: "set null",
    }),
    status: executionStatus("status").notNull().default("dispatching"),
    epoch: integer("epoch").notNull().default(1),
    expectedCount: integer("expected_count").notNull().default(0),
    completedCount: integer("completed_count").notNull().default(0),
    stats: jsonb("stats").$type<Record<string, unknown>>(),
    idempotencyKey: text("idempotency_key"),
    runSource: text("run_source").notNull().default("manual"),
    scheduleId: uuid("schedule_id"),
    scheduleRunId: uuid("schedule_run_id"),
    testListId: uuid("test_list_id"),
    experimentId: uuid("experiment_id").references(() => evalExperiments.id, {
      onDelete: "set null",
    }),
    planVersionId: uuid("plan_version_id").references(() => planVersions.id, {
      onDelete: "set null",
    }),
    relationHash: text("relation_hash"),
    sourcePath: text("source_path"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("executions_project_idx").on(t.projectId),
    index("executions_test_list_idx").on(t.testListId),
    index("executions_experiment_idx").on(t.experimentId),
  ],
);

export const executionCaseResults = pgTable(
  "execution_case_results",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    executionId: uuid("execution_id")
      .notNull()
      .references(() => executions.id, { onDelete: "cascade" }),
    epoch: integer("epoch").notNull().default(1),
    caseKey: text("case_key").notNull(),
    artifactId: uuid("artifact_id"),
    status: caseStatus("status").notNull().default("pending"),
    failureClass: text("failure_class"),
    failureSignature: text("failure_signature"),
    failureError: text("failure_error"),
    failureCause: text("failure_cause"),
    failureFixPrompt: text("failure_fix_prompt"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    retryCount: integer("retry_count").notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex("execution_case_results_exec_case_uq").on(t.executionId, t.caseKey)],
);

export const evalCodegenRuns = pgTable(
  "eval_codegen_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    executionId: uuid("execution_id")
      .notNull()
      .references(() => executions.id, { onDelete: "cascade" }),
    caseKey: text("case_key").notNull(),
    caseResultId: uuid("case_result_id").references(() => executionCaseResults.id, {
      onDelete: "cascade",
    }),
    reused: boolean("reused").notNull().default(false),
    semanticHash: text("semantic_hash"),
    model: text("model"),
    initialStaticOk: boolean("initial_static_ok"),
    staticAttempts: integer("static_attempts").notNull().default(0),
    firstVerifyOk: boolean("first_verify_ok"),
    repairRounds: integer("repair_rounds").notNull().default(0),
    finalOk: boolean("final_ok").notNull().default(false),
    tokensInput: integer("tokens_input"),
    tokensOutput: integer("tokens_output"),
    tokensCacheRead: integer("tokens_cache_read"),
    tokensReasoning: integer("tokens_reasoning"),
    tokensTotal: integer("tokens_total"),
    stages: jsonb("stages").$type<unknown[]>().notNull().default([]),
    durationMs: integer("duration_ms"),
    errorClass: text("error_class"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("eval_codegen_runs_execution_case_uq").on(t.executionId, t.caseKey),
    index("eval_codegen_runs_execution_idx").on(t.executionId),
  ],
);

export const evalEvents = pgTable(
  "eval_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    experimentId: uuid("experiment_id").references(() => evalExperiments.id, {
      onDelete: "set null",
    }),
    executionId: uuid("execution_id").references(() => executions.id, {
      onDelete: "cascade",
    }),
    sessionId: uuid("session_id").references(() => agentSessions.id, {
      onDelete: "set null",
    }),
    caseKey: text("case_key"),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("eval_events_experiment_type_idx").on(t.experimentId, t.type, t.createdAt),
    index("eval_events_execution_idx").on(t.executionId, t.createdAt),
  ],
);

export const projectContext = pgTable(
  "project_context",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    summary: text("summary").notNull(),
    sourceRef: text("source_ref"),
    confidence: text("confidence").notNull().default("observed"),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    status: text("status").notNull().default("active"),
    source: text("source").notNull().default("agent"),
    agentKey: text("agent_key"),
    version: integer("version").notNull().default(1),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("project_context_active_uq")
      .on(t.projectId, t.category, t.title)
      .where(sql`"status" = 'active'`),
    uniqueIndex("project_context_proposed_uq")
      .on(t.projectId, t.category, t.title)
      .where(sql`"status" = 'proposed'`),
    index("project_context_project_idx").on(t.projectId),
    index("project_context_status_idx").on(t.projectId, t.status),
    check(
      "project_context_status_ck",
      sql`"status" in ('active', 'proposed', 'rejected', 'stale', 'archived')`,
    ),
    check("project_context_source_ck", sql`"source" in ('agent', 'user', 'system')`),
    check(
      "project_context_confidence_ck",
      sql`"confidence" in ('verified', 'observed', 'hypothesis')`,
    ),
  ],
);

export const projectMemoryWriteEvents = pgTable(
  "project_memory_write_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    entryId: uuid("entry_id"),
    category: text("category").notNull(),
    title: text("title").notNull(),
    operation: text("operation").notNull(),
    decision: text("decision").notNull(),
    reasons: jsonb("reasons").$type<string[]>().default([]).notNull(),
    contentHash: text("content_hash"),
    actorKind: text("actor_kind").notNull(),
    actorId: text("actor_id"),
    agentKey: text("agent_key"),
    agentRunId: text("agent_run_id"),
    sessionId: text("session_id"),
    toolCallId: text("tool_call_id"),
    sourceRef: text("source_ref"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("project_memory_write_events_project_idx").on(t.projectId, t.createdAt),
    index("project_memory_write_events_run_idx").on(t.agentRunId),
    index("project_memory_write_events_session_idx").on(t.sessionId),
  ],
);

export const healRuns = pgTable(
  "heal_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    executionId: uuid("execution_id")
      .notNull()
      .references(() => executions.id, { onDelete: "cascade" }),
    caseResultId: uuid("case_result_id")
      .notNull()
      .references(() => executionCaseResults.id, { onDelete: "cascade" }),
    caseKey: text("case_key").notNull(),
    sessionId: uuid("session_id").references(() => agentSessions.id, {
      onDelete: "set null",
    }),
    entry: text("entry").notNull().default("button"),
    status: text("status").notNull().default("queued"),
    classification: text("classification"),
    reason: text("reason"),
    round: integer("round").notNull().default(0),
    /** One run-page click or one chat turn: Healer round limits apply inside it only. */
    budgetKey: text("budget_key"),
    planVersionId: uuid("plan_version_id").references(() => planVersions.id, {
      onDelete: "set null",
    }),
    verifyExecutionId: uuid("verify_execution_id").references(() => executions.id, {
      onDelete: "set null",
    }),
    verifyCaseResultId: uuid("verify_case_result_id").references(
      () => executionCaseResults.id,
      { onDelete: "set null" },
    ),
    error: text("error"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("heal_runs_project_case_idx").on(t.projectId, t.caseKey),
    index("heal_runs_case_result_idx").on(t.caseResultId),
    index("heal_runs_budget_case_idx").on(t.budgetKey, t.caseResultId),
    uniqueIndex("heal_runs_one_active_uq")
      .on(t.caseResultId)
      .where(sql`"status" in ('queued', 'running', 'verifying', 'awaiting_approval')`),
    check(
      "heal_runs_status_ck",
      sql`"status" in ('queued', 'running', 'verifying', 'awaiting_approval', 'completed', 'failed', 'skipped', 'escalated')`,
    ),
  ],
);

export const resultSteps = pgTable(
  "result_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    caseResultId: uuid("case_result_id")
      .notNull()
      .references(() => executionCaseResults.id, { onDelete: "cascade" }),
    stepIndex: integer("step_index").notNull(),
    plannedType: text("planned_type"),
    actualAction: text("actual_action"),
    status: text("status").notNull().default("pending"),
    screenshotPath: text("screenshot_path"),
    htmlPath: text("html_path"),
    pageUrl: text("page_url"),
    pageTitle: text("page_title"),
    durationMs: integer("duration_ms"),
  },
  (t) => [index("result_steps_case_idx").on(t.caseResultId)],
);

export const executionTouches = pgTable(
  "execution_touches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    caseResultId: uuid("case_result_id")
      .notNull()
      .references(() => executionCaseResults.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    pageUrl: text("page_url"),
    pageTitle: text("page_title"),
    action: text("action"),
    elementMeta: jsonb("element_meta").$type<Record<string, unknown>>(),
    screenshotPath: text("screenshot_path"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("execution_touches_case_idx").on(t.caseResultId)],
);

export const executionCaseGroundings = pgTable(
  "execution_case_groundings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    executionId: uuid("execution_id")
      .notNull()
      .references(() => executions.id, { onDelete: "cascade" }),
    caseKey: text("case_key").notNull(),
    caseResultId: uuid("case_result_id").references(() => executionCaseResults.id, {
      onDelete: "cascade",
    }),
    grounding: jsonb("grounding").$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("execution_case_groundings_exec_case_idx").on(
      t.executionId,
      t.caseKey,
    ),
  ],
);

export const artifacts = pgTable(
  "artifacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: artifactKind("kind").notNull(),
    path: text("path").notNull(),
    sha256: text("sha256"),
    size: integer("size"),
    mime: text("mime"),
    executionId: uuid("execution_id").references(() => executions.id, {
      onDelete: "cascade",
    }),
    resultId: uuid("result_id").references(() => executionCaseResults.id, {
      onDelete: "cascade",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("artifacts_execution_idx").on(t.executionId)],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, {
      onDelete: "cascade",
    }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    resource: text("resource"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("audit_events_workspace_idx").on(t.workspaceId)],
);

export const testLists = pgTable(
  "test_lists",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("test_lists_workspace_idx").on(t.workspaceId)],
);

export const testListItems = pgTable(
  "test_list_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    listId: uuid("list_id")
      .notNull()
      .references(() => testLists.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    caseKey: text("case_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("test_list_items_uq").on(t.listId, t.projectId, t.caseKey),
    index("test_list_items_list_idx").on(t.listId),
  ],
);

export const testListProjectEnvironments = pgTable(
  "test_list_project_environments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    listId: uuid("list_id")
      .notNull()
      .references(() => testLists.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    environmentId: uuid("environment_id").references(() => environments.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("test_list_project_env_uq").on(t.listId, t.projectId),
    index("test_list_project_env_list_idx").on(t.listId),
  ],
);

export const schedules = pgTable(
  "schedules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    targetType: text("target_type").notNull().default("list"),
    targetId: uuid("target_id").notNull(),
    environmentName: text("environment_name").notNull().default("default"),
    cadence: text("cadence").notNull().default("daily"),
    hour: integer("hour").notNull().default(9),
    minute: integer("minute").notNull().default(0),
    weekday: integer("weekday").notNull().default(1),
    timezone: text("timezone").notNull().default("Asia/Shanghai"),
    autoPauseAfter: integer("auto_pause_after").notNull().default(0),
    consecutiveZeroPass: integer("consecutive_zero_pass").notNull().default(0),
    autoPauseArmedAt: timestamp("auto_pause_armed_at", { withTimezone: true }),
    recipients: text("recipients").array().notNull().default(sql`'{}'::text[]`),
    lastEvaluatedRunId: uuid("last_evaluated_run_id"),
    enabled: boolean("enabled").notNull().default(true),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("schedules_workspace_idx").on(t.workspaceId)],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("api_keys_hash_uq").on(t.keyHash),
    index("api_keys_workspace_idx").on(t.workspaceId),
  ],
);

export const jobOutbox = pgTable(
  "job_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    queueName: text("queue_name").notNull(),
    jobName: text("job_name").notNull(),
    jobId: text("job_id"),
    payload: jsonb("payload").$type<Record<string, unknown>>().default({}).notNull(),
    options: jsonb("options").$type<Record<string, unknown>>().default({}).notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastError: text("last_error"),
    ...timestamps,
  },
  (t) => [
    index("job_outbox_drain_idx").on(t.status, t.nextAttemptAt),
    index("job_outbox_job_id_idx").on(t.jobId),
  ],
);
