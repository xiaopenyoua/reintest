import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { agentSessions, auditEvents, executionCaseResults, executions, memberships, planVersions, plans, projects, repoSnapshots, schedules, testCases, users, workspaces } from "@reintest/db";
import { db } from "../db.js";
import { deleteWorkspaceRows, finalizeDeletionCleanup } from "../deletion.js";
import { requireWorkspaceRole } from "../auth.js";

const CreateWorkspaceBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 80 }),
});

interface ActivityItem {
  id: string;
  kind: "project" | "run" | "session" | "audit";
  title: string;
  detail?: string;
  at: string;
}

export async function workspaceRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/v1/workspaces",
    { schema: { body: CreateWorkspaceBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const body = request.body as { name: string };
      const name = body.name.trim();
      if (!name) return reply.code(400).send({ error: "invalid_name" });

      const created = await db.transaction(async (tx) => {
        const [workspace] = await tx
          .insert(workspaces)
          .values({ name, createdBy: auth.user.id })
          .returning();
        if (!workspace) throw new Error("failed to create workspace");
        await tx.insert(memberships).values({
          workspaceId: workspace.id,
          userId: auth.user.id,
          role: "owner",
        });
        return workspace;
      });

      return reply.code(201).send({
        workspaceId: created.id,
        name: created.name,
        role: "owner",
      });
    },
  );

  app.patch(
    "/v1/workspaces/:workspaceId",
    { schema: { body: CreateWorkspaceBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { workspaceId } = request.params as { workspaceId: string };
      const membership = auth.workspaces.find((item) => item.workspaceId === workspaceId);
      if (!membership || !["owner", "admin"].includes(String(membership.role))) {
        return reply.code(403).send({ error: "forbidden" });
      }
      const body = request.body as { name: string };
      const name = body.name.trim();
      if (!name) return reply.code(400).send({ error: "invalid_name" });
      const [updated] = await db
        .update(workspaces)
        .set({ name, updatedAt: new Date() })
        .where(eq(workspaces.id, workspaceId))
        .returning();
      if (!updated) return reply.code(404).send({ error: "not_found" });
      return { workspaceId: updated.id, name: updated.name };
    },
  );

  app.delete("/v1/workspaces/:workspaceId", async (request, reply) => {
    const auth = request.auth!;
    const { workspaceId } = request.params as { workspaceId: string };
    const membership = requireWorkspaceRole(auth, workspaceId, ["owner", "admin"]);
    if (!membership) {
      const exists = auth.workspaces.some((item) => item.workspaceId === workspaceId);
      return reply.code(exists ? 403 : 404).send({
        error: exists ? "forbidden" : "not_found",
      });
    }
    const [workspace] = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    if (!workspace) return reply.code(404).send({ error: "not_found" });

    const cleanup = await db.transaction((tx) => deleteWorkspaceRows(tx, workspaceId));
    await finalizeDeletionCleanup(cleanup);
    return reply.code(204).send();
  });

  app.get("/v1/workspaces/:workspaceId/activity", async (request, reply) => {
    const auth = request.auth!;
    const { workspaceId } = request.params as { workspaceId: string };
    const membership = auth.workspaces.find((item) => item.workspaceId === workspaceId);
    if (!membership) return reply.code(403).send({ error: "forbidden" });

    const pagination = request.query as { limit?: string; offset?: string };
    const limit = Math.min(100, Math.max(1, Number(pagination.limit ?? 20) || 20));
    const offset = Math.max(0, Number(pagination.offset ?? 0) || 0);
    const fetchLimit = offset + limit;

    const projectRows = await db
      .select({ id: projects.id, name: projects.name, createdAt: projects.createdAt })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId))
      .orderBy(desc(projects.createdAt));
    const projectIds = projectRows.map((row) => row.id);
    const projectName = new Map(projectRows.map((row) => [row.id, row.name]));

    const [runCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(executions)
      .innerJoin(projects, eq(projects.id, executions.projectId))
      .where(eq(projects.workspaceId, workspaceId));
    const [sessionCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(agentSessions)
      .innerJoin(projects, eq(projects.id, agentSessions.projectId))
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          eq(agentSessions.userId, auth.user.id),
        ),
      );
    const [auditCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(eq(auditEvents.workspaceId, workspaceId));

    const runRows = projectIds.length
      ? await db
          .select({
            id: executions.id,
            projectId: executions.projectId,
            status: executions.status,
            expectedCount: executions.expectedCount,
            createdAt: executions.createdAt,
          })
          .from(executions)
          .where(inArray(executions.projectId, projectIds))
          .orderBy(desc(executions.createdAt))
          .limit(fetchLimit)
      : [];

    const sessionRows = projectIds.length
      ? await db
          .select({
            id: agentSessions.id,
            projectId: agentSessions.projectId,
            title: agentSessions.title,
            status: agentSessions.status,
            createdAt: agentSessions.createdAt,
          })
          .from(agentSessions)
          .where(
            and(
              inArray(agentSessions.projectId, projectIds),
              eq(agentSessions.userId, auth.user.id),
            ),
          )
          .orderBy(desc(agentSessions.createdAt))
          .limit(fetchLimit)
      : [];

    const auditRows = await db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        resource: auditEvents.resource,
        metadata: auditEvents.metadata,
        createdAt: auditEvents.createdAt,
        actorName: users.name,
        actorEmail: users.email,
      })
      .from(auditEvents)
      .leftJoin(users, eq(users.id, auditEvents.actorId))
      .where(eq(auditEvents.workspaceId, workspaceId))
      .orderBy(desc(auditEvents.createdAt))
      .limit(fetchLimit);

    const AUDIT_TITLE: Record<string, string> = {
      "project.updated": "更新项目",
      "project.deleted": "删除项目",
      "environment.created": "添加环境",
      "environment.deleted": "删除环境",
      "environment.account_saved": "保存测试账号",
      "environment.account_removed": "移除测试账号",
      "plan.applied": "应用测试计划",
      "plan.edited": "编辑测试计划",
      "plan.usecase_added": "添加了用例集",
      "plan.rejected": "拒绝了测试计划",
      "test_case.updated": "编辑了测试用例",
      "test_case.created": "新建了测试用例",
      "test_case.deleted": "删除了测试用例",
      "test_list.created": "创建测试列表",
      "test_list.deleted": "删除测试列表",
      "schedule.created": "创建测试排期",
      "schedule.deleted": "删除测试排期",
      "schedule.auto_paused": "自动暂停测试排期",
      "api_key.created": "创建 API 密钥",
      "api_key.revoked": "吊销 API 密钥",
    };

    const items: ActivityItem[] = [
      ...projectRows.slice(0, fetchLimit).map((row) => ({
        id: `project:${row.id}`,
        kind: "project" as const,
        title: `创建项目 ${row.name}`,
        at: row.createdAt.toISOString(),
      })),
      ...runRows.map((row) => ({
        id: `run:${row.id}`,
        kind: "run" as const,
        title: `运行测试 · ${projectName.get(row.projectId) ?? "项目"}`,
        detail: `${(
          {
            dispatching: "派发中",
            running: "运行中",
            completed: "已完成",
            failed: "失败",
            cancelled: "已取消",
          } as Record<string, string>
        )[row.status] ?? row.status} · ${row.expectedCount} 条用例`,
        at: row.createdAt.toISOString(),
      })),
      ...sessionRows.map((row) => ({
        id: `session:${row.id}`,
        kind: "session" as const,
        title: row.title ?? "新会话",
        detail: projectName.get(row.projectId ?? "") ?? undefined,
        at: row.createdAt.toISOString(),
      })),
      ...auditRows.map((row) => ({
        id: `audit:${row.id}`,
        kind: "audit" as const,
        title: AUDIT_TITLE[row.action] ?? row.action,
        detail: [
          row.actorName ?? row.actorEmail ?? "成员",
          typeof row.metadata?.name === "string"
            ? row.metadata.name
            : row.resource
              ? projectName.get(row.resource) ?? null
              : null,
        ]
          .filter(Boolean)
          .join(" · "),
        at: row.createdAt.toISOString(),
      })),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(offset, offset + limit);

    const total =
      projectRows.length +
      Number(runCount?.count ?? 0) +
      Number(sessionCount?.count ?? 0) +
      Number(auditCount?.count ?? 0);

    return { workspaceId, items, total, hasMore: offset + limit < total };
  });

  app.get("/v1/workspaces/:workspaceId/latest-run", async (request, reply) => {
    const auth = request.auth!;
    const { workspaceId } = request.params as { workspaceId: string };
    if (!auth.workspaces.some((item) => item.workspaceId === workspaceId)) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const projectIds = (
      await db.select({ id: projects.id }).from(projects).where(eq(projects.workspaceId, workspaceId))
    ).map((row) => row.id);
    if (!projectIds.length) return { run: null };
    const [run] = await db
      .select({
        id: executions.id,
        projectId: executions.projectId,
        status: executions.status,
        expectedCount: executions.expectedCount,
        createdAt: executions.createdAt,
      })
      .from(executions)
      .where(inArray(executions.projectId, projectIds))
      .orderBy(desc(executions.createdAt))
      .limit(1);
    if (!run) return { run: null };
    const [project] = await db
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, run.projectId))
      .limit(1);
    const counts = await db
      .select({
        status: executionCaseResults.status,
        count: sql<number>`count(*)::int`,
      })
      .from(executionCaseResults)
      .where(eq(executionCaseResults.executionId, run.id))
      .groupBy(executionCaseResults.status);
    const bucket = Object.fromEntries(
      counts.map((item) => [item.status, Number(item.count)]),
    ) as Record<string, number>;
    return {
      run: {
        id: run.id,
        projectId: run.projectId,
        projectName: project?.name ?? "项目",
        status: run.status,
        caseCount: run.expectedCount,
        passed: bucket.passed ?? 0,
        failed: bucket.failed ?? 0,
        createdAt: run.createdAt.toISOString(),
      },
    };
  });

  app.get("/v1/workspaces/:workspaceId/notifications", async (request, reply) => {
    const auth = request.auth!;
    const { workspaceId } = request.params as { workspaceId: string };
    if (!auth.workspaces.some((item) => item.workspaceId === workspaceId)) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const projectRows = await db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    const projectIds = projectRows.map((row) => row.id);
    const projectName = new Map(projectRows.map((row) => [row.id, row.name]));

    const runs = projectIds.length
      ? await db
          .select({
            id: executions.id,
            projectId: executions.projectId,
            scheduleId: executions.scheduleId,
            status: executions.status,
            createdAt: executions.createdAt,
          })
          .from(executions)
          .where(
            and(
              inArray(executions.projectId, projectIds),
              inArray(executions.status, ["completed", "failed", "cancelled"]),
            ),
          )
          .orderBy(desc(executions.createdAt))
          .limit(15)
      : [];
    const runIds = runs.map((row) => row.id);
    const counts = runIds.length
      ? await db
          .select({
            executionId: executionCaseResults.executionId,
            status: executionCaseResults.status,
            count: sql<number>`count(*)::int`,
          })
          .from(executionCaseResults)
          .where(inArray(executionCaseResults.executionId, runIds))
          .groupBy(executionCaseResults.executionId, executionCaseResults.status)
      : [];
    const countMap = new Map<string, Record<string, number>>();
    for (const row of counts) {
      const bucket = countMap.get(row.executionId) ?? {};
      bucket[row.status] = Number(row.count);
      countMap.set(row.executionId, bucket);
    }

    const audits = await db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        resource: auditEvents.resource,
        metadata: auditEvents.metadata,
        createdAt: auditEvents.createdAt,
      })
      .from(auditEvents)
      .where(eq(auditEvents.workspaceId, workspaceId))
      .orderBy(desc(auditEvents.createdAt))
      .limit(10);
    const AUDIT_TITLE: Record<string, string> = {
      "project.updated": "更新项目",
      "project.deleted": "删除项目",
      "environment.created": "添加环境",
      "environment.deleted": "删除环境",
      "environment.account_saved": "保存测试账号",
      "plan.applied": "应用测试计划",
      "plan.rejected": "拒绝测试计划",
      "plan.usecase_added": "添加用例集",
      "test_case.created": "新建测试用例",
      "test_case.updated": "编辑测试用例",
      "test_case.deleted": "删除测试用例",
      "test_list.created": "创建测试列表",
      "schedule.created": "创建测试排期",
      "api_key.created": "创建 API 密钥",
      "api_key.revoked": "吊销 API 密钥",
    };

    const scheduleRows = await db
      .select({ id: schedules.id, recipients: schedules.recipients })
      .from(schedules)
      .where(eq(schedules.workspaceId, workspaceId));
    const recipientsBySchedule = new Map(
      scheduleRows.map((row) => [row.id, row.recipients ?? []]),
    );
    const visibleRuns = runs.filter((run) => {
      if (!run.scheduleId) return true;
      const recipients = recipientsBySchedule.get(run.scheduleId) ?? [];
      return recipients.length === 0 || recipients.includes(auth.user.id);
    });

    const items = [
      ...visibleRuns.map((run) => {
        const bucket = countMap.get(run.id) ?? {};
        const passed = bucket.passed ?? 0;
        const failed = bucket.failed ?? 0;
        return {
          id: `run:${run.id}`,
          kind: "run" as const,
          title: `运行完成 · ${projectName.get(run.projectId) ?? "项目"}`,
          detail: `${passed} 通过${failed ? ` · ${failed} 失败` : ""}`,
          level: failed > 0 ? ("fail" as const) : ("pass" as const),
          projectId: run.projectId,
          runId: run.id,
          at: run.createdAt.toISOString(),
        };
      }),
      ...audits.map((row) => ({
        id: `audit:${row.id}`,
        kind: "audit" as const,
        title: AUDIT_TITLE[row.action] ?? row.action,
        detail:
          typeof row.metadata?.name === "string"
            ? String(row.metadata.name)
            : row.resource
              ? projectName.get(row.resource) ?? ""
              : "",
        level: "info" as const,
        projectId: row.resource && projectName.has(row.resource) ? row.resource : null,
        runId: null,
        at: row.createdAt.toISOString(),
      })),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 25);

    return { items, now: new Date().toISOString() };
  });

  app.get("/v1/workspaces/:workspaceId/members", async (request, reply) => {
    const auth = request.auth!;
    const { workspaceId } = request.params as { workspaceId: string };
    if (!auth.workspaces.some((item) => item.workspaceId === workspaceId)) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const rows = await db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        role: memberships.role,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId))
      .limit(100);
    return rows;
  });

  app.get("/v1/workspaces/:workspaceId/usage", async (request, reply) => {
    const auth = request.auth!;
    const { workspaceId } = request.params as { workspaceId: string };
    if (!auth.workspaces.some((item) => item.workspaceId === workspaceId)) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const [projectCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    const projectIds = (
      await db.select({ id: projects.id }).from(projects).where(eq(projects.workspaceId, workspaceId))
    ).map((row) => row.id);
    const [sessionCount] = projectIds.length
      ? await db
          .select({ count: sql<number>`count(*)::int` })
          .from(agentSessions)
          .where(
            and(
              inArray(agentSessions.projectId, projectIds),
              eq(agentSessions.userId, auth.user.id),
            ),
          )
      : [{ count: 0 }];
    const [runCount] = projectIds.length
      ? await db
          .select({ count: sql<number>`count(*)::int` })
          .from(executions)
          .where(inArray(executions.projectId, projectIds))
      : [{ count: 0 }];
    const [caseCount] = projectIds.length
      ? await db
          .select({ count: sql<number>`count(*)::int` })
          .from(testCases)
          .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
          .innerJoin(plans, eq(plans.id, planVersions.planId))
          .where(inArray(plans.projectId, projectIds))
      : [{ count: 0 }];
    const [resultCount] = projectIds.length
      ? await db
          .select({ count: sql<number>`count(*)::int` })
          .from(executionCaseResults)
          .innerJoin(executions, eq(executions.id, executionCaseResults.executionId))
          .where(inArray(executions.projectId, projectIds))
      : [{ count: 0 }];
    const [repoCount] = projectIds.length
      ? await db
          .select({ count: sql<number>`count(*)::int` })
          .from(repoSnapshots)
          .where(inArray(repoSnapshots.projectId, projectIds))
      : [{ count: 0 }];

    return {
      projects: Number(projectCount?.count ?? 0),
      sessions: Number(sessionCount?.count ?? 0),
      runs: Number(runCount?.count ?? 0),
      repos: Number(repoCount?.count ?? 0),
      testCases: Number(caseCount?.count ?? 0),
      caseResults: Number(resultCount?.count ?? 0),
    };
  });
}
