import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, gte, inArray, isNull, notLike, or, sql } from "drizzle-orm";
import {
  agentSessions,
  environments,
  executionCaseResults,
  executions,
  memberships,
  pendingActions,
  planVersions,
  plans,
  projects,
  testCases,
  users,
} from "@reintest/db";
import { db } from "../db.js";

/**
 * A session or execution is only treated as "active" when it claims to be
 * running AND has shown real activity recently. The database keeps historical
 * rows stuck in 'running' after a worker crash; without this freshness window
 * the dashboard would report dead work as live.
 */
const ACTIVE_FRESHNESS_MS = 10 * 60 * 1000;
const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const QUALITY_WINDOW_DAYS = 7;
const QUALITY_FAILURE_LIMIT = 8;
const QUALITY_FLAKY_LIMIT = 8;
const SESSION_TITLE_PREFIX = "脚本生成 · ";

function resolveTimezone(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 64) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return "UTC";
  }
}

interface TimestampLike {
  toISOString(): string;
}

function iso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && typeof (value as TimestampLike).toISOString === "function") {
    return (value as TimestampLike).toISOString();
  }
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function maxDate(...values: Array<Date | string | null | undefined>): Date | null {
  let latest: Date | null = null;
  for (const value of values) {
    if (!value) continue;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) continue;
    if (!latest || date.getTime() > latest.getTime()) latest = date;
  }
  return latest;
}

function uuidList(ids: string[]) {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
}

