import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  environments,
  executionCaseResults,
  executions,
  planVersions,
  plans,
  projects,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { caseSemanticHash } from "@reintest/shared/test-case-hash";
import type {
  CodegenRunJob,
  DbLike,
  ExecutionChainJob,
  ExecutionRunJob,
} from "@reintest/queue";
import { db } from "./db.js";
import {
  sendCodegenRun,
  sendExecutionChain,
  sendExecutionRun,
} from "./queue.js";
import { groupStepsByCase } from "./plan-cases.js";
import {
  caseRelationMeta,
  classifyExecutionClasses,
  missingDependencyEdges,
  type ExecutionClassMetadata,
} from "./scheduling.js";
import {
  buildRelationHash,
  defaultExperimentTag,
  ensureExperiment,
  recordEvalEvent,
} from "./eval-store.js";

export type RunEntry =
  | "single"
  | "selected"
  | "plan_apply"
  | "schedule"
  | "test_list"
  | "rerun"
  | "heal";

export interface DispatchPolicy {
  /** Runtime agent execution is the new default: no pre-generated script is required. */
  executionMode: "script" | "agent";
  codegen: "ensure" | "reuse_only" | "regenerate";
  verifyOnReuse: boolean;
  execute: boolean;
  dependencies: "warn" | "closure";
  freshness: "strict" | "lenient";
}

const DEFAULT_EXECUTION_MODE: "script" | "agent" =
  process.env.REINTEST_EXECUTION_MODE === "script" ? "script" : "agent";

export function resolveDispatchPolicy(
  entry: RunEntry,
  overrides: Partial<DispatchPolicy> = {},
): DispatchPolicy {
  const defaults: DispatchPolicy =
    entry === "heal"
      ? {
          executionMode: DEFAULT_EXECUTION_MODE,
          codegen: "regenerate",
          verifyOnReuse: true,
          execute: true,
          dependencies: "warn",
          freshness: "strict",
        }
      : entry === "schedule" || entry === "test_list" || entry === "rerun"
        ? {
            executionMode: DEFAULT_EXECUTION_MODE,
            codegen: "reuse_only",
            verifyOnReuse: false,
            execute: true,
            dependencies: "warn",
            freshness: "lenient",
          }
        : {
            executionMode: DEFAULT_EXECUTION_MODE,
            codegen: "ensure",
            verifyOnReuse: true,
            execute: true,
            dependencies: "warn",
            freshness: "strict",
          };
  return { ...defaults, ...overrides };
}

export interface DispatchRequest {
  workspaceId?: string;
  projectId: string;
  entry: RunEntry;
  caseKeys?: string[];
  planVersionId?: string | null;
  environmentId?: string | null;
  environmentName?: string | null;
  policy?: Partial<DispatchPolicy>;
  scheduleId?: string | null;
  scheduleRunId?: string | null;
  testListId?: string | null;
  healRunId?: string | null;
  idempotencyPrefix?: string;
  experimentTag?: string | null;
  experimentId?: string | null;
  fixtureId?: string;
  fixtureVersion?: number;
}

export interface SnapshotCase {
  caseKey: string;
  testCaseId: string;
  categorySlug: string | null;
  title: string;
  description: string | null;
  role: string | null;
  runSettings: Record<string, unknown> | null;
  steps: Array<{ type: string; description: string }>;
  generatedCode: string | null;
  semanticHash: string | null;
}

function withCaseRole<T extends Record<string, unknown>>(
  payload: T,
  role: string | null,
): T & { caseRole: string | null } {
  return { ...payload, caseRole: role };
}

export interface DispatchGroup {
  chainId: string;
  groupKey: string;
  classMeta: ExecutionClassMetadata;
  caseKeys: string[];
  jobKind: "codegen" | "chain" | "run" | "none";
}

