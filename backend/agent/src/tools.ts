import { createHash } from "node:crypto";
import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { desc, eq } from "drizzle-orm";
import {
  agentSessions,
  artifacts,
  environments,
  executionCaseResults,
  executions,
  planVersions,
  plans,
  projects,
  repoSnapshots,
  resultSteps,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { db } from "./db.js";
import { appendAgentEvent, insertPendingAction } from "./pending.js";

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

const createProjectParams = Type.Object({
  name: Type.String(),
  baseUrl: Type.String(),
});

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
      "Propose creating a project. Call this once the name and base URL are known; the user must confirm before anything is created.",
    parameters: createProjectParams,
    async execute(toolCallId, params) {
      const result = await insertPendingAction({
        sessionId,
        toolCallId,
        toolName: "create_project",
        kind: "confirm",
        args: { name: params.name, baseUrl: params.baseUrl },
        display: {
          title: `Ready to create ${params.name}`,
          name: params.name,
          type: "frontend",
          baseUrl: params.baseUrl,
          environmentName: "Default",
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
            .limit(3)
        : [];

      const planContext = [];
      for (const version of versions) {
        const cases = await db
          .select()
          .from(testCases)
          .where(eq(testCases.planVersionId, version.id))
          .limit(50);
        const caseContext = [];
        for (const testCase of cases) {
          const steps = await db
            .select()
            .from(testCaseSteps)
            .where(eq(testCaseSteps.testCaseId, testCase.id))
            .orderBy(testCaseSteps.stepIndex);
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
          name: environment.name,
          baseUrl: environment.baseUrl,
          authType: environment.authType,
        })),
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

      const planVersion = await db.transaction(async (tx) => {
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
        const hash = createHash("sha256").update(JSON.stringify(params)).digest("hex");
        const categories = params.useCases.map((useCase, index) => ({
          slug: `${slugify(useCase.title)}-${index + 1}`,
          name: useCase.title,
          caseKeys: useCase.cases.map(
            (item, caseIndex) => item.key ?? `${slugify(useCase.title)}-${index + 1}-${caseIndex + 1}`,
          ),
        }));

        const [created] = await tx
          .insert(planVersions)
          .values({
            planId: plan.id,
            version,
            hash,
            strategy: { categories },
            status: "proposed",
          })
          .returning();
        if (!created) throw new Error("failed to create plan version");

        for (const [index, useCase] of params.useCases.entries()) {
          const categorySlug = `${slugify(useCase.title)}-${index + 1}`;
          for (const [caseIndex, item] of useCase.cases.entries()) {
            const caseKey =
              item.key ?? `${slugify(useCase.title)}-${index + 1}-${caseIndex + 1}`;
            const [testCase] = await tx
              .insert(testCases)
              .values({
                planVersionId: created.id,
                caseKey,
                slug: caseKey,
                title: item.title,
                description: item.description ?? null,
                priority: item.priority ?? "Medium",
                categorySlug,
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
        }
        return created;
      });

      await appendAgentEvent(sessionId, "panel_state", { tab: "plan", expanded: true });
      const total = params.useCases.reduce((sum, useCase) => sum + useCase.cases.length, 0);
      await appendAgentEvent(sessionId, "plan_proposal", {
        planVersionId: planVersion.id,
        version: planVersion.version,
        total,
        caseKeys: params.useCases.flatMap((useCase, index) =>
          useCase.cases.map(
            (item, caseIndex) =>
              item.key ?? `${slugify(useCase.title)}-${index + 1}-${caseIndex + 1}`,
          ),
        ),
      });
      return {
        content: [
          {
            type: "text",
            text: `已生成 ${total} 条测试用例的提案（plan version ${planVersion.version}）。请在右侧“计划”面板审阅；尚未应用或运行。`,
          },
        ],
        details: { planVersionId: planVersion.id, version: planVersion.version, total },
      };
    },
  };
}

const specialistParams = Type.Object({
  role: Type.Union([
    Type.Literal("discovery"),
    Type.Literal("planner"),
    Type.Literal("generator"),
    Type.Literal("healer"),
  ]),
  task: Type.String({ minLength: 1, maxLength: 12_000 }),
});

export function createRunSpecialistTool(
  sessionId: string,
  dispatch: (role: string, task: string) => Promise<string>,
): ToolDefinition<typeof specialistParams> {
  return {
    name: "run_specialist",
    label: "Run specialist agent",
    description:
      "Delegate a sub-task to an isolated specialist agent and receive its concise result. Roles follow the Playwright Test Agents pipeline: discovery (inspect pages/repos), planner (produce a test plan via propose_test_plan), generator (turn the plan into verified Playwright Test code), healer (diagnose a failed run and repair the test plan).",
    parameters: specialistParams,
    async execute(_toolCallId, params) {
      const role = String(params.role);
      const task = String(params.task).trim();
      if (!task) {
        return {
          content: [{ type: "text", text: "Specialist task is empty." }],
          details: { ok: false, role },
          isError: true,
        } as never;
      }
      try {
        const text = await dispatch(role, task);
        return {
          content: [
            {
              type: "text",
              text: text.trim() || "Specialist finished without a written result.",
            },
          ],
          details: { ok: true, role },
        } as never;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          content: [{ type: "text", text: `Specialist failed: ${message}` }],
          details: { ok: false, role, error: message },
          isError: true,
        } as never;
      }
    },
  };
}
