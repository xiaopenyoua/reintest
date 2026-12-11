import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  executionCaseResults,
  executions,
  memberships,
  projects,
  schedules,
  testListItems,
  testLists,
  testListProjectEnvironments,
  users,
} from "@reintest/db";
import { db } from "../db.js";
import { logAudit } from "../audit.js";
import { requireWorkspaceRole } from "../auth.js";
import { dispatchCases, plannedCaseKeys } from "../run-dispatch.js";

const CreateScheduleBody = Type.Object({
  workspaceId: Type.String({ format: "uuid" }),
  name: Type.String({ minLength: 1, maxLength: 120 }),
  targetType: Type.Union([Type.Literal("list"), Type.Literal("project")]),
  targetId: Type.String({ format: "uuid" }),
  cadence: Type.Union([Type.Literal("hourly"), Type.Literal("daily"), Type.Literal("weekly")]),
  hour: Type.Optional(Type.Integer({ minimum: 0, maximum: 23 })),
  minute: Type.Optional(Type.Integer({ minimum: 0, maximum: 59 })),
  weekday: Type.Optional(Type.Integer({ minimum: 0, maximum: 6 })),
  timezone: Type.Optional(Type.String({ maxLength: 60 })),
  autoPauseAfter: Type.Optional(Type.Integer({ minimum: 0, maximum: 50 })),
  recipients: Type.Optional(Type.Array(Type.String({ format: "uuid" }), { maxItems: 50 })),
  environmentName: Type.Optional(Type.String({ maxLength: 60 })),
  enabled: Type.Optional(Type.Boolean()),
});

const UpdateScheduleBody = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  enabled: Type.Optional(Type.Boolean()),
  cadence: Type.Optional(
    Type.Union([Type.Literal("hourly"), Type.Literal("daily"), Type.Literal("weekly")]),
  ),
  hour: Type.Optional(Type.Integer({ minimum: 0, maximum: 23 })),
  minute: Type.Optional(Type.Integer({ minimum: 0, maximum: 59 })),
  weekday: Type.Optional(Type.Integer({ minimum: 0, maximum: 6 })),
  timezone: Type.Optional(Type.String({ maxLength: 60 })),
  autoPauseAfter: Type.Optional(Type.Integer({ minimum: 0, maximum: 50 })),
  recipients: Type.Optional(Type.Array(Type.String({ format: "uuid" }), { maxItems: 50 })),
});

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function zonedParts(date: Date, timeZone: string) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  });
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(date)) parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: Math.max(0, WEEKDAY_NAMES.indexOf(parts.weekday ?? "Sun")),
  };
}

function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = zonedParts(date, timeZone);
  return (
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) -
    date.getTime()
  );
}

function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const offset = zoneOffsetMs(new Date(naive), timeZone);
  const utc = naive - offset;
  const refined = zoneOffsetMs(new Date(utc), timeZone);
  return new Date(naive - refined);
}

export function computeNextRun(
  cadence: string,
  hour: number,
  minute: number,
  weekday: number,
  from: Date = new Date(),
  timezone = "Asia/Shanghai",
): Date {
  const local = zonedParts(from, timezone);
  if (cadence === "hourly") {
    let candidate = zonedTimeToUtc(local.year, local.month, local.day, local.hour, minute, timezone);
    if (candidate.getTime() <= from.getTime()) {
      candidate = zonedTimeToUtc(
        local.year,
        local.month,
        local.day,
        local.hour + 1,
        minute,
        timezone,
      );
    }
    return candidate;
  }
  if (cadence === "weekly") {
    let delta = (weekday - local.weekday + 7) % 7;
    let candidate = zonedTimeToUtc(
      local.year,
      local.month,
      local.day + delta,
      hour,
      minute,
      timezone,
    );
    if (candidate.getTime() <= from.getTime()) {
      delta += 7;
      candidate = zonedTimeToUtc(
        local.year,
        local.month,
        local.day + delta,
        hour,
        minute,
        timezone,
      );
    }
    return candidate;
  }
  let candidate = zonedTimeToUtc(local.year, local.month, local.day, hour, minute, timezone);
  if (candidate.getTime() <= from.getTime()) {
    candidate = zonedTimeToUtc(local.year, local.month, local.day + 1, hour, minute, timezone);
  }
  return candidate;
}

