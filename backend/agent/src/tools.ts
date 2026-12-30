import { createHash } from "node:crypto";
import { Type } from "typebox";
import type { ToolDefinition } from "./tool-types.js";
import { and, desc, eq, inArray, lt, ne, or, sql } from "drizzle-orm";
import { caseSemanticHash } from "@reintest/shared/test-case-hash";
import {
  DEFAULT_ROLE_NAME,
  classifyMissingInfo,
  defaultAccountContext,
  environmentRoleNames,
  isAccountOrAuthQuestion,
  normalizeEnvironmentRoles,
  normalizeRoleKey,
  validateCaseAccountBoundary,
  type BoundaryViolation,
  type GateContext,
} from "@reintest/shared";
import {
  agentSessions,
  artifacts,
  environments,
  executionCaseResults,
  executionTouches,
  executions,
  planVersions,
  plans,
  projectContext,
  projects,
  repoSnapshots,
  resultSteps,
  secrets,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { db } from "./db.js";
import { appendAgentEvent, insertPendingAction } from "./pending.js";
import { closeBrowser } from "./browser.js";
import { recordAgentEvalEvent } from "./eval.js";
import { loadEnvironmentContext } from "./environment-context.js";
import { encryptSecret } from "./crypto.js";
import {
  checkCaseOverlap,
  type OverlapCase,
  type OverlapWarning,
} from "./agents/test-case-overlap.js";
import { buildQuestionA2UI } from "./a2ui.js";
import {
  recordSubmittedCases,
  validateCaseContract,
  writeTestCaseArtifacts,
} from "./test-design/tools.js";

const echoParams = Type.Object({
  text: Type.String(),
});

export const echoTool: ToolDefinition<typeof echoParams> = {
  name: "echo",
  label: "Echo",
  description: "Echo the given text back. Use this to verify the tool loop.",
  parameters: echoParams,
  async execute(_toolCallId, params) {
    return {
      content: [{ type: "text", text: params.text }],
      details: { echoed: true },
    };
  },
};

function pendingResult(id: string): string {
  return `Pending user confirmation (action ${id}). Stop and do not retry.`;
}

function blockedResult(id: string) {
  return {
    content: [
      {
        type: "text" as const,
        text: `Another action (action ${id}) is already waiting for the user. Stop and wait for the current card.`,
      },
    ],
    details: { pendingActionId: id, status: "proposed" },
    isError: true,
  };
}

const testAccountParams = Type.Object({
  username: Type.String({ minLength: 1, maxLength: 300 }),
  loginUrl: Type.Optional(Type.String({ maxLength: 2000 })),
});

const createProjectParams = Type.Object({
  name: Type.String(),
  baseUrl: Type.String(),
  testAccount: Type.Optional(testAccountParams),
});

/**
 * create_project only ever writes a pending_actions row. The project and its
 * default environment are created later by the API when the user confirms.
 */
export function createCreateProjectTool(
  sessionId: string,
): ToolDefinition<typeof createProjectParams> {
  return {
    name: "create_project",
    label: "Create project",
    description:
      "Propose creating a project. Call this once the name and base URL are known; the user must confirm before anything is created. For session-first new sessions where get_project_info reports an auto-created draft (status='draft'), this confirmation promotes that draft and creates its environment — do not treat the draft as an existing project. Pass testAccount.username/loginUrl only when the user already gave the username; never include a password. If login is required, collect the password after creation with request_secret (secure card).",
    parameters: createProjectParams,
    async execute(toolCallId, params) {
      const username = params.testAccount?.username.trim() ?? "";
      const account = params.testAccount
        ? {
            username,
            requiresPassword: Boolean(username),
            ...(params.testAccount.loginUrl?.trim()
              ? { loginUrl: params.testAccount.loginUrl.trim() }
              : {}),
          }
        : undefined;
      const result = await insertPendingAction({
        sessionId,
        toolCallId,
        toolName: "create_project",
        kind: "confirm",
        args: {
          name: params.name,
          baseUrl: params.baseUrl,
          ...(account ? { testAccount: account } : {}),
        },
        display: {
          title: `Ready to create ${params.name}`,
          name: params.name,
          type: "frontend",
          baseUrl: params.baseUrl,
          environmentName: "Default",
          ...(account
            ? {
                testAccount: {
                  username: account.username,
                  requiresPassword: account.requiresPassword,
                  ...(account.loginUrl ? { loginUrl: account.loginUrl } : {}),
                },
              }
            : {}),
        },
      });
      if (result.blockedBy) return blockedResult(result.blockedBy);
      await appendAgentEvent(sessionId, "panel_state", { tab: "setup", expanded: true });
      return {
        content: [{ type: "text", text: pendingResult(result.row.id) }],
        details: { pendingActionId: result.row.id, status: "proposed" },
      };
    },
  };
}

const roleEntrySchema = Type.Union([
  Type.String({ minLength: 1, maxLength: 60 }),
  Type.Object({
    name: Type.String({ minLength: 1, maxLength: 60 }),
    description: Type.Optional(Type.String({ maxLength: 200 })),
  }),
]);

const updateEnvironmentParams = Type.Object({
  environmentId: Type.Optional(Type.String({ format: "uuid" })),
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
  baseUrl: Type.Optional(Type.String({ maxLength: 2000 })),
  variables: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  roles: Type.Optional(
    Type.Array(roleEntrySchema, {
      description:
        'Roles that exist inside this one environment, e.g. ["admin","member"] or [{name:"admin",description:"..."}]. One environment per app supplies all roles; runs select one environment.',
    }),
  ),
  testAccount: Type.Optional(
    Type.Object({
      username: Type.String({ minLength: 1, maxLength: 300 }),
      loginUrl: Type.Optional(Type.String({ maxLength: 2000 })),
    }),
  ),
  makeCurrent: Type.Optional(Type.Boolean()),
});

/**
 * Write the project environment from the conversation. Secrets are never
 * accepted here: the password is collected separately by request_secret.
 */
export function createUpdateEnvironmentTool(
  sessionId: string,
): ToolDefinition<typeof updateEnvironmentParams> {
  return {
    name: "update_environment",
    label: "Update environment",
    description:
      "Create or update a project test environment (name, URL, variables, roles, username/loginUrl). Use it when the user provides a missing username/login URL or environment variable, or asks to create/edit an environment. Roles live inside ONE environment: pass roles (e.g. [\"admin\",\"member\"] or [{name,description}]) to declare the roles the app supports; one environment (baseUrl) supplies all roles and runs select that single environment. Use update_environment(roles) on the current/new environment, then collect each role's password with request_secret(environmentName, role). A session-first draft project (status='draft') must be confirmed through create_project first — the confirmation creates its default environment. Never accept or put a password in tool arguments: call request_secret to collect the password on a secure card.",
    parameters: updateEnvironmentParams,
    async execute(_toolCallId, params) {
      const [session] = await db
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      if (!session?.projectId) {
        return {
          content: [
            {
              type: "text",
              text: "No project is attached to this session. Call create_project and confirm it first.",
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
      const [project] = await db
        .select({ status: projects.status })
        .from(projects)
        .where(eq(projects.id, session.projectId))
        .limit(1);
      if (project?.status === "draft") {
        return {
          content: [
            {
              type: "text",
              text: "This session's project is still an unconfirmed draft (status='draft'). Call create_project to submit the creation confirmation card first; the confirmed project and its default environment are created together. Do not configure the draft's environment directly.",
            },
          ],
          details: { ok: false, code: "project_draft" },
          isError: true,
        } as never;
      }
      const rows = await db
        .select()
        .from(environments)
        .where(eq(environments.projectId, session.projectId));
      const requestedName = params.name?.trim();
      let environment = params.environmentId
        ? rows.find((row) => row.id === params.environmentId)
        : requestedName
          ? rows.find((row) => row.name === requestedName)
          : session.environmentId
            ? rows.find((row) => row.id === session.environmentId)
            : rows.length === 1
              ? rows[0]
              : undefined;
      if (!environment) {
        if (!requestedName) {
          return {
            content: [
              {
                type: "text",
                text: "Environment not found. Pass name (and baseUrl) to create one.",
              },
            ],
            details: { ok: false },
            isError: true,
          } as never;
        }
        const [created] = await db
          .insert(environments)
          .values({
            projectId: session.projectId,
            name: requestedName,
            baseUrl: params.baseUrl?.trim() ?? "",
            variables: params.variables ?? {},
            roles: normalizeEnvironmentRoles(params.roles),
          })
          .returning();
        if (!created) throw new Error("failed to create environment");
        environment = created;
        if (params.testAccount?.loginUrl?.trim()) {
          const variables = {
            ...((created.variables ?? {}) as Record<string, unknown>),
            login: { url: params.testAccount.loginUrl.trim() },
          };
          const [updated] = await db
            .update(environments)
            .set({ variables, updatedAt: new Date() })
            .where(eq(environments.id, created.id))
            .returning();
          if (updated) environment = updated;
        }
      } else {
        const variables = params.variables
          ? { ...(environment.variables ?? {}), ...params.variables }
          : environment.variables;
        if (params.testAccount?.loginUrl?.trim()) {
          const login =
            variables && typeof variables.login === "object" && variables.login
              ? (variables.login as Record<string, unknown>)
              : {};
          variables!.login = { ...login, url: params.testAccount.loginUrl.trim() };
        }
        const [updated] = await db
          .update(environments)
          .set({
            ...(params.name?.trim() ? { name: params.name.trim() } : {}),
            ...(params.baseUrl !== undefined
              ? { baseUrl: params.baseUrl.trim() }
              : {}),
            ...(params.roles !== undefined
              ? { roles: normalizeEnvironmentRoles(params.roles) }
              : {}),
            variables,
            updatedAt: new Date(),
          })
          .where(eq(environments.id, environment.id))
          .returning();
        if (updated) environment = updated;
      }

      let hasPassword = false;
      if (params.testAccount?.username.trim()) {
        const username = params.testAccount.username.trim();
        const encryptedUsername = encryptSecret(username);
        await db.transaction(async (tx) => {
          const [existingPassword] = await tx
            .select({ id: secrets.id })
            .from(secrets)
            .where(
              and(
                eq(secrets.environmentId, environment!.id),
                eq(secrets.role, DEFAULT_ROLE_NAME),
                eq(secrets.kind, "password"),
              ),
            )
            .limit(1);
          await tx
            .delete(secrets)
            .where(
              and(
                eq(secrets.environmentId, environment!.id),
                eq(secrets.role, DEFAULT_ROLE_NAME),
                eq(secrets.kind, "username"),
              ),
            );
          await tx.insert(secrets).values({
            workspaceId: session.workspaceId,
            environmentId: environment!.id,
            role: DEFAULT_ROLE_NAME,
            kind: "username",
            ciphertext: encryptedUsername.ciphertext,
            iv: encryptedUsername.iv,
          });
          hasPassword = Boolean(existingPassword);
          if (existingPassword) {
            await tx
              .update(environments)
              .set({ authType: "basic", updatedAt: new Date() })
              .where(eq(environments.id, environment!.id));
          }
        });
      }

      const environmentChanged =
        params.makeCurrent !== false && session.environmentId !== environment.id;
      if (params.makeCurrent !== false) {
        await db
          .update(agentSessions)
          .set({ environmentId: environment.id, updatedAt: new Date() })
          .where(eq(agentSessions.id, sessionId));
      }
      if (environmentChanged) {
        // Force the next browser open to authenticate with the newly selected
        // role/environment credentials.
        await closeBrowser(sessionId).catch(() => undefined);
      }
      const context = await loadEnvironmentContext(
        session.projectId,
        environment.id,
      ).catch(() => null);
      const summary = {
        environmentId: environment.id,
        name: environment.name,
        baseUrl: environment.baseUrl,
        roles: environmentRoleNames(environment),
        variables: context?.safeVariables ?? environment.variables,
        testAccount: params.testAccount
          ? {
              username: params.testAccount.username.trim(),
              hasPassword,
            }
          : {
              username: context?.account.username ?? null,
              hasPassword: context?.account.passwordAvailable ?? false,
            },
        isCurrent: params.makeCurrent !== false,
      };
      await appendAgentEvent(sessionId, "environment_updated", {
        environmentId: summary.environmentId,
        name: summary.name,
        baseUrl: summary.baseUrl,
        roles: summary.roles,
        hasPassword,
        isCurrent: summary.isCurrent,
      }).catch(() => undefined);
      return {
        content: [{ type: "text", text: JSON.stringify(summary) }],
        details: { ok: true, ...summary },
      };
    },
  };
}


const requestSecretParams = Type.Object({
  username: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
  loginUrl: Type.Optional(Type.String({ maxLength: 2000 })),
  reason: Type.Optional(Type.String({ maxLength: 500 })),
  environmentId: Type.Optional(Type.String({ format: "uuid" })),
  environmentName: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  role: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 60,
      description:
        'Environment role name whose credentials this card collects (e.g. "admin", "member", or the default role).',
    }),
  ),
});

/**
 * Ask the user to enter the test-account password on a dedicated secret card.
 * The password is posted by the UI straight to the API, never through chat,
 * events, tool arguments or model context.
 */
export function createRequestSecretTool(
  sessionId: string,
): ToolDefinition<typeof requestSecretParams> {
  return {
    name: "request_secret",
    label: "Request test-account password",
    description:
      "Open a secure password card so the user can enter or rotate a test-account password directly into the server. Use this instead of asking for the password in chat. Optionally pass username, loginUrl and reason as hints for the card; never pass the password. Roles live inside ONE environment: for multi-role apps pass environmentId or environmentName (optional, defaults to the current environment) plus role (e.g. \"admin\"/\"member\") so the card binds to that role's credentials; if the role is not declared yet it is appended to the environment roles. Call once per role (separate secure cards). The card result only tells you saved status, role and the last 4 characters.",
    parameters: requestSecretParams,
    async execute(toolCallId, params) {
      const [session] = await db
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      if (!session?.projectId) {
        return {
          content: [
            {
              type: "text",
              text: "No project is attached to this session. Call create_project and confirm it first.",
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
      const rows = await db
        .select()
        .from(environments)
        .where(eq(environments.projectId, session.projectId));
      const requestedEnvironmentId = params.environmentId?.trim();
      const requestedEnvironmentName = params.environmentName?.trim();
      let environment = requestedEnvironmentId
        ? rows.find((row) => row.id === requestedEnvironmentId)
        : requestedEnvironmentName
          ? rows.find(
              (row) =>
                row.name.toLowerCase() === requestedEnvironmentName.toLowerCase(),
            )
          : ((session.environmentId
              ? rows.find((row) => row.id === session.environmentId)
              : undefined) ?? rows[0]);
      if (!environment && (requestedEnvironmentId || requestedEnvironmentName)) {
        return {
          content: [
            {
              type: "text",
              text: `Environment not found for request_secret (${
                requestedEnvironmentId ?? requestedEnvironmentName
              }). Available environments: ${rows
                .map((row) => `${row.name} (${row.id})`)
                .join("; ") || "(none)"}. Use update_environment to create it or pass a valid environmentName.`,
            },
          ],
          details: { ok: false, error: "environment_not_found" },
          isError: true,
        } as never;
      }
      if (!environment) {
        return {
          content: [
            {
              type: "text",
              text: "No environment exists yet. Create/confirm the project or environment first, then call request_secret.",
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
      const username = params.username?.trim() || undefined;
      const loginUrl = params.loginUrl?.trim() || undefined;
      const reason = params.reason?.trim() || undefined;
      const requestedRole = params.role?.trim() || "";
      let roleName: string | undefined;
      if (requestedRole) {
        const currentRoles = normalizeEnvironmentRoles(environment.roles);
        const requestedKey = normalizeRoleKey(requestedRole);
        const matched = currentRoles.find(
          (item) => normalizeRoleKey(item.name) === requestedKey,
        );
        if (matched) {
          roleName = matched.name;
        } else {
          const nextRoles = [...currentRoles, { name: requestedRole }];
          const [updated] = await db
            .update(environments)
            .set({ roles: nextRoles, updatedAt: new Date() })
            .where(eq(environments.id, environment.id))
            .returning();
          if (updated) environment = updated;
          roleName = requestedRole;
        }
      }
      const result = await insertPendingAction({
        sessionId,
        toolCallId,
        toolName: "request_secret",
        kind: "secret",
        args: {
          environmentId: environment.id,
          environmentName: environment.name,
          ...(roleName ? { role: roleName } : {}),
          ...(username ? { username } : {}),
          ...(loginUrl ? { loginUrl } : {}),
          ...(reason ? { reason } : {}),
        },
        display: {
          title: roleName ? `输入测试账号密码（${roleName}）` : "输入测试账号密码",
          environmentId: environment.id,
          environmentName: environment.name,
          ...(roleName ? { role: roleName } : {}),
          baseUrl: environment.baseUrl,
          ...(username ? { username } : {}),
          ...(loginUrl ? { loginUrl } : {}),
          ...(reason ? { reason } : {}),
        },
      });
      if (result.blockedBy) return blockedResult(result.blockedBy);
      return {
        content: [{ type: "text", text: pendingResult(result.row.id) }],
        details: { pendingActionId: result.row.id, status: "proposed" },
      };
    },
  };
}

const questionOption = Type.Object({
  label: Type.String(),
  description: Type.Optional(Type.String()),
  recommended: Type.Optional(Type.Boolean()),
});

const question = Type.Object({
  id: Type.String(),
  header: Type.String(),
  question: Type.String(),
  options: Type.Array(questionOption),
  multiSelect: Type.Optional(Type.Boolean()),
  sensitive: Type.Optional(
    Type.Boolean({
      description:
        "true for credential/sensitive questions; forces structured options only (no free text).",
    }),
  ),
  allowFreeText: Type.Optional(
    Type.Boolean({
      description:
        "Set false (or sensitive true) to hide the free-text answer. Account/login questions always disallow free text.",
    }),
  ),
});

const askUserQuestionParams = Type.Object({
  questions: Type.Array(question),
});

async function sessionProjectId(sessionId: string): Promise<string | null> {
  const [row] = await db
    .select({ projectId: agentSessions.projectId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  return row?.projectId ?? null;
}

async function collectProjectRoleInfo(projectId: string): Promise<{
  envCount: number;
  roles: string[];
  multiRole: boolean;
}> {
  const rows = await db
    .select({
      id: environments.id,
      roles: environments.roles,
      authType: environments.authType,
    })
    .from(environments)
    .where(eq(environments.projectId, projectId));
  const roles = new Set<string>();
  for (const row of rows) {
    const explicit = normalizeEnvironmentRoles(row.roles);
    if (explicit.length) {
      for (const role of explicit) roles.add(role.name);
    } else if (row.authType === "basic") {
      roles.add(DEFAULT_ROLE_NAME);
    }
  }
  const roleList = [...roles];
  return {
    envCount: rows.length,
    roles: roleList,
    multiRole: roleList.length > 1 || rows.length > 1,
  };
}

async function loadQuestionGateContext(
  sessionId: string,
  projectId: string,
): Promise<GateContext | null> {
  const [session] = await db
    .select({ environmentId: agentSessions.environmentId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  const context = await loadEnvironmentContext(
    projectId,
    session?.environmentId ?? null,
  );
  if (!context) return null;
  const roleInfo = await collectProjectRoleInfo(projectId);
  const summary = defaultAccountContext({
    authType: context.authType,
    hasAccount: Boolean(context.account.username),
    hasPassword: Boolean(context.account.passwordAvailable),
    username: context.account.username,
    loginUrl: context.account.loginUrl,
    supportsSelectors: false,
    multiRole: roleInfo.multiRole,
    environmentCount: roleInfo.envCount,
    roles: roleInfo.roles,
  });
  const [memoryRow] = await db
    .select({ id: projectContext.id })
    .from(projectContext)
    .where(eq(projectContext.projectId, projectId))
    .limit(1)
    .catch(() => []);
  const envCount = roleInfo.envCount || 1 + context.others.length;
  return {
    environment: summary,
    authEnvExists: context.authType !== "none",
    hasAccount: summary.hasAccount,
    hasPassword: summary.hasPassword,
    envCount,
    hasProjectMemory: Boolean(memoryRow),
    loginUrl: summary.loginUrl,
    multiRole: roleInfo.multiRole || envCount > 1,
    roles: roleInfo.roles,
  };
}

export function createAskUserQuestionTool(
  sessionId: string,
): ToolDefinition<typeof askUserQuestionParams> {
  return {
    name: "AskUserQuestion",
    label: "Ask user a question",
    description:
      "Ask the user one or more structured questions. The user answers in the UI and the result is returned to you. Account/login questions must use structured options and are rejected when the environment context or secret card already covers them.",
    parameters: askUserQuestionParams,
    async execute(toolCallId, params) {
      const projectId = await sessionProjectId(sessionId);
      if (projectId) {
        const gateContext = await loadQuestionGateContext(
          sessionId,
          projectId,
        ).catch(() => null);
        if (gateContext) {
          for (const item of params.questions) {
            const gate = classifyMissingInfo(
              {
                id: item.id,
                header: item.header,
                question: item.question,
                options: item.options,
                sensitive: item.sensitive,
                allowFreeText: item.allowFreeText,
              },
              gateContext,
            );
            if (
              gate.disposition === "covered_by_context" ||
              gate.disposition === "must_use_secret_card" ||
              gate.disposition === "must_use_update_env" ||
              gate.disposition === "blocked_by_account_boundary"
            ) {
              return {
                content: [
                  {
                    type: "text" as const,
                    text: JSON.stringify({
                      ok: false,
                      error: "question_not_allowed",
                      disposition: gate.disposition,
                      reason: gate.reason,
                      target: gate.target ?? null,
                      questionId: item.id,
                      hint:
                        gate.disposition === "must_use_secret_card"
                          ? "Call request_secret (secure card) instead of AskUserQuestion."
                          : gate.disposition === "must_use_update_env"
                            ? "Use update_environment directly."
                            : gate.disposition === "blocked_by_account_boundary"
                              ? "Explain the single-account boundary to the user; do not collect a second account."
                              : "The environment context already covers this; continue without asking.",
                    }),
                  },
                ],
                details: {
                  ok: false,
                  error: "question_not_allowed",
                  disposition: gate.disposition,
                },
                isError: true,
              } as never;
            }
          }
        }
      }
      const questions = params.questions.map((item) => {
        const accountQuestion = isAccountOrAuthQuestion(
          `${item.header} ${item.question}`,
        );
        const allowFreeText =
          item.sensitive === true || accountQuestion
            ? false
            : item.allowFreeText;
        return {
          ...item,
          ...(allowFreeText === undefined ? {} : { allowFreeText }),
        };
      });
      const surfaceId = `ask_${String(toolCallId).replace(/[^A-Za-z0-9_]/g, "_").slice(0, 48)}`;
      const a2ui = buildQuestionA2UI(
        surfaceId,
        questions as Array<{
          id: string;
          header?: string;
          question?: string;
          options?: Array<{ label: string; description?: string; recommended?: boolean }>;
          multiSelect?: boolean;
          sensitive?: boolean;
          allowFreeText?: boolean;
        }>,
      );
      const result = await insertPendingAction({
        sessionId,
        toolCallId,
        toolName: "AskUserQuestion",
        kind: "question",
        args: { questions },
        display: {
          questions,
          a2ui: {
            surfaceId: a2ui.surfaceId,
            catalogId: a2ui.catalogId,
            messages: a2ui.messages,
          },
        },
      });
      if (result.blockedBy) return blockedResult(result.blockedBy);
      return {
        content: [{ type: "text", text: pendingResult(result.row.id) }],
        details: { pendingActionId: result.row.id, status: "proposed" },
      };
    },
  };
}


const panelParams = Type.Object({
  tab: Type.Union([Type.Literal("setup"), Type.Literal("exploration"), Type.Literal("plan")]),
  expanded: Type.Optional(Type.Boolean()),
});

export function createControlPanelTool(sessionId: string): ToolDefinition<typeof panelParams> {
  return {
    name: "control_panel",
    label: "Control right panel",
    description:
      "Select the right-panel tab and optionally expand or collapse it. Use setup when proposing a project, exploration while learning the app, and plan when proposing tests.",
    parameters: panelParams,
    async execute(_toolCallId, params) {
      await appendAgentEvent(sessionId, "panel_state", {
        tab: params.tab,
        ...(params.expanded === undefined ? {} : { expanded: params.expanded }),
      });
      return {
        content: [
          {
            type: "text",
            text: `Right panel switched to ${params.tab}${params.expanded === false ? " (collapsed)" : params.expanded === true ? " (expanded)" : ""}.`,
          },
        ],
        details: { tab: params.tab, expanded: params.expanded },
      };
    },
  };
}

const contextParams = Type.Object({});

const listRunsParams = Type.Object({
  status: Type.Optional(
    Type.Union([
      Type.Literal("dispatching"),
      Type.Literal("running"),
      Type.Literal("completed"),
      Type.Literal("failed"),
      Type.Literal("cancelled"),
    ]),
  ),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
});

const testRunParams = Type.Object({
  runId: Type.String({ minLength: 1 }),
  status: Type.Optional(
    Type.Union([
      Type.Literal("pending"),
      Type.Literal("running"),
      Type.Literal("passed"),
      Type.Literal("failed"),
      Type.Literal("skipped"),
    ]),
  ),
  caseKey: Type.Optional(Type.String({ minLength: 1 })),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 200 })),
  offset: Type.Optional(Type.Number({ minimum: 0 })),
});

const caseResultParams = Type.Object({
  runId: Type.String({ minLength: 1 }),
  caseKey: Type.String({ minLength: 1 }),
});

export function createListTestRunsTool(
  sessionId: string,
): ToolDefinition<typeof listRunsParams> {
  return {
    name: "list_test_runs",
    label: "List test runs",
    description:
      "List recent test runs for the current project with status, timestamps, source and per-run pass/fail counts. Supports status filter and limit (default 10, max 50).",
    parameters: listRunsParams,
    async execute(_toolCallId, params) {
      const { projectId } = await loadSessionProject(sessionId);
      if (!projectId) {
        return {
          content: [{ type: "text", text: JSON.stringify({ projectId: null, runs: [] }) }],
          details: { projectId: null },
        };
      }
      const filters = [eq(executions.projectId, projectId)];
      if (params.status) filters.push(eq(executions.status, params.status));
      const limit = Math.min(Math.max(params.limit ?? 10, 1), 50);
      const rows = await db
        .select()
        .from(executions)
        .where(and(...filters))
        .orderBy(desc(executions.createdAt))
        .limit(limit);
      const ids = rows.map((row) => row.id);
      const resultRows = ids.length
        ? await db
            .select({
              executionId: executionCaseResults.executionId,
              status: executionCaseResults.status,
            })
            .from(executionCaseResults)
            .where(inArray(executionCaseResults.executionId, ids))
        : [];
      const counts = new Map<
        string,
        { total: number; passed: number; failed: number; blocked: number }
      >();
      for (const row of resultRows) {
        const entry =
          counts.get(row.executionId) ??
          { total: 0, passed: 0, failed: 0, blocked: 0 };
        entry.total += 1;
        if (row.status === "passed") entry.passed += 1;
        else if (row.status === "failed") entry.failed += 1;
        else if (row.status === "skipped") entry.blocked += 1;
        counts.set(row.executionId, entry);
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              projectId,
              limit,
              runs: rows.map((run) => {
                const entry =
                  counts.get(run.id) ??
                  { total: 0, passed: 0, failed: 0, blocked: 0 };
                return {
                  id: run.id,
                  status: run.status,
                  createdAt: run.createdAt,
                  source: run.runSource,
                  expectedCount: run.expectedCount,
                  completedCount: run.completedCount,
                  total: entry.total,
                  passed: entry.passed,
                  failed: entry.failed,
                  blocked: entry.blocked,
                };
              }),
            }),
          },
        ],
        details: { projectId, runs: rows.length },
      };
    },
  };
}

export function createGetTestRunTool(
  sessionId: string,
): ToolDefinition<typeof testRunParams> {
  return {
    name: "get_test_run",
    label: "Get test run",
    description:
      "Read one test run: summary counts plus a filtered, paginated case-result list. Use status='failed' to see failed cases; for full failure details of a case use get_test_case_result.",
    parameters: testRunParams,
    async execute(_toolCallId, params) {
      const { projectId } = await loadSessionProject(sessionId);
      if (!projectId) return toolError("No project is attached to this session.");
      const [run] = await db
        .select()
        .from(executions)
        .where(eq(executions.id, params.runId))
        .limit(1);
      if (!run || run.projectId !== projectId) {
        return toolError(`Test run not found: ${params.runId}`);
      }
      const allResults = await db
        .select({
          id: executionCaseResults.id,
          caseKey: executionCaseResults.caseKey,
          status: executionCaseResults.status,
          failureClass: executionCaseResults.failureClass,
          failureSignature: executionCaseResults.failureSignature,
          failureError: executionCaseResults.failureError,
          failureCause: executionCaseResults.failureCause,
          failureFixPrompt: executionCaseResults.failureFixPrompt,
        })
        .from(executionCaseResults)
        .where(eq(executionCaseResults.executionId, run.id))
        .orderBy(executionCaseResults.caseKey);
      const summary = {
        total: allResults.length,
        passed: allResults.filter((row) => row.status === "passed").length,
        failed: allResults.filter((row) => row.status === "failed").length,
        blocked: allResults.filter((row) => row.status === "skipped").length,
        pending: allResults.filter((row) => row.status === "pending").length,
        running: allResults.filter((row) => row.status === "running").length,
      };
      const filtered = allResults.filter((row) => {
        if (params.status && row.status !== params.status) return false;
        if (params.caseKey && row.caseKey !== params.caseKey) return false;
        return true;
      });
      const limit = Math.min(Math.max(params.limit ?? 100, 1), 200);
      const offset = Math.max(params.offset ?? 0, 0);
      const page = filtered.slice(offset, offset + limit);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              run: {
                id: run.id,
                status: run.status,
                createdAt: run.createdAt,
                source: run.runSource,
                expectedCount: run.expectedCount,
                completedCount: run.completedCount,
              },
              summary,
              matched: filtered.length,
              limit,
              offset,
              truncated: offset + page.length < filtered.length,
              cases: page.map((row) => ({
                caseKey: row.caseKey,
                status: row.status,
                failureClass: row.failureClass,
                failureSignature: row.failureSignature,
                failureError: row.failureError
                  ? row.failureError.length > 2000
                    ? `${row.failureError.slice(0, 2000)}…`
                    : row.failureError
                  : null,
                failureCause: row.failureCause,
                failureFixPrompt: row.failureFixPrompt,
              })),
            }),
          },
        ],
        details: {
          projectId,
          runId: run.id,
          matched: filtered.length,
          returned: page.length,
        },
      };
    },
  };
}

export function createGetTestCaseResultTool(
  sessionId: string,
): ToolDefinition<typeof caseResultParams> {
  return {
    name: "get_test_case_result",
    label: "Get test case result",
    description:
      "Read one case's full result in a run: failure classification/signature/error/cause/fix prompt, executed steps, element touches and artifacts.",
    parameters: caseResultParams,
    async execute(_toolCallId, params) {
      const { projectId } = await loadSessionProject(sessionId);
      if (!projectId) return toolError("No project is attached to this session.");
      const [run] = await db
        .select()
        .from(executions)
        .where(eq(executions.id, params.runId))
        .limit(1);
      if (!run || run.projectId !== projectId) {
        return toolError(`Test run not found: ${params.runId}`);
      }
      const [result] = await db
        .select()
        .from(executionCaseResults)
        .where(
          and(
            eq(executionCaseResults.executionId, run.id),
            eq(executionCaseResults.caseKey, params.caseKey),
          ),
        )
        .limit(1);
      if (!result) {
        return toolError(
          `Case result not found: ${params.caseKey} in run ${params.runId}`,
        );
      }
      const steps = await db
        .select()
        .from(resultSteps)
        .where(eq(resultSteps.caseResultId, result.id))
        .orderBy(resultSteps.stepIndex)
        .limit(200);
      const touches = await db
        .select()
        .from(executionTouches)
        .where(eq(executionTouches.caseResultId, result.id))
        .orderBy(executionTouches.seq)
        .limit(120);
      const caseArtifacts = await db
        .select({
          id: artifacts.id,
          kind: artifacts.kind,
          resultId: artifacts.resultId,
          size: artifacts.size,
          mime: artifacts.mime,
        })
        .from(artifacts)
        .where(and(eq(artifacts.executionId, run.id), eq(artifacts.resultId, result.id)))
        .limit(50);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              run: {
                id: run.id,
                status: run.status,
                createdAt: run.createdAt,
                source: run.runSource,
              },
              result: {
                caseKey: result.caseKey,
                status: result.status,
                failureClass: result.failureClass,
                failureSignature: result.failureSignature,
                failureError: result.failureError,
                failureCause: result.failureCause,
                failureFixPrompt: result.failureFixPrompt,
                updatedAt: result.updatedAt,
              },
              steps: steps.map((step) => ({
                stepIndex: step.stepIndex,
                plannedType: step.plannedType,
                actualAction: step.actualAction,
                status: step.status,
                durationMs: step.durationMs,
                pageUrl: step.pageUrl,
                pageTitle: step.pageTitle,
                hasScreenshot: Boolean(step.screenshotPath),
                hasHtml: Boolean(step.htmlPath),
              })),
              touches: touches.map((touch) => ({
                seq: touch.seq,
                action: touch.action,
                pageUrl: touch.pageUrl,
                pageTitle: touch.pageTitle,
                elementMeta: touch.elementMeta,
              })),
              artifacts: caseArtifacts,
            }),
          },
        ],
        details: { projectId, runId: run.id, caseKey: result.caseKey },
      };
    },
  };
}

