import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  agentSessions,
  artifacts,
  environments,
  executionCaseResults,
  executionTouches,
  executions,
  healRuns,
  pendingActions,
  planVersions,
  plans,
  resultSteps,
  memberships,
  projects,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { db } from "../db.js";
import { sendExecutionChain, sendHealRequest } from "../queue.js";
import { buildExecutionChains } from "../scheduling.js";
import { requireWorkspaceRole } from "../auth.js";
import { logAudit } from "../audit.js";
import { teamActor } from "../team/actor.js";
import { syncExecutionNow } from "../team/dispatcher.js";

// The run page polls every second. Only sync a terminal run once per process,
// with a retry throttle if the first attempt fails.
const syncedTeamExecutions = new Set<string>();
const syncingTeamExecutions = new Set<string>();
const lastTeamSyncAttempt = new Map<string, number>();
const TEAM_RUN_SYNC_RETRY_MS = 15_000;

function imageContentType(path: string): string {
  return /\.jpe?g$/i.test(path) ? "image/jpeg" : "image/png";
}

async function resolveHealSession(input: {
  projectId: string;
  workspaceId: string;
  userId: string;
  requestedSessionId: string | null;
  title: string;
}): Promise<{ sessionId: string } | { error: "session_not_found" }> {
  if (input.requestedSessionId) {
    const [session] = await db
      .select({ id: agentSessions.id, status: agentSessions.status })
      .from(agentSessions)
      .where(
        and(
          eq(agentSessions.id, input.requestedSessionId),
          eq(agentSessions.userId, input.userId),
          eq(agentSessions.projectId, input.projectId),
        ),
      )
      .limit(1);
    if (!session) return { error: "session_not_found" };
    // A session that is busy, waiting for a question/approval card, or holding
    // an unapproved heal proposal cannot take a new request. Start a fresh
    // session instead of hijacking it.
    const [pending] = await db
      .select({ id: pendingActions.id })
      .from(pendingActions)
      .where(
        and(
          eq(pendingActions.sessionId, session.id),
          eq(pendingActions.status, "proposed"),
        ),
      )
      .limit(1);
    const [awaiting] = await db
      .select({ id: healRuns.id })
      .from(healRuns)
      .where(
        and(
          eq(healRuns.sessionId, session.id),
          eq(healRuns.status, "awaiting_approval"),
        ),
      )
      .limit(1);
    if (session.status === "idle" && !pending && !awaiting) {
      return { sessionId: session.id };
    }
  }
  const [created] = await db
    .insert(agentSessions)
    .values({
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      userId: input.userId,
      title: input.title,
      status: "idle",
    })
    .returning({ id: agentSessions.id });
  if (!created) throw new Error("session_create_failed");
  return { sessionId: created.id };
}

async function findProjectForUser(projectId: string, userId: string) {
  const rows = await db
    .select({ project: projects })
    .from(projects)
    .innerJoin(memberships, eq(memberships.workspaceId, projects.workspaceId))
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.teamPresent, true),
        eq(memberships.userId, userId),
      ),
    )
    .limit(1);
  return rows[0]?.project;
}

async function findExecutionForUser(executionId: string, userId: string) {
  const rows = await db
    .select({ execution: executions, project: projects })
    .from(executions)
    .innerJoin(projects, eq(projects.id, executions.projectId))
    .innerJoin(memberships, eq(memberships.workspaceId, projects.workspaceId))
    .where(
      and(
        eq(executions.id, executionId),
        eq(projects.teamPresent, true),
        eq(memberships.userId, userId),
      ),
    )
    .limit(1);
  return rows[0];
}