async function validateRecipients(
  workspaceId: string,
  recipients: string[],
): Promise<string[] | null> {
  const unique = [...new Set(recipients.filter(Boolean))];
  if (!unique.length) return [];
  const rows = await db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(eq(memberships.workspaceId, workspaceId));
  const allowed = new Set(rows.map((row) => row.userId));
  return unique.every((id) => allowed.has(id)) ? unique : null;
}

async function findSchedule(scheduleId: string, userId: string) {
  const rows = await db
    .select({ schedule: schedules })
    .from(schedules)
    .innerJoin(memberships, eq(memberships.workspaceId, schedules.workspaceId))
    .where(and(eq(schedules.id, scheduleId), eq(memberships.userId, userId)))
    .limit(1);
  return rows[0]?.schedule;
}

async function targetSummary(schedule: {
  targetType: string;
  targetId: string;
  workspaceId: string;
}): Promise<{ name: string; caseCount: number } | null> {
  if (schedule.targetType === "list") {
    const [list] = await db
      .select()
      .from(testLists)
      .where(
        and(
          eq(testLists.id, schedule.targetId),
          eq(testLists.workspaceId, schedule.workspaceId),
        ),
      )
      .limit(1);
    if (!list) return null;
    const [count] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(testListItems)
      .where(eq(testListItems.listId, list.id));
    return { name: list.name, caseCount: Number(count?.count ?? 0) };
  }
  const [project] = await db
    .select({ name: projects.name })
    .from(projects)
    .where(
      and(
        eq(projects.id, schedule.targetId),
        eq(projects.workspaceId, schedule.workspaceId),
      ),
    )
    .limit(1);
  if (!project) return null;
  const keys = await plannedCaseKeys(schedule.targetId);
  return { name: project.name, caseCount: keys.length };
}

export async function runSchedule(scheduleId: string): Promise<{
  executions: Array<{ projectId: string; executionId: string; cases: number }>;
  warning: string | null;
}> {
  const [schedule] = await db
    .select()
    .from(schedules)
    .where(eq(schedules.id, scheduleId))
    .limit(1);
  if (!schedule) return { executions: [], warning: "schedule_not_found" };

  const executions: Array<{ projectId: string; executionId: string; cases: number }> = [];
  let warning: string | null = null;
  const scheduleRunId = randomUUID();
  const actorSub = schedule.createdBy
    ? (
        await db
          .select({ keycloakSub: users.keycloakSub })
          .from(users)
          .where(eq(users.id, schedule.createdBy))
          .limit(1)
      )[0]?.keycloakSub ?? null
    : null;

  if (schedule.targetType === "list") {
    const items = await db
      .select()
      .from(testListItems)
      .where(eq(testListItems.listId, schedule.targetId));
    const pinRows = await db
      .select()
      .from(testListProjectEnvironments)
      .where(eq(testListProjectEnvironments.listId, schedule.targetId));
    const pinByProject = new Map(
      pinRows.map((row) => [row.projectId, row.environmentId]),
    );
    const byProject = new Map<string, string[]>();
    for (const item of items) {
      const keys = byProject.get(item.projectId) ?? [];
      keys.push(item.caseKey);
      byProject.set(item.projectId, keys);
    }
    for (const [projectId, caseKeys] of byProject) {
      const pinnedEnvironment = pinByProject.get(projectId) ?? null;
      const result = await dispatchCases(projectId, caseKeys, `schedule:${schedule.id}`, {
        source: "schedule",
        scheduleId: schedule.id,
        scheduleRunId,
        actorSub,
        ...(pinnedEnvironment
          ? { environmentId: pinnedEnvironment }
          : { environmentName: schedule.environmentName }),
      });
      if (result.execution) executions.push(result.execution);
      if (result.warning) warning = result.warning;
    }
  } else {
    const keys = await plannedCaseKeys(schedule.targetId);
    const result = await dispatchCases(schedule.targetId, keys, `schedule:${schedule.id}`, {
      source: "schedule",
      scheduleId: schedule.id,
      scheduleRunId,
      actorSub,
      environmentName: schedule.environmentName,
    });
    if (result.execution) executions.push(result.execution);
    if (result.warning) warning = result.warning;
  }

  const next = computeNextRun(
    schedule.cadence,
    schedule.hour,
    schedule.minute,
    schedule.weekday,
    new Date(),
    schedule.timezone,
  );
  await db
    .update(schedules)
    .set({ lastRunAt: new Date(), nextRunAt: next, updatedAt: new Date() })
    .where(eq(schedules.id, schedule.id));

  return { executions, warning };
}