const listCasesParams = Type.Object({
  category: Type.Optional(Type.String({ minLength: 1 })),
  search: Type.Optional(Type.String({ minLength: 1 })),
  includeSteps: Type.Optional(Type.Boolean()),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 500 })),
  offset: Type.Optional(Type.Number({ minimum: 0 })),
});

const caseKeyParams = Type.Object({
  caseKey: Type.String({ minLength: 1 }),
});

const environmentInfoParams = Type.Object({
  environmentId: Type.Optional(Type.String({ minLength: 1 })),
});

async function loadSessionProject(
  sessionId: string,
): Promise<{ projectId: string | null; environmentId: string | null }> {
  const [session] = await db
    .select({
      projectId: agentSessions.projectId,
      environmentId: agentSessions.environmentId,
    })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  return {
    projectId: session?.projectId ?? null,
    environmentId: session?.environmentId ?? null,
  };
}

function toolError(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    details: { ok: false },
    isError: true,
  } as never;
}

export function createGetProjectInfoTool(
  sessionId: string,
): ToolDefinition<typeof contextParams> {
  return {
    name: "get_project_info",
    label: "Get project info",
    description:
      "Read the current project's id, name, type, status and instructions. Use get_environment_info, get_repo_info, list_test_cases and list_project_memory for the other context slices.",
    parameters: contextParams,
    async execute() {
      const { projectId } = await loadSessionProject(sessionId);
      if (!projectId) {
        return {
          content: [{ type: "text", text: JSON.stringify({ project: null }) }],
          details: { projectId: null },
        };
      }
      const [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              project: project
                ? {
                    id: project.id,
                    name: project.name,
                    type: project.type,
                    status: project.status,
                    ...(project.status === "draft"
                      ? {
                          draft: true,
                          needsCreation: true,
                          note: "This is an auto-created draft projection for a new session. The project is not created yet: submit create_project for user confirmation (confirmation promotes the draft and creates its environment) instead of treating it as an existing project or configuring its environment directly.",
                        }
                      : {}),
                    instructions: project.instructions,
                    createdAt: project.createdAt,
                    updatedAt: project.updatedAt,
                  }
                : null,
            }),
          },
        ],
        details: { projectId },
      };
    },
  };
}