export interface PreparedDispatch {
  ok: true;
  workspaceId: string;
  projectId: string;
  executionId: string;
  entry: RunEntry;
  planVersionId: string;
  environment: { id: string; name: string; baseUrl: string };
  cases: Array<{
    caseKey: string;
    resultId: string;
    testCaseId: string;
    status: string;
  }>;
  groups: DispatchGroup[];
  codegenJobs: CodegenRunJob[];
  chainJobs: ExecutionChainJob[];
  runJobs: ExecutionRunJob[];
  warnings: string[];
  missingDependencies: string[];
  missingDependencyEdges: Array<{
    from: string;
    to: string;
    authPrerequisite: boolean;
  }>;
  skippedCases: string[];
  missingCases: string[];
  relationHash: string;
  experimentId: string | null;
  policy: DispatchPolicy;
  idempotencyKey: string;
  sourcePath: string;
}

export type PreparedDispatchError =
  | "no_matching_cases"
  | "environment_required"
  | "environment_not_found"
  | "plan_version_not_found";

export type PrepareResult =
  | PreparedDispatch
  | { ok: false; error: PreparedDispatchError };

export interface DispatchedExecution {
  projectId: string;
  executionId: string;
  cases: number;
  environmentId?: string | null;
  environmentName?: string | null;
}

/**
 * Prepare an execution against an explicit plan version (or the active applied
 * version). All state writes use `exec`, so plan/apply can call this inside its
 * own transaction and enqueue the returned jobs after commit.
 */
