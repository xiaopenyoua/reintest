import {
  boolean,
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
    kind: text("kind").notNull(),
    ciphertext: text("ciphertext").notNull(),
    iv: text("iv").notNull(),
    last4: text("last4"),
    ...timestamps,
  },
  (t) => [index("secrets_workspace_idx").on(t.workspaceId)],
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
    title: text("title"),
    model: text("model"),
    piSessionId: text("pi_session_id"),
    piSessionFile: text("pi_session_file"),
    status: text("status").notNull().default("idle"),
    stopReason: text("stop_reason"),
    lastSeq: integer("last_seq").notNull().default(0),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("agent_sessions_project_idx").on(t.projectId)],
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
    ...timestamps,
  },
  (t) => [index("executions_project_idx").on(t.projectId)],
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
    ...timestamps,
  },
  (t) => [uniqueIndex("execution_case_results_exec_case_uq").on(t.executionId, t.caseKey)],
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
    durationMs: integer("duration_ms"),
  },
  (t) => [index("result_steps_case_idx").on(t.caseResultId)],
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