export function createGetEnvironmentInfoTool(
  sessionId: string,
): ToolDefinition<typeof environmentInfoParams> {
  return {
    name: "get_environment_info",
    label: "Get environment info",
    description:
      "Read the project's test environments and the selected/current environment: base URL, login URL, test-account username, password availability (never the password) and safe variables.",
    parameters: environmentInfoParams,
    async execute(_toolCallId, params) {
      const { projectId, environmentId } = await loadSessionProject(sessionId);
      if (!projectId) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ environments: [], currentEnvironment: null }),
            },
          ],
          details: { projectId: null },
        };
      }
      const environmentsRows = await db
        .select()
        .from(environments)
        .where(eq(environments.projectId, projectId))
        .limit(10);
      const environmentContext = await loadEnvironmentContext(
        projectId,
        params.environmentId ?? environmentId,
      ).catch(() => null);
      const environmentAccounts = environmentsRows.length
        ? await db
            .select({
              environmentId: secrets.environmentId,
              role: secrets.role,
              kind: secrets.kind,
              last4: secrets.last4,
            })
            .from(secrets)
            .where(
              inArray(
                secrets.environmentId,
                environmentsRows.map((row) => row.id),
              ),
            )
        : [];
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              environments: environmentsRows.map((environment) => ({
                id: environment.id,
                name: environment.name,
                baseUrl: environment.baseUrl,
                authType: environment.authType,
                roles: environmentRoleNames(environment),
                roleCredentials: environmentRoleNames(environment).map(
                  (role) => ({
                    role,
                    hasAccount: environmentAccounts.some(
                      (row) =>
                        row.environmentId === environment.id &&
                        row.role === role &&
                        row.kind === "username",
                    ),
                    hasPassword: environmentAccounts.some(
                      (row) =>
                        row.environmentId === environment.id &&
                        row.role === role &&
                        row.kind === "password",
                    ),
                    passwordLast4:
                      environmentAccounts.find(
                        (row) =>
                          row.environmentId === environment.id &&
                          row.role === role &&
                          row.kind === "password",
                      )?.last4 ?? null,
                  }),
                ),
                variables:
                  environmentContext?.id === environment.id
                    ? environmentContext.safeVariables
                    : undefined,
                hasAccount: environmentAccounts.some(
                  (row) =>
                    row.environmentId === environment.id &&
                    row.kind === "username",
                ),
                passwordLast4:
                  environmentAccounts.find(
                    (row) =>
                      row.environmentId === environment.id &&
                      row.kind === "password",
                  )?.last4 ?? null,
                current: environmentContext?.id === environment.id,
              })),
              currentEnvironment: environmentContext
                ? {
                    id: environmentContext.id,
                    name: environmentContext.name,
                    baseUrl: environmentContext.baseUrl,
                    authType: environmentContext.authType,
                    roles: environmentContext.roles,
                    loginUrl: environmentContext.account.loginUrl,
                    username: environmentContext.account.username,
                    passwordAvailable: environmentContext.account.passwordAvailable,
                    passwordLast4: environmentContext.account.passwordLast4,
                    safeVariables: environmentContext.safeVariables,
                  }
                : null,
            }),
          },
        ],
        details: { projectId, environmentId: environmentContext?.id ?? null },
      };
    },
  };
}