async function evaluateAutoPause(schedule: {
  id: string;
  workspaceId: string;
  name: string;
  autoPauseAfter: number;
  consecutiveZeroPass: number;
  autoPauseArmedAt: Date | null;
  enabled: boolean;
}): Promise<boolean> {
  if (schedule.autoPauseAfter <= 0) return schedule.enabled;
  const executionsInFiring = await db
    .select({
      executionId: executions.id,
      scheduleRunId: executions.scheduleRunId,
      createdAt: executions.createdAt,
    })
    .from(executions)
    .where(
      and(
        eq(executions.scheduleId, schedule.id),
        sql`${executions.status} in ('completed','failed','cancelled')`,
      ),
    )
    .orderBy(asc(executions.createdAt))
    .limit(200);
  const armedAt = schedule.autoPauseArmedAt?.getTime() ?? 0;
  const firings = new Map<string, string[]>();
  for (const row of executionsInFiring) {
    if (!row.scheduleRunId) continue;
    if (row.createdAt.getTime() < armedAt) continue;
    const bucket = firings.get(row.scheduleRunId) ?? [];
    bucket.push(row.executionId);
    firings.set(row.scheduleRunId, bucket);
  }
  if (!firings.size) return schedule.enabled;

  const executionIds = [...firings.values()].flat();
  const counts = await db
    .select({
      executionId: executionCaseResults.executionId,
      status: executionCaseResults.status,
      count: sql<number>`count(*)::int`,
    })
    .from(executionCaseResults)
    .where(inArray(executionCaseResults.executionId, executionIds))
    .groupBy(executionCaseResults.executionId, executionCaseResults.status);
  const byExecution = new Map<string, Record<string, number>>();
  for (const row of counts) {
    const bucket = byExecution.get(row.executionId) ?? {};
    bucket[row.status] = Number(row.count);
    byExecution.set(row.executionId, bucket);
  }

  let trailingZero = 0;
  for (const executionIdsInFiring of [...firings.values()].reverse()) {
    let passed = 0;
    let total = 0;
    for (const executionId of executionIdsInFiring) {
      const bucket = byExecution.get(executionId) ?? {};
      passed += bucket.passed ?? 0;
      total += Object.values(bucket).reduce((sum, value) => sum + value, 0);
    }
    const zero = total > 0 && passed === 0;
    if (!zero) break;
    trailingZero += 1;
  }

  const paused = trailingZero >= schedule.autoPauseAfter;
  await db
    .update(schedules)
    .set({
      consecutiveZeroPass: trailingZero,
      enabled: paused ? false : schedule.enabled,
      updatedAt: new Date(),
    })
    .where(eq(schedules.id, schedule.id));
  if (paused) {
    await logAudit({
      workspaceId: schedule.workspaceId,
      action: "schedule.auto_paused",
      resource: schedule.id,
      metadata: {
        name: schedule.name,
        consecutiveZeroPass: trailingZero,
        autoPauseAfter: schedule.autoPauseAfter,
      },
    });
  }
  return paused ? false : schedule.enabled;
}

export async function tickSchedules(): Promise<void> {
  const due = await db
    .select()
    .from(schedules)
    .where(and(eq(schedules.enabled, true), sql`${schedules.nextRunAt} <= now()`))
    .orderBy(asc(schedules.nextRunAt))
    .limit(20);
  for (const schedule of due) {
    try {
      const enabled = await evaluateAutoPause(schedule);
      if (!enabled) continue;
      await runSchedule(schedule.id);
    } catch (error) {
      console.error("[api] schedule tick failed", schedule.id, error);
      await db
        .update(schedules)
        .set({
          nextRunAt: computeNextRun(
            schedule.cadence,
            schedule.hour,
            schedule.minute,
            schedule.weekday,
            new Date(),
            schedule.timezone,
          ),
        })
        .where(eq(schedules.id, schedule.id));
    }
  }
}