function extractLiveCases(stats: unknown): Array<{
  caseKey: string;
  label: string;
  phase: string;
  stepIndex: number | null;
  stepTotal: number | null;
  updatedAt: string | null;
}> {
  if (!stats || typeof stats !== "object") return [];
  const live = (stats as Record<string, unknown>).live;
  if (!live || typeof live !== "object") return [];
  return Object.entries(live as Record<string, Record<string, unknown>>)
    .slice(0, 12)
    .map(([caseKey, value]) => ({
      caseKey,
      label: typeof value?.label === "string" ? value.label : "",
      phase: typeof value?.phase === "string" ? value.phase : "",
      stepIndex: typeof value?.stepIndex === "number" ? value.stepIndex : null,
      stepTotal: typeof value?.stepTotal === "number" ? value.stepTotal : null,
      updatedAt: iso(value?.updatedAt),
    }));
}

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/dashboard/executions/:executionId", async (request, reply) => {
    const auth = request.auth!;
    const { executionId } = request.params as { executionId: string };
    const found = await db
      .select({ execution: executions, project: projects })
      .from(executions)
      .innerJoin(projects, eq(projects.id, executions.projectId))
      .innerJoin(
        memberships,
        and(
          eq(memberships.workspaceId, projects.workspaceId),
          eq(memberships.userId, auth.user.id),
        ),
      )
      .where(eq(executions.id, executionId))
      .limit(1);
    const row = found[0];
    if (!row) return reply.code(404).send({ error: "not_found" });

    reply.header("Cache-Control", "no-store");
    const results = await db
      .select({
        id: executionCaseResults.id,
        caseKey: executionCaseResults.caseKey,
        status: executionCaseResults.status,
        failureClass: executionCaseResults.failureClass,
        failureError: executionCaseResults.failureError,
        failureSignature: executionCaseResults.failureSignature,
        durationMs: executionCaseResults.durationMs,
        startedAt: executionCaseResults.startedAt,
        finishedAt: executionCaseResults.finishedAt,
        retryCount: executionCaseResults.retryCount,
        createdAt: executionCaseResults.createdAt,
      })
      .from(executionCaseResults)
      .where(eq(executionCaseResults.executionId, executionId))
      .orderBy(asc(executionCaseResults.createdAt));

    const caseKeys = results.map((item) => item.caseKey);
    const titleRows = caseKeys.length
      ? await db
          .select({ caseKey: testCases.caseKey, title: testCases.title })
          .from(testCases)
          .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
          .innerJoin(plans, eq(plans.id, planVersions.planId))
          .where(
            and(
              eq(plans.projectId, row.project.id),
              eq(planVersions.status, "applied"),
              eq(planVersions.version, plans.activeVersion),
              inArray(testCases.caseKey, caseKeys),
            ),
          )
      : [];
    const titleByKey = new Map(titleRows.map((item) => [item.caseKey, item.title]));

    return {
      id: row.execution.id,
      projectId: row.execution.projectId,
      projectName: row.project.name,
      status: row.execution.status,
      runSource: row.execution.runSource,
      expectedCount: row.execution.expectedCount,
      completedCount: row.execution.completedCount,
      startedAt: iso(row.execution.startedAt ?? row.execution.createdAt),
      finishedAt: iso(row.execution.finishedAt),
      cases: results.map((item) => ({
        id: item.id,
        caseKey: item.caseKey,
        title: titleByKey.get(item.caseKey) ?? null,
        status: item.status,
        failureClass: item.failureClass,
        failureError: item.failureError,
        failureSignature: item.failureSignature,
        durationMs: item.durationMs,
        startedAt: iso(item.startedAt),
        finishedAt: iso(item.finishedAt),
        retryCount: item.retryCount,
      })),
    };
  });

  app.get("/v1/dashboard/overview", async (request, reply) => {
    const auth = request.auth!;
    const query = request.query as { workspaceId?: string; tz?: string };
    const timezone = resolveTimezone(query.tz);
    const membershipByWorkspace = new Map(
      auth.workspaces.map((workspace) => [workspace.workspaceId, workspace]),
    );
    let workspaceIds = auth.workspaces.map((workspace) => workspace.workspaceId);
    if (query.workspaceId) {
      if (!membershipByWorkspace.has(query.workspaceId)) {
        return reply.code(403).send({ error: "forbidden" });
      }
      workspaceIds = [query.workspaceId];
    }

    const now = new Date();
    const freshCutoff = new Date(now.getTime() - ACTIVE_FRESHNESS_MS);
    const recentCutoff = new Date(now.getTime() - RECENT_WINDOW_MS);

    reply.header("Cache-Control", "no-store");

    if (!workspaceIds.length) {
      return {
        generatedAt: now.toISOString(),
        freshnessWindowMs: ACTIVE_FRESHNESS_MS,
        workspaces: auth.workspaces,
        scopeWorkspaceId: null,
        summary: {
          projects: { total: 0, active: 0, draft: 0, created: 0, archived: 0 },
          sessions: { total: 0, active: 0, pendingApproval: 0 },
          executions: {
            total: 0,
            active: 0,
            completed: 0,
            failed: 0,
            cancelled: 0,
            dispatching: 0,
            running: 0,
          },
          last24h: { executions: 0, passed: 0, failed: 0, skipped: 0, passRate: null },
        },
        quality: {
          windowDays: QUALITY_WINDOW_DAYS,
          trend: [],
          previous: { passed: 0, failed: 0, passRate: null },
          current: {
            passed: 0,
            failed: 0,
            skipped: 0,
            passRate: null,
            runs: 0,
            failedCases: 0,
            failedResults: 0,
            flakyCount: 0,
          },
          failures: [],
          failureClasses: [],
          flaky: [],
        },
        projects: [],
        sessions: [],
        executions: [],
        activity: [],
      };
    }

    const projectRows = await db
      .select()
      .from(projects)
      .where(inArray(projects.workspaceId, workspaceIds))
      .orderBy(desc(projects.updatedAt));
    const projectIds = projectRows.map((row) => row.id);
    const creatorIds = [
      ...new Set(projectRows.map((row) => row.createdBy).filter(Boolean)),
    ] as string[];

    const [
      creatorRows,
      environmentRows,
      caseCountRows,
      sessionRows,
      runCountRows,
      executionStatusRows,
      recentExecutionRows,
      latestExecutionResult,
      activeExecutionResult,
      last24hResults,
      last24hExecutions,
    ] = await Promise.all([
      creatorIds.length
        ? db
            .select({ id: users.id, name: users.name, email: users.email })
            .from(users)
            .where(inArray(users.id, creatorIds))
        : Promise.resolve([]),
      projectIds.length
        ? db
            .select({
              id: environments.id,
              projectId: environments.projectId,
              name: environments.name,
              baseUrl: environments.baseUrl,
            })
            .from(environments)
            .where(inArray(environments.projectId, projectIds))
            .orderBy(environments.createdAt)
        : Promise.resolve([]),
      projectIds.length
        ? db
            .select({
              projectId: plans.projectId,
              count: sql<number>`count(*)::int`,
            })
            .from(testCases)
            .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(
              and(
                inArray(plans.projectId, projectIds),
                eq(planVersions.status, "applied"),
                eq(planVersions.version, plans.activeVersion),
              ),
            )
            .groupBy(plans.projectId)
        : Promise.resolve([]),
      db
        .select({
          id: agentSessions.id,
          workspaceId: agentSessions.workspaceId,
          projectId: agentSessions.projectId,
          title: agentSessions.title,
          status: agentSessions.status,
          stopReason: agentSessions.stopReason,
          createdAt: agentSessions.createdAt,
          updatedAt: agentSessions.updatedAt,
        })
        .from(agentSessions)
        .where(
          and(
            inArray(agentSessions.workspaceId, workspaceIds),
            eq(agentSessions.userId, auth.user.id),
            or(
              isNull(agentSessions.title),
              notLike(agentSessions.title, `${SESSION_TITLE_PREFIX}%`),
            ),
          ),
        )
        .orderBy(desc(agentSessions.updatedAt)),
      projectIds.length
        ? db
            .select({
              projectId: executions.projectId,
              count: sql<number>`count(*)::int`,
            })
            .from(executions)
            .where(inArray(executions.projectId, projectIds))
            .groupBy(executions.projectId)
        : Promise.resolve([]),
      projectIds.length
        ? db
            .select({
              status: executions.status,
              count: sql<number>`count(*)::int`,
            })
            .from(executions)
            .where(inArray(executions.projectId, projectIds))
            .groupBy(executions.status)
        : Promise.resolve([]),
      projectIds.length
        ? db
            .select({
              id: executions.id,
              projectId: executions.projectId,
              environmentId: executions.environmentId,
              status: executions.status,
              expectedCount: executions.expectedCount,
              completedCount: executions.completedCount,
              runSource: executions.runSource,
              stats: executions.stats,
              createdAt: executions.createdAt,
              startedAt: executions.startedAt,
              finishedAt: executions.finishedAt,
              updatedAt: executions.updatedAt,
            })
            .from(executions)
            .where(inArray(executions.projectId, projectIds))
            .orderBy(desc(executions.createdAt))
            .limit(40)
        : Promise.resolve([]),
      projectIds.length
        ? db.execute(sql`
            select distinct on (e.project_id)
              e.id,
              e.project_id as "projectId",
              e.environment_id as "environmentId",
              e.status,
              e.expected_count as "expectedCount",
              e.completed_count as "completedCount",
              e.run_source as "runSource",
              e.created_at as "createdAt",
              e.started_at as "startedAt",
              e.finished_at as "finishedAt",
              e.updated_at as "updatedAt"
            from executions e
            where e.project_id in (${uuidList(projectIds)})
            order by e.project_id, e.created_at desc
          `)
        : Promise.resolve({ rows: [] }),
      projectIds.length
        ? db.execute(sql`
            select
              e.id,
              e.project_id as "projectId",
              e.environment_id as "environmentId",
              e.status,
              e.expected_count as "expectedCount",
              e.completed_count as "completedCount",
              e.run_source as "runSource",
              e.created_at as "createdAt",
              e.started_at as "startedAt",
              e.finished_at as "finishedAt",
              e.updated_at as "updatedAt",
              e.stats,
              greatest(
                e.updated_at,
                coalesce((
                  select max(r.updated_at)
                  from execution_case_results r
                  where r.execution_id = e.id
                ), e.updated_at),
                coalesce((
                  select max(t.created_at)
                  from execution_touches t
                  join execution_case_results r on r.id = t.case_result_id
                  where r.execution_id = e.id
                ), e.updated_at)
              ) as "lastActivityAt"
            from executions e
            where e.project_id in (${uuidList(projectIds)})
              and e.status in ('running', 'dispatching')
              and greatest(
                e.updated_at,
                coalesce((
                  select max(r.updated_at)
                  from execution_case_results r
                  where r.execution_id = e.id
                ), e.updated_at),
                coalesce((
                  select max(t.created_at)
                  from execution_touches t
                  join execution_case_results r on r.id = t.case_result_id
                  where r.execution_id = e.id
                ), e.updated_at)
              ) >= ${freshCutoff}
          `)
        : Promise.resolve({ rows: [] }),
      projectIds.length
        ? db
            .select({
              status: executionCaseResults.status,
              count: sql<number>`count(*)::int`,
            })
            .from(executionCaseResults)
            .innerJoin(executions, eq(executions.id, executionCaseResults.executionId))
            .where(
              and(
                inArray(executions.projectId, projectIds),
                gte(executionCaseResults.createdAt, recentCutoff),
              ),
            )
            .groupBy(executionCaseResults.status)
        : Promise.resolve([]),
      projectIds.length
        ? db
            .select({ count: sql<number>`count(*)::int` })
            .from(executions)
            .where(and(inArray(executions.projectId, projectIds), gte(executions.createdAt, recentCutoff)))
        : Promise.resolve([]),
    ]);

    const latestExecutions = (
      (latestExecutionResult as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []
    ) as Array<Record<string, unknown>>;
    const activeExecutionsRaw = (
      (activeExecutionResult as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []
    ) as Array<Record<string, unknown>>;

    const sessionIds = sessionRows.map((row) => row.id);
    const executionIds = [
      ...new Set([
        ...recentExecutionRows.map((row) => row.id),
        ...latestExecutions.map((row) => String(row.id)),
        ...activeExecutionsRaw.map((row) => String(row.id)),
      ]),
    ];

    const [
      sessionLastEventResult,
      pendingRows,
      resultCountRows,
      failureClassRows,
      activityEventResult,
    ] = await Promise.all([
      sessionIds.length
        ? db.execute(sql`
            select distinct on (session_id)
              session_id as "sessionId",
              type,
              created_at as "createdAt"
            from session_events
            where session_id in (${uuidList(sessionIds)})
            order by session_id, seq desc
          `)
        : Promise.resolve({ rows: [] }),
      sessionIds.length
        ? db
            .select({
              id: pendingActions.id,
              sessionId: pendingActions.sessionId,
              kind: pendingActions.kind,
              toolName: pendingActions.toolName,
              createdAt: pendingActions.createdAt,
            })
            .from(pendingActions)
            .where(
              and(
                inArray(pendingActions.sessionId, sessionIds),
                eq(pendingActions.status, "proposed"),
              ),
            )
        : Promise.resolve([]),
      executionIds.length
        ? db
            .select({
              executionId: executionCaseResults.executionId,
              status: executionCaseResults.status,
              count: sql<number>`count(*)::int`,
            })
            .from(executionCaseResults)
            .where(inArray(executionCaseResults.executionId, executionIds))
            .groupBy(executionCaseResults.executionId, executionCaseResults.status)
        : Promise.resolve([]),
      executionIds.length
        ? db
            .select({
              executionId: executionCaseResults.executionId,
              failureClass: executionCaseResults.failureClass,
              count: sql<number>`count(*)::int`,
            })
            .from(executionCaseResults)
            .where(
              and(
                inArray(executionCaseResults.executionId, executionIds),
                sql`${executionCaseResults.failureClass} is not null`,
              ),
            )
            .groupBy(executionCaseResults.executionId, executionCaseResults.failureClass)
        : Promise.resolve([]),
      db.execute(sql`
        select
          ev.session_id as "sessionId",
          ev.type,
          ev.payload,
          ev.created_at as "createdAt"
        from session_events ev
        join agent_sessions s on s.id = ev.session_id
        where s.user_id = ${auth.user.id}
          and s.workspace_id in (${uuidList(workspaceIds)})
          and (s.title is null or s.title not like ${`${SESSION_TITLE_PREFIX}%`})
          and ev.type in ('run_started', 'run_finished', 'pending_created')
          and ev.created_at > ${new Date(now.getTime() - 30 * RECENT_WINDOW_MS)}
        order by ev.created_at desc
        limit 24
      `),
    ]);

    const sessionLastEvents = (
      (sessionLastEventResult as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []
    ) as Array<Record<string, unknown>>;
    const activityEvents = (
      (activityEventResult as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []
    ) as Array<Record<string, unknown>>;

    const creatorName = new Map(
      creatorRows.map((row) => [row.id, row.name ?? row.email ?? null]),
    );
    const workspaceName = new Map(
      auth.workspaces.map((workspace) => [workspace.workspaceId, workspace.name]),
    );
    const environmentsByProject = new Map<
      string,
      Array<{ id: string; name: string; baseUrl: string | null }>
    >();
    const environmentName = new Map<string, string>();
    for (const row of environmentRows) {
      if (!row.projectId) continue;
      const list = environmentsByProject.get(row.projectId) ?? [];
      list.push({ id: row.id, name: row.name, baseUrl: row.baseUrl });
      environmentsByProject.set(row.projectId, list);
      environmentName.set(row.id, row.name);
    }
    const caseCountByProject = new Map(
      caseCountRows.map((row) => [row.projectId, Number(row.count)]),
    );
    const runCountByProject = new Map(
      runCountRows.map((row) => [row.projectId, Number(row.count)]),
    );
    const projectName = new Map(projectRows.map((row) => [row.id, row.name]));

    const lastEventBySession = new Map<
      string,
      { type: string; createdAt: string }
    >();
    for (const row of sessionLastEvents) {
      lastEventBySession.set(String(row.sessionId), {
        type: String(row.type),
        createdAt: iso(row.createdAt) ?? "",
      });
    }
    const pendingBySession = new Map<
      string,
      { id: string; kind: string; toolName: string; createdAt: string }
    >();
    for (const row of pendingRows) {
      pendingBySession.set(row.sessionId, {
        id: row.id,
        kind: row.kind,
        toolName: row.toolName,
        createdAt: row.createdAt.toISOString(),
      });
    }

    const countsByExecution = new Map<string, Record<string, number>>();
    for (const row of resultCountRows) {
      const bucket = countsByExecution.get(row.executionId) ?? {};
      bucket[row.status] = Number(row.count);
      countsByExecution.set(row.executionId, bucket);
    }
    const failureClassesByExecution = new Map<string, Array<{ key: string; count: number }>>();
    for (const row of failureClassRows) {
      if (!row.failureClass) continue;
      const list = failureClassesByExecution.get(row.executionId) ?? [];
      list.push({ key: row.failureClass, count: Number(row.count) });
      failureClassesByExecution.set(row.executionId, list);
    }
    for (const list of failureClassesByExecution.values()) {
      list.sort((a, b) => b.count - a.count);
    }

    function summarizeCounts(bucket: Record<string, number> | undefined) {
      const passed = bucket?.passed ?? 0;
      const failed = bucket?.failed ?? 0;
      const skipped = bucket?.skipped ?? 0;
      const running = bucket?.running ?? 0;
      const pending = bucket?.pending ?? 0;
      const total = passed + failed + skipped + running + pending;
      return { passed, failed, skipped, running, pending, total };
    }

    // Sessions: activity uses both the row timestamp and the latest event time.
    const sessions = sessionRows
      .map((row) => {
        const lastEvent = lastEventBySession.get(row.id);
        const lastActivity = maxDate(row.updatedAt, lastEvent?.createdAt) ?? row.updatedAt;
        const active =
          (row.status === "running" || row.status === "queued") &&
          lastActivity.getTime() >= freshCutoff.getTime();
        return {
          id: row.id,
          title: row.title ?? "未命名会话",
          projectId: row.projectId,
          projectName: row.projectId ? projectName.get(row.projectId) ?? null : null,
          workspaceId: row.workspaceId,
          workspaceName: workspaceName.get(row.workspaceId) ?? null,
          status: row.status,
          active,
          stopReason: row.stopReason,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          lastEventAt: lastEvent?.createdAt ?? null,
          lastEventType: lastEvent?.type ?? null,
          lastActivityAt: lastActivity.toISOString(),
          pendingAction: pendingBySession.get(row.id) ?? null,
        };
      })
      .sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        return new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime();
      });

    const activeSessionsByProject = new Map<string, number>();
    const sessionCountByProject = new Map<string, number>();
    const latestSessionActivityByProject = new Map<string, Date>();
    for (const session of sessions) {
      if (!session.projectId) continue;
      sessionCountByProject.set(
        session.projectId,
        (sessionCountByProject.get(session.projectId) ?? 0) + 1,
      );
      if (session.active) {
        activeSessionsByProject.set(
          session.projectId,
          (activeSessionsByProject.get(session.projectId) ?? 0) + 1,
        );
      }
      const at = new Date(session.lastActivityAt);
      const previous = latestSessionActivityByProject.get(session.projectId);
      if (!previous || at > previous) latestSessionActivityByProject.set(session.projectId, at);
    }

    type ExecutionRow = {
      id: string;
      projectId: string;
      environmentId: string | null;
      status: string;
      expectedCount: number;
      completedCount: number;
      runSource: string;
      createdAt: Date;
      startedAt: Date | null;
      finishedAt: Date | null;
      updatedAt: Date;
      stats?: unknown;
      lastActivityAt?: Date | string | null;
    };

    const activeExecutions = activeExecutionsRaw
      .map((row) => {
        const lastActivity = maxDate(
          row.lastActivityAt as string | Date | null,
          row.updatedAt as Date,
          row.createdAt as Date,
        );
        return {
          ...(row as unknown as ExecutionRow),
          lastActivityAt: lastActivity ?? new Date(),
          active:
            ["running", "dispatching"].includes(String(row.status)) &&
            (lastActivity ?? new Date(0)).getTime() >= freshCutoff.getTime(),
        };
      })
      .filter((row) => row.active);

    const activeExecutionByProject = new Map<
      string,
      (typeof activeExecutions)[number]
    >();
    for (const row of activeExecutions) {
      const existing = activeExecutionByProject.get(row.projectId);
      if (!existing || row.lastActivityAt > existing.lastActivityAt) {
        activeExecutionByProject.set(row.projectId, row);
      }
    }

    const latestExecutionByProject = new Map<string, ExecutionRow>();
    for (const row of latestExecutions) {
      const projectId = String(row.projectId);
      if (!latestExecutionByProject.has(projectId)) {
        latestExecutionByProject.set(projectId, row as unknown as ExecutionRow);
      }
    }

    function formatExecution(
      row: ExecutionRow,
      active: boolean,
      includeStats = false,
    ) {
      const counts = summarizeCounts(countsByExecution.get(row.id));
      const percent =
        counts.total > 0 ? Math.round((counts.passed + counts.failed + counts.skipped) / counts.total * 100) : 0;
      const createdAt = toDate(row.createdAt) ?? now;
      const startedAt = toDate(row.startedAt) ?? createdAt;
      const finishedAt = toDate(row.finishedAt);
      const updatedAt = toDate(row.updatedAt) ?? createdAt;
      const endAt = finishedAt ?? (active ? now : updatedAt);
      const durationMs = Math.max(0, endAt.getTime() - startedAt.getTime());
      return {
        id: row.id,
        projectId: row.projectId,
        projectName: projectName.get(row.projectId) ?? null,
        environmentName: row.environmentId
          ? environmentName.get(row.environmentId) ?? "default"
          : "default",
        status: row.status,
        active,
        expectedCount: row.expectedCount,
        completedCount: row.completedCount,
        progress: {
          ...counts,
          percent,
        },
        failureClasses: failureClassesByExecution.get(row.id) ?? [],
        runSource: row.runSource,
        createdAt: createdAt.toISOString(),
        startedAt: toDate(row.startedAt)?.toISOString() ?? null,
        finishedAt: finishedAt?.toISOString() ?? null,
        updatedAt: updatedAt.toISOString(),
        durationMs,
        liveCases: includeStats ? extractLiveCases(row.stats) : [],
      };
    }

    const activeExecutionIds = new Set(activeExecutions.map((row) => row.id));
    const executionItems = recentExecutionRows.map((row) =>
      formatExecution(row as ExecutionRow, activeExecutionIds.has(row.id), activeExecutionIds.has(row.id)),
    );

    // Active executions that are older than the 40 most recent rows should still show up.
    for (const row of activeExecutions) {
      if (!recentExecutionRows.some((recent) => recent.id === row.id)) {
        executionItems.unshift(formatExecution(row, true, true));
      }
    }
    executionItems.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    const projectItems = projectRows.map((row) => {
      const activeExecution = activeExecutionByProject.get(row.id) ?? null;
      const activeSessionCount = activeSessionsByProject.get(row.id) ?? 0;
      const activeReasons: string[] = [];
      if (activeSessionCount > 0) activeReasons.push("session");
      if (activeExecution) activeReasons.push("execution");
      const environments = environmentsByProject.get(row.id) ?? [];
      const latestExecution = latestExecutionByProject.get(row.id) ?? null;
      const lastActivity = maxDate(
        row.updatedAt,
        latestSessionActivityByProject.get(row.id),
        latestExecution?.finishedAt,
        latestExecution?.updatedAt,
        latestExecution?.createdAt,
      );
      const active = activeReasons.length > 0;
      const activityState = active
        ? "active"
        : lastActivity && lastActivity.getTime() >= recentCutoff.getTime()
          ? "recent"
          : "idle";
      return {
        id: row.id,
        name: row.name,
        status: row.status,
        workspaceId: row.workspaceId,
        workspaceName: workspaceName.get(row.workspaceId) ?? null,
        creatorName: row.createdBy ? creatorName.get(row.createdBy) ?? null : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        baseUrl: environments[0]?.baseUrl ?? null,
        environmentCount: environments.length,
        caseCount: caseCountByProject.get(row.id) ?? 0,
        runCount: runCountByProject.get(row.id) ?? 0,
        active,
        activityState,
        activeReasons,
        sessionCount: sessionCountByProject.get(row.id) ?? 0,
        activeSessionCount,
        latestRun: latestExecution
          ? formatExecution(latestExecution, activeExecutionIds.has(latestExecution.id), false)
          : null,
        activeExecution: activeExecution
          ? formatExecution(activeExecution, true, true)
          : null,
        lastActivityAt: lastActivity?.toISOString() ?? null,
      };
    });

    const projectStatusCounts = { draft: 0, created: 0, archived: 0 };
    for (const project of projectItems) {
      if (project.status in projectStatusCounts) {
        projectStatusCounts[project.status as keyof typeof projectStatusCounts] += 1;
      }
    }

    const executionStatusTotals = { dispatching: 0, running: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const row of executionStatusRows) {
      if (row.status in executionStatusTotals) {
        executionStatusTotals[row.status as keyof typeof executionStatusTotals] += Number(row.count);
      }
    }
    const executionTotal = Object.values(executionStatusTotals).reduce((sum, value) => sum + value, 0);

    const last24hCounts = summarizeCounts(
      Object.fromEntries(last24hResults.map((row) => [row.status, Number(row.count)])),
    );
    const passRate =
      last24hCounts.passed + last24hCounts.failed > 0
        ? Math.round((last24hCounts.passed / (last24hCounts.passed + last24hCounts.failed)) * 100)
        : null;

    // Quality insights (last 7 days): daily pass-rate trend, recent failing cases,
    // flaky cases and failure-class breakdown. These drive the home dashboard.
    const rateOf = (passed: number, failed: number): number | null =>
      passed + failed > 0 ? Math.round((passed / (passed + failed)) * 100) : null;

    type QualityTrendPoint = {
      date: string;
      passed: number;
      failed: number;
      skipped: number;
      passRate: number | null;
    };
    type QualityFailure = {
      id: string;
      executionId: string;
      projectId: string;
      projectName: string | null;
      caseKey: string;
      title: string | null;
      failureClass: string | null;
      failureError: string | null;
      failureSignature: string | null;
      retryCount: number;
      createdAt: string;
      startedAt: string | null;
      flaky: boolean;
    };
    type QualityFlaky = {
      projectId: string;
      projectName: string | null;
      caseKey: string;
      title: string | null;
      passed: number;
      failed: number;
    };

    const quality = {
      windowDays: QUALITY_WINDOW_DAYS,
      trend: [] as QualityTrendPoint[],
      previous: { passed: 0, failed: 0, passRate: null as number | null },
      current: {
        passed: 0,
        failed: 0,
        skipped: 0,
        passRate: null as number | null,
        runs: 0,
        failedCases: 0,
        failedResults: 0,
        flakyCount: 0,
      },
      failures: [] as QualityFailure[],
      failureClasses: [] as Array<{ key: string; count: number }>,
      flaky: [] as QualityFlaky[],
    };

    if (projectIds.length) {
      const qualityCutoff = new Date(now.getTime() - QUALITY_WINDOW_DAYS * RECENT_WINDOW_MS);
      const qualityHistoryCutoff = new Date(
        now.getTime() - (QUALITY_WINDOW_DAYS * 2 + 1) * RECENT_WINDOW_MS,
      );
      const qualityCutoffIso = qualityCutoff.toISOString();
      const qualityHistoryCutoffIso = qualityHistoryCutoff.toISOString();

      const [trendResult, failureRowsRaw, failureClassRows, flakyResult, windowTotalRows, windowRunRows] =
        await Promise.all([
          db.execute(sql`
            with days as (
              select generate_series(
                date_trunc('day', ${now.toISOString()}::timestamptz at time zone ${timezone}) - interval '13 days',
                date_trunc('day', ${now.toISOString()}::timestamptz at time zone ${timezone}),
                interval '1 day'
              ) as day
            ),
            buckets as (
              select
                date_trunc('day', r.created_at at time zone ${timezone}) as day,
                count(*) filter (where r.status = 'passed')::int as passed,
                count(*) filter (where r.status = 'failed')::int as failed,
                count(*) filter (where r.status = 'skipped')::int as skipped
              from execution_case_results r
              join executions e on e.id = r.execution_id
              where e.project_id in (${uuidList(projectIds)})
                and r.created_at >= ${qualityHistoryCutoffIso}::timestamptz
              group by 1
            )
            select
              to_char(d.day, 'YYYY-MM-DD') as "date",
              coalesce(b.passed, 0) as "passed",
              coalesce(b.failed, 0) as "failed",
              coalesce(b.skipped, 0) as "skipped"
            from days d
            left join buckets b on b.day = d.day
            order by d.day
          `),
          db
            .select({
              id: executionCaseResults.id,
              executionId: executionCaseResults.executionId,
              projectId: executions.projectId,
              caseKey: executionCaseResults.caseKey,
              failureClass: executionCaseResults.failureClass,
              failureError: executionCaseResults.failureError,
              failureSignature: executionCaseResults.failureSignature,
              retryCount: executionCaseResults.retryCount,
              createdAt: executionCaseResults.createdAt,
              startedAt: executionCaseResults.startedAt,
            })
            .from(executionCaseResults)
            .innerJoin(executions, eq(executions.id, executionCaseResults.executionId))
            .where(
              and(
                inArray(executions.projectId, projectIds),
                eq(executionCaseResults.status, "failed"),
                gte(executionCaseResults.createdAt, qualityCutoff),
              ),
            )
            .orderBy(desc(executionCaseResults.createdAt))
            .limit(120),
          db
            .select({
              key: executionCaseResults.failureClass,
              count: sql<number>`count(*)::int`,
            })
            .from(executionCaseResults)
            .innerJoin(executions, eq(executions.id, executionCaseResults.executionId))
            .where(
              and(
                inArray(executions.projectId, projectIds),
                eq(executionCaseResults.status, "failed"),
                gte(executionCaseResults.createdAt, qualityCutoff),
                sql`${executionCaseResults.failureClass} is not null`,
              ),
            )
            .groupBy(executionCaseResults.failureClass),
          db.execute(sql`
            select
              e.project_id as "projectId",
              r.case_key as "caseKey",
              count(*) filter (where r.status = 'passed')::int as "passed",
              count(*) filter (where r.status = 'failed')::int as "failed",
              count(*) over ()::int as "total"
            from execution_case_results r
            join executions e on e.id = r.execution_id
            where e.project_id in (${uuidList(projectIds)})
              and r.created_at >= ${qualityCutoffIso}::timestamptz
              and r.status in ('passed', 'failed')
            group by e.project_id, r.case_key
            having count(*) filter (where r.status = 'failed') > 0
               and count(*) filter (where r.status = 'passed') > 0
            order by "failed" desc, r.case_key
            limit ${QUALITY_FLAKY_LIMIT}
          `),
          db
            .select({
              passed: sql<number>`count(*) filter (where ${executionCaseResults.status} = 'passed')::int`,
              failed: sql<number>`count(*) filter (where ${executionCaseResults.status} = 'failed')::int`,
              skipped: sql<number>`count(*) filter (where ${executionCaseResults.status} = 'skipped')::int`,
              failedResults: sql<number>`count(*) filter (where ${executionCaseResults.status} = 'failed')::int`,
              failedCases: sql<number>`count(distinct (${executions.projectId}, ${executionCaseResults.caseKey})) filter (where ${executionCaseResults.status} = 'failed')::int`,
            })
            .from(executionCaseResults)
            .innerJoin(executions, eq(executions.id, executionCaseResults.executionId))
            .where(
              and(
                inArray(executions.projectId, projectIds),
                gte(executionCaseResults.createdAt, qualityCutoff),
              ),
            ),
          db
            .select({ count: sql<number>`count(*)::int` })
            .from(executions)
            .where(and(inArray(executions.projectId, projectIds), gte(executions.createdAt, qualityCutoff))),
        ]);

      const trendRows = (
        (trendResult as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []
      ).map((row) => ({
        date: String(row.date),
        passed: Number(row.passed ?? 0),
        failed: Number(row.failed ?? 0),
        skipped: Number(row.skipped ?? 0),
      }));
      const trendWindow = trendRows.slice(-QUALITY_WINDOW_DAYS).map((row) => ({
        ...row,
        passRate: rateOf(row.passed, row.failed),
      }));
      const previousRows = trendRows.slice(0, QUALITY_WINDOW_DAYS);
      const previousPassed = previousRows.reduce((sum, row) => sum + row.passed, 0);
      const previousFailed = previousRows.reduce((sum, row) => sum + row.failed, 0);

      const seenFailureKeys = new Set<string>();
      const failureItems: typeof failureRowsRaw = [];
      for (const row of failureRowsRaw) {
        const key = `${row.projectId}::${row.caseKey}`;
        if (seenFailureKeys.has(key)) continue;
        seenFailureKeys.add(key);
        failureItems.push(row);
        if (failureItems.length >= QUALITY_FAILURE_LIMIT) break;
      }

      const flakyRows = (
        (flakyResult as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []
      ).map((row) => ({
        projectId: String(row.projectId),
        caseKey: String(row.caseKey),
        passed: Number(row.passed ?? 0),
        failed: Number(row.failed ?? 0),
        total: Number(row.total ?? 0),
      }));

      const caseKeys = [
        ...new Set([...failureItems.map((row) => row.caseKey), ...flakyRows.map((row) => row.caseKey)]),
      ];
      const titleRows = caseKeys.length
        ? await db
            .select({
              projectId: plans.projectId,
              caseKey: testCases.caseKey,
              title: testCases.title,
            })
            .from(testCases)
            .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(
              and(
                inArray(plans.projectId, projectIds),
                eq(planVersions.status, "applied"),
                eq(planVersions.version, plans.activeVersion),
                inArray(testCases.caseKey, caseKeys),
              ),
            )
        : [];
      const titleByCase = new Map(
        titleRows.map((row) => [`${row.projectId}::${row.caseKey}`, row.title]),
      );
      const flakyKeySet = new Set(flakyRows.map((row) => `${row.projectId}::${row.caseKey}`));
      const windowTotals = windowTotalRows[0] ?? {
        passed: 0,
        failed: 0,
        skipped: 0,
        failedResults: 0,
        failedCases: 0,
      };

      quality.trend = trendWindow;
      quality.previous = {
        passed: previousPassed,
        failed: previousFailed,
        passRate: rateOf(previousPassed, previousFailed),
      };
      quality.current = {
        passed: Number(windowTotals.passed ?? 0),
        failed: Number(windowTotals.failed ?? 0),
        skipped: Number(windowTotals.skipped ?? 0),
        passRate: rateOf(Number(windowTotals.passed ?? 0), Number(windowTotals.failed ?? 0)),
        runs: Number(windowRunRows[0]?.count ?? 0),
        failedCases: Number(windowTotals.failedCases ?? 0),
        failedResults: Number(windowTotals.failedResults ?? 0),
        flakyCount: Number(flakyRows[0]?.total ?? 0),
      };
      quality.failureClasses = failureClassRows
        .filter((row) => Boolean(row.key))
        .map((row) => ({ key: row.key as string, count: Number(row.count) }))
        .sort((a, b) => b.count - a.count);
      quality.flaky = flakyRows.slice(0, QUALITY_FLAKY_LIMIT).map((row) => ({
        projectId: row.projectId,
        projectName: projectName.get(row.projectId) ?? null,
        caseKey: row.caseKey,
        title: titleByCase.get(`${row.projectId}::${row.caseKey}`) ?? null,
        passed: row.passed,
        failed: row.failed,
      }));
      quality.failures = failureItems.map((row) => ({
        id: row.id,
        executionId: row.executionId,
        projectId: row.projectId,
        projectName: projectName.get(row.projectId) ?? null,
        caseKey: row.caseKey,
        title: titleByCase.get(`${row.projectId}::${row.caseKey}`) ?? null,
        failureClass: row.failureClass,
        failureError: row.failureError,
        failureSignature: row.failureSignature,
        retryCount: row.retryCount,
        createdAt: row.createdAt.toISOString(),
        startedAt: row.startedAt?.toISOString() ?? null,
        flaky: flakyKeySet.has(`${row.projectId}::${row.caseKey}`),
      }));
    }

    // Unified live activity feed from session events and executions.
    type ActivityItem = {
      id: string;
      at: string;
      kind: "session_started" | "session_finished" | "pending" | "execution_started" | "execution_finished";
      projectId: string | null;
      projectName: string | null;
      title: string;
      detail: string | null;
    };
    const activity: ActivityItem[] = [];
    const sessionForFeed = new Map(
      sessionRows.map((row) => [
        row.id,
        {
          title: row.title ?? "未命名会话",
          projectId: row.projectId,
          projectName: row.projectId ? projectName.get(row.projectId) ?? null : null,
        },
      ]),
    );
    for (const row of activityEvents) {
      const session = sessionForFeed.get(String(row.sessionId));
      if (!session) continue;
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      const type = String(row.type);
      const at = iso(row.createdAt);
      if (!at) continue;
      if (type === "run_started") {
        const text = typeof payload.text === "string" ? payload.text : "";
        activity.push({
          id: `ev-${row.sessionId}-${at}-started`,
          at,
          kind: "session_started",
          projectId: session.projectId,
          projectName: session.projectName,
          title: session.title,
          detail: text ? text.slice(0, 100) : "新对话开始",
        });
      } else if (type === "run_finished") {
        const stopReason = typeof payload.stopReason === "string" ? payload.stopReason : "completed";
        activity.push({
          id: `ev-${row.sessionId}-${at}-finished`,
          at,
          kind: "session_finished",
          projectId: session.projectId,
          projectName: session.projectName,
          title: session.title,
          detail: `对话结束 · ${stopReason}`,
        });
      } else if (type === "pending_created") {
        const toolName = typeof payload.toolName === "string" ? payload.toolName : "操作";
        activity.push({
          id: `ev-${row.sessionId}-${at}-pending`,
          at,
          kind: "pending",
          projectId: session.projectId,
          projectName: session.projectName,
          title: session.title,
          detail: `等待确认 · ${toolName}`,
        });
      }
    }
    for (const row of recentExecutionRows) {
      const name = projectName.get(row.projectId) ?? "未知项目";
      const sourceLabel = row.runSource === "heal" ? "修复验证" : row.runSource === "plan_apply" ? "计划应用" : row.runSource === "rerun" ? "重跑" : row.runSource === "selected" ? "选中运行" : row.runSource === "schedule" ? "定时任务" : row.runSource === "list" ? "测试清单" : "手动运行";
      activity.push({
        id: `run-${row.id}-started`,
        at: row.createdAt.toISOString(),
        kind: "execution_started",
        projectId: row.projectId,
        projectName: name,
        title: `开始运行测试 · ${sourceLabel}`,
        detail: `${row.expectedCount} 条用例`,
      });
      if (row.finishedAt && (row.status === "completed" || row.status === "failed" || row.status === "cancelled")) {
        const counts = summarizeCounts(countsByExecution.get(row.id));
        activity.push({
          id: `run-${row.id}-finished`,
          at: row.finishedAt.toISOString(),
          kind: "execution_finished",
          projectId: row.projectId,
          projectName: name,
          title: `测试运行${row.status === "failed" ? "失败" : row.status === "cancelled" ? "取消" : "完成"}`,
          detail: `通过 ${counts.passed} · 失败 ${counts.failed} · 共 ${counts.total}`,
        });
      }
    }
    activity.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

    const activeProjects = projectItems.filter((project) => project.active);
    const activeSessionList = sessions.filter((session) => session.active);

    return {
      generatedAt: now.toISOString(),
      freshnessWindowMs: ACTIVE_FRESHNESS_MS,
      workspaces: auth.workspaces,
      scopeWorkspaceId: query.workspaceId ?? null,
      summary: {
        projects: {
          total: projectItems.length,
          active: activeProjects.length,
          draft: projectStatusCounts.draft,
          created: projectStatusCounts.created,
          archived: projectStatusCounts.archived,
        },
        sessions: {
          total: sessions.length,
          active: activeSessionList.length,
          pendingApproval: pendingRows.length,
        },
        executions: {
          total: executionTotal,
          active: activeExecutions.length,
          completed: executionStatusTotals.completed,
          failed: executionStatusTotals.failed,
          cancelled: executionStatusTotals.cancelled,
          dispatching: executionStatusTotals.dispatching,
          running: executionStatusTotals.running,
        },
        last24h: {
          executions: Number(last24hExecutions[0]?.count ?? 0),
          passed: last24hCounts.passed,
          failed: last24hCounts.failed,
          skipped: last24hCounts.skipped,
          passRate,
        },
      },
      quality,
      projects: projectItems,
      activeProjectIds: activeProjects.map((project) => project.id),
      sessions,
      executions: executionItems,
      activity: activity.slice(0, 30),
    };
  });
}