export function createGetRepoInfoTool(
  sessionId: string,
): ToolDefinition<typeof contextParams> {
  return {
    name: "get_repo_info",
    label: "Get repository info",
    description:
      "Read the latest linked repository snapshot for the project: repository name, default branch, commit and summary. Use workspace tools to inspect actual code.",
    parameters: contextParams,
    async execute() {
      const { projectId } = await loadSessionProject(sessionId);
      if (!projectId) {
        return {
          content: [{ type: "text", text: JSON.stringify({ repository: null }) }],
          details: { projectId: null },
        };
      }
      const [repo] = await db
        .select({
          repoFullName: repoSnapshots.repoFullName,
          defaultBranch: repoSnapshots.defaultBranch,
          commitSha: repoSnapshots.commitSha,
          summary: repoSnapshots.summary,
          createdAt: repoSnapshots.createdAt,
        })
        .from(repoSnapshots)
        .where(eq(repoSnapshots.projectId, projectId))
        .orderBy(desc(repoSnapshots.createdAt))
        .limit(1);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              repository: repo
                ? {
                    repoFullName: repo.repoFullName,
                    defaultBranch: repo.defaultBranch,
                    commitSha: repo.commitSha,
                    summary: repo.summary,
                    snapshotAt: repo.createdAt,
                  }
                : null,
            }),
          },
        ],
        details: { projectId, hasRepository: Boolean(repo) },
      };
    },
  };
}

async function loadActiveCases(projectId: string) {
  const [plan] = await db
    .select()
    .from(plans)
    .where(eq(plans.projectId, projectId))
    .limit(1);
  if (!plan) return { plan: null, version: null, cases: [] as Array<typeof testCases.$inferSelect> };
  // Prefer the latest non-archived version (applied or pending proposal) so
  // planners/healers/auditors see cases already proposed in this session, even
  // before the first plan has been applied (activeVersion is still null then).
  const [version] = await db
    .select()
    .from(planVersions)
    .where(
      and(
        eq(planVersions.planId, plan.id),
        inArray(planVersions.status, ["applied", "proposed"]),
      ),
    )
    .orderBy(desc(planVersions.version))
    .limit(1);
  if (!version) return { plan, version: null, cases: [] as Array<typeof testCases.$inferSelect> };
  const cases = await db
    .select()
    .from(testCases)
    .where(eq(testCases.planVersionId, version.id))
    .orderBy(testCases.caseKey);
  return { plan, version, cases };
}

export function createListTestCasesTool(
  sessionId: string,
): ToolDefinition<typeof listCasesParams> {
  return {
    name: "list_test_cases",
    label: "List test cases",
    description:
      "List all current test cases of the project (the active case set). Supports category/search filters, includeSteps, limit (default 200, max 500) and offset. Use get_test_case for one case's full detail.",
    parameters: listCasesParams,
    async execute(_toolCallId, params) {
      const { projectId } = await loadSessionProject(sessionId);
      if (!projectId) {
        return {
          content: [{ type: "text", text: JSON.stringify({ total: 0, cases: [] }) }],
          details: { projectId: null },
        };
      }
      const loaded = await loadActiveCases(projectId);
      if (!loaded.plan || !loaded.version) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                total: 0,
                limit: 0,
                offset: 0,
                truncated: false,
                cases: [],
              }),
            },
          ],
          details: { projectId, total: 0 },
        };
      }
      const categoryNames = new Map<string, string>();
      const strategy = loaded.version.strategy as
        | { categories?: Array<{ slug?: unknown; name?: unknown }> }
        | undefined;
      for (const category of strategy?.categories ?? []) {
        if (typeof category.slug === "string" && typeof category.name === "string") {
          categoryNames.set(category.slug, category.name);
        }
      }
      const categoryFilter = params.category?.trim();
      const search = params.search?.trim().toLowerCase();
      const filtered = loaded.cases.filter((row) => {
        if (categoryFilter) {
          const name = categoryNames.get(row.categorySlug ?? "");
          if (
            row.categorySlug !== categoryFilter &&
            !(name && name.toLowerCase() === categoryFilter.toLowerCase())
          ) {
            return false;
          }
        }
        if (search) {
          const haystack = [
            row.caseKey,
            row.title,
            row.description ?? "",
            row.categorySlug ?? "",
            categoryNames.get(row.categorySlug ?? "") ?? "",
          ]
            .join("\n")
            .toLowerCase();
          if (!haystack.includes(search)) return false;
        }
        return true;
      });
      const limit = Math.min(Math.max(params.limit ?? 200, 1), 500);
      const offset = Math.max(params.offset ?? 0, 0);
      const page = filtered.slice(offset, offset + limit);
      const stepsByCase = new Map<
        string,
        Array<{ type: string; description: string }>
      >();
      if (params.includeSteps && page.length) {
        const stepRows = await db
          .select()
          .from(testCaseSteps)
          .where(
            inArray(
              testCaseSteps.testCaseId,
              page.map((item) => item.id),
            ),
          )
          .orderBy(testCaseSteps.stepIndex);
        for (const step of stepRows) {
          const list = stepsByCase.get(step.testCaseId) ?? [];
          list.push({ type: step.type, description: step.description });
          stepsByCase.set(step.testCaseId, list);
        }
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              total: filtered.length,
              limit,
              offset,
              truncated: offset + page.length < filtered.length,
              cases: page.map((item) => ({
                key: item.caseKey,
                title: item.title,
                priority: item.priority,
                description: item.description,
                category: item.categorySlug,
                categoryName: categoryNames.get(item.categorySlug ?? "") ?? undefined,
                ...(params.includeSteps
                  ? { steps: stepsByCase.get(item.id) ?? [] }
                  : {}),
              })),
            }),
          },
        ],
        details: {
          projectId,
          total: filtered.length,
          returned: page.length,
        },
      };
    },
  };
}

export function createGetTestCaseTool(
  sessionId: string,
): ToolDefinition<typeof caseKeyParams> {
  return {
    name: "get_test_case",
    label: "Get test case",
    description:
      "Read one test case by caseKey from the project's current case set: title, description, priority, category, full steps and dependency/resource settings.",
    parameters: caseKeyParams,
    async execute(_toolCallId, params) {
      const { projectId } = await loadSessionProject(sessionId);
      if (!projectId) return toolError("No project is attached to this session.");
      const loaded = await loadActiveCases(projectId);
      if (!loaded.version) {
        return toolError("Project has no active test cases yet.");
      }
      const testCase = loaded.cases.find((row) => row.caseKey === params.caseKey);
      if (!testCase) {
        return toolError(`Test case not found: ${params.caseKey}`);
      }
      const steps = await db
        .select()
        .from(testCaseSteps)
        .where(eq(testCaseSteps.testCaseId, testCase.id))
        .orderBy(testCaseSteps.stepIndex);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              case: {
                key: testCase.caseKey,
                title: testCase.title,
                priority: testCase.priority,
                description: testCase.description,
                category: testCase.categorySlug,
                steps: steps.map((step) => ({
                  type: step.type,
                  description: step.description,
                })),
                runSettings: testCase.runSettings ?? null,
                hasCode: Boolean(testCase.generatedCode),
                codeGeneratedAt: testCase.codeGeneratedAt,
              },
            }),
          },
        ],
        details: { projectId, caseKey: testCase.caseKey },
      };
    },
  };
}

export function createGetTestCaseCodeTool(
  sessionId: string,
): ToolDefinition<typeof caseKeyParams> {
  return {
    name: "get_test_case_code",
    label: "Get test case code",
    description:
      "Read the Playwright Python script currently compiled for one test case by caseKey, with generation time.",
    parameters: caseKeyParams,
    async execute(_toolCallId, params) {
      const { projectId } = await loadSessionProject(sessionId);
      if (!projectId) return toolError("No project is attached to this session.");
      const loaded = await loadActiveCases(projectId);
      if (!loaded.version) {
        return toolError("Project has no active test cases yet.");
      }
      const testCase = loaded.cases.find((row) => row.caseKey === params.caseKey);
      if (!testCase) {
        return toolError(`Test case not found: ${params.caseKey}`);
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              caseKey: testCase.caseKey,
              title: testCase.title,
              code: testCase.generatedCode ?? null,
              generatedAt: testCase.codeGeneratedAt,
            }),
          },
        ],
        details: {
          projectId,
          caseKey: testCase.caseKey,
          hasCode: Boolean(testCase.generatedCode),
        },
      };
    },
  };
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "case";
}

/**
 * Canonicalize case priority values at proposal-write time so legacy/P-style
 * or localized values never reach the stored plan. Mirrors the API's
 * normalizePriority mapping while keeping unknown custom values untouched.
 */
function normalizeCasePriority(value: string | undefined | null): string | undefined {
  if (value === undefined || value === null) return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return undefined;
  const map: Record<string, string> = {
    P0: "High",
    P1: "Medium",
    P2: "Low",
    P3: "Low",
    high: "High",
    medium: "Medium",
    low: "Low",
    高: "High",
    中: "Medium",
    低: "Low",
  };
  return map[trimmed] ?? map[trimmed.toLowerCase()] ?? trimmed;
}

const caseStepSchema = Type.Object({
  type: Type.Union([Type.Literal("action"), Type.Literal("assertion")]),
  description: Type.String({ minLength: 1 }),
});

const createCaseSchema = Type.Object({
  key: Type.Optional(Type.String({ minLength: 1 })),
  caseKey: Type.Optional(Type.String({ minLength: 1 })),
  category: Type.Optional(Type.String({ minLength: 1 })),
  title: Type.String({ minLength: 1 }),
  priority: Type.Optional(Type.String()),
  role: Type.Optional(
    Type.String({
      maxLength: 120,
      description:
        'Environment role this case runs as (must match a configured role name, e.g. "admin"/"member"); omit for single-role environments.',
    }),
  ),
  description: Type.Optional(Type.String()),
  behaviorRefs: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
  dependsOn: Type.Optional(Type.Array(Type.String())),
  mutates: Type.Optional(Type.Array(Type.String())),
  isolationScope: Type.Optional(Type.String()),
  steps: Type.Array(caseStepSchema, { minItems: 1 }),
});

const createCasesParams = Type.Object({
  cases: Type.Array(createCaseSchema, { minItems: 1 }),
});

const updateCaseSchema = Type.Object({
  caseKey: Type.String({ minLength: 1 }),
  category: Type.Optional(Type.String({ minLength: 1 })),
  title: Type.Optional(Type.String({ minLength: 1 })),
  priority: Type.Optional(Type.String()),
  role: Type.Optional(
    Type.String({
      maxLength: 120,
      description:
        'Environment role this case runs as (must match a configured role name); pass an empty string to clear the role.',
    }),
  ),
  description: Type.Optional(Type.String()),
  behaviorRefs: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
  dependsOn: Type.Optional(Type.Array(Type.String())),
  mutates: Type.Optional(Type.Array(Type.String())),
  isolationScope: Type.Optional(Type.String()),
  steps: Type.Optional(Type.Array(caseStepSchema, { minItems: 1 })),
});

const updateCasesParams = Type.Object({
  cases: Type.Array(updateCaseSchema, { minItems: 1 }),
});

interface CaseStepInput {
  type: "action" | "assertion";
  description: string;
}

interface CreateCaseInput {
  key?: string;
  category?: string;
  title: string;
  priority?: string;
  role?: string;
  description?: string;
  behaviorRefs?: string[];
  dependsOn?: string[];
  mutates?: string[];
  isolationScope?: string;
  steps: CaseStepInput[];
}

interface UpdateCaseInput {
  caseKey: string;
  category?: string;
  title?: string;
  priority?: string;
  role?: string;
  description?: string;
  behaviorRefs?: string[];
  dependsOn?: string[];
  mutates?: string[];
  isolationScope?: string;
  steps?: CaseStepInput[];
}

