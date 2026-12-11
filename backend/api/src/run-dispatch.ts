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

  const enqueued: Array<{
    caseKey: string;
    resultId: string;
    testCaseId: string;
    runSettings: Record<string, unknown> | null;
    generatedCode: string | null;
  }> = [];
  for (const testCase of planCases) {
    const [caseResult] = await db
      .insert(executionCaseResults)
      .values({
        executionId: execution.id,
        caseKey: testCase.caseKey,
        status: "pending",
      })
      .returning();
    if (caseResult) {
      enqueued.push({
        caseKey: testCase.caseKey,
        resultId: caseResult.id,
        testCaseId: testCase.id,
        runSettings: testCase.runSettings ?? null,
        generatedCode: testCase.generatedCode ?? null,
      });
    }
  }

  let warning: string | null = null;
  for (const item of enqueued) {
    const steps = await db
      .select()
      .from(testCaseSteps)
      .where(eq(testCaseSteps.testCaseId, item.testCaseId))
      .orderBy(testCaseSteps.stepIndex);
    try {
      await sendExecutionRun({
        executionId: execution.id,
        caseResultId: item.resultId,
        projectId,
        caseKey: item.caseKey,
        baseUrl: environment?.baseUrl ?? "",
        runSettings: item.runSettings,
        steps: steps.map((step) => ({ type: step.type, description: step.description })),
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

/** All planned case keys for a project. */
export async function plannedCaseKeys(projectId: string): Promise<string[]> {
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