export async function executionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/projects/:projectId/executions", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });

    const pagination = request.query as { limit?: string; offset?: string };
    const limit = Math.min(200, Math.max(1, Number(pagination.limit ?? 50) || 50));
    const offset = Math.max(0, Number(pagination.offset ?? 0) || 0);
    const rows = await db
      .select()
      .from(executions)
      .where(eq(executions.projectId, projectId))
      .orderBy(desc(executions.createdAt))
      .limit(limit)
      .offset(offset);

    const ids = rows.map((row) => row.id);
    const counts = ids.length
      ? await db
          .select({
            executionId: executionCaseResults.executionId,
            status: executionCaseResults.status,
            count: sql<number>`count(*)::int`,
          })
          .from(executionCaseResults)
          .where(inArray(executionCaseResults.executionId, ids))
          .groupBy(executionCaseResults.executionId, executionCaseResults.status)
      : [];
    const countsByExecution = new Map<string, Record<string, number>>();
    for (const item of counts) {
      const bucket = countsByExecution.get(item.executionId) ?? {};
      bucket[item.status] = Number(item.count);
      countsByExecution.set(item.executionId, bucket);
    }

    const environmentIds = [...new Set(rows.map((row) => row.environmentId).filter(Boolean))] as string[];
    const environmentRows = environmentIds.length
      ? await db
          .select({ id: environments.id, name: environments.name })
          .from(environments)
          .where(inArray(environments.id, environmentIds))
      : [];
    const environmentName = new Map(environmentRows.map((row) => [row.id, row.name]));

    return rows.map((row) => {
      const bucket = countsByExecution.get(row.id) ?? {};
      return {
        id: row.id,
        environmentName: row.environmentId ? environmentName.get(row.environmentId) || "default" : "default",
        status: row.status,
        expectedCount: row.expectedCount,
        completedCount: row.completedCount,
        passed: bucket.passed ?? 0,
        failed: bucket.failed ?? 0,
        total: Object.values(bucket).reduce((sum, value) => sum + value, 0),
        stats: row.stats,
        runSource: row.runSource,
        scheduleId: row.scheduleId,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  });

  app.get("/v1/executions/:executionId", async (request, reply) => {
    const auth = request.auth!;
    const { executionId } = request.params as { executionId: string };
    const found = await findExecutionForUser(executionId, auth.user.id);
    if (!found) return reply.code(404).send({ error: "not_found" });

    // The runner has no user JWT. Sync a terminal run on the user's next
    // authenticated read, but only once per process (the run page polls every
    // second) and with a retry throttle if the first attempt fails.
    const syncActor = teamActor(request);
    const terminal = ["completed", "failed", "cancelled"].includes(
      found.execution.status,
    );
    const now = Date.now();
    if (
      syncActor &&
      terminal &&
      !syncedTeamExecutions.has(found.execution.id) &&
      !syncingTeamExecutions.has(found.execution.id) &&
      now - (lastTeamSyncAttempt.get(found.execution.id) ?? 0) >=
        TEAM_RUN_SYNC_RETRY_MS
    ) {
      lastTeamSyncAttempt.set(found.execution.id, now);
      syncingTeamExecutions.add(found.execution.id);
      void syncExecutionNow(
        syncActor,
        found.project.id,
        found.project.workspaceId,
        found.execution.id,
      )
        .then((ok) => {
          if (ok) syncedTeamExecutions.add(found.execution.id);
        })
        .finally(() => syncingTeamExecutions.delete(found.execution.id));
    }

    const cases = await db
      .select()
      .from(executionCaseResults)
      .where(eq(executionCaseResults.executionId, executionId))
      .orderBy(asc(executionCaseResults.createdAt));
    const caseIds = cases.map((item) => item.id);
    const caseKeys = cases.map((item) => item.caseKey);
    const [steps, touches, files, planCaseRows, environmentRow] = await Promise.all([
      caseIds.length
        ? db
            .select()
            .from(resultSteps)
            .where(inArray(resultSteps.caseResultId, caseIds))
            .orderBy(asc(resultSteps.stepIndex))
        : Promise.resolve([]),
      caseIds.length
        ? db
            .select()
            .from(executionTouches)
            .where(inArray(executionTouches.caseResultId, caseIds))
            .orderBy(asc(executionTouches.seq))
        : Promise.resolve([]),
      caseIds.length
        ? db
            .select()
            .from(artifacts)
            .where(eq(artifacts.executionId, executionId))
        : Promise.resolve([]),
      caseKeys.length
        ? db
            .select({
              caseKey: testCases.caseKey,
              title: testCases.title,
              priority: testCases.priority,
              categorySlug: testCases.categorySlug,
            })
            .from(testCases)
            .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(
              and(
                eq(plans.projectId, found.project.id),
                eq(planVersions.status, "applied"),
                eq(planVersions.version, plans.activeVersion),
                inArray(testCases.caseKey, caseKeys),
              ),
            )
        : Promise.resolve([]),
      found.execution.environmentId
        ? db
            .select({ name: environments.name })
            .from(environments)
            .where(eq(environments.id, found.execution.environmentId))
            .limit(1)
        : Promise.resolve([]),
    ]);
    const caseMeta = new Map(planCaseRows.map((row) => [row.caseKey, row]));
    const heals = await db
      .select({
        id: healRuns.id,
        caseKey: healRuns.caseKey,
        status: healRuns.status,
        classification: healRuns.classification,
        reason: healRuns.reason,
        round: healRuns.round,
        sessionId: healRuns.sessionId,
        planVersionId: healRuns.planVersionId,
        verifyExecutionId: healRuns.verifyExecutionId,
        verifyCaseResultId: healRuns.verifyCaseResultId,
        error: healRuns.error,
        createdAt: healRuns.createdAt,
      })
      .from(healRuns)
      .where(eq(healRuns.executionId, executionId))
      .orderBy(desc(healRuns.createdAt));

    // Lazy finalize: the runner that executed a repair verification may be an
    // older replica. Reconcile the heal row from the terminal case result on
    // read so the run page never stays on "verifying" forever.
    const verifyIds = heals
      .map((item) => item.verifyCaseResultId)
      .filter((value): value is string => Boolean(value));
    if (verifyIds.length) {
      const verifyRows = await db
        .select({
          id: executionCaseResults.id,
          status: executionCaseResults.status,
          failureError: executionCaseResults.failureError,
          failureSignature: executionCaseResults.failureSignature,
        })
        .from(executionCaseResults)
        .where(inArray(executionCaseResults.id, verifyIds));
      const verifyByResult = new Map(verifyRows.map((row) => [row.id, row]));
      for (const heal of heals) {
        if (heal.status !== "verifying" || !heal.verifyCaseResultId) continue;
        const result = verifyByResult.get(heal.verifyCaseResultId);
        if (!result || !["passed", "failed", "skipped"].includes(result.status)) {
          continue;
        }
        const passed = result.status === "passed";
        heal.status = passed ? "completed" : heal.round >= 2 ? "escalated" : "failed";
        heal.error = passed
          ? null
          : result.failureError ?? result.failureSignature ?? "修复后的验证运行失败";
        if (passed) {
          heal.reason = `${heal.reason ?? ""}\n验证通过（运行 ${heal.verifyExecutionId ?? ""}）`.trim();
        }
        await db
          .update(healRuns)
          .set({
            status: heal.status,
            error: heal.error,
            reason: heal.reason,
            updatedAt: new Date(),
          })
          .where(eq(healRuns.id, heal.id))
          .catch(() => undefined);
      }
    }

    return {
      execution: {
        id: found.execution.id,
        projectId: found.execution.projectId,
        environmentName: environmentRow[0]?.name || "default",
        status: found.execution.status,
        expectedCount: found.execution.expectedCount,
        completedCount: found.execution.completedCount,
        stats: found.execution.stats,
        runSource: found.execution.runSource,
        scheduleId: found.execution.scheduleId,
        createdAt: found.execution.createdAt.toISOString(),
        updatedAt: found.execution.updatedAt.toISOString(),
      },
      project: { id: found.project.id, name: found.project.name },
      cases: cases.map((item) => ({
        id: item.id,
        caseKey: item.caseKey,
        title: caseMeta.get(item.caseKey)?.title ?? null,
        priority: caseMeta.get(item.caseKey)?.priority ?? null,
        categorySlug: caseMeta.get(item.caseKey)?.categorySlug ?? null,
        status: item.status,
        failureClass: item.failureClass,
        failureSignature: item.failureSignature,
        failureError: item.failureError,
        failureCause: item.failureCause,
        failureFixPrompt: item.failureFixPrompt,
        createdAt: item.createdAt.toISOString(),
        steps: steps
          .filter((step) => step.caseResultId === item.id)
          .map((step) => ({
            id: step.id,
            stepIndex: step.stepIndex,
            plannedType: step.plannedType,
            actualAction: step.actualAction,
            status: step.status,
            durationMs: step.durationMs,
            pageUrl: step.pageUrl,
            pageTitle: step.pageTitle,
            screenshotPath: step.screenshotPath,
            htmlPath: step.htmlPath,
          })),
        touches: touches
          .filter((touch) => touch.caseResultId === item.id)
          .map((touch) => ({
            id: touch.id,
            seq: touch.seq,
            pageUrl: touch.pageUrl,
            pageTitle: touch.pageTitle,
            action: touch.action,
            elementMeta: touch.elementMeta ?? null,
            screenshotPath: touch.screenshotPath,
            createdAt: touch.createdAt.toISOString(),
          })),
      })),
      artifacts: files.map((item) => ({
        id: item.id,
        kind: item.kind,
        path: item.path,
        mime: item.mime,
        resultId: item.resultId,
      })),
      heals: heals.map((item) => ({
        id: item.id,
        caseKey: item.caseKey,
        status: item.status,
        classification: item.classification,
        reason: item.reason,
        round: item.round,
        sessionId: item.sessionId,
        planVersionId: item.planVersionId,
        verifyExecutionId: item.verifyExecutionId,
        error: item.error,
        createdAt: item.createdAt.toISOString(),
      })),
    };
  });

  app.post("/v1/executions/:executionId/rerun", async (request, reply) => {
    const auth = request.auth!;
    const { executionId } = request.params as { executionId: string };
    const body = (request.body ?? {}) as { failedOnly?: boolean };
    const found = await findExecutionForUser(executionId, auth.user.id);
    if (!found) return reply.code(404).send({ error: "not_found" });

    const previous = await db
      .select()
      .from(executionCaseResults)
      .where(eq(executionCaseResults.executionId, executionId))
      .orderBy(asc(executionCaseResults.createdAt));
    const selected = body.failedOnly
      ? previous.filter((item) => item.status === "failed")
      : previous;
    if (!selected.length) return reply.code(400).send({ error: "nothing_to_rerun" });

    const [environment] = found.execution.environmentId
      ? await db
          .select()
          .from(environments)
          .where(eq(environments.id, found.execution.environmentId))
          .limit(1)
      : await db
          .select()
          .from(environments)
          .where(eq(environments.projectId, found.project.id))
          .limit(1);

    const caseKeys = selected.map((item) => item.caseKey);
    const planCases = await db
      .select({
        id: testCases.id,
        caseKey: testCases.caseKey,
        title: testCases.title,
        categorySlug: testCases.categorySlug,
        runSettings: testCases.runSettings,
        generatedCode: testCases.generatedCode,
      })
      .from(testCases)
      .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
      .innerJoin(plans, eq(plans.id, planVersions.planId))
      .where(
        and(
          eq(plans.projectId, found.project.id),
          eq(planVersions.status, "applied"),
          eq(planVersions.version, plans.activeVersion),
          inArray(testCases.caseKey, caseKeys),
        ),
      );
    const caseIdByKey = new Map(planCases.map((row) => [row.caseKey, row.id]));
    const settingsByKey = new Map(
      planCases.map((row) => [row.caseKey, row.runSettings ?? null]),
    );
    const codeByKey = new Map(
      planCases.map((row) => [row.caseKey, row.generatedCode ?? null]),
    );

    const [execution] = await db
      .insert(executions)
      .values({
        projectId: found.project.id,
        environmentId: environment?.id ?? null,
        status: "dispatching",
        expectedCount: selected.length,
        idempotencyKey: `rerun:${executionId}:${randomUUID()}`,
      })
      .returning();
    if (!execution) return reply.code(500).send({ error: "failed_to_create_execution" });

    const created: Array<{ caseKey: string; resultId: string }> = [];
    for (const item of selected) {
      const [caseResult] = await db
        .insert(executionCaseResults)
        .values({
          executionId: execution.id,
          caseKey: item.caseKey,
          status: "pending",
        })
        .returning();
      if (caseResult) created.push({ caseKey: item.caseKey, resultId: caseResult.id });
    }

    const caseByKey = new Map(planCases.map((row) => [row.caseKey, row]));
    const stepsByKey = new Map<string, Array<{ type: string; description: string }>>();
    for (const item of created) {
      const testCaseId = caseIdByKey.get(item.caseKey);
      const steps = testCaseId
        ? await db
            .select()
            .from(testCaseSteps)
            .where(eq(testCaseSteps.testCaseId, testCaseId))
            .orderBy(testCaseSteps.stepIndex)
        : [];
      stepsByKey.set(
        item.caseKey,
        steps.map((step) => ({ type: step.type, description: step.description })),
      );
    }
    const chains = buildExecutionChains(
      created.map((item) => {
        const testCase = caseByKey.get(item.caseKey);
        return {
          caseKey: item.caseKey,
          resultId: item.resultId,
          testCaseId: testCase?.id ?? "",
          categorySlug: testCase?.categorySlug ?? null,
          title: testCase?.title ?? item.caseKey,
          runSettings: testCase?.runSettings ?? null,
          steps: stepsByKey.get(item.caseKey) ?? [],
        };
      }),
    );
    let warning: string | null = null;
    for (const chain of chains) {
      try {
        await sendExecutionChain({
          executionId: execution.id,
          projectId: found.project.id,
          baseUrl: environment?.baseUrl ?? "",
          cases: chain.cases.map((item) => ({
            caseResultId: item.resultId,
            caseKey: item.caseKey,
            steps: item.steps,
            code: codeByKey.get(item.caseKey) ?? null,
          })),
        });
      } catch (error) {
        warning = error instanceof Error ? error.message : String(error);
        request.log.error({ err: error, groupKey: chain.groupKey }, "failed to enqueue rerun chain");
      }
    }

    const actor = teamActor(request);
    if (actor) {
      await syncExecutionNow(
        actor,
        found.project.id,
        found.project.workspaceId,
        execution.id,
      );
    }

    return reply.code(202).send({
      executionId: execution.id,
      cases: created,
      warning,
    });
  });

  app.get(
    "/v1/executions/:executionId/touches/:touchId/asset",
    async (request, reply) => {
      const auth = request.auth!;
      const { executionId, touchId } = request.params as {
        executionId: string;
        touchId: string;
      };
      const found = await findExecutionForUser(executionId, auth.user.id);
      if (!found) return reply.code(404).send({ error: "not_found" });
      const [touch] = await db
        .select({ screenshotPath: executionTouches.screenshotPath })
        .from(executionTouches)
        .innerJoin(
          executionCaseResults,
          eq(executionCaseResults.id, executionTouches.caseResultId),
        )
        .where(
          and(
            eq(executionTouches.id, touchId),
            eq(executionCaseResults.executionId, executionId),
          ),
        )
        .limit(1);
      if (!touch?.screenshotPath) return reply.code(404).send({ error: "not_found" });
      const root = fileURLToPath(new URL("../../../runner/midscene_run", import.meta.url));
      const filePath = resolve(touch.screenshotPath);
      if (!filePath.startsWith(resolve(root))) {
        return reply.code(403).send({ error: "forbidden" });
      }
      const info = await stat(filePath).catch(() => null);
      if (!info?.isFile()) return reply.code(404).send({ error: "not_found" });
      reply.header("Cache-Control", "private, max-age=30");
      reply.type(imageContentType(filePath));
      return reply.send(createReadStream(filePath));
    },
  );

  app.get("/v1/executions/:executionId/steps/:stepId/asset", async (request, reply) => {
    const auth = request.auth!;
    const { executionId, stepId } = request.params as {
      executionId: string;
      stepId: string;
    };
    const query = request.query as { kind?: string };
    const found = await findExecutionForUser(executionId, auth.user.id);
    if (!found) return reply.code(404).send({ error: "not_found" });
    const [step] = await db
      .select({
        screenshotPath: resultSteps.screenshotPath,
        htmlPath: resultSteps.htmlPath,
      })
      .from(resultSteps)
      .innerJoin(
        executionCaseResults,
        eq(executionCaseResults.id, resultSteps.caseResultId),
      )
      .where(
        and(
          eq(resultSteps.id, stepId),
          eq(executionCaseResults.executionId, executionId),
        ),
      )
      .limit(1);
    if (!step) return reply.code(404).send({ error: "not_found" });
    const path = query.kind === "html" ? step.htmlPath : step.screenshotPath;
    if (!path) return reply.code(404).send({ error: "not_found" });
    const root = fileURLToPath(new URL("../../../runner/midscene_run", import.meta.url));
    const filePath = resolve(path);
    if (!filePath.startsWith(resolve(root))) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) return reply.code(404).send({ error: "not_found" });
    reply.header("Cache-Control", "private, max-age=60");
    reply.type(
      query.kind === "html"
        ? "text/html; charset=utf-8"
        : imageContentType(filePath),
    );
    return reply.send(createReadStream(filePath));
  });

  app.post(
    "/v1/executions/:executionId/cases/:caseKey/heal",
    async (request, reply) => {
      const auth = request.auth!;
      const { executionId, caseKey } = request.params as {
        executionId: string;
        caseKey: string;
      };
      const found = await findExecutionForUser(executionId, auth.user.id);
      if (!found) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, found.project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const [caseResult] = await db
        .select({ id: executionCaseResults.id, status: executionCaseResults.status })
        .from(executionCaseResults)
        .where(
          and(
            eq(executionCaseResults.executionId, executionId),
            eq(executionCaseResults.caseKey, caseKey),
          ),
        )
        .limit(1);
      if (!caseResult) return reply.code(404).send({ error: "case_not_found" });
      if (caseResult.status !== "failed") {
        return reply.code(409).send({ error: "case_not_failed" });
      }

      const body = (request.body ?? {}) as { sessionId?: string };
      const resolvedSession = await resolveHealSession({
        projectId: found.project.id,
        workspaceId: found.project.workspaceId,
        userId: auth.user.id,
        requestedSessionId: body.sessionId?.trim() || null,
        title: `修复 · ${caseKey}`,
      });
      if ("error" in resolvedSession) {
        return reply.code(404).send({ error: resolvedSession.error });
      }
      const sessionId = resolvedSession.sessionId;

      const [healRun] = await db
        .insert(healRuns)
        .values({
          projectId: found.project.id,
          executionId,
          caseResultId: caseResult.id,
          caseKey,
          sessionId,
          entry: "button",
          status: "queued",
          createdBy: auth.user.id,
        })
        .onConflictDoNothing()
        .returning();

      if (!healRun) {
        const [active] = await db
          .select({
            id: healRuns.id,
            sessionId: healRuns.sessionId,
            status: healRuns.status,
          })
          .from(healRuns)
          .where(
            and(
              eq(healRuns.caseResultId, caseResult.id),
              inArray(healRuns.status, ["queued", "running"]),
            ),
          )
          .limit(1);
        return reply.code(202).send({
          healRunId: active?.id ?? null,
          sessionId: active?.sessionId ?? sessionId,
          status: "in_progress",
          caseKey,
        });
      }

      await sendHealRequest({
        healRunId: healRun.id,
        sessionId: sessionId!,
        projectId: found.project.id,
        executionId,
        caseKey,
        entry: "button",
        createdBy: auth.user.id,
      });
      void logAudit({
        workspaceId: found.project.workspaceId,
        actorId: auth.user.id,
        action: "run.case_heal_requested",
        resource: `execution:${executionId}:${caseKey}`,
        metadata: { healRunId: healRun.id, sessionId },
      });
      return reply.code(202).send({
        healRunId: healRun.id,
        sessionId,
        status: "queued",
        caseKey,
      });
    },
  );

  // Run-level triage entry used by the run page "让 Agent 看看" button.
  app.post(
    "/v1/executions/:executionId/heal",
    async (request, reply) => {
      const auth = request.auth!;
      const { executionId } = request.params as { executionId: string };
      const found = await findExecutionForUser(executionId, auth.user.id);
      if (!found) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, found.project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const failed = await db
        .select({
          id: executionCaseResults.id,
          caseKey: executionCaseResults.caseKey,
        })
        .from(executionCaseResults)
        .where(
          and(
            eq(executionCaseResults.executionId, executionId),
            eq(executionCaseResults.status, "failed"),
          ),
        );
      if (!failed.length) {
        return reply.code(409).send({ error: "no_failed_cases" });
      }
      const failedIds = failed.map((item) => item.id);
      const active = await db
        .select({
          id: healRuns.id,
          caseResultId: healRuns.caseResultId,
          sessionId: healRuns.sessionId,
        })
        .from(healRuns)
        .where(
          and(
            inArray(healRuns.caseResultId, failedIds),
            inArray(healRuns.status, [
              "queued",
              "running",
              "verifying",
              "awaiting_approval",
            ]),
          ),
        );
      const activeByCase = new Map(active.map((row) => [row.caseResultId, row]));
      const pendingCases = failed.filter((item) => !activeByCase.has(item.id));
      if (!pendingCases.length) {
        return reply.code(202).send({
          status: "in_progress",
          sessionId: active[0]?.sessionId ?? null,
          caseKeys: [],
        });
      }

      const body = (request.body ?? {}) as { sessionId?: string };
      const resolvedSession = await resolveHealSession({
        projectId: found.project.id,
        workspaceId: found.project.workspaceId,
        userId: auth.user.id,
        requestedSessionId: body.sessionId?.trim() || null,
        title:
          pendingCases.length === 1
            ? `修复 · ${pendingCases[0]!.caseKey}`
            : `修复 · ${pendingCases.length} 条失败用例`,
      });
      if ("error" in resolvedSession) {
        return reply.code(404).send({ error: resolvedSession.error });
      }
      const sessionId = resolvedSession.sessionId;

      const caseKeys: string[] = [];
      const createdHealRuns: Array<{ id: string; caseKey: string }> = [];
      for (const item of pendingCases) {
        const [healRun] = await db
          .insert(healRuns)
          .values({
            projectId: found.project.id,
            executionId,
            caseResultId: item.id,
            caseKey: item.caseKey,
            sessionId,
            entry: "button",
            status: "queued",
            createdBy: auth.user.id,
          })
          .onConflictDoNothing()
          .returning();
        if (!healRun) continue;
        caseKeys.push(item.caseKey);
        createdHealRuns.push({ id: healRun.id, caseKey: item.caseKey });
      }
      if (createdHealRuns.length) {
        // One run-level click is one batch: one chat message and (when the
        // healer is needed) one agent turn covering all failed cases.
        await sendHealRequest({
          healRunId: createdHealRuns[0]!.id,
          healRunIds: createdHealRuns.map((row) => row.id),
          sessionId,
          projectId: found.project.id,
          executionId,
          caseKey: createdHealRuns[0]!.caseKey,
          entry: "button",
          createdBy: auth.user.id,
        });
      }
      void logAudit({
        workspaceId: found.project.workspaceId,
        actorId: auth.user.id,
        action: "run.heal_requested",
        resource: `execution:${executionId}`,
        metadata: { sessionId, caseKeys },
      });
      return reply.code(202).send({
        status: "queued",
        sessionId,
        caseKeys,
      });
    },
  );

  app.get("/v1/executions/:executionId/live", async (request, reply) => {
    const auth = request.auth!;
    const { executionId } = request.params as { executionId: string };
    const found = await findExecutionForUser(executionId, auth.user.id);
    if (!found) return reply.code(404).send({ error: "not_found" });

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    let closed = false;
    let signature = "";
    let timer: NodeJS.Timeout | null = null;
    let heartbeat: NodeJS.Timeout | null = null;
    const send = (event: string, data: Record<string, unknown>) => {
      if (closed) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const close = () => {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      if (heartbeat) clearInterval(heartbeat);
      reply.raw.end();
    };
    const iso = (value: unknown): string | null => {
      if (!value) return null;
      if (value instanceof Date) return value.toISOString();
      return String(value);
    };
    timer = setInterval(async () => {
      try {
        const result = await db.execute<{
          status: string;
          expected_count: number;
          completed_count: number;
          cases_at: Date | string | null;
          touch_at: Date | string | null;
        }>(sql`
          select
            e.status,
            e.expected_count,
            e.completed_count,
            (select max(r.updated_at) from execution_case_results r where r.execution_id = e.id) as cases_at,
            (select max(t.created_at) from execution_touches t
              join execution_case_results r on r.id = t.case_result_id
              where r.execution_id = e.id) as touch_at
          from executions e
          where e.id = ${executionId}
          limit 1
        `);
        const execution = (result as unknown as {
          rows?: Array<{
            status: string;
            expected_count: number;
            completed_count: number;
            cases_at: Date | string | null;
            touch_at: Date | string | null;
          }>;
        }).rows?.[0];
        if (!execution) {
          send("error", { error: "not_found" });
          close();
          return;
        }
        const next = [
          execution.status,
          execution.completed_count,
          iso(execution.cases_at) ?? "",
          iso(execution.touch_at) ?? "",
        ].join("|");
        if (next !== signature) {
          signature = next;
          send("snapshot", {
            status: execution.status,
            expectedCount: execution.expected_count,
            completedCount: execution.completed_count,
            casesAt: iso(execution.cases_at),
            touchAt: iso(execution.touch_at),
          });
        }
        if (
          execution.status === "completed" ||
          execution.status === "failed" ||
          execution.status === "cancelled"
        ) {
          close();
        }
      } catch (error) {
        console.error("[api] execution live query failed", error);
        send("error", { error: "temporarily_unavailable" });
      }
    }, 800);
    heartbeat = setInterval(() => send("ping", { at: Date.now() }), 15_000);
    request.raw.on("close", close);
    request.raw.on("error", close);
    send("hello", { executionId });
  });

  app.get("/v1/executions/:executionId/artifacts/:artifactId", async (request, reply) => {
    const auth = request.auth!;
    const { executionId, artifactId } = request.params as {
      executionId: string;
      artifactId: string;
    };
    const found = await findExecutionForUser(executionId, auth.user.id);
    if (!found) return reply.code(404).send({ error: "not_found" });

    const [artifact] = await db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.id, artifactId), eq(artifacts.executionId, executionId)))
      .limit(1);
    if (!artifact) return reply.code(404).send({ error: "not_found" });

    const root = fileURLToPath(new URL("../../../runner/midscene_run", import.meta.url));
    const filePath = resolve(artifact.path);
    if (!filePath.startsWith(resolve(root))) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) return reply.code(404).send({ error: "not_found" });

    reply.header("Cache-Control", "private, max-age=60");
    reply.type(artifact.mime ?? "text/html; charset=utf-8");
    return reply.send(createReadStream(filePath));
  });
}