interface ProposedCaseItem {
  caseKey: string;
  categorySlug: string;
  title: string;
  description: string | null;
  priority: string;
  role: string | null;
  steps: Array<{ type: string; description: string }>;
  semanticHash: string;
  behaviorRefs: string[];
  dependsOn: string[];
  mutates: string[];
  isolationScope: string | null;
  orderIndex: number;
  preserveCode: boolean;
  preservedCode: string | null;
  preservedCodeAt: Date | null;
}

async function loadAccountSummaryForSession(
  sessionId: string,
  projectId: string,
) {
  const [session] = await db
    .select({ environmentId: agentSessions.environmentId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  const context = await loadEnvironmentContext(
    projectId,
    session?.environmentId ?? null,
  );
  const roleInfo = await collectProjectRoleInfo(projectId);
  const multiRole = roleInfo.multiRole;
  if (!context) {
    return defaultAccountContext({
      multiRole,
      environmentCount: roleInfo.envCount,
      roles: roleInfo.roles,
    });
  }
  const login = (context.variables.login ?? {}) as Record<string, unknown>;
  return defaultAccountContext({
    authType: context.authType,
    hasAccount: Boolean(context.account.username),
    hasPassword: Boolean(context.account.passwordAvailable),
    username: context.account.username,
    loginUrl: context.account.loginUrl,
    supportsSelectors: Boolean(
      login.usernameSelector || login.passwordSelector || login.submitSelector,
    ),
    multiRole,
    environmentCount: roleInfo.envCount,
    roles: roleInfo.roles,
  });
}

async function submitCaseProposal(input: {
  sessionId: string;
  projectId: string;
  agentKey: string;
  mode: "create" | "update";
  createCases?: CreateCaseInput[];
  updateCases?: UpdateCaseInput[];
}) {
  const accountContext = await loadAccountSummaryForSession(
    input.sessionId,
    input.projectId,
  );
  let overlapWarnings: OverlapWarning[] = [];
  let boundaryWarnings: BoundaryViolation[] = [];
  const result = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(plans)
      .values({ projectId: input.projectId })
      .onConflictDoNothing({ target: plans.projectId })
      .returning();
    const plan =
      inserted ??
      (
        await tx
          .select()
          .from(plans)
          .where(eq(plans.projectId, input.projectId))
          .limit(1)
      )[0];
    if (!plan) throw new Error("failed to ensure plan");

    const [latest] = await tx
      .select({ version: planVersions.version })
      .from(planVersions)
      .where(eq(planVersions.planId, plan.id))
      .orderBy(desc(planVersions.version))
      .limit(1);
    const version = (latest?.version ?? 0) + 1;

    // Merge with the latest pending proposal (001): a Planner may submit
    // several create_test_cases calls in one session; later calls must build
    // on the earlier proposal instead of silently replacing its cases.
    // Proposals are session-scoped: merge only with the applied baseline or
    // the current session's own pending proposal, never with another session's
    // proposal running concurrently in the same project.
    const ownProposalFilter = sql`${planVersions.strategy}->>'sessionId' = ${input.sessionId}`;
    const [active] = await tx
      .select()
      .from(planVersions)
      .where(
        and(
          eq(planVersions.planId, plan.id),
          or(
            eq(planVersions.status, "applied"),
            and(eq(planVersions.status, "proposed"), ownProposalFilter),
          ),
        ),
      )
      .orderBy(desc(planVersions.version))
      .limit(1);
    const activeCases = active
      ? await tx
          .select()
          .from(testCases)
          .where(eq(testCases.planVersionId, active.id))
      : [];
    const activeSteps = activeCases.length
      ? await tx
          .select()
          .from(testCaseSteps)
          .where(
            inArray(
              testCaseSteps.testCaseId,
              activeCases.map((row) => row.id),
            ),
          )
          .orderBy(testCaseSteps.stepIndex)
      : [];
    const activeStepsByCase = new Map<
      string,
      Array<{ type: string; description: string }>
    >();
    for (const step of activeSteps) {
      const list = activeStepsByCase.get(step.testCaseId) ?? [];
      list.push({ type: step.type, description: step.description });
      activeStepsByCase.set(step.testCaseId, list);
    }
    const existingByKey = new Map(activeCases.map((row) => [row.caseKey, row]));

    const categories = new Map<
      string,
      { slug: string; name: string; caseKeys: string[] }
    >();
    const activeStrategy = (active?.strategy ?? {}) as {
      categories?: Array<{ slug?: unknown; name?: unknown }>;
    };
    for (const category of activeStrategy.categories ?? []) {
      if (
        typeof category.slug !== "string" ||
        typeof category.name !== "string"
      ) {
        continue;
      }
      categories.set(category.slug, {
        slug: category.slug,
        name: category.name,
        caseKeys: [],
      });
    }
    for (const row of activeCases) {
      const slug = row.categorySlug ?? "plan";
      if (!categories.has(slug)) {
        categories.set(slug, { slug, name: slug, caseKeys: [] });
      }
    }
    const resolveCategory = (nameInput?: string | null): string => {
      const name = nameInput?.trim() || "常规用例";
      const normalized = name.toLowerCase();
      for (const category of categories.values()) {
        if (category.name.toLowerCase() === normalized) return category.slug;
      }
      const base = slugify(name) || "case";
      let slug = base;
      let suffix = 2;
      while (categories.has(slug)) {
        slug = `${base}-${suffix}`;
        suffix += 1;
      }
      categories.set(slug, { slug, name, caseKeys: [] });
      return slug;
    };

    let changedItems: ProposedCaseItem[];
    const nextOrderBase =
      activeCases.reduce((max, row) => {
        const value = Number(
          ((row.runSettings ?? {}) as Record<string, unknown>).orderIndex,
        );
        return Number.isFinite(value) ? Math.max(max, value) : max;
      }, -1) + 1;
    if (input.mode === "create") {
      const usedKeys = new Set(activeCases.map((row) => row.caseKey));
      changedItems = (input.createCases ?? []).map((item, index) => {
        let caseKey = item.key?.trim() || "";
        if (caseKey) {
          if (usedKeys.has(caseKey)) {
            throw new Error(
              `用例 ${caseKey} 已存在；修改已有用例请使用 update_test_cases。`,
            );
          }
        } else {
          const base = slugify(item.title) || "case";
          let candidate = base;
          let suffix = 2;
          while (usedKeys.has(candidate)) {
            candidate = `${base}-${suffix}`;
            suffix += 1;
          }
          caseKey = candidate;
        }
        usedKeys.add(caseKey);
        const steps = item.steps.map((step) => ({
          type: step.type,
          description: step.description,
        }));
        const description = item.description?.trim() ? item.description : null;
        return {
          caseKey,
          categorySlug: resolveCategory(item.category),
          title: item.title,
          description,
          priority: normalizeCasePriority(item.priority) ?? "Medium",
          role: item.role?.trim() || null,
          steps,
          semanticHash: caseSemanticHash({
            title: item.title,
            description,
            steps,
          }),
          behaviorRefs: item.behaviorRefs ?? [],
          dependsOn: item.dependsOn ?? [],
          mutates: item.mutates ?? [],
          isolationScope: item.isolationScope ?? null,
          orderIndex: nextOrderBase + index,
          preserveCode: false,
          preservedCode: null,
          preservedCodeAt: null,
        } satisfies ProposedCaseItem;
      });
    } else {
      const seen = new Set<string>();
      changedItems = (input.updateCases ?? []).map((item) => {
        const caseKey = item.caseKey.trim();
        if (seen.has(caseKey)) {
          throw new Error(`修改列表中存在重复用例 ${caseKey}。`);
        }
        seen.add(caseKey);
        const existing = existingByKey.get(caseKey);
        if (!existing) {
          throw new Error(
            `用例 ${caseKey} 不存在；update_test_cases 只能修改已有用例。`,
          );
        }
        const oldSteps = activeStepsByCase.get(existing.id) ?? [];
        const steps = (item.steps ?? oldSteps).map((step) => ({
          type: step.type,
          description: step.description,
        }));
        if (input.agentKey === "healer") {
          const oldAssertions = oldSteps.filter(
            (step) => step.type === "assertion",
          ).length;
          const nextAssertions = steps.filter(
            (step) => step.type === "assertion",
          ).length;
          if (nextAssertions < oldAssertions) {
            throw new Error(
              `用例 ${caseKey} 的断言步骤从 ${oldAssertions} 减少到 ${nextAssertions}；修复不能削弱或删除断言，请保留原用例的测试目标与断言覆盖。`,
            );
          }
        }
        const title = item.title ?? existing.title;
        const description =
          item.description !== undefined
            ? item.description.trim()
              ? item.description
              : null
            : existing.description;
        const priority =
          normalizeCasePriority(item.priority) ??
          normalizeCasePriority(existing.priority) ??
          "Medium";
        const role =
          item.role !== undefined
            ? item.role.trim() || null
            : existing.role ?? null;
        const categorySlug =
          item.category !== undefined
            ? resolveCategory(item.category)
            : existing.categorySlug ?? resolveCategory(undefined);
        if (!categories.has(categorySlug)) {
          categories.set(categorySlug, {
            slug: categorySlug,
            name: categorySlug,
            caseKeys: [],
          });
        }
        const oldSettings = (existing.runSettings ?? {}) as Record<
          string,
          unknown
        >;
        const dependsOn =
          item.dependsOn ??
          (Array.isArray(oldSettings.dependsOn)
            ? oldSettings.dependsOn.map(String)
            : []);
        const mutates =
          item.mutates ??
          (Array.isArray(oldSettings.mutates)
            ? oldSettings.mutates.map(String)
            : []);
        const isolationScope =
          item.isolationScope !== undefined
            ? item.isolationScope
            : typeof oldSettings.isolationScope === "string"
              ? oldSettings.isolationScope
              : null;
        const orderIndex =
          typeof oldSettings.orderIndex === "number"
            ? oldSettings.orderIndex
            : 0;
        const behaviorRefs =
          item.behaviorRefs ??
          (Array.isArray(oldSettings.behaviorRefs)
            ? oldSettings.behaviorRefs.map(String)
            : []);
        const semanticHash = caseSemanticHash({
          title,
          description,
          steps,
        });
        const sameSemantics = existing.semanticHash === semanticHash;
        return {
          caseKey,
          categorySlug,
          title,
          description,
          priority,
          role,
          steps,
          semanticHash,
          behaviorRefs,
          dependsOn,
          mutates,
          isolationScope,
          orderIndex,
          preserveCode: sameSemantics,
          preservedCode: sameSemantics ? existing.generatedCode ?? null : null,
          preservedCodeAt: sameSemantics ? existing.codeGeneratedAt ?? null : null,
        } satisfies ProposedCaseItem;
      });
    }

    const configuredRoles = accountContext.roles ?? [];
    if (configuredRoles.length > 0) {
      for (const item of changedItems) {
        if (!item.role) continue;
        const roleKey = normalizeRoleKey(item.role);
        const matched = configuredRoles.some(
          (name) => normalizeRoleKey(name) === roleKey,
        );
        if (!matched) {
          throw new Error(
            `用例 ${item.caseKey} 的 role "${item.role}" 不在已配置的环境角色中；可用角色: ${configuredRoles.join(", ")}。请先用 update_environment 配置角色，或在用例中填写已配置角色。`,
          );
        }
      }
    }

    const activeOverlapCases: OverlapCase[] = activeCases.map((row) => ({
      caseKey: row.caseKey,
      title: row.title,
      description: row.description,
      semanticHash: row.semanticHash,
      steps: activeStepsByCase.get(row.id) ?? [],
    }));
    const proposedSoFar: OverlapCase[] = [];
    const collectedWarnings: OverlapWarning[] = [];
    for (const item of changedItems) {
      const candidate: OverlapCase = {
        caseKey: item.caseKey,
        title: item.title,
        description: item.description,
        semanticHash: item.semanticHash,
        steps: item.steps,
      };
      const check = checkCaseOverlap({
        candidate,
        existing:
          input.mode === "create"
            ? [...activeOverlapCases, ...proposedSoFar]
            : activeOverlapCases,
        mode: input.mode,
      });
      if (check.blocked) {
        throw new Error(check.blocked.message);
      }
      collectedWarnings.push(...check.warnings);
      if (input.mode === "create") proposedSoFar.push(candidate);
    }
    overlapWarnings = collectedWarnings
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    const collectedBoundaryWarnings: BoundaryViolation[] = [];
    for (const item of changedItems) {
      const boundary = validateCaseAccountBoundary(
        {
          title: item.title,
          description: item.description,
          steps: item.steps,
          runSettings: {
            dependsOn: item.dependsOn,
            mutates: item.mutates,
            isolationScope: item.isolationScope,
          },
        },
        accountContext,
      );
      if (!boundary.ok) {
        throw new Error(
          `用例 ${item.caseKey} 超出当前单账号环境能力边界：${boundary.violations
            .map(
              (violation) =>
                `${violation.code}${violation.stepIndex !== undefined ? `(步骤${violation.stepIndex + 1})` : ""}: ${violation.hint}`,
            )
            .join("；")}`,
        );
      }
      collectedBoundaryWarnings.push(...boundary.warnings);
    }
    boundaryWarnings = collectedBoundaryWarnings;

    // 001 relation contract: normalize and validate relation metadata before a
    // proposal is created (no self-dependency, no dangling refs, no cycles,
    // normalized resource names / isolation scopes).
    const normalizedScope = (value: string | null): string | null => {
      const raw = (value ?? "").trim().toLowerCase();
      if (!raw || raw === "none" || raw === "null") return null;
      if (["auth", "session", "authentication", "login"].includes(raw)) return "auth";
      if (["fresh", "logged_out", "logged-out", "anonymous", "loggedout"].includes(raw)) {
        return "logged_out";
      }
      if (["shared-data", "shared_data", "shared"].includes(raw)) return "shared-data";
      return raw;
    };
    const normalizedResources = (values: string[]): string[] =>
      [...new Set(values.map((value) => value.trim().toLowerCase()).filter(Boolean))];
    for (const item of changedItems) {
      item.mutates = normalizedResources(item.mutates ?? []);
      item.isolationScope = normalizedScope(item.isolationScope ?? null);
      item.dependsOn = [...new Set((item.dependsOn ?? []).map((key) => key.trim()).filter(Boolean))];
      if (item.dependsOn.includes(item.caseKey)) {
        throw new Error(
          `用例 ${item.caseKey} 的 dependsOn 不能引用自身。请修正关系字段后重试。`,
        );
      }
      for (const dep of item.dependsOn) {
        if (!existingByKey.has(dep) && !changedItems.some((other) => other.caseKey === dep)) {
          throw new Error(
            `用例 ${item.caseKey} 的 dependsOn 引用了不存在的用例 ${dep}。请只引用当前计划内的 caseKey。`,
          );
        }
      }
    }
    const relationByKey = new Map<
      string,
      { caseKey: string; dependsOn: string[] }
    >();
    for (const item of changedItems) {
      relationByKey.set(item.caseKey, {
        caseKey: item.caseKey,
        dependsOn: item.dependsOn,
      });
    }
    for (const row of activeCases) {
      if (changedItems.some((item) => item.caseKey === row.caseKey)) continue;
      const settings = (row.runSettings ?? {}) as Record<string, unknown>;
      relationByKey.set(row.caseKey, {
        caseKey: row.caseKey,
        dependsOn: Array.isArray(settings.dependsOn)
          ? settings.dependsOn.map(String)
          : [],
      });
    }
    for (const entry of relationByKey.values()) {
      for (const dep of entry.dependsOn) {
        if (!relationByKey.has(dep)) {
          throw new Error(
            `用例 ${entry.caseKey} 的 dependsOn 引用了不存在的用例 ${dep}。`,
          );
        }
      }
    }
    // Cycle check (Kahn): every plan must be a DAG.
    {
      const indegree = new Map<string, number>();
      const edges = new Map<string, string[]>();
      for (const entry of relationByKey.values()) indegree.set(entry.caseKey, 0);
      for (const entry of relationByKey.values()) {
        for (const dep of entry.dependsOn) {
          edges.set(dep, [...(edges.get(dep) ?? []), entry.caseKey]);
          indegree.set(entry.caseKey, (indegree.get(entry.caseKey) ?? 0) + 1);
        }
      }
      const queue = [...indegree.entries()]
        .filter(([, count]) => count === 0)
        .map(([key]) => key);
      let visited = 0;
      while (queue.length) {
        const key = queue.shift()!;
        visited += 1;
        for (const target of edges.get(key) ?? []) {
          const next = (indegree.get(target) ?? 1) - 1;
          indegree.set(target, next);
          if (next === 0) queue.push(target);
        }
      }
      if (visited !== relationByKey.size) {
        throw new Error(
          "dependsOn 关系形成了循环依赖；请移除构成环的依赖（用例只能依赖更早的用例）。",
        );
      }
    }

    const changedKeys = new Set(changedItems.map((item) => item.caseKey));
    const preservedCases = activeCases
      .filter((row) => !changedKeys.has(row.caseKey))
      .map((row) => ({
        caseKey: row.caseKey,
        categorySlug: row.categorySlug ?? "plan",
        title: row.title,
        description: row.description,
        priority: row.priority ?? "Medium",
        role: row.role ?? null,
        steps: activeStepsByCase.get(row.id) ?? [],
        semanticHash: row.semanticHash,
        behaviorRefs: Array.isArray(
          ((row.runSettings ?? {}) as Record<string, unknown>).behaviorRefs,
        )
          ? (((row.runSettings ?? {}) as Record<string, unknown>)
              .behaviorRefs as unknown[]).map(String)
          : [],
        generatedCode: row.generatedCode,
        codeGeneratedAt: row.codeGeneratedAt,
        runSettings: row.runSettings,
      }));
    for (const item of [...changedItems, ...preservedCases]) {
      const slug = item.categorySlug ?? "plan";
      if (!categories.has(slug)) {
        categories.set(slug, { slug, name: slug, caseKeys: [] });
      }
      categories.get(slug)!.caseKeys.push(item.caseKey);
    }

    const hash = createHash("sha256")
      .update(
        JSON.stringify({
          proposed: changedItems.map((item) => ({
            caseKey: item.caseKey,
            categorySlug: item.categorySlug,
            title: item.title,
            description: item.description,
            priority: item.priority,
            role: item.role,
            steps: item.steps,
            semanticHash: item.semanticHash,
            dependsOn: item.dependsOn,
            mutates: item.mutates,
            isolationScope: item.isolationScope,
            orderIndex: item.orderIndex,
          })),
          preserved: preservedCases.map((item) => ({
            caseKey: item.caseKey,
            title: item.title,
            description: item.description,
            priority: item.priority,
            role: item.role,
            categorySlug: item.categorySlug,
            steps: item.steps,
            semanticHash: item.semanticHash,
          })),
        }),
      )
      .digest("hex");

    const [created] = await tx
      .insert(planVersions)
      .values({
        planId: plan.id,
        version,
        hash,
        strategy: { categories: [...categories.values()], sessionId: input.sessionId },
        status: "proposed",
      })
      .returning();
    if (!created) throw new Error("failed to create plan version");
    // A new proposal supersedes earlier pending proposals (their cases were
    // merged into this version above), keeping one review card per session.
    await tx
      .update(planVersions)
      .set({ status: "archived" })
      .where(
        and(
          eq(planVersions.planId, plan.id),
          eq(planVersions.status, "proposed"),
          sql`${planVersions.strategy}->>'sessionId' = ${input.sessionId}`,
          ne(planVersions.id, created.id),
        ),
      );

    const priorVersions = await tx
      .select({ id: planVersions.id })
      .from(planVersions)
      .where(
        and(
          eq(planVersions.planId, plan.id),
          lt(planVersions.version, version),
        ),
      )
      .orderBy(desc(planVersions.version));
    const previousVersionId = priorVersions[0]?.id;
    const priorCases = priorVersions.length
      ? await tx
          .select({
            planVersionId: testCases.planVersionId,
            caseKey: testCases.caseKey,
            semanticHash: testCases.semanticHash,
            generatedCode: testCases.generatedCode,
            codeGeneratedAt: testCases.codeGeneratedAt,
          })
          .from(testCases)
          .where(
            inArray(
              testCases.planVersionId,
              priorVersions.map((row) => row.id),
            ),
          )
      : [];
    const previousByKey = new Map<string, (typeof priorCases)[number]>();
    const bySemanticHash = new Map<string, Array<(typeof priorCases)[number]>>();
    for (const priorCase of priorCases) {
      if (priorCase.planVersionId === previousVersionId) {
        previousByKey.set(priorCase.caseKey, priorCase);
      }
      if (priorCase.semanticHash && priorCase.generatedCode) {
        const list = bySemanticHash.get(priorCase.semanticHash) ?? [];
        list.push(priorCase);
        bySemanticHash.set(priorCase.semanticHash, list);
      }
    }

    for (const item of changedItems) {
      let reused:
        | { generatedCode: string | null; codeGeneratedAt: Date | null }
        | undefined;
      if (item.preserveCode) {
        reused = {
          generatedCode: item.preservedCode,
          codeGeneratedAt: item.preservedCodeAt,
        };
      } else {
        const semanticHash = item.semanticHash;
        const previousCase = previousByKey.get(item.caseKey);
        if (
          previousCase?.generatedCode &&
          previousCase.semanticHash === semanticHash
        ) {
          reused = {
            generatedCode: previousCase.generatedCode,
            codeGeneratedAt: previousCase.codeGeneratedAt,
          };
        } else {
          const candidates = bySemanticHash.get(semanticHash) ?? [];
          const codes = new Set(
            candidates.map((candidate) => candidate.generatedCode),
          );
          if (candidates.length > 0 && codes.size === 1) {
            reused = {
              generatedCode: candidates[0]!.generatedCode!,
              codeGeneratedAt: candidates[0]!.codeGeneratedAt,
            };
          }
        }
      }
      const [testCase] = await tx
        .insert(testCases)
        .values({
          planVersionId: created.id,
          caseKey: item.caseKey,
          semanticHash: item.semanticHash,
          slug: item.caseKey,
          title: item.title,
          description: item.description,
          priority: item.priority,
          categorySlug: item.categorySlug,
          role: item.role,
          generatedCode: reused?.generatedCode ?? null,
          codeGeneratedAt: reused?.codeGeneratedAt ?? null,
          runSettings: {
            behaviorRefs: item.behaviorRefs,
            dependsOn: item.dependsOn,
            mutates: item.mutates,
            isolationScope: item.isolationScope,
            orderIndex: item.orderIndex,
          },
        })
        .returning();
      if (!testCase) throw new Error("failed to create test case");
      for (const [stepIndex, step] of item.steps.entries()) {
        await tx.insert(testCaseSteps).values({
          testCaseId: testCase.id,
          stepIndex,
          type: step.type,
          description: step.description,
        });
      }
    }

    for (const item of preservedCases) {
      const [testCase] = await tx
        .insert(testCases)
        .values({
          planVersionId: created.id,
          caseKey: item.caseKey,
          semanticHash: item.semanticHash,
          slug: item.caseKey,
          title: item.title,
          description: item.description,
          priority: item.priority,
          categorySlug: item.categorySlug,
          role: item.role,
          generatedCode: item.generatedCode,
          codeGeneratedAt: item.codeGeneratedAt,
          runSettings: item.runSettings,
        })
        .returning();
      if (!testCase) throw new Error("failed to preserve test case");
      for (const [stepIndex, step] of item.steps.entries()) {
        await tx.insert(testCaseSteps).values({
          testCaseId: testCase.id,
          stepIndex,
          type: step.type,
          description: step.description,
        });
      }
    }

    return {
      planVersion: created,
      initial: !plan.activeVersion,
      changedCount: changedItems.length,
      preservedCount: preservedCases.length,
      totalCount: changedItems.length + preservedCases.length,
      caseKeys: [
        ...changedItems.map((item) => item.caseKey),
        ...preservedCases.map((item) => item.caseKey),
      ],
      changedCaseKeys: changedItems.map((item) => item.caseKey),
      changedCases: changedItems.map((item) => ({
        caseKey: item.caseKey,
        title: item.title,
        category: item.categorySlug,
        priority: item.priority,
        role: item.role,
        description: item.description,
        behaviorRefs: item.behaviorRefs,
        mutates: item.mutates,
        steps: item.steps,
      })),
    };
  });

  await recordSubmittedCases(input.sessionId, result.changedCases).catch((error) => {
    console.error("[test-design] failed to record case trace", error);
  });
  const caseFiles = await writeTestCaseArtifacts(
    input.sessionId,
    result.changedCases,
  ).catch((error) => {
    console.error("[test-design] failed to write case artifacts", error);
    return [] as string[];
  });

  await appendAgentEvent(input.sessionId, "panel_state", {
    tab: "plan",
    expanded: true,
  });
  const total = result.totalCount;
  await appendAgentEvent(input.sessionId, "plan_proposal", {
    planVersionId: result.planVersion.id,
    version: result.planVersion.version,
    total,
    initial: result.initial,
    changes: result.changedCount,
    preserved: result.preservedCount,
    caseKeys: result.caseKeys,
    changedCaseKeys: result.changedCaseKeys,
    ...(overlapWarnings.length
      ? { coverageWarnings: overlapWarnings }
      : {}),
    ...(boundaryWarnings.length
      ? { accountBoundaryWarnings: boundaryWarnings }
      : {}),
  });
  await recordAgentEvalEvent({
    sessionId: input.sessionId,
    type: "plan.proposed",
    payload: {
      planVersionId: result.planVersion.id,
      version: result.planVersion.version,
      total,
      initial: result.initial,
      changes: result.changedCount,
      preserved: result.preservedCount,
      changedCaseKeys: result.changedCaseKeys,
      overlapWarningCount: overlapWarnings.length,
      duplicateBlocked: false,
      accountBoundaryWarningCount: boundaryWarnings.length,
      agentKey: input.agentKey,
    },
  });
  const verb = input.mode === "create" ? "创建" : "修改";
  const warningParts: string[] = [];
  if (overlapWarnings.length) {
    warningParts.push(
      `覆盖检查提示（未阻止，但请确认是否重复）：\n${overlapWarnings
        .map((warning) => `- ${warning.message}`)
        .join("\n")}`,
    );
  }
  if (boundaryWarnings.length) {
    warningParts.push(
      `账号边界提示（未阻止，请确认）：\n${boundaryWarnings
        .map((warning) => `- ${warning.code}: ${warning.hint}`)
        .join("\n")}`,
    );
  }
  const warningNote = warningParts.length ? `\n${warningParts.join("\n")}` : "";
  return {
    content: [
      {
        type: "text" as const,
        text: `已提出${verb} ${result.changedCount} 条用例（${result.changedCaseKeys.join(", ")}），保留现有 ${result.preservedCount} 条，共 ${total} 条。修改/新增用例需用户确认：请在右侧“计划”面板审阅并应用；尚未生效或运行。${caseFiles.length ? `用例文件已写入：${caseFiles.slice(0, 6).join(", ")}${caseFiles.length > 6 ? " …" : ""}。` : ""}${warningNote}`,
      },
    ],
    details: {
      ok: true,
      planVersionId: result.planVersion.id,
      version: result.planVersion.version,
      total,
      changes: result.changedCount,
      preserved: result.preservedCount,
      changedCaseKeys: result.changedCaseKeys,
      ...(caseFiles.length ? { caseFiles } : {}),
      ...(overlapWarnings.length
        ? { overlapWarnings }
        : {}),
      ...(boundaryWarnings.length
        ? { accountBoundaryWarnings: boundaryWarnings }
        : {}),
    },
  };
}


