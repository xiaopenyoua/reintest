import { createHash } from "node:crypto";
import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { caseSemanticHash } from "@reintest/shared/test-case-hash";
import {
  agentSessions,
  artifacts,
  environments,
  executionCaseResults,
  executionTouches,
  executions,
  planVersions,
  plans,
  projects,
  repoSnapshots,
  resultSteps,
  secrets,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { db } from "./db.js";
import { appendAgentEvent, insertPendingAction } from "./pending.js";
import { loadEnvironmentContext } from "./environment-context.js";
import { encryptSecret } from "./crypto.js";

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
      "Propose creating a project. Call this once the name and base URL are known; the user must confirm before anything is created. Pass testAccount.username/loginUrl only when the user already gave the username; never include a password. If login is required, collect the password after creation with request_secret (secure card).",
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

const updateEnvironmentParams = Type.Object({
  environmentId: Type.Optional(Type.String({ format: "uuid" })),
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
  baseUrl: Type.Optional(Type.String({ maxLength: 2000 })),
  variables: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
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
      "Create or update a project test environment (name, URL, variables, username/loginUrl). Use it when the user provides a missing username/login URL or environment variable, or asks to create/edit an environment. Never accept or put a password in tool arguments: call request_secret to collect the password on a secure card.",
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
                eq(secrets.kind, "password"),
              ),
            )
            .limit(1);
          await tx
            .delete(secrets)
            .where(
              and(
                eq(secrets.environmentId, environment!.id),
                eq(secrets.kind, "username"),
              ),
            );
          await tx.insert(secrets).values({
            workspaceId: session.workspaceId,
            environmentId: environment!.id,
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

      if (params.makeCurrent !== false) {
        await db
          .update(agentSessions)
          .set({ environmentId: environment.id, updatedAt: new Date() })
          .where(eq(agentSessions.id, sessionId));
      }
      const context = await loadEnvironmentContext(
        session.projectId,
        environment.id,
      ).catch(() => null);
      const summary = {
        environmentId: environment.id,
        name: environment.name,
        baseUrl: environment.baseUrl,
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
      "Open a secure password card so the user can enter or rotate the test-account password directly into the server. Use this instead of asking for the password in chat. Optionally pass username, loginUrl and reason as hints for the card; never pass the password. The card result only tells you saved status and the last 4 characters.",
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
      const environment =
        (session.environmentId
          ? rows.find((row) => row.id === session.environmentId)
          : undefined) ?? rows[0];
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
      const result = await insertPendingAction({
        sessionId,
        toolCallId,
        toolName: "request_secret",
        kind: "secret",
        args: {
          environmentId: environment.id,
          ...(username ? { username } : {}),
          ...(loginUrl ? { loginUrl } : {}),
          ...(reason ? { reason } : {}),
        },
        display: {
          title: "输入测试账号密码",
          environmentId: environment.id,
          environmentName: environment.name,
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
});

const askUserQuestionParams = Type.Object({
  questions: Type.Array(question),
});

export function createAskUserQuestionTool(
  sessionId: string,
): ToolDefinition<typeof askUserQuestionParams> {
  return {
    name: "AskUserQuestion",
    label: "Ask user a question",
    description:
      "Ask the user one or more structured questions. The user answers in the UI and the result is returned to you.",
    parameters: askUserQuestionParams,
    async execute(toolCallId, params) {
      const result = await insertPendingAction({
        sessionId,
        toolCallId,
        toolName: "AskUserQuestion",
        kind: "question",
        args: { questions: params.questions },
        display: { questions: params.questions },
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

const runContextParams = Type.Object({
  runId: Type.Optional(Type.String()),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 5 })),
});

export function createGetRunContextTool(sessionId: string): ToolDefinition<typeof runContextParams> {
  return {
    name: "get_run_context",
    label: "Get run context",
    description:
      "Read recent test-run results for the current project: per-case status, failure Error/Cause/Fix, executed steps and artifacts. Use this before analyzing failures so conclusions are based on the actual run, not guesses.",
    parameters: runContextParams,
    async execute(_toolCallId, params) {
      const [session] = await db
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      if (!session?.projectId) {
        return {
          content: [{ type: "text", text: JSON.stringify({ projectId: null, runs: [] }) }],
          details: { projectId: null },
        };
      }

      const requestedRunId = params.runId?.trim();
      const runRows = requestedRunId
        ? await db
            .select()
            .from(executions)
            .where(eq(executions.id, requestedRunId))
            .limit(1)
        : await db
            .select()
            .from(executions)
            .where(eq(executions.projectId, session.projectId))
            .orderBy(desc(executions.createdAt))
            .limit(Math.min(Math.max(params.limit ?? 2, 1), 5));

      const runs = [];
      for (const run of runRows) {
        if (run.projectId !== session.projectId) continue;
        const caseRows = await db
          .select()
          .from(executionCaseResults)
          .where(eq(executionCaseResults.executionId, run.id))
          .limit(30);
        const runArtifacts = await db
          .select({ id: artifacts.id, kind: artifacts.kind, resultId: artifacts.resultId })
          .from(artifacts)
          .where(eq(artifacts.executionId, run.id))
          .limit(50);
        const cases = [];
        for (const row of caseRows) {
          const stepRows = await db
            .select()
            .from(resultSteps)
            .where(eq(resultSteps.caseResultId, row.id))
            .orderBy(resultSteps.stepIndex);
          cases.push({
            caseKey: row.caseKey,
            status: row.status,
            failureClass: row.failureClass,
            failureSignature: row.failureSignature,
            failureError: row.failureError,
            failureCause: row.failureCause,
            failureFixPrompt: row.failureFixPrompt,
            steps: stepRows.map((step) => ({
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
          });
        }
        const passed = cases.filter((item) => item.status === "passed").length;
        const failed = cases.filter((item) => item.status === "failed").length;
        const blocked = cases.filter((item) => item.status === "skipped").length;
        runs.push({
          id: run.id,
          status: run.status,
          createdAt: run.createdAt,
          total: cases.length,
          passed,
          failed,
          blocked,
          artifacts: runArtifacts,
          cases,
        });
      }

      return {
        content: [{ type: "text", text: JSON.stringify({ projectId: session.projectId, runs }) }],
        details: { projectId: session.projectId, runs: runs.length },
      };
    },
  };
}

export function createGetProjectContextTool(sessionId: string): ToolDefinition<typeof contextParams> {
  return {
    name: "get_project_context",
    label: "Get project context",
    description:
      "Read the current project, environment, repository summary, and existing test plan cases. Call this before asking setup questions or proposing tests so you do not duplicate existing coverage.",
    parameters: contextParams,
    async execute() {
      const [session] = await db
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      if (!session?.projectId) {
        return {
          content: [{ type: "text", text: JSON.stringify({ project: null, plans: [] }) }],
          details: { projectId: null },
        };
      }

      const [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, session.projectId))
        .limit(1);
      const environmentsRows = await db
        .select()
        .from(environments)
        .where(eq(environments.projectId, session.projectId))
        .limit(5);
      const environmentContext = await loadEnvironmentContext(
        session.projectId,
        session.environmentId,
      ).catch(() => null);
      const environmentAccounts = environmentsRows.length
        ? await db
            .select({
              environmentId: secrets.environmentId,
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
      const [repo] = await db
        .select({ repoFullName: repoSnapshots.repoFullName, summary: repoSnapshots.summary })
        .from(repoSnapshots)
        .where(eq(repoSnapshots.projectId, session.projectId))
        .orderBy(desc(repoSnapshots.createdAt))
        .limit(1);

      const [plan] = await db
        .select()
        .from(plans)
        .where(eq(plans.projectId, session.projectId))
        .limit(1);

      const versions = plan
        ? await db
            .select()
            .from(planVersions)
            .where(eq(planVersions.planId, plan.id))
            .orderBy(desc(planVersions.version))
            .limit(1)
        : [];

      const planContext = [];
      for (const version of versions) {
        const cases = await db
          .select()
          .from(testCases)
          .where(eq(testCases.planVersionId, version.id))
          .limit(30);
        const caseContext = [];
        for (const testCase of cases) {
          const steps = await db
            .select()
            .from(testCaseSteps)
            .where(eq(testCaseSteps.testCaseId, testCase.id))
            .orderBy(testCaseSteps.stepIndex)
            .limit(20);
          caseContext.push({
            key: testCase.caseKey,
            title: testCase.title,
            priority: testCase.priority,
            description: testCase.description,
            category: testCase.categorySlug,
            steps: steps.map((step) => ({ type: step.type, description: step.description })),
          });
        }
        planContext.push({
          version: version.version,
          status: version.status,
          hash: version.hash,
          cases: caseContext,
        });
      }

      const context = {
        project: project
          ? {
              id: project.id,
              name: project.name,
              type: project.type,
              status: project.status,
              instructions: project.instructions,
            }
          : null,
        environments: environmentsRows.map((environment) => ({
          id: environment.id,
          name: environment.name,
          baseUrl: environment.baseUrl,
          authType: environment.authType,
          variables:
            environmentContext?.id === environment.id
              ? environmentContext.safeVariables
              : undefined,
          hasAccount: environmentAccounts.some(
            (row) =>
              row.environmentId === environment.id && row.kind === "username",
          ),
          passwordLast4:
            environmentAccounts.find(
              (row) =>
                row.environmentId === environment.id && row.kind === "password",
            )?.last4 ?? null,
          current: environmentContext?.id === environment.id,
        })),
        currentEnvironment: environmentContext
          ? {
              id: environmentContext.id,
              name: environmentContext.name,
              baseUrl: environmentContext.baseUrl,
              loginUrl: environmentContext.account.loginUrl,
              username: environmentContext.account.username,
              passwordAvailable: environmentContext.account.passwordAvailable,
              passwordLast4: environmentContext.account.passwordLast4,
            }
          : null,
        repository: repo
          ? { repoFullName: repo.repoFullName, summary: repo.summary }
          : null,
        plans: planContext,
      };

      return {
        content: [{ type: "text", text: JSON.stringify(context) }],
        details: { projectId: session.projectId, plans: planContext.length },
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

const planStep = Type.Object({
  type: Type.Union([Type.Literal("action"), Type.Literal("assertion")]),
  description: Type.String({ minLength: 1 }),
});

const planCase = Type.Object({
  key: Type.Optional(Type.String()),
  title: Type.String({ minLength: 1 }),
  priority: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  dependsOn: Type.Optional(Type.Array(Type.String())),
  mutates: Type.Optional(Type.Array(Type.String())),
  isolationScope: Type.Optional(Type.String()),
  steps: Type.Array(planStep, { minItems: 1 }),
});

const planUseCase = Type.Object({
  title: Type.String({ minLength: 1 }),
  cases: Type.Array(planCase, { minItems: 1 }),
});

const planParams = Type.Object({
  useCases: Type.Array(planUseCase, { minItems: 1 }),
});

export function createProposeTestPlanTool(sessionId: string): ToolDefinition<typeof planParams> {
  return {
    name: "propose_test_plan",
    label: "Propose test plan",
    description:
      "Create a proposed test plan (use cases, cases, action/assertion steps). This does not apply or run anything; the user reviews it in the Plan tab.",
    parameters: planParams,
    async execute(_toolCallId, params) {
      const [session] = await db
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      const projectId = session?.projectId;
      if (!projectId) {
        return {
          content: [{ type: "text", text: "No project is attached to this session." }],
          details: { ok: false },
          isError: true,
        } as never;
      }

      const {
        planVersion,
        proposedCount,
        preservedCount,
        totalCount,
        caseKeys,
        changedCaseKeys,
      } = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(plans)
          .values({ projectId })
          .onConflictDoNothing({ target: plans.projectId })
          .returning();
        const plan =
          inserted ??
          (
            await tx
              .select()
              .from(plans)
              .where(eq(plans.projectId, projectId))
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

        // A proposal is incremental: keep every case from the currently applied
        // plan and add/overwrite only what the agent proposed. Otherwise each
        // apply would archive the old version and silently drop earlier cases.
        const [active] = plan.activeVersion
          ? await tx
              .select()
              .from(planVersions)
              .where(
                and(
                  eq(planVersions.planId, plan.id),
                  eq(planVersions.version, plan.activeVersion),
                  eq(planVersions.status, "applied"),
                ),
              )
              .limit(1)
          : [];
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

        const proposedCases = params.useCases.flatMap((useCase, index) => {
          const categorySlug = `${slugify(useCase.title)}-${index + 1}`;
          return useCase.cases.map((item, caseIndex) => {
            const caseKey =
              item.key ?? `${categorySlug}-${caseIndex + 1}`;
            return {
              caseKey,
              categorySlug,
              title: item.title,
              description: item.description ?? null,
              priority: item.priority ?? "Medium",
              steps: item.steps,
              semanticHash: caseSemanticHash({
                title: item.title,
                description: item.description ?? null,
                steps: item.steps,
              }),
              dependsOn: item.dependsOn ?? [],
              mutates: item.mutates ?? [],
              isolationScope: item.isolationScope ?? null,
              orderIndex: caseIndex,
            };
          });
        });
        const proposedKeys = new Set(proposedCases.map((item) => item.caseKey));
        const preservedCases = activeCases
          .filter((row) => !proposedKeys.has(row.caseKey))
          .map((row) => ({
            caseKey: row.caseKey,
            categorySlug: row.categorySlug ?? "plan",
            title: row.title,
            description: row.description,
            priority: row.priority ?? "Medium",
            steps: activeStepsByCase.get(row.id) ?? [],
            semanticHash: row.semanticHash,
            generatedCode: row.generatedCode,
            codeGeneratedAt: row.codeGeneratedAt,
            runSettings: row.runSettings,
          }));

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
        for (const [index, useCase] of params.useCases.entries()) {
          const slug = `${slugify(useCase.title)}-${index + 1}`;
          if (!categories.has(slug)) {
            categories.set(slug, {
              slug,
              name: useCase.title,
              caseKeys: [],
            });
          }
        }
        for (const item of [...proposedCases, ...preservedCases]) {
          const slug = item.categorySlug ?? "plan";
          if (!categories.has(slug)) {
            categories.set(slug, { slug, name: slug, caseKeys: [] });
          }
          categories.get(slug)!.caseKeys.push(item.caseKey);
        }

        const hash = createHash("sha256")
          .update(
            JSON.stringify({
              proposed: proposedCases,
              preserved: preservedCases.map((item) => ({
                caseKey: item.caseKey,
                title: item.title,
                description: item.description,
                priority: item.priority,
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
            strategy: { categories: [...categories.values()] },
            status: "proposed",
          })
          .returning();
        if (!created) throw new Error("failed to create plan version");

        // Reuse compiled scripts across plan versions when the natural-language
        // definition of a case is unchanged. The semantic hash is the cache key.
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

        for (const item of proposedCases) {
          const semanticHash = item.semanticHash;
          const previousCase = previousByKey.get(item.caseKey);
          let reused:
            | { generatedCode: string; codeGeneratedAt: Date | null }
            | undefined;
          if (
            previousCase?.generatedCode &&
            previousCase.semanticHash === semanticHash
          ) {
            reused = {
              generatedCode: previousCase.generatedCode,
              codeGeneratedAt: previousCase.codeGeneratedAt,
            };
          } else {
            // Fallback: a previous version may have compiled the same case
            // under a different key. Only reuse when every match agrees.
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
          const [testCase] = await tx
            .insert(testCases)
            .values({
              planVersionId: created.id,
              caseKey: item.caseKey,
              semanticHash,
              slug: item.caseKey,
              title: item.title,
              description: item.description,
              priority: item.priority,
              categorySlug: item.categorySlug,
              generatedCode: reused?.generatedCode ?? null,
              codeGeneratedAt: reused?.codeGeneratedAt ?? null,
              runSettings: {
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

        // Preserve previously applied cases (including their compiled scripts)
        // so an incremental proposal never deletes existing coverage.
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
          proposedCount: proposedCases.length,
          preservedCount: preservedCases.length,
          totalCount: proposedCases.length + preservedCases.length,
          caseKeys: [
            ...proposedCases.map((item) => item.caseKey),
            ...preservedCases.map((item) => item.caseKey),
          ],
          changedCaseKeys: proposedCases.map((item) => item.caseKey),
        };
      });

      await appendAgentEvent(sessionId, "panel_state", { tab: "plan", expanded: true });
      const total = totalCount;
      await appendAgentEvent(sessionId, "plan_proposal", {
        planVersionId: planVersion.id,
        version: planVersion.version,
        total,
        changes: proposedCount,
        preserved: preservedCount,
        caseKeys,
        changedCaseKeys,
      });
      return {
        content: [
          {
            type: "text",
            text:
              preservedCount > 0
                ? `已提出 ${proposedCount} 条新增/修改用例，并保留已应用的 ${preservedCount} 条，共 ${total} 条（plan version ${planVersion.version}）。请在右侧“计划”面板审阅；尚未应用或运行。`
                : `已生成 ${total} 条测试用例的提案（plan version ${planVersion.version}）。请在右侧“计划”面板审阅；尚未应用或运行。`,
          },
        ],
        details: {
          planVersionId: planVersion.id,
          version: planVersion.version,
          total,
          changes: proposedCount,
          preserved: preservedCount,
        },
      };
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
): ToolDefinition<typeof saveTestCodeParams> {
  return {
    name: "save_test_code",
    label: "Save test code",
    description:
      "Save the complete Playwright Python script for one applied test case. Call exactly once per case after writing the script. The platform validates that the script has one @@ts-step anchor per case step before persisting.",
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
      const [testCase] = await db
        .select()
        .from(testCases)
        .where(
          and(
            eq(testCases.planVersionId, active.id),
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