export async function prepareDispatch(
  request: DispatchRequest,
  exec: DbLike = db,
): Promise<PrepareResult> {
  const policy = resolveDispatchPolicy(request.entry, request.policy);

  const versionRows = await exec
    .select({ version: planVersions, plan: plans })
    .from(planVersions)
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .where(
      request.planVersionId
        ? and(
            eq(planVersions.id, request.planVersionId),
            eq(plans.projectId, request.projectId),
          )
        : and(
            eq(plans.projectId, request.projectId),
            eq(planVersions.version, plans.activeVersion),
            eq(planVersions.status, "applied"),
          ),
    )
    .limit(1);
  const planRow = versionRows[0];
  if (!planRow) {
    return {
      ok: false,
      error: request.planVersionId ? "plan_version_not_found" : "no_matching_cases",
    };
  }
  const version = planRow.version;

  const caseRows = await exec
    .select()
    .from(testCases)
    .where(eq(testCases.planVersionId, version.id))
    .orderBy(testCases.categorySlug, testCases.caseKey);
  const caseIds = caseRows.map((row) => row.id);
  const stepRows = caseIds.length
    ? await exec
        .select({
          testCaseId: testCaseSteps.testCaseId,
          type: testCaseSteps.type,
          description: testCaseSteps.description,
        })
        .from(testCaseSteps)
        .where(inArray(testCaseSteps.testCaseId, caseIds))
        .orderBy(testCaseSteps.stepIndex)
    : [];
  const stepsByCase = groupStepsByCase(stepRows);
  const snapshots: SnapshotCase[] = caseRows.map((row) => ({
    caseKey: row.caseKey,
    testCaseId: row.id,
    categorySlug: row.categorySlug,
    title: row.title,
    description: row.description,
    role: row.role ?? null,
    runSettings: (row.runSettings ?? null) as Record<string, unknown> | null,
    steps: stepsByCase.get(row.id) ?? [],
    generatedCode: row.generatedCode ?? null,
    semanticHash: row.semanticHash ?? null,
  }));
  const snapshotByKey = new Map(snapshots.map((item) => [item.caseKey, item]));
  const snapshotOrder = new Map(snapshots.map((item, index) => [item.caseKey, index]));

  const requestedKeys = request.caseKeys;
  let selected: SnapshotCase[] = [];
  const missingCases: string[] = [];
  if (requestedKeys) {
    const seen = new Set<string>();
    for (const key of requestedKeys) {
      if (seen.has(key)) continue;
      seen.add(key);
      const found = snapshotByKey.get(key);
      if (found) selected.push(found);
      else missingCases.push(key);
    }
  } else {
    selected = [...snapshots];
  }

  const warnings: string[] = [];
  if (missingCases.length) {
    warnings.push(`missing_cases:${missingCases.join(",")}`);
  }
  if (!selected.length && !(request.entry === "rerun" && missingCases.length)) {
    return { ok: false, error: "no_matching_cases" };
  }

  const selectedSet = new Set(selected.map((item) => item.caseKey));
  if (policy.dependencies === "closure") {
    let changed = true;
    while (changed) {
      changed = false;
      for (const item of [...selected]) {
        const meta = caseRelationMeta(
          item,
          snapshotOrder.get(item.caseKey) ?? 0,
        );
        for (const dep of meta.dependsOn) {
          if (selectedSet.has(dep) || !snapshotByKey.has(dep)) continue;
          selectedSet.add(dep);
          selected.push(snapshotByKey.get(dep)!);
          changed = true;
        }
      }
    }
    selected.sort(
      (a, b) =>
        (snapshotOrder.get(a.caseKey) ?? 0) -
        (snapshotOrder.get(b.caseKey) ?? 0),
    );
  }

  // Missing dependency edges are recorded for subset selections (001 D9).
  const allSnapshotForDeps = snapshots;
  const selectedKeys = selected.map((item) => item.caseKey);
  const edges = missingDependencyEdges(allSnapshotForDeps, selectedKeys);
  const missingDependencies = [
    ...new Set(edges.map((edge) => edge.from)),
  ].sort();
  if (missingDependencies.length) {
    warnings.push(`missing_dependencies:${missingDependencies.join(",")}`);
  }

  const environmentRows = await exec
    .select()
    .from(environments)
    .where(eq(environments.projectId, request.projectId));
  let environment: (typeof environmentRows)[number] | undefined;
  if (request.environmentId) {
    environment = environmentRows.find((row) => row.id === request.environmentId);
    if (!environment) return { ok: false, error: "environment_not_found" };
  } else if (request.environmentName) {
    environment = environmentRows.find((row) => row.name === request.environmentName);
    if (!environment) return { ok: false, error: "environment_not_found" };
  } else if (environmentRows.length === 1) {
    environment = environmentRows[0];
  }
  if (!environment) return { ok: false, error: "environment_required" };

  const { chains, classes } = selected.length
    ? classifyExecutionClasses(selected)
    : { chains: [], classes: [] };
  const relationHash = buildRelationHash(classes);

  // Determine which cases are skipped/missing before inserting result rows so
  // completedCount is consistent from the first read.
  const skippedKeys = new Set<string>();
  if (policy.executionMode === "script" && policy.codegen === "reuse_only") {
    for (const item of selected) {
      if (!item.generatedCode) {
        skippedKeys.add(item.caseKey);
        warnings.push(`script_missing:${item.caseKey}`);
        continue;
      }
      if (item.semanticHash !== null) {
        const current = caseSemanticHash({
          title: item.title,
          description: item.description ?? "",
          steps: item.steps,
        });
        if (item.semanticHash !== current) {
          skippedKeys.add(item.caseKey);
          warnings.push(`script_stale:${item.caseKey}`);
        }
      } else if (policy.freshness === "strict") {
        skippedKeys.add(item.caseKey);
        warnings.push(`script_stale:${item.caseKey}`);
      }
    }
  }

  const idempotencyPrefix =
    request.idempotencyPrefix ??
    (request.entry === "single"
      ? `case:${selected[0]?.caseKey ?? missingCases[0] ?? "unknown"}`
      : request.entry === "plan_apply"
        ? `plan:${version.id}`
        : request.entry === "schedule"
          ? `schedule:${request.scheduleId ?? "schedule"}`
          : request.entry === "test_list"
            ? `list:${request.testListId ?? "list"}:${randomUUID()}`
            : request.entry === "rerun"
              ? `rerun:${request.idempotencyPrefix ?? randomUUID()}`
              : request.entry === "heal"
                ? `heal:${request.healRunId ?? randomUUID()}`
                : `selected:${randomUUID()}`);
  const idempotencyKey = `${idempotencyPrefix}:${randomUUID()}`;

  const resultRows: Array<{
    caseKey: string;
    status: "pending" | "skipped" | "failed";
    failureClass: string | null;
    failureSignature: string | null;
    failureError: string | null;
  }> = [];
  const insertCases = [...selected];
  const missingSynthetic = request.entry === "rerun" ? missingCases : [];
  for (const key of missingSynthetic) {
    insertCases.push({
      caseKey: key,
      testCaseId: "",
      categorySlug: null,
      title: key,
      description: null,
      role: null,
      runSettings: null,
      steps: [],
      generatedCode: null,
      semanticHash: null,
    });
  }
  for (const item of insertCases) {
    const isMissing = item.testCaseId === "";
    const isSkipped = skippedKeys.has(item.caseKey);
    resultRows.push({
      caseKey: item.caseKey,
      status: isMissing ? "failed" : isSkipped ? "skipped" : "pending",
      failureClass: isMissing ? "agent_error" : null,
      failureSignature: isMissing
        ? `plan_version_missing_case:${item.caseKey}`
        : null,
      failureError: isMissing
        ? `case ${item.caseKey} not found in plan version ${version.id}`
        : null,
    });
  }

  const initialCompleted = resultRows.filter(
    (row) => row.status !== "pending",
  ).length;
  const initialFailed = resultRows.some((row) => row.status === "failed");

  const [execution] = await exec
    .insert(executions)
    .values({
      projectId: request.projectId,
      environmentId: environment.id,
      status:
        initialCompleted >= resultRows.length && resultRows.length > 0
          ? initialFailed
            ? "failed"
            : "completed"
          : "dispatching",
      expectedCount: resultRows.length,
      completedCount: initialCompleted,
      idempotencyKey,
      runSource: request.entry,
      sourcePath: request.entry,
      planVersionId: version.id,
      relationHash,
      experimentId: request.experimentId ?? null,
      scheduleId: request.scheduleId ?? null,
      scheduleRunId: request.scheduleRunId ?? null,
      testListId: request.testListId ?? null,
      startedAt: new Date(),
      finishedAt:
        initialCompleted >= resultRows.length && resultRows.length > 0
          ? new Date()
          : null,
    })
    .returning();
  if (!execution) return { ok: false, error: "no_matching_cases" };

  const insertedResults = resultRows.length
    ? await exec
        .insert(executionCaseResults)
        .values(
          resultRows.map((row) => ({
            executionId: execution.id,
            caseKey: row.caseKey,
            status: row.status,
            failureClass: row.failureClass,
            failureSignature: row.failureSignature,
            failureError: row.failureError,
          })),
        )
        .returning({
          id: executionCaseResults.id,
          caseKey: executionCaseResults.caseKey,
        })
    : [];
  const resultByKey = new Map(
    insertedResults.map((row) => [row.caseKey, row.id]),
  );

  const byKey = new Map(selected.map((item) => [item.caseKey, item]));
  const groups: DispatchGroup[] = [];
  const codegenJobs: CodegenRunJob[] = [];
  const chainJobs: ExecutionChainJob[] = [];
  const runJobs: ExecutionRunJob[] = [];

  chains.forEach((chain, index) => {
    const meta = classes[index] ?? {
      groupKey: chain.groupKey,
      accessMode: "read" as const,
      resources: [],
      dependsOn: [],
      caseKeys: chain.cases.map((item) => item.caseKey),
      order: index,
    };
    const classMeta = {
      accessMode: meta.accessMode,
      resources: meta.resources,
      dependsOn: meta.dependsOn,
    };
    const chainId = `${execution.id}:chain:${index}`;
    const chainCases = chain.cases
      .map((item) => byKey.get(item.caseKey))
      .filter((item): item is SnapshotCase => Boolean(item));
    const caseKeys = chainCases.map((item) => item.caseKey);

    if (policy.executionMode === "agent") {
      const executable = chainCases.filter(
        (item) => !skippedKeys.has(item.caseKey),
      );
      groups.push({
        chainId,
        groupKey: chain.groupKey,
        classMeta: meta,
        caseKeys,
        jobKind: executable.length ? "chain" : "none",
      });
      if (!executable.length) return;
      if (policy.execute) {
        chainJobs.push({
          executionId: execution.id,
          projectId: request.projectId,
          baseUrl: environment.baseUrl,
          executionMode: "agent",
          chainId,
          entry: request.entry,
          planVersionId: version.id,
          experimentId: request.experimentId ?? null,
          classMeta,
          cases: executable.map((item) =>
            withCaseRole(
              {
                caseResultId: resultByKey.get(item.caseKey) ?? "",
                caseKey: item.caseKey,
                caseTitle: item.title,
                caseGoal: item.description ?? "",
                steps: item.steps,
                code: null,
                runSettings: item.runSettings,
              },
              item.role ?? null,
            ),
          ),
        });
      }
      return;
    }

    if (policy.codegen === "reuse_only") {
      const executable = chainCases.filter(
        (item) => !skippedKeys.has(item.caseKey),
      );
      groups.push({
        chainId,
        groupKey: chain.groupKey,
        classMeta: meta,
        caseKeys,
        jobKind: executable.length ? "chain" : "none",
      });
      if (!executable.length) return;
      if (policy.execute) {
        chainJobs.push({
          executionId: execution.id,
          projectId: request.projectId,
          baseUrl: environment.baseUrl,
          chainId,
          entry: request.entry,
          planVersionId: version.id,
          experimentId: request.experimentId ?? null,
          classMeta,
          cases: executable.map((item) =>
            withCaseRole(
              {
                caseResultId: resultByKey.get(item.caseKey) ?? "",
                caseKey: item.caseKey,
                caseTitle: item.title,
                caseGoal: item.description ?? "",
                steps: item.steps,
                code: item.generatedCode,
                runSettings: item.runSettings,
              },
              item.role ?? null,
            ),
          ),
        });
      }
      return;
    }

    // ensure / regenerate: one codegen job per class. The codegen job auto-
    // chains execution after scripts pass verification when execute=true.
    groups.push({
      chainId,
      groupKey: chain.groupKey,
      classMeta: meta,
      caseKeys,
      jobKind: "codegen",
    });
    codegenJobs.push({
      workspaceId: request.workspaceId ?? "",
      projectId: request.projectId,
      executionId: execution.id,
      groupKey: chain.groupKey,
      chainId,
      baseUrl: environment.baseUrl,
      environmentId: environment.id,
      force: policy.codegen === "regenerate",
      entry: request.entry,
      planVersionId: version.id,
      experimentId: request.experimentId ?? null,
      execute: policy.execute,
      classMeta,
      cases: chainCases.map((item) =>
        withCaseRole(
          {
            caseKey: item.caseKey,
            resultId: resultByKey.get(item.caseKey) ?? "",
            testCaseId: item.testCaseId,
            steps: item.steps,
            runSettings: item.runSettings,
          },
          item.role ?? null,
        ),
      ),
    });
  });

  const stats = {
    classes: classes.map((item) => ({
      groupKey: item.groupKey,
      accessMode: item.accessMode,
      resources: item.resources,
      dependsOn: item.dependsOn,
      caseKeys: item.caseKeys,
      order: item.order,
    })),
    dispatch: {
      entry: request.entry,
      policy,
      executionMode: policy.executionMode,
      planVersionId: version.id,
      relationHash,
      environmentId: environment.id,
      environmentName: environment.name,
      missingDependencies,
      missingDependencyEdges: edges,
      skippedCases: [...skippedKeys],
      missingCases,
      experimentId: request.experimentId ?? null,
      experimentTag: request.experimentTag ?? defaultExperimentTag(),
    },
    ...(missingDependencies.length
      ? { missingDependencies, missingDependencyEdges: edges }
      : {}),
    ...(skippedKeys.size ? { skippedCases: [...skippedKeys] } : {}),
    eval: {
      entry: request.entry,
      planVersionId: version.id,
      relationHash,
      sourcePath: request.entry,
      experimentId: request.experimentId ?? null,
      experimentTag: request.experimentTag ?? defaultExperimentTag(),
    },
  };
  await exec
    .update(executions)
    .set({ stats, updatedAt: new Date() })
    .where(eq(executions.id, execution.id));

  return {
    ok: true,
    workspaceId: request.workspaceId ?? "",
    projectId: request.projectId,
    executionId: execution.id,
    entry: request.entry,
    planVersionId: version.id,
    environment: {
      id: environment.id,
      name: environment.name,
      baseUrl: environment.baseUrl,
    },
    cases: resultRows.map((row) => ({
      caseKey: row.caseKey,
      resultId: resultByKey.get(row.caseKey) ?? "",
      testCaseId:
        snapshotByKey.get(row.caseKey)?.testCaseId ?? "",
      status: row.status,
    })),
    groups,
    codegenJobs,
    chainJobs,
    runJobs,
    warnings: [...new Set(warnings)],
    missingDependencies,
    missingDependencyEdges: edges,
    skippedCases: [...skippedKeys],
    missingCases,
    relationHash,
    experimentId: request.experimentId ?? null,
    policy,
    idempotencyKey,
    sourcePath: request.entry,
  };
}