const PASS_CRITERION_PATTERN = /^\s*(?:\*\*)?\s*通过标准[（(]What counts as a pass[）)]\s*[:：]/;

function normalizeBehaviorRefs(raw: Record<string, unknown>, index: number): string[] | undefined {
  const value = raw.behaviorRefs ?? raw.behaviors;
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new Error(`cases[${index}].behaviorRefs must be an array of behavior ids such as ["B1","B2"]`);
  }
  return [
    ...new Set(
      value
        .map((item) => String(item ?? "").trim())
        .filter(Boolean),
    ),
  ];
}

function normalizeCreateCaseInputs(rawCases: unknown, agentKey = ""): CreateCaseInput[] {
  if (!Array.isArray(rawCases) || rawCases.length === 0) {
    throw new Error("cases must be a non-empty array");
  }
  const strict = agentKey === "orchestrator" || agentKey === "planner";
  return rawCases.map((rawItem, index) => {
    const raw = (rawItem ?? {}) as Record<string, unknown>;
    const keyRaw = raw.key ?? raw.caseKey;
    const key = typeof keyRaw === "string" && keyRaw.trim() ? keyRaw.trim() : undefined;
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title) {
      throw new Error(
        `cases[${index}].title is required (a concise sentence stating the behavior and expected result${key ? `; case key=${key}` : ""}). Do not omit title; retry with title on every case.`,
      );
    }
    const description = typeof raw.description === "string" ? raw.description.trim() : "";
    if (strict && !PASS_CRITERION_PATTERN.test(description)) {
      throw new Error(
        `cases[${index}].description is required and must start with 通过标准（What counts as a pass）： followed by 1–3 sentences stating the final observable pass condition${key ? ` (case key=${key})` : ""}. Do not omit the pass criterion.`,
      );
    }
    if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
      throw new Error(`cases[${index}].steps must contain at least one action/assertion step`);
    }
    const steps = raw.steps.map((stepRaw, stepIndex) => {
      const step = (stepRaw ?? {}) as Record<string, unknown>;
      const type = String(step.type ?? "").trim();
      if (type !== "action" && type !== "assertion") {
        throw new Error(`cases[${index}].steps[${stepIndex}].type must be "action" or "assertion"`);
      }
      const description = String(step.description ?? step.text ?? "").trim();
      if (!description) {
        throw new Error(`cases[${index}].steps[${stepIndex}].description is required`);
      }
      return { type: type as "action" | "assertion", description };
    });
    if (strict) {
      const hasAction = steps.some((step) => step.type === "action");
      const hasAssertion = steps.some((step) => step.type === "assertion");
      if (!hasAction || !hasAssertion) {
        throw new Error(
          `cases[${index}].steps must include both action steps and assertion steps${key ? ` (case key=${key})` : ""}; use type:"action" for operations and type:"assertion" for observable checks.`,
        );
      }
    }
    const behaviorRefs = normalizeBehaviorRefs(raw, index);
    const role =
      typeof raw.role === "string" && raw.role.trim() ? raw.role.trim() : undefined;
    return {
      ...(raw as unknown as CreateCaseInput),
      ...(key ? { key } : {}),
      ...(description ? { description } : {}),
      ...(behaviorRefs !== undefined ? { behaviorRefs } : {}),
      role,
      title,
      steps,
    };
  });
}

