import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  environments,
  executionCaseResults,
  executions,
  planVersions,
  plans,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { db } from "./db.js";
import { sendExecutionRun } from "./queue.js";
import { groupStepsByCase } from "./plan-cases.js";
import {
  classifyExecutionClasses,
  type ExecutionClassMetadata,
} from "./scheduling.js";

export interface DispatchedExecution {
  projectId: string;
  executionId: string;
  cases: number;
  environmentId?: string | null;
  environmentName?: string | null;
}

/**
 * Create an execution for a project's planned cases and enqueue every case.
 * Cases must already exist in the project's plan; unknown keys are ignored.
 */
export async function dispatchCases(
  projectId: string,
  caseKeys: string[],
  idempotencyPrefix: string,
  options: {
    source?: string;
    scheduleId?: string;
    scheduleRunId?: string;
    environmentName?: string;
    environmentId?: string | null;
    testListId?: string;
    actorSub?: string | null;
  } = {},
): Promise<{ execution: DispatchedExecution | null; warning: string | null }> {
  if (!caseKeys.length) return { execution: null, warning: null };

  const planCases = await db
    .select({
      id: testCases.id,
      caseKey: testCases.caseKey,
      runSettings: testCases.runSettings,
      generatedCode: testCases.generatedCode,
    })
    .from(testCases)
    .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .where(
      and(
        eq(plans.projectId, projectId),
        eq(planVersions.status, "applied"),
        eq(planVersions.version, plans.activeVersion),
        inArray(testCases.caseKey, caseKeys),
      ),
    );
  if (!planCases.length) return { execution: null, warning: null };

  const environmentRows = await db
    .select()
    .from(environments)
    .where(eq(environments.projectId, projectId));
  const environment = options.environmentId
    ? environmentRows.find((item) => item.id === options.environmentId)
    : options.environmentName
      ? environmentRows.find((item) => item.name === options.environmentName)
      : environmentRows.length === 1
        ? environmentRows[0]
        : undefined;
  if (!environment) {
    return { execution: null, warning: "environment_required" };
  }

  const [execution] = await db
    .insert(executions)
    .values({
      projectId,
      environmentId: environment?.id ?? null,
      status: "dispatching",
      expectedCount: planCases.length,
      idempotencyKey: `${idempotencyPrefix}:${randomUUID()}`,
      runSource: options.source ?? "manual",
      actorSub: options.actorSub ?? null,
      scheduleId: options.scheduleId ?? null,
      scheduleRunId: options.scheduleRunId ?? null,
      testListId: options.testListId ?? null,
    })
    .returning();
  if (!execution) return { execution: null, warning: null };

  const insertedResults = await db
    .insert(executionCaseResults)
    .values(
      planCases.map((testCase) => ({
        executionId: execution.id,
        caseKey: testCase.caseKey,
        status: "pending" as const,
      })),
    )
    .returning({
      id: executionCaseResults.id,
      caseKey: executionCaseResults.caseKey,
    });
  const resultByKey = new Map(
    insertedResults.map((row) => [row.caseKey, row.id]),
  );
  const enqueued: Array<{
    caseKey: string;
    resultId: string;
    testCaseId: string;
    runSettings: Record<string, unknown> | null;
    generatedCode: string | null;
  }> = [];
  for (const testCase of planCases) {
    const resultId = resultByKey.get(testCase.caseKey);
    if (!resultId) continue;
    enqueued.push({
      caseKey: testCase.caseKey,
      resultId,
      testCaseId: testCase.id,
      runSettings: testCase.runSettings ?? null,
      generatedCode: testCase.generatedCode ?? null,
    });
  }
  const stepRows = planCases.length
    ? await db
        .select({
          testCaseId: testCaseSteps.testCaseId,
          type: testCaseSteps.type,
          description: testCaseSteps.description,
        })
        .from(testCaseSteps)
        .where(
          inArray(
            testCaseSteps.testCaseId,
            planCases.map((testCase) => testCase.id),
          ),
        )
        .orderBy(testCaseSteps.stepIndex)
    : [];
  const stepsByCase = groupStepsByCase(stepRows);

  let warning: string | null = null;
  for (const item of enqueued) {
    const steps = stepsByCase.get(item.testCaseId) ?? [];
    try {
      await sendExecutionRun({
        executionId: execution.id,
        caseResultId: item.resultId,
        projectId,
        caseKey: item.caseKey,
        baseUrl: environment?.baseUrl ?? "",
        runSettings: item.runSettings,
        steps,
        scriptMode: Boolean(item.generatedCode),
        code: item.generatedCode ?? undefined,
      });
    } catch (error) {
      warning = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    execution: {
      projectId,
      executionId: execution.id,
      cases: planCases.length,
      environmentId: environment?.id ?? null,
      environmentName: environment?.name ?? null,
    },
    warning,
  };
}

export interface CodegenDispatchGroup {
  groupKey: string;
  class: ExecutionClassMetadata;
  cases: Array<{
    caseKey: string;
    resultId: string;
    testCaseId: string;
    steps: Array<{ type: string; description: string }>;
  }>;
}

export interface CodegenDispatchResult {
  executionId: string;
  baseUrl: string;
  environmentId: string | null;
  environmentName: string | null;
  cases: Array<{ caseKey: string; resultId: string }>;
  groups: CodegenDispatchGroup[];
}

/**
 * "Run" button path: classify selected cases into resource-compatible classes,
 * create the execution, and return one codegen group per class. Callers enqueue
 * `codegen.run` per group; each class enters the ready queue and executes
 * independently as soon as its scripts pass deterministic checks.
 */
export async function dispatchCasesWithCodegen(
  projectId: string,
  caseKeys: string[],
  idempotencyPrefix: string,
  options: {
    source?: string;
    environmentId?: string | null;
    environmentName?: string;
    actorSub?: string | null;
  } = {},
): Promise<
  | { ok: true; result: CodegenDispatchResult }
  | { ok: false; error: "no_matching_cases" | "environment_required" }
> {
  if (!caseKeys.length) return { ok: false, error: "no_matching_cases" };

  const planCases = await db
    .select({
      id: testCases.id,
      caseKey: testCases.caseKey,
      categorySlug: testCases.categorySlug,
      title: testCases.title,
      runSettings: testCases.runSettings,
    })
    .from(testCases)
    .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .where(
      and(
        eq(plans.projectId, projectId),
        eq(planVersions.status, "applied"),
        eq(planVersions.version, plans.activeVersion),
        inArray(testCases.caseKey, caseKeys),
      ),
    );
  if (!planCases.length) return { ok: false, error: "no_matching_cases" };

  const environmentRows = await db
    .select()
    .from(environments)
    .where(eq(environments.projectId, projectId));
  const environment = options.environmentId
    ? environmentRows.find((item) => item.id === options.environmentId)
    : options.environmentName
      ? environmentRows.find((item) => item.name === options.environmentName)
      : environmentRows.length === 1
        ? environmentRows[0]
        : undefined;
  if (!environment) return { ok: false, error: "environment_required" };

  const [execution] = await db
    .insert(executions)
    .values({
      projectId,
      environmentId: environment.id,
      status: "dispatching",
      expectedCount: planCases.length,
      idempotencyKey: `${idempotencyPrefix}:${randomUUID()}`,
      runSource: options.source ?? "manual",
      actorSub: options.actorSub ?? null,
    })
    .returning();
  if (!execution) return { ok: false, error: "no_matching_cases" };

  const insertedResults = await db
    .insert(executionCaseResults)
    .values(
      planCases.map((testCase) => ({
        executionId: execution.id,
        caseKey: testCase.caseKey,
        status: "pending" as const,
      })),
    )
    .returning({
      id: executionCaseResults.id,
      caseKey: executionCaseResults.caseKey,
    });
  const resultByKey = new Map(
    insertedResults.map((row) => [row.caseKey, row.id]),
  );
  const stepRows = planCases.length
    ? await db
        .select({
          testCaseId: testCaseSteps.testCaseId,
          type: testCaseSteps.type,
          description: testCaseSteps.description,
        })
        .from(testCaseSteps)
        .where(
          inArray(
            testCaseSteps.testCaseId,
            planCases.map((testCase) => testCase.id),
          ),
        )
        .orderBy(testCaseSteps.stepIndex)
    : [];
  const stepsByCase = groupStepsByCase(stepRows);

  const created: Array<{
    caseKey: string;
    resultId: string;
    testCaseId: string;
    categorySlug: string | null;
    title: string;
    runSettings: Record<string, unknown> | null;
    steps: Array<{ type: string; description: string }>;
  }> = [];
  for (const testCase of planCases) {
    const resultId = resultByKey.get(testCase.caseKey);
    if (!resultId) continue;
    created.push({
      caseKey: testCase.caseKey,
      resultId,
      testCaseId: testCase.id,
      categorySlug: testCase.categorySlug,
      title: testCase.title,
      runSettings: testCase.runSettings ?? null,
      steps: stepsByCase.get(testCase.id) ?? [],
    });
  }

  const { chains, classes } = classifyExecutionClasses(
    created.map((item) => ({
      caseKey: item.caseKey,
      testCaseId: item.testCaseId,
      categorySlug: item.categorySlug,
      title: item.title,
      runSettings: item.runSettings,
      steps: item.steps,
    })),
  );
  const byKey = new Map(created.map((item) => [item.caseKey, item]));
  const classByGroup = new Map(classes.map((item) => [item.groupKey, item]));

  await db
    .update(executions)
    .set({
      stats: {
        classes: classes.map((item) => ({
          groupKey: item.groupKey,
          accessMode: item.accessMode,
          resources: item.resources,
          dependsOn: item.dependsOn,
          caseKeys: item.caseKeys,
          order: item.order,
        })),
      },
      updatedAt: new Date(),
    })
    .where(eq(executions.id, execution.id))
    .catch(() => undefined);

  const groups: CodegenDispatchGroup[] = chains.map((chain) => ({
    groupKey: chain.groupKey,
    class:
      classByGroup.get(chain.groupKey) ?? {
        groupKey: chain.groupKey,
        accessMode: "read",
        resources: [],
        dependsOn: [],
        caseKeys: chain.cases.map((item) => item.caseKey),
        order: 0,
      },
    cases: chain.cases.map((item) => {
      const row = byKey.get(item.caseKey)!;
      return {
        caseKey: row.caseKey,
        resultId: row.resultId,
        testCaseId: row.testCaseId,
        steps: row.steps,
      };
    }),
  }));

  return {
    ok: true,
    result: {
      executionId: execution.id,
      baseUrl: environment.baseUrl,
      environmentId: environment.id,
      environmentName: environment.name,
      cases: created.map((item) => ({
        caseKey: item.caseKey,
        resultId: item.resultId,
      })),
      groups,
    },
  };
}

/** All planned case keys for a project. */export async function plannedCaseKeys(projectId: string): Promise<string[]> {
  const rows = await db
    .select({ caseKey: testCases.caseKey })
    .from(testCases)
    .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .where(
      and(
        eq(plans.projectId, projectId),
        eq(planVersions.status, "applied"),
        eq(planVersions.version, plans.activeVersion),
      ),
    );
  return rows.map((row) => row.caseKey);
}