export async function scheduleRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/schedules", async (request, reply) => {
    const auth = request.auth!;
    const query = request.query as { workspaceId?: string };
    const workspaceId = query.workspaceId ?? auth.workspaces[0]?.workspaceId;
    if (!workspaceId) return reply.code(400).send({ error: "no_workspace" });
    if (!auth.workspaces.some((item) => item.workspaceId === workspaceId)) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const rows = await db
      .select()
      .from(schedules)
      .where(eq(schedules.workspaceId, workspaceId))
      .orderBy(asc(schedules.nextRunAt));
    const result = [];
    for (const row of rows) {
      const target = await targetSummary(row);
      result.push({
        id: row.id,
        name: row.name,
        targetType: row.targetType,
        targetId: row.targetId,
        targetName: target?.name ?? null,
        caseCount: target?.caseCount ?? 0,
        cadence: row.cadence,
        hour: row.hour,
        minute: row.minute,
        weekday: row.weekday,
        timezone: row.timezone,
        autoPauseAfter: row.autoPauseAfter,
        consecutiveZeroPass: row.consecutiveZeroPass,
        recipients: row.recipients,
        enabled: row.enabled,
        lastRunAt: row.lastRunAt?.toISOString() ?? null,
        nextRunAt: row.nextRunAt?.toISOString() ?? null,
      });
    }
    return result;
  });

  app.post(
    "/v1/schedules",
    { schema: { body: CreateScheduleBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const body = request.body as {
        workspaceId: string;
        name: string;
        targetType: "list" | "project";
        targetId: string;
        cadence: "hourly" | "daily" | "weekly";
        hour?: number;
        minute?: number;
        weekday?: number;
        timezone?: string;
        autoPauseAfter?: number;
        recipients?: string[];
        environmentName?: string;
        enabled?: boolean;
      };
      const membership = requireWorkspaceRole(auth, body.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const target = await targetSummary(body);
      if (!target) return reply.code(400).send({ error: "invalid_target" });

      const hour = body.hour ?? 9;
      const minute = body.minute ?? 0;
      const weekday = body.weekday ?? 1;
      const timezone = body.timezone ?? "Asia/Shanghai";
      const nextRunAt = computeNextRun(body.cadence, hour, minute, weekday, new Date(), timezone);
      const recipients = await validateRecipients(body.workspaceId, body.recipients ?? []);
      if (recipients === null) {
        return reply.code(400).send({ error: "invalid_recipients" });
      }
      const autoPauseAfter = body.autoPauseAfter ?? 0;

      const [created] = await db
        .insert(schedules)
        .values({
          workspaceId: body.workspaceId,
          name: body.name.trim(),
          targetType: body.targetType,
          targetId: body.targetId,
          cadence: body.cadence,
          hour,
          minute,
          weekday,
          timezone,
          autoPauseAfter,
          autoPauseArmedAt: autoPauseAfter > 0 ? new Date() : null,
          recipients,
          environmentName: body.environmentName ?? "default",
          enabled: body.enabled ?? true,
          nextRunAt,
          createdBy: auth.user.id,
        })
        .returning();
      if (!created) return reply.code(500).send({ error: "failed" });
      void logAudit({
        workspaceId: body.workspaceId,
        actorId: auth.user.id,
        action: "schedule.created",
        resource: created.id,
        metadata: { name: created.name },
      });
      return reply.code(201).send({
        id: created.id,
        name: created.name,
        nextRunAt: created.nextRunAt?.toISOString() ?? null,
      });
    },
  );

  app.patch(
    "/v1/schedules/:scheduleId",
    { schema: { body: UpdateScheduleBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { scheduleId } = request.params as { scheduleId: string };
      const schedule = await findSchedule(scheduleId, auth.user.id);
      if (!schedule) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, schedule.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const body = request.body as {
        name?: string;
        enabled?: boolean;
        cadence?: "hourly" | "daily" | "weekly";
        hour?: number;
        minute?: number;
        weekday?: number;
        timezone?: string;
        autoPauseAfter?: number;
        recipients?: string[];
      };
      const cadence = body.cadence ?? schedule.cadence;
      const hour = body.hour ?? schedule.hour;
      const minute = body.minute ?? schedule.minute;
      const weekday = body.weekday ?? schedule.weekday;
      const timezone = body.timezone ?? schedule.timezone;
      const recipients =
        body.recipients === undefined
          ? schedule.recipients
          : await validateRecipients(schedule.workspaceId, body.recipients);
      if (recipients === null) {
        return reply.code(400).send({ error: "invalid_recipients" });
      }
      const autoPauseAfter = body.autoPauseAfter ?? schedule.autoPauseAfter;
      const rearm =
        autoPauseAfter !== schedule.autoPauseAfter ||
        (body.enabled === true && !schedule.enabled);
      const [updated] = await db
        .update(schedules)
        .set({
          name: body.name?.trim() ?? schedule.name,
          enabled: body.enabled ?? schedule.enabled,
          cadence,
          hour,
          minute,
          weekday,
          timezone,
          autoPauseAfter,
          recipients,
          ...(rearm
            ? {
                consecutiveZeroPass: 0,
                autoPauseArmedAt: autoPauseAfter > 0 ? new Date() : null,
              }
            : {}),
          nextRunAt: computeNextRun(cadence, hour, minute, weekday, new Date(), timezone),
          updatedAt: new Date(),
        })
        .where(eq(schedules.id, scheduleId))
        .returning();
      return {
        id: updated?.id,
        enabled: updated?.enabled,
        nextRunAt: updated?.nextRunAt?.toISOString() ?? null,
      };
    },
  );

  app.delete("/v1/schedules/:scheduleId", async (request, reply) => {
    const auth = request.auth!;
    const { scheduleId } = request.params as { scheduleId: string };
    const schedule = await findSchedule(scheduleId, auth.user.id);
    if (!schedule) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, schedule.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });
    await db.delete(schedules).where(eq(schedules.id, scheduleId));
    void logAudit({
      workspaceId: schedule.workspaceId,
      actorId: auth.user.id,
      action: "schedule.deleted",
      resource: scheduleId,
      metadata: { name: schedule.name },
    });
    return { ok: true };
  });

  app.post("/v1/schedules/:scheduleId/run", async (request, reply) => {
    const auth = request.auth!;
    const { scheduleId } = request.params as { scheduleId: string };
    const schedule = await findSchedule(scheduleId, auth.user.id);
    if (!schedule) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, schedule.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });
    const result = await runSchedule(scheduleId);
    if (!result.executions.length) {
      return reply.code(400).send({ error: "no_matching_cases", warning: result.warning });
    }
    return reply.code(202).send(result);
  });

  app.get("/v1/schedules/:scheduleId/history", async (request, reply) => {
    const auth = request.auth!;
    const { scheduleId } = request.params as { scheduleId: string };
    const schedule = await findSchedule(scheduleId, auth.user.id);
    if (!schedule) return reply.code(404).send({ error: "not_found" });

    const rows = await db
      .select({
        id: executions.id,
        projectId: executions.projectId,
        projectName: projects.name,
        status: executions.status,
        expectedCount: executions.expectedCount,
        createdAt: executions.createdAt,
      })
      .from(executions)
      .innerJoin(projects, eq(projects.id, executions.projectId))
      .where(eq(executions.scheduleId, scheduleId))
      .orderBy(desc(executions.createdAt))
      .limit(20);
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
    return rows.map((row) => {
      const bucket = countsByExecution.get(row.id) ?? {};
      return {
        id: row.id,
        projectId: row.projectId,
        projectName: row.projectName,
        status: row.status,
        passed: bucket.passed ?? 0,
        failed: bucket.failed ?? 0,
        total: Object.values(bucket).reduce((sum, value) => sum + value, 0),
        createdAt: row.createdAt.toISOString(),
      };
    });
  });
}