function normalizeUpdateCaseInputs(rawCases: unknown): UpdateCaseInput[] {
  if (!Array.isArray(rawCases) || rawCases.length === 0) {
    throw new Error("cases must be a non-empty array");
  }
  return rawCases.map((rawItem, index) => {
    const raw = (rawItem ?? {}) as Record<string, unknown>;
    const keyRaw = raw.caseKey ?? raw.key;
    const caseKey = typeof keyRaw === "string" ? keyRaw.trim() : "";
    if (!caseKey) throw new Error(`cases[${index}].caseKey is required`);
    const item: UpdateCaseInput = {
      ...(raw as unknown as UpdateCaseInput),
      caseKey,
    };
    if (typeof raw.title === "string") item.title = raw.title.trim();
    if (typeof raw.description === "string") item.description = raw.description;
    if (raw.role !== undefined) {
      item.role = typeof raw.role === "string" ? raw.role.trim() : "";
    }
    const behaviorRefs = normalizeBehaviorRefs(raw, index);
    if (behaviorRefs !== undefined) item.behaviorRefs = behaviorRefs;
    if (raw.steps !== undefined) {
      if (!Array.isArray(raw.steps)) throw new Error(`cases[${index}].steps must be an array`);
      item.steps = raw.steps.map((stepRaw, stepIndex) => {
        const step = (stepRaw ?? {}) as Record<string, unknown>;
        const type = String(step.type ?? "").trim();
        if (type !== "action" && type !== "assertion") {
          throw new Error(`cases[${index}].steps[${stepIndex}].type must be "action" or "assertion"`);
        }
        const description = String(step.description ?? step.text ?? "").trim();
        if (!description) throw new Error(`cases[${index}].steps[${stepIndex}].description is required`);
        return { type: type as "action" | "assertion", description };
      });
    }
    return item;
  });
}