async function failEnqueuedCases(
  executionId: string,
  resultIds: string[],
  message: string,
): Promise<void> {
  if (!resultIds.length) return;
  await db.transaction(async (tx) => {
    const failed = await tx
      .update(executionCaseResults)
      .set({
        status: "failed",
        failureClass: "environment_issue",
        failureSignature: "enqueue_failed",
        failureError: message,
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(executionCaseResults.id, resultIds),
          eq(executionCaseResults.status, "pending"),
        ),
      )
      .returning({ id: executionCaseResults.id });
    if (!failed.length) return;
    const [updated] = await tx
      .update(executions)
      .set({
        completedCount: sql`${executions.completedCount} + ${failed.length}`,
        updatedAt: new Date(),
      })
      .where(eq(executions.id, executionId))
      .returning();
    if (!updated) return;
    if (updated.completedCount >= updated.expectedCount) {
      await tx
        .update(executions)
        .set({
          status: "failed",
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(executions.id, executionId));
    }
  });
}

/**
 * Enqueue all jobs produced by prepareDispatch. A queue/outbox failure is
 * surfaced as a warning and the affected case rows are marked failed, never
 * left pending (001 D11).
 */
export async function enqueuePreparedDispatch(
  prepared: PreparedDispatch,
): Promise<{ warning: string | null }> {
  const warnings: string[] = [];
  const enqueueErrors: string[] = [];
  for (const job of prepared.codegenJobs) {
    try {
      await sendCodegenRun(job);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      enqueueErrors.push(message);
      await failEnqueuedCases(
        prepared.executionId,
        job.cases.map((item) => item.resultId),
        `enqueue_failed: ${message}`,
      );
    }
  }
  for (const job of prepared.chainJobs) {
    try {
      await sendExecutionChain(job);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      enqueueErrors.push(message);
      await failEnqueuedCases(
        prepared.executionId,
        job.cases.map((item) => item.caseResultId),
        `enqueue_failed: ${message}`,
      );
    }
  }
  for (const job of prepared.runJobs) {
    try {
      await sendExecutionRun(job);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      enqueueErrors.push(message);
      await failEnqueuedCases(
        prepared.executionId,
        [job.caseResultId],
        `enqueue_failed: ${message}`,
      );
    }
  }
  if (enqueueErrors.length) {
    warnings.push(`enqueue_failed: ${enqueueErrors[0]}`);
  }
  await recordEvalEvent({
    experimentId: prepared.experimentId,
    executionId: prepared.executionId,
    type: "run.dispatched",
    payload: {
      entry: prepared.entry,
      planVersionId: prepared.planVersionId,
      relationHash: prepared.relationHash,
      sourcePath: prepared.sourcePath,
      policy: prepared.policy,
      classes: prepared.groups.map((group) => ({
        chainId: group.chainId,
        groupKey: group.groupKey,
        caseKeys: group.caseKeys,
        jobKind: group.jobKind,
        accessMode: group.classMeta.accessMode,
        resources: group.classMeta.resources,
        dependsOn: group.classMeta.dependsOn,
        order: group.classMeta.order,
      })),
      missingDependencies: prepared.missingDependencies,
      missingDependencyEdges: prepared.missingDependencyEdges,
      skippedCases: prepared.skippedCases,
      missingCases: prepared.missingCases,
      warnings: [...prepared.warnings, ...warnings],
    },
  });
  const allWarnings = [...prepared.warnings, ...warnings];
  return { warning: allWarnings.length ? allWarnings.join("; ") : null };
}

export interface DispatchExecutionResult {
  ok: true;
  execution: DispatchedExecution;
  warning: string | null;
  prepared: PreparedDispatch;
  groups: DispatchGroup[];
}

export async function dispatchExecution(
  request: DispatchRequest,
): Promise<
  | DispatchExecutionResult
  | { ok: false; error: PreparedDispatchError }
> {
  let workspaceId = request.workspaceId ?? "";
  if (!workspaceId) {
    const [project] = await db
      .select({ workspaceId: projects.workspaceId })
      .from(projects)
      .where(eq(projects.id, request.projectId))
      .limit(1);
    workspaceId = project?.workspaceId ?? "";
  }
  let experimentId = request.experimentId ?? null;
  if (!experimentId && workspaceId) {
    experimentId = await ensureExperiment({
      workspaceId,
      tag: request.experimentTag ?? defaultExperimentTag(),
      fixtureId: request.fixtureId,
      fixtureVersion: request.fixtureVersion,
    }).catch(() => null);
  }
  const prepared = await prepareDispatch({
    ...request,
    workspaceId,
    experimentId,
  });
  if (!prepared.ok) return prepared;
  const enqueued = await enqueuePreparedDispatch(prepared);
  return {
    ok: true,
    execution: {
      projectId: request.projectId,
      executionId: prepared.executionId,
      cases: prepared.cases.length,
      environmentId: prepared.environment.id,
      environmentName: prepared.environment.name,
    },
    warning: enqueued.warning,
    prepared,
    groups: prepared.groups,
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

/**
 * Backward-compatible wrapper used by schedule/test-list routes. It now goes
 * through the unified dispatcher with reuse_only policy.
 */
export async function dispatchCases(
  projectId: string,
  caseKeys: string[],
  idempotencyPrefix: string,
  options: {
    source?: string;
    entry?: "schedule" | "test_list";
    scheduleId?: string;
    scheduleRunId?: string;
    environmentName?: string;
    environmentId?: string | null;
    testListId?: string;
    experimentTag?: string | null;
  } = {},
): Promise<{ execution: DispatchedExecution | null; warning: string | null }> {
  if (!caseKeys.length) return { execution: null, warning: null };
  const entry =
    options.entry ?? (options.testListId ? "test_list" : "schedule");
  const result = await dispatchExecution({
    projectId,
    entry,
    caseKeys,
    environmentId: options.environmentId ?? null,
    environmentName: options.environmentName ?? null,
    scheduleId: options.scheduleId ?? null,
    scheduleRunId: options.scheduleRunId ?? null,
    testListId: options.testListId ?? null,
    idempotencyPrefix:
      entry === "test_list" ? idempotencyPrefix : idempotencyPrefix,
    experimentTag: options.experimentTag,
  });
  if (!result.ok) return { execution: null, warning: result.error };
  return { execution: result.execution, warning: result.warning };
}