export function createCreateTestCasesTool(
  sessionId: string,
  agentKey = "",
): ToolDefinition<typeof createCasesParams> {
  return {
    name: "create_test_cases",
    label: "Create test cases",
    description:
      "Create one or several test cases in a single pending proposal (cases array; one item is a single create). Existing cases are preserved; this does not apply or run anything — the user reviews and confirms the proposal. Exact duplicates of existing active cases are blocked; likely overlaps are returned as warnings.",
    parameters: createCasesParams,
    async execute(_toolCallId, params) {
      const [session] = await db
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      const projectId = session?.projectId;
      if (!projectId) return toolError("No project is attached to this session.");
      try {
        const createCases = normalizeCreateCaseInputs(params.cases, agentKey);
        const contractError = await validateCaseContract({
          sessionId,
          agentKey,
          mode: "create",
          cases: createCases,
        });
        if (contractError) return toolError(contractError);
        return await submitCaseProposal({
          sessionId,
          projectId,
          agentKey,
          mode: "create",
          createCases,
        });
      } catch (error) {
        return toolError(
          `Failed to create test cases: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}

export function createUpdateTestCasesTool(
  sessionId: string,
  agentKey = "",
): ToolDefinition<typeof updateCasesParams> {
  return {
    name: "update_test_cases",
    label: "Update test cases",
    description:
      "Update one or several existing test cases in a single pending proposal (cases array keyed by caseKey; one item is a single update). Existing cases not listed are preserved; this does not apply or run anything — the user reviews and confirms the proposal. Updates that become exact duplicates of another active case are blocked; overlaps return warnings.",
    parameters: updateCasesParams,
    async execute(_toolCallId, params) {
      const [session] = await db
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      const projectId = session?.projectId;
      if (!projectId) return toolError("No project is attached to this session.");
      try {
        const updateCases = normalizeUpdateCaseInputs(params.cases);
        const contractError = await validateCaseContract({
          sessionId,
          agentKey,
          mode: "update",
          cases: updateCases.map((item) => ({
            ...item,
            behaviorRefs: item.behaviorRefs,
          })),
        });
        if (contractError) return toolError(contractError);
        return await submitCaseProposal({
          sessionId,
          projectId,
          agentKey,
          mode: "update",
          updateCases,
        });
      } catch (error) {
        return toolError(
          `Failed to update test cases: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extract English↔localized label pairs from observed run narratives, e.g.
 * 「儀表板」，即 Dashboard 的繁体中文等价文案 or 「付款」(Paid).
 */
const COMMON_LABELS: Array<[string, string]> = [
  ["log in", "登录"],
  ["login", "登录"],
  ["sign in", "登录"],
  ["log out", "退出登录"],
  ["logout", "退出登录"],
  ["email", "邮箱"],
  ["password", "密码"],
  ["remember me", "记住我"],
  ["forgot password", "忘记密码"],
  ["reset password", "重置密码"],
  ["books", "书籍"],
  ["shelves", "书架"],
  ["search", "搜索"],
  ["settings", "设置"],
  ["my account", "我的账户"],
  ["profile", "个人资料"],
  ["save", "保存"],
  ["create", "创建"],
  ["delete", "删除"],
  ["edit", "编辑"],
  ["view", "查看"],
  ["name", "名称"],
  ["description", "描述"],
  ["admin", "管理员"],
  ["users", "用户"],
  ["roles", "角色"],
  ["import", "导入"],
  ["export", "导出"],
];

function withCommonLabels(pairs: Map<string, string>): Map<string, string> {
  const merged = new Map(pairs);
  for (const [english, localized] of COMMON_LABELS) {
    if (!merged.has(english)) merged.set(english, localized);
  }
  return merged;
}

function extractLabelPairs(texts: string[]): Map<string, string> {
  const pairs = new Map<string, string>();
  const add = (english: string, localized: string) => {
    if (!/[一-龥]/.test(localized)) return;
    const key = english.trim().replace(/\s+/g, " ").toLowerCase();
    if (key.length >= 2 && !pairs.has(key)) pairs.set(key, localized.trim());
  };
  for (const text of texts) {
    // 「付款」(Paid)
    for (const match of text.matchAll(
      /「([^」]{1,40})」\s*[（(]\s*([A-Za-z][A-Za-z0-9 _-]{1,30})\s*[）)]/g,
    )) {
      add(match[2]!, match[1]!);
    }
    // 「儀表板」，即 Dashboard / 「客戶」，与「Clients」语义等价
    for (const match of text.matchAll(
      /「([^」]{1,40})」\s*[，,]?\s*(?:即|与|和|对应|等于)?\s*[「"]?\s*([A-Za-z][A-Za-z0-9 _-]{2,30})\s*[」"]?/g,
    )) {
      add(match[2]!, match[1]!);
    }
  }
  return pairs;
}

function appendLocalized(pattern: string, pairs: Map<string, string>): string {
  // URL/path assertions must not gain UI labels: `/clients|客戶` is not a URL.
  if (pattern.trim().startsWith("/") || pattern.includes("://")) return pattern;
  let next = pattern;
  for (const [english, localized] of pairs) {
    if (!next.toLowerCase().includes(english)) continue;
    if (next.includes(localized)) continue;
    next = `${next}|${escapeRegex(localized)}`;
  }
  return next;
}

/**
 * The generator often copies an English plan label while the observed evidence
 * shows the localized page label. Rewrite locators to accept both, so a healthy
 * Chinese/English instance does not fail on wording alone.
 */
function enrichLocators(code: string, pairs: Map<string, string>): string {
  if (!pairs.size) return code;
  const enrichLine = (line: string): string => {
    let next = line.replace(
      /re\.compile\(\s*r?(["'])([^"']+)\1/g,
      (match, quote: string, pattern: string) => {
        const enriched = appendLocalized(pattern, pairs);
        return enriched === pattern
          ? match
          : match.replace(`${quote}${pattern}${quote}`, `${quote}${enriched}${quote}`);
      },
    );
    next = next.replace(
      /(get_by_(?:role|label|placeholder|text)\([^)]*?)(["'])([^"']+)\2/g,
      (match, prefix: string, _quote: string, value: string) => {
        if (/[一-龥]/.test(value)) return match;
        const localized = pairs.get(value.trim().toLowerCase());
        if (!localized) return match;
        return `${prefix}re.compile(r"${escapeRegex(value)}|${escapeRegex(localized)}", re.I)`;
      },
    );
    return next;
  };
  return code
    .split("\n")
    .map((line) =>
      /^\s*#\s*@@ts-step/.test(line) ? line : enrichLine(line),
    )
    .join("\n");
}

function hardenGeneratedCode(code: string): string {
  // Styled checkboxes are often hidden native inputs: asserting visibility is
  // a test bug, not a product bug. Generic for any app that hides them.
  return code
    .split("\n")
    .map((line) => {
      if (/^\s*#\s*@@ts-step/.test(line)) return line;
      let next = line.replace(
        /expect\(\s*([^)]*(?:checkbox|remember)[^)]*)\).to_be_visible\(/gi,
        "expect($1).to_be_attached(",
      );
      next = next.replace(
        /\.check\(\s*timeout\s*=\s*([0-9_]+)\s*\)/g,
        ".check(force=True, timeout=$1)",
      );
      next = next.replace(/\.check\(\s*\)/g, ".check(force=True)");
      // Login submits often trigger a full-page navigation that Playwright's
      // click() waits on; under load that wait can exceed the action timeout
      // even though navigation completed. Do not block the click; the next
      // URL/assertion step already waits for the resulting state.
      if (
        /(log\s*\?in|sign\s*\?in|登录|submit|log_in|login)/i.test(next) &&
        /page|locator|button|\b[a-z_]+\b/.test(next) &&
        next.includes(".click(") &&
        !next.includes("no_wait_after")
      ) {
        next = next.replace(
          /\.click\(\s*\)/,
          ".click(no_wait_after=True)",
        );
        next = next.replace(
          /\.click\(\s*(?!no_wait_after)([^)]*)\)/,
          ".click(no_wait_after=True, $1)",
        );
      }
      return next;
    })
    .join("\n");
}

async function evidenceTextForCase(
  projectId: string,
  caseKey: string,
): Promise<string[]> {
  const runs = await db
    .select({ id: executions.id })
    .from(executions)
    .where(eq(executions.projectId, projectId))
    .orderBy(desc(executions.createdAt))
    .limit(10);
  if (!runs.length) return [];
  const results = await db
    .select()
    .from(executionCaseResults)
    .where(
      and(
        inArray(
          executionCaseResults.executionId,
          runs.map((run) => run.id),
        ),
        eq(executionCaseResults.caseKey, caseKey),
      ),
    )
    .orderBy(desc(executionCaseResults.updatedAt));
  if (!results.length) return [];
  const resultIds = results.map((result) => result.id);
  const [allSteps, allTouches] = await Promise.all([
    db
      .select({
        caseResultId: resultSteps.caseResultId,
        actualAction: resultSteps.actualAction,
      })
      .from(resultSteps)
      .where(inArray(resultSteps.caseResultId, resultIds)),
    db
      .select({
        caseResultId: executionTouches.caseResultId,
        elementMeta: executionTouches.elementMeta,
      })
      .from(executionTouches)
      .where(inArray(executionTouches.caseResultId, resultIds)),
  ]);
  const score = (result: (typeof results)[number]) => {
    const steps = allSteps.filter((step) => step.caseResultId === result.id);
    const touches = allTouches.filter((touch) => touch.caseResultId === result.id);
    const stepText = steps
      .map((step) => step.actualAction ?? "")
      .join(" ")
      .replace(/脚本执行通过/g, "");
    const localized = (stepText.match(/[一-龥]/g) ?? []).length;
    return (
      touches.length * 100 +
      stepText.length +
      Math.min(localized, 200) * 5 +
      (result.status === "passed" ? 10 : 0)
    );
  };
  const preferred = results.reduce((best, result) =>
    score(result) > score(best) ? result : best,
  );
  return [
    ...allSteps
      .filter((step) => step.caseResultId === preferred.id)
      .map((step) => step.actualAction ?? ""),
    ...allTouches
      .filter((touch) => touch.caseResultId === preferred.id)
      .map((touch) => JSON.stringify(touch.elementMeta ?? {})),
  ].filter(Boolean);
}

const saveTestCodeParams = Type.Object({
  caseKey: Type.String({ minLength: 1 }),
  code: Type.String({ minLength: 20, maxLength: 120_000 }),
});

export function createSaveTestCodeTool(
  sessionId: string,
  agentKey = "",
): ToolDefinition<typeof saveTestCodeParams> {
  return {
    name: "save_test_code",
    label: "Save test code",
    description:
      "Save the complete Playwright Python script for one applied test case. Call exactly once per case after writing the script. The platform validates that the script has one @@ts-step anchor per case step before persisting. For the repair specialist this saves against its pending case proposal, preserving the original test intent and assertions.",
    parameters: saveTestCodeParams,
    async execute(_toolCallId, params) {
      const [session] = await db
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      if (!session?.projectId) {
        return {
          content: [{ type: "text", text: "No project is attached to this session." }],
          details: { ok: false },
          isError: true,
        } as never;
      }
      const [plan] = await db
        .select()
        .from(plans)
        .where(eq(plans.projectId, session.projectId))
        .limit(1);
      if (!plan) {
        return {
          content: [{ type: "text", text: "Project has no plan." }],
          details: { ok: false },
          isError: true,
        } as never;
      }
      const [active] = await db
        .select()
        .from(planVersions)
        .where(
          and(
            eq(planVersions.planId, plan.id),
            eq(planVersions.version, plan.activeVersion),
            eq(planVersions.status, "applied"),
          ),
        )
        .limit(1);
      if (!active) {
        return {
          content: [{ type: "text", text: "Project has no applied plan version." }],
          details: { ok: false },
          isError: true,
        } as never;
      }
      const isHealer = agentKey === "healer";
      let targetVersion = active;
      if (isHealer) {
        const [proposed] = await db
          .select()
          .from(planVersions)
          .where(
            and(
              eq(planVersions.planId, plan.id),
              eq(planVersions.status, "proposed"),
              sql`${planVersions.strategy}->>'sessionId' = ${sessionId}`,
            ),
          )
          .orderBy(desc(planVersions.version))
          .limit(1);
        if (!proposed) {
          return {
            content: [
              {
                type: "text",
                text: "修复脚本必须先调用 update_test_cases 提交用例提案（仅传 caseKey 也可以），再调用 save_test_code 保存对应脚本。",
              },
            ],
            details: { ok: false },
            isError: true,
          } as never;
        }
        targetVersion = proposed;
      }
      const [testCase] = await db
        .select()
        .from(testCases)
        .where(
          and(
            eq(testCases.planVersionId, targetVersion.id),
            eq(testCases.caseKey, params.caseKey),
          ),
        )
        .limit(1);
      if (!testCase) {
        return {
          content: [{ type: "text", text: `Test case ${params.caseKey} not found.` }],
          details: { ok: false },
          isError: true,
        } as never;
      }
      const steps = await db
        .select()
        .from(testCaseSteps)
        .where(eq(testCaseSteps.testCaseId, testCase.id))
        .orderBy(testCaseSteps.stepIndex);
      let originalAssertions = 0;
      let originalCode: string | null = null;
      if (isHealer) {
        const [originalCase] = await db
          .select()
          .from(testCases)
          .where(
            and(
              eq(testCases.planVersionId, active.id),
              eq(testCases.caseKey, params.caseKey),
            ),
          )
          .limit(1);
        if (originalCase) {
          const originalSteps = await db
            .select()
            .from(testCaseSteps)
            .where(eq(testCaseSteps.testCaseId, originalCase.id))
            .orderBy(testCaseSteps.stepIndex);
          originalAssertions = originalSteps.filter(
            (step) => step.type === "assertion",
          ).length;
          originalCode = originalCase.generatedCode ?? null;
        }
      }
      const labelPairs = withCommonLabels(
        extractLabelPairs(
          await evidenceTextForCase(session.projectId, params.caseKey),
        ),
      );
      const code = hardenGeneratedCode(
        enrichLocators(params.code, labelPairs).replace(
          /from\s+playwright\.async\s+import/g,
          "from playwright.async_api import",
        ),
      );
      const anchors = new Map<number, string>();
      for (const match of code.matchAll(/^\s*#\s*@@ts-step\s+(\{.*\})\s*$/gm)) {
        try {
          const parsed = JSON.parse(match[1]!) as { i?: unknown; type?: unknown };
          const index = Number(parsed.i);
          if (!Number.isInteger(index) || index < 0) {
            return {
              content: [{ type: "text", text: "Invalid @@ts-step index." }],
              details: { ok: false },
              isError: true,
            } as never;
          }
          if (anchors.has(index)) {
            return {
              content: [{ type: "text", text: `Duplicate @@ts-step index ${index}.` }],
              details: { ok: false },
              isError: true,
            } as never;
          }
          anchors.set(index, String(parsed.type ?? ""));
        } catch {
          return {
            content: [{ type: "text", text: "Invalid @@ts-step JSON." }],
            details: { ok: false },
            isError: true,
          } as never;
        }
      }
      if (anchors.size !== steps.length) {
        return {
          content: [
            {
              type: "text",
              text: `Expected ${steps.length} @@ts-step anchors, got ${anchors.size}. Fix the script and call save_test_code again.`,
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
      if (
        !/\basync\s+def\s+run_test\s*\(/.test(code) ||
        !/\basyncio\.run\s*\(\s*run_test\s*\(\s*\)\s*\)/.test(code)
      ) {
        return {
          content: [
            {
              type: "text",
              text: "Script must define async def run_test() and end with asyncio.run(run_test()).",
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
      if (
        /wait_for_timeout|networkidle|time\.sleep|asyncio\.sleep|from\s+playwright\.sync_api|pytest|\.or_\s*\(/.test(
          code,
        )
      ) {
        return {
          content: [
            {
              type: "text",
              text: "Script uses a forbidden API (wait_for_timeout, networkidle, time.sleep, asyncio.sleep, sync_api, pytest or .or_()). Replace it with locator/state waits and a single semantic locator.",
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
      const assertionCount = [...anchors.values()].filter(
        (type) => type === "assertion",
      ).length;
      const expectCount = (code.match(/\bawait\s+expect\s*\(/g) ?? []).length;
      if (assertionCount > 0 && expectCount < assertionCount) {
        return {
          content: [
            {
              type: "text",
              text: `Script has ${assertionCount} assertion anchors but only ${expectCount} awaited expect() calls. Every assertion step needs at least one \`await expect(...)\`.`,
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
      if (isHealer) {
        if (assertionCount < originalAssertions) {
          return {
            content: [
              {
                type: "text",
                text: `修复脚本只有 ${assertionCount} 个断言步骤，少于原用例的 ${originalAssertions} 个。修复必须保留原用例的断言覆盖，不能删除或降级断言。`,
              },
            ],
            details: { ok: false },
            isError: true,
          } as never;
        }
        const originalExpectCount = originalCode
          ? (originalCode.match(/\bawait\s+expect\s*\(/g) ?? []).length
          : 0;
        if (originalExpectCount > 0 && expectCount < originalExpectCount) {
          return {
            content: [
              {
                type: "text",
                text: `修复脚本只有 ${expectCount} 个 awaited expect() 断言，少于原脚本的 ${originalExpectCount} 个。修复可以修正定位器或流程，但不能削弱原断言；如原断言本身有误，请说明原因或先与用户确认。`,
              },
            ],
            details: { ok: false },
            isError: true,
          } as never;
        }
      }
      const generatedAt = new Date();
      const semanticHash = caseSemanticHash({
        title: testCase.title,
        description: testCase.description ?? null,
        steps,
      });
      await db
        .update(testCases)
        .set({ generatedCode: code, codeGeneratedAt: generatedAt, semanticHash })
        .where(eq(testCases.id, testCase.id));
      return {
        content: [{ type: "text", text: `Saved script for ${params.caseKey}.` }],
        details: {
          ok: true,
          caseKey: params.caseKey,
          generatedAt: generatedAt.toISOString(),
        },
      };
    },
  };
}
