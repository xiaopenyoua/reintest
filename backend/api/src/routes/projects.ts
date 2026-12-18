import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  agentSessions,
  artifacts,
  auditEvents,
  environments,
  executionCaseResults,
  executions,
  healRuns,
  memberships,
  planVersions,
  plans,
  projectContext,
  projects,
  repoSnapshots,
  secrets,
  testCaseSteps,
  testCases,
  users,
} from "@reintest/db";
import type {
  ProjectConfidence,
  ProjectContextCategory,
  ProjectContextStatus,
  ProjectStatus,
  ProjectSummary,
} from "@reintest/shared";
import {
  PROJECT_CONTEXT_CATEGORIES,
  deriveSourceRef,
  deriveSummary,
} from "@reintest/shared";
import { caseSemanticHash } from "@reintest/shared/test-case-hash";
import { db } from "../db.js";
import { logAudit } from "../audit.js";
import { deleteProjectRows, finalizeDeletionCleanup } from "../deletion.js";
import { decryptSecret, encryptSecret } from "../crypto.js";
import { dispatchCasesWithCodegen } from "../run-dispatch.js";
import { requireWorkspaceRole } from "../auth.js";
import { buildRepoSnapshot } from "../gitea.js";
import { recordProjectSources } from "../project-sources.js";
import { sendCodegenRun } from "../queue.js";
import { classifyExecutionClasses } from "../scheduling.js";
import {
  diffPlanCases,
  groupStepsByCase,
  normalizePriority,
} from "../plan-cases.js";
const CreateProjectBody = Type.Object({
  workspaceId: Type.String({ format: "uuid" }),
  name: Type.String({ minLength: 1, maxLength: 120 }),
  baseUrl: Type.Optional(Type.String({ format: "uri" })),
});

const UpdateProjectBody = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  type: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
  settings: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});

const CreateEnvironmentBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 60 }),
  baseUrl: Type.Optional(Type.String({ maxLength: 500 })),
  variables: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});

const UpdateEnvironmentBody = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
  baseUrl: Type.Optional(Type.String({ maxLength: 500 })),
  variables: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});

const LinkRepoBody = Type.Object({
  fullName: Type.String({ pattern: "^[^/]+/[^/]+$" }),
});

const ApplyPlanBody = Type.Object({
  planVersionId: Type.String({ format: "uuid" }),
  caseKeys: Type.Optional(Type.Array(Type.String())),
  run: Type.Optional(Type.Boolean()),
  environmentId: Type.Optional(Type.String({ format: "uuid" })),
});

const RejectPlanBody = Type.Object({
  planVersionId: Type.String({ format: "uuid" }),
});

function toSummary(row: typeof projects.$inferSelect): ProjectSummary {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    type: row.type,
    status: row.status as ProjectStatus,
    instructions: row.instructions,
    settings: row.settings,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findProjectForUser(
  projectId: string,
  userId: string,
): Promise<typeof projects.$inferSelect | undefined> {
  const rows = await db
    .select({ project: projects })
    .from(projects)
    .innerJoin(memberships, eq(memberships.workspaceId, projects.workspaceId))
    .where(
      and(
        eq(projects.id, projectId),
        eq(memberships.userId, userId),
      ),
    )
    .limit(1);
  return rows[0]?.project;
}

export async function projectRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/projects", async (request, reply) => {
    const auth = request.auth!;
    const query = request.query as { workspaceId?: string };
    const workspaceId = query.workspaceId ?? auth.workspaces[0]?.workspaceId;
    if (!workspaceId) {
      return reply.code(400).send({ error: "no_workspace" });
    }
    if (!auth.workspaces.some((w) => w.workspaceId === workspaceId)) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const rows = await db
      .select()
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId))
      .orderBy(desc(projects.updatedAt));

    const projectIds = rows.map((row) => row.id);
    const creatorIds = [...new Set(rows.map((row) => row.createdBy).filter(Boolean))] as string[];
    const [latestRuns, creatorRows, caseCountRows, runCountRows] = await Promise.all([
      projectIds.length
        ? db
            .select({
              id: executions.id,
              projectId: executions.projectId,
              createdAt: executions.createdAt,
            })
            .from(executions)
            .where(inArray(executions.projectId, projectIds))
            .orderBy(desc(executions.createdAt))
        : Promise.resolve([]),
      creatorIds.length
        ? db
            .select({ id: users.id, name: users.name, email: users.email })
            .from(users)
            .where(inArray(users.id, creatorIds))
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
    ]);
    const latestByProject = new Map<string, { id: string; createdAt: Date }>();
    for (const run of latestRuns) {
      if (!latestByProject.has(run.projectId)) {
        latestByProject.set(run.projectId, { id: run.id, createdAt: run.createdAt });
      }
    }
    const latestIds = [...latestByProject.values()].map((run) => run.id);
    const resultCounts = latestIds.length
      ? await db
          .select({
            executionId: executionCaseResults.executionId,
            status: executionCaseResults.status,
            count: sql<number>`count(*)::int`,
          })
          .from(executionCaseResults)
          .where(inArray(executionCaseResults.executionId, latestIds))
          .groupBy(executionCaseResults.executionId, executionCaseResults.status)
      : [];
    const countsByExecution = new Map<string, Record<string, number>>();
    for (const row of resultCounts) {
      const bucket = countsByExecution.get(row.executionId) ?? {};
      bucket[row.status] = Number(row.count);
      countsByExecution.set(row.executionId, bucket);
    }
    const creatorName = new Map(
      creatorRows.map((row) => [row.id, row.name ?? row.email ?? null]),
    );
    const caseCountByProject = new Map(
      caseCountRows.map((row) => [row.projectId, Number(row.count)]),
    );
    const runCountByProject = new Map(
      runCountRows.map((row) => [row.projectId, Number(row.count)]),
    );

    return rows.map((row) => {
      const latest = latestByProject.get(row.id);
      const bucket = latest ? countsByExecution.get(latest.id) ?? {} : {};
      return {
        ...toSummary(row),
        source: "Web Portal",
        creatorName: row.createdBy ? creatorName.get(row.createdBy) ?? null : null,
        latestPassed: bucket.passed ?? 0,
        latestFailed: bucket.failed ?? 0,
        latestTotal: Object.values(bucket).reduce((sum, value) => sum + value, 0),
        lastRunAt: latest?.createdAt.toISOString() ?? null,
        caseCount: caseCountByProject.get(row.id) ?? 0,
        runCount: runCountByProject.get(row.id) ?? 0,
      };
    });
  });

  app.post(
    "/v1/projects",
    { schema: { body: CreateProjectBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const body = request.body as {
        workspaceId: string;
        name: string;
        baseUrl?: string;
      };

      const membership = requireWorkspaceRole(auth, body.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) {
        return reply.code(403).send({ error: "forbidden" });
      }

      const project = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(projects)
          .values({
            workspaceId: body.workspaceId,
            name: body.name.trim(),
            createdBy: auth.user.id,
          })
          .returning();
        if (!created) throw new Error("Failed to create project");

        if (body.baseUrl?.trim()) {
          await tx.insert(environments).values({
            projectId: created.id,
            name: "Default",
            baseUrl: body.baseUrl.trim(),
          });
        }
        return created;
      });

      return reply.code(201).send(toSummary(project));
    },
  );

  app.get("/v1/projects/:projectId", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    return toSummary(project);
  });

  app.get("/v1/projects/:projectId/audit", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const rows = await db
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
      .where(and(eq(auditEvents.workspaceId, project.workspaceId), eq(auditEvents.resource, projectId)))
      .orderBy(desc(auditEvents.createdAt))
      .limit(50);
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      metadata: row.metadata,
      actor: row.actorName ?? row.actorEmail ?? "成员",
      createdAt: row.createdAt.toISOString(),
    }));
  });

  app.patch(
    "/v1/projects/:projectId",
    { schema: { body: UpdateProjectBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId } = request.params as { projectId: string };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const body = request.body as {
        name?: string;
        type?: string;
        settings?: Record<string, unknown>;
      };
      const [updated] = await db
        .update(projects)
        .set({
          name: body.name?.trim() ?? project.name,
          type: body.type ?? project.type,
          settings: body.settings ? { ...project.settings, ...body.settings } : project.settings,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, projectId))
        .returning();
      if (updated) {
        void logAudit({
          workspaceId: project.workspaceId,
          actorId: auth.user.id,
          action: "project.updated",
          resource: projectId,
          metadata: { name: updated.name },
        });
      }
      return updated ? toSummary(updated) : reply.code(404).send({ error: "not_found" });
    },
  );

  // Only local test settings are writable.
  app.patch("/v1/projects/:projectId/settings", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, project.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });
    const body = (request.body ?? {}) as {
      settings?: Record<string, unknown>;
    };
    if (!body.settings || typeof body.settings !== "object") {
      return reply.code(400).send({ error: "settings_required" });
    }
    const [updated] = await db
      .update(projects)
      .set({
        settings: { ...project.settings, ...body.settings },
        updatedAt: new Date(),
      })
      .where(eq(projects.id, projectId))
      .returning();
    return updated ? toSummary(updated) : reply.code(404).send({ error: "not_found" });
  });

  app.post(
    "/v1/projects/:projectId/environments",
    { schema: { body: CreateEnvironmentBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId } = request.params as { projectId: string };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const body = request.body as {
        name: string;
        baseUrl?: string;
        variables?: Record<string, unknown>;
      };
      const [created] = await db
        .insert(environments)
        .values({
          projectId,
          name: body.name.trim(),
          baseUrl: body.baseUrl?.trim() ?? "",
          variables: body.variables ?? {},
        })
        .returning();
      if (!created) return reply.code(500).send({ error: "failed" });
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "environment.created",
        resource: projectId,
        metadata: { name: created.name },
      });
      return reply.code(201).send({
        id: created.id,
        name: created.name,
        baseUrl: created.baseUrl,
      });
    },
  );

  app.patch(
    "/v1/projects/:projectId/environments/:environmentId",
    { schema: { body: UpdateEnvironmentBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, environmentId } = request.params as {
        projectId: string;
        environmentId: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const body = request.body as {
        name?: string;
        baseUrl?: string;
        variables?: Record<string, unknown>;
      };
      const [updated] = await db
        .update(environments)
        .set({
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl.trim() } : {}),
          ...(body.variables !== undefined ? { variables: body.variables } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(environments.id, environmentId),
            eq(environments.projectId, projectId),
          ),
        )
        .returning();
      if (!updated) return reply.code(404).send({ error: "not_found" });
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "environment.updated",
        resource: projectId,
        metadata: { environmentId, name: updated.name },
      });
      return {
        id: updated.id,
        name: updated.name,
        baseUrl: updated.baseUrl,
        variables: updated.variables,
        authType: updated.authType,
      };
    },
  );

  app.delete("/v1/projects/:projectId/environments/:environmentId", async (request, reply) => {
    const auth = request.auth!;
    const { projectId, environmentId } = request.params as {
      projectId: string;
      environmentId: string;
    };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, project.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });
    await db
      .delete(environments)
      .where(and(eq(environments.id, environmentId), eq(environments.projectId, projectId)));
    void logAudit({
      workspaceId: project.workspaceId,
      actorId: auth.user.id,
      action: "environment.deleted",
      resource: projectId,
    });
    return { ok: true };
  });

  app.get(
    "/v1/projects/:projectId/environments/:environmentId/account",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, environmentId } = request.params as {
        projectId: string;
        environmentId: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const [environment] = await db
        .select()
        .from(environments)
        .where(
          and(
            eq(environments.id, environmentId),
            eq(environments.projectId, projectId),
          ),
        )
        .limit(1);
      if (!environment) return reply.code(404).send({ error: "not_found" });
      const rows = await db
        .select()
        .from(secrets)
        .where(eq(secrets.environmentId, environmentId));
      const usernameRow = rows.find((row) => row.kind === "username");
      const passwordRow = rows.find((row) => row.kind === "password");
      return {
        username: usernameRow
          ? decryptSecret(usernameRow.ciphertext, usernameRow.iv)
          : null,
        last4: passwordRow?.last4 ?? null,
        authType: environment.authType,
      };
    },
  );

  app.put(
    "/v1/projects/:projectId/environments/:environmentId/account",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, environmentId } = request.params as {
        projectId: string;
        environmentId: string;
      };
      const body = (request.body ?? {}) as {
        username?: string;
        password?: string;
      };
      const username = body.username?.trim() ?? "";
      const password = body.password ?? "";
      if (!username || !password) {
        return reply.code(400).send({ error: "username_and_password_required" });
      }
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const [environment] = await db
        .select()
        .from(environments)
        .where(
          and(
            eq(environments.id, environmentId),
            eq(environments.projectId, projectId),
          ),
        )
        .limit(1);
      if (!environment) return reply.code(404).send({ error: "not_found" });

      const encryptedUsername = encryptSecret(username);
      const encryptedPassword = encryptSecret(password);
      await db.transaction(async (tx) => {
        await tx.delete(secrets).where(eq(secrets.environmentId, environmentId));
        await tx.insert(secrets).values({
          workspaceId: project.workspaceId,
          environmentId,
          kind: "username",
          ciphertext: encryptedUsername.ciphertext,
          iv: encryptedUsername.iv,
        });
        await tx.insert(secrets).values({
          workspaceId: project.workspaceId,
          environmentId,
          kind: "password",
          ciphertext: encryptedPassword.ciphertext,
          iv: encryptedPassword.iv,
          last4: password.slice(-4),
        });
        await tx
          .update(environments)
          .set({ authType: "basic", updatedAt: new Date() })
          .where(eq(environments.id, environmentId));
      });
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "environment.account_saved",
        resource: projectId,
        metadata: { environmentId },
      });
      return { ok: true, username, last4: password.slice(-4) };
    },
  );

  app.delete(
    "/v1/projects/:projectId/environments/:environmentId/account",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, environmentId } = request.params as {
        projectId: string;
        environmentId: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      await db.delete(secrets).where(eq(secrets.environmentId, environmentId));
      await db
        .update(environments)
        .set({ authType: "none", updatedAt: new Date() })
        .where(
          and(
            eq(environments.id, environmentId),
            eq(environments.projectId, projectId),
          ),
        );
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "environment.account_removed",
        resource: projectId,
        metadata: { environmentId },
      });
      return { ok: true };
    },
  );

  app.get("/v1/projects/:projectId/environments", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const rows = await db
      .select()
      .from(environments)
      .where(eq(environments.projectId, projectId))
      .limit(10);
    const accountRows = rows.length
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
              rows.map((row) => row.id),
            ),
          )
      : [];
    return rows.map((row) => {
      const account = accountRows.filter((item) => item.environmentId === row.id);
      return {
        id: row.id,
        name: row.name,
        baseUrl: row.baseUrl,
        authType: row.authType,
        variables: row.variables,
        hasAccount: account.some((item) => item.kind === "username"),
        passwordLast4:
          account.find((item) => item.kind === "password")?.last4 ?? null,
      };
    });
  });

  app.get("/v1/projects/:projectId/outputs", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });

    const [latest] = await db
      .select()
      .from(executions)
      .where(eq(executions.projectId, projectId))
      .orderBy(desc(executions.createdAt))
      .limit(1);
    if (!latest) return { execution: null, artifacts: [] };

    const [artifactRows, results, environmentRows] = await Promise.all([
      db.select().from(artifacts).where(eq(artifacts.executionId, latest.id)),
      db
        .select({ status: executionCaseResults.status })
        .from(executionCaseResults)
        .where(eq(executionCaseResults.executionId, latest.id)),
      latest.environmentId
        ? db
            .select({ name: environments.name })
            .from(environments)
            .where(eq(environments.id, latest.environmentId))
            .limit(1)
        : Promise.resolve([]),
    ]);

    const total = results.length;
    const passed = results.filter((row) => row.status === "passed").length;
    const failed = results.filter((row) => row.status === "failed").length;
    const blocked = results.filter((row) => row.status === "skipped").length;

    return {
      execution: {
        id: latest.id,
        status: latest.status,
        runSource: latest.runSource,
        environmentName: environmentRows[0]?.name || "default",
        total,
        passed,
        failed,
        blocked,
        createdAt: latest.createdAt.toISOString(),
      },
      artifacts: artifactRows.map((row) => ({
        id: row.id,
        kind: row.kind,
        path: row.path,
        mime: row.mime,
      })),
    };
  });

  app.post(
    "/v1/projects/:projectId/repo",
    { schema: { body: LinkRepoBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId } = request.params as { projectId: string };
      const { fullName } = request.body as { fullName: string };

      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });

      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const snapshot = await buildRepoSnapshot(fullName);
      const [row] = await db
        .insert(repoSnapshots)
        .values({
          projectId,
          repoFullName: snapshot.repoFullName,
          defaultBranch: snapshot.defaultBranch,
          commitSha: snapshot.commitSha,
          tree: snapshot.tree,
          summary: snapshot.summary,
        })
        .returning();
      await recordProjectSources(db, {
        projectId,
        repoFullName: snapshot.repoFullName,
        repoMeta: {
          defaultBranch: snapshot.defaultBranch,
          commitSha: snapshot.commitSha,
        },
        createdBy: auth.user.id,
      }).catch((error) =>
        request.log.warn(
          { err: error, projectId, repo: snapshot.repoFullName },
          "failed to record repository source",
        ),
      );

      return reply.code(201).send({
        projectId,
        repoFullName: snapshot.repoFullName,
        defaultBranch: snapshot.defaultBranch,
        commitSha: snapshot.commitSha,
        summary: snapshot.summary,
        snapshotId: row?.id,
      });
    },
  );

  app.get("/v1/projects/:projectId/repo", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });

    const rows = await db
      .select()
      .from(repoSnapshots)
      .where(eq(repoSnapshots.projectId, projectId))
      .orderBy(desc(repoSnapshots.createdAt))
      .limit(1);

    if (!rows[0]) return { summary: null };
    return {
      id: rows[0].id,
      repoFullName: rows[0].repoFullName,
      defaultBranch: rows[0].defaultBranch,
      commitSha: rows[0].commitSha,
      summary: rows[0].summary,
      createdAt: rows[0].createdAt.toISOString(),
    };
  });
  app.patch("/v1/projects/:projectId/test-cases/:caseKey", async (request, reply) => {
    const auth = request.auth!;
    const { projectId, caseKey } = request.params as {
      projectId: string;
      caseKey: string;
    };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, project.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });

    const body = (request.body ?? {}) as {
      title?: string;
      description?: string | null;
      priority?: string;
      runSettings?: Record<string, unknown> | null;
      steps?: Array<{ type?: string; description?: string }>;
    };

    const [plan] = await db
      .select()
      .from(plans)
      .where(eq(plans.projectId, projectId))
      .limit(1);
    if (!plan) return reply.code(404).send({ error: "no_plan" });
    const versions = await db
      .select()
      .from(planVersions)
      .where(eq(planVersions.planId, plan.id))
      .orderBy(desc(planVersions.version))
      .limit(5);
    const active =
      versions.find(
        (version) => version.version === plan.activeVersion && version.status === "applied",
      ) ?? versions[0];
    if (!active) return reply.code(404).send({ error: "no_plan" });

    const [testCase] = await db
      .select()
      .from(testCases)
      .where(
        and(
          eq(testCases.planVersionId, active.id),
          eq(testCases.caseKey, caseKey),
        ),
      )
      .limit(1);
    if (!testCase) return reply.code(404).send({ error: "not_found" });

    const existingSteps = await db
      .select()
      .from(testCaseSteps)
      .where(eq(testCaseSteps.testCaseId, testCase.id))
      .orderBy(testCaseSteps.stepIndex);

    const nextTitle = body.title?.trim() || testCase.title;
    const nextDescription =
      body.description === undefined
        ? testCase.description
        : body.description?.toString().trim() || null;
    const nextSteps: Array<{ type: string; description: string }> = Array.isArray(
      body.steps,
    )
      ? body.steps
          .map((step) => ({
            type: step.type === "assertion" ? "assertion" : "action",
            description: String(step.description ?? "").trim(),
          }))
          .filter((step) => step.description.length > 0)
      : existingSteps.map((step) => ({
          type: step.type,
          description: step.description,
        }));
    const nextSemanticHash = caseSemanticHash({
      title: nextTitle,
      description: nextDescription,
      steps: nextSteps,
    });
    // Runtime knobs (runSettings) and priority are excluded from the hash. Only
    // a changed natural-language definition invalidates the compiled script.
    // A legacy row with no stored hash keeps its script; the hash is adopted
    // below, mirroring the codegen reuse rule.
    const hashChanged =
      testCase.semanticHash !== null &&
      testCase.semanticHash !== nextSemanticHash;

    await db.transaction(async (tx) => {
      await tx
        .update(testCases)
        .set({
          title: nextTitle,
          description: nextDescription,
          priority: normalizePriority(body.priority) ?? testCase.priority,
          runSettings:
            body.runSettings === undefined ? testCase.runSettings : body.runSettings,
          semanticHash: nextSemanticHash,
          ...(hashChanged
            ? { generatedCode: null, codeGeneratedAt: null }
            : {}),
        })
        .where(eq(testCases.id, testCase.id));
      if (Array.isArray(body.steps)) {
        await tx.delete(testCaseSteps).where(eq(testCaseSteps.testCaseId, testCase.id));
        for (const [index, step] of nextSteps.entries()) {
          await tx.insert(testCaseSteps).values({
            testCaseId: testCase.id,
            stepIndex: index,
            type: step.type,
            description: step.description,
          });
        }
      }
    });

    void logAudit({
      workspaceId: project.workspaceId,
      actorId: auth.user.id,
      action: "test_case.updated",
      resource: projectId,
      metadata: { caseKey },
    });
    return { ok: true, caseKey };
  });

  app.get(
    "/v1/projects/:projectId/test-cases/:caseKey/code",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, caseKey } = request.params as {
        projectId: string;
        caseKey: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const [plan] = await db.select().from(plans).where(eq(plans.projectId, projectId)).limit(1);
      if (!plan) return reply.code(404).send({ error: "no_plan" });
      const versions = await db
        .select()
        .from(planVersions)
        .where(eq(planVersions.planId, plan.id))
        .orderBy(desc(planVersions.version))
        .limit(5);
      const active = versions.find(
        (version) => version.version === plan.activeVersion && version.status === "applied",
      );
      if (!active) return reply.code(404).send({ error: "no_plan" });
      const [testCase] = await db
        .select()
        .from(testCases)
        .where(and(eq(testCases.planVersionId, active.id), eq(testCases.caseKey, caseKey)))
        .limit(1);
      if (!testCase) return reply.code(404).send({ error: "not_found" });
      return {
        code: testCase.generatedCode ?? null,
        generatedAt: testCase.codeGeneratedAt?.toISOString() ?? null,
      };
    },
  );

  app.delete(
    "/v1/projects/:projectId/test-cases/:caseKey",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, caseKey } = request.params as {
        projectId: string;
        caseKey: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const [plan] = await db
        .select()
        .from(plans)
        .where(eq(plans.projectId, projectId))
        .limit(1);
      if (!plan) return reply.code(404).send({ error: "no_plan" });
      const versions = await db
        .select()
        .from(planVersions)
        .where(eq(planVersions.planId, plan.id))
        .orderBy(desc(planVersions.version))
        .limit(5);
      const active =
        versions.find(
          (version) =>
            version.version === plan.activeVersion && version.status === "applied",
        ) ?? versions[0];
      if (!active) return reply.code(404).send({ error: "no_plan" });

      const [testCase] = await db
        .select()
        .from(testCases)
        .where(
          and(
            eq(testCases.planVersionId, active.id),
            eq(testCases.caseKey, caseKey),
          ),
        )
        .limit(1);
      if (!testCase) return reply.code(404).send({ error: "not_found" });

      await db.delete(testCases).where(eq(testCases.id, testCase.id));
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "test_case.deleted",
        resource: projectId,
        metadata: { caseKey },
      });
      return { ok: true, caseKey };
    },
  );

  app.post(
    "/v1/projects/:projectId/test-cases/:caseKey/run",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, caseKey } = request.params as {
        projectId: string;
        caseKey: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const body = (request.body ?? {}) as {
        environmentId?: string;
        environmentName?: string;
      };
      const dispatch = await dispatchCasesWithCodegen(
        projectId,
        [caseKey],
        `case:${caseKey}`,
        {
          environmentId: body.environmentId,
          environmentName: body.environmentName,
        },
      );
      if (!dispatch.ok) {
        return reply
          .code(dispatch.error === "environment_required" ? 400 : 400)
          .send({ error: dispatch.error });
      }
      const { result } = dispatch;
      void Promise.allSettled(
        result.groups.map((group, index) =>
          sendCodegenRun({
            workspaceId: project.workspaceId,
            projectId,
            executionId: result.executionId,
            groupKey: group.groupKey,
            chainId: `${result.executionId}:chain:${index}`,
            baseUrl: result.baseUrl,
            environmentId: result.environmentId,
            classMeta: {
              accessMode: group.class.accessMode,
              resources: group.class.resources,
              dependsOn: group.class.dependsOn,
            },
            cases: group.cases.map((item) => ({
              caseKey: item.caseKey,
              resultId: item.resultId,
              testCaseId: item.testCaseId,
              steps: item.steps,
            })),
          }),
        ),
      );
      return reply.code(202).send({
        execution: {
          projectId,
          executionId: result.executionId,
          cases: result.cases.length,
          environmentId: result.environmentId,
          environmentName: result.environmentName,
        },
        warning: null,
      });
    },
  );

  app.post("/v1/projects/:projectId/test-cases/run", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const body = (request.body ?? {}) as {
      caseKeys?: string[];
      environmentId?: string;
    };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, project.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });
    const keys = (body.caseKeys ?? []).filter((key) => typeof key === "string");
    if (!keys.length) return reply.code(400).send({ error: "no_cases" });
    const dispatch = await dispatchCasesWithCodegen(
      projectId,
      keys,
      `selected:${randomUUID()}`,
      {
        environmentId: body.environmentId,
      },
    );
    if (!dispatch.ok) return reply.code(400).send({ error: dispatch.error });
    const { result } = dispatch;
    void Promise.allSettled(
      result.groups.map((group, index) =>
        sendCodegenRun({
          workspaceId: project.workspaceId,
          projectId,
          executionId: result.executionId,
          groupKey: group.groupKey,
          chainId: `${result.executionId}:chain:${index}`,
          baseUrl: result.baseUrl,
          environmentId: result.environmentId,
          classMeta: {
            accessMode: group.class.accessMode,
            resources: group.class.resources,
            dependsOn: group.class.dependsOn,
          },
          cases: group.cases.map((item) => ({
            caseKey: item.caseKey,
            resultId: item.resultId,
            testCaseId: item.testCaseId,
            steps: item.steps,
          })),
        }),
      ),
    );
    return reply.code(202).send({
      execution: {
        projectId,
        executionId: result.executionId,
        cases: result.cases.length,
        environmentId: result.environmentId,
        environmentName: result.environmentName,
      },
      warning: null,
    });
  });

  app.post("/v1/projects/:projectId/test-cases", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const body = (request.body ?? {}) as {
      title?: string;
      description?: string | null;
      priority?: string;
      categorySlug?: string | null;
      categoryName?: string | null;
      runSettings?: Record<string, unknown> | null;
      steps?: Array<{ type?: string; description?: string }>;
    };
    const title = body.title?.trim();
    if (!title) return reply.code(400).send({ error: "title_required" });
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, project.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });

    const [plan] = await db
      .select()
      .from(plans)
      .where(eq(plans.projectId, projectId))
      .limit(1);
    if (!plan) return reply.code(404).send({ error: "no_plan" });
    const versions = await db
      .select()
      .from(planVersions)
      .where(eq(planVersions.planId, plan.id))
      .orderBy(desc(planVersions.version))
      .limit(5);
    const active =
      versions.find(
        (version) =>
          version.version === plan.activeVersion && version.status === "applied",
      ) ?? versions[0];
    if (!active) return reply.code(404).send({ error: "no_plan" });

    const existing = await db
      .select({ categorySlug: testCases.categorySlug })
      .from(testCases)
      .where(eq(testCases.planVersionId, active.id))
      .limit(50);
    const categorySlug =
      body.categorySlug?.trim() ||
      existing.find((row) => row.categorySlug)?.categorySlug ||
      "tests";
    const caseKey = `case-${randomUUID().slice(0, 8)}`;
    const categoryName = body.categoryName?.trim();
    if (categoryName) {
      const strategy = (active.strategy ?? {}) as {
        categories?: Array<{ slug: string; name: string; caseKeys?: string[] }>;
      };
      const categories = [...(strategy.categories ?? [])];
      if (!categories.some((category) => category.slug === categorySlug)) {
        categories.push({ slug: categorySlug, name: categoryName, caseKeys: [] });
      }
      await db
        .update(planVersions)
        .set({ strategy: { ...strategy, categories } })
        .where(eq(planVersions.id, active.id));
    }

    await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(testCases)
        .values({
          planVersionId: active.id,
          caseKey,
          slug: caseKey,
          title,
          description: body.description?.toString().trim() || null,
          priority: normalizePriority(body.priority) ?? "Medium",
          categorySlug,
          runSettings: body.runSettings ?? null,
        })
        .returning();
      if (!created) throw new Error("failed to create test case");
      for (const [index, step] of (body.steps ?? []).entries()) {
        const description = String(step.description ?? "").trim();
        if (!description) continue;
        await tx.insert(testCaseSteps).values({
          testCaseId: created.id,
          stepIndex: index,
          type: step.type === "assertion" ? "assertion" : "action",
          description,
        });
      }
    });

    void logAudit({
      workspaceId: project.workspaceId,
      actorId: auth.user.id,
      action: "test_case.created",
      resource: projectId,
      metadata: { caseKey, title },
    });
    return reply.code(201).send({ ok: true, caseKey });
  });

  app.post("/v1/projects/:projectId/plan/edits", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const body = (request.body ?? {}) as {
      planVersionId?: string;
      categories?: Array<{ slug?: string; name?: string }>;
      cases?: Array<{
        caseKey?: string;
        title?: string;
        description?: string | null;
        priority?: string;
        categorySlug?: string | null;
        steps?: Array<{ type?: string; description?: string }>;
      }>;
      pruneMissing?: boolean;
      removedCaseKeys?: string[];
    };
    const cases = Array.isArray(body.cases) ? body.cases : [];
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, project.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });

    const [plan] = await db
      .select()
      .from(plans)
      .where(eq(plans.projectId, projectId))
      .limit(1);
    if (!plan) return reply.code(404).send({ error: "no_plan" });
    const versions = await db
      .select()
      .from(planVersions)
      .where(eq(planVersions.planId, plan.id))
      .orderBy(desc(planVersions.version))
      .limit(5);
    let active =
      versions.find(
        (version) =>
          version.version === plan.activeVersion && version.status === "applied",
      ) ?? versions[0];
    if (body.planVersionId) {
      const [requested] = await db
        .select()
        .from(planVersions)
        .where(
          and(eq(planVersions.id, body.planVersionId), eq(planVersions.planId, plan.id)),
        )
        .limit(1);
      if (!requested) return reply.code(404).send({ error: "plan_version_not_found" });
      if (
        requested.status !== "applied" ||
        requested.version !== plan.activeVersion
      ) {
        return reply.code(409).send({ error: "plan_version_conflict" });
      }
      active = requested;
    }
    if (!active) return reply.code(404).send({ error: "no_plan" });

    const prepared = cases
      .filter((item) => item.caseKey && item.title?.trim())
      .map((item) => ({
        caseKey: String(item.caseKey),
        title: String(item.title).trim(),
        description: item.description?.toString().trim() || null,
        priority: normalizePriority(item.priority) ?? "Medium",
        categorySlug: item.categorySlug?.trim() || null,
        steps: (item.steps ?? [])
          .map((step) => ({
            type: step.type === "assertion" ? "assertion" : "action",
            description: String(step.description ?? "").trim(),
          }))
          .filter((step) => step.description),
      }));
    const keepKeys = prepared.map((item) => item.caseKey);
    let removedCaseKeys: string[] = [];

    await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(testCases)
        .where(eq(testCases.planVersionId, active.id));
      const existingByKey = new Map(existing.map((row) => [row.caseKey, row]));

      for (const item of prepared) {
        const current = existingByKey.get(item.caseKey);
        if (current) {
          await tx
            .update(testCases)
            .set({
              title: item.title,
              description: item.description,
              priority: item.priority,
              categorySlug: item.categorySlug ?? current.categorySlug,
            })
            .where(eq(testCases.id, current.id));
          await tx.delete(testCaseSteps).where(eq(testCaseSteps.testCaseId, current.id));
          for (const [index, step] of item.steps.entries()) {
            await tx.insert(testCaseSteps).values({
              testCaseId: current.id,
              stepIndex: index,
              type: step.type,
              description: step.description,
            });
          }
        } else {
          const [created] = await tx
            .insert(testCases)
            .values({
              planVersionId: active.id,
              caseKey: item.caseKey,
              slug: item.caseKey,
              title: item.title,
              description: item.description,
              priority: item.priority,
              categorySlug: item.categorySlug,
            })
            .returning();
          if (!created) throw new Error("failed to create test case");
          for (const [index, step] of item.steps.entries()) {
            await tx.insert(testCaseSteps).values({
              testCaseId: created.id,
              stepIndex: index,
              type: step.type,
              description: step.description,
            });
          }
        }
      }

      if (Array.isArray(body.removedCaseKeys) && body.removedCaseKeys.length) {
        const removed = existing.filter((row) =>
          body.removedCaseKeys!.includes(row.caseKey),
        );
        removedCaseKeys = removed.map((row) => row.caseKey);
        for (const row of removed) {
          await tx.delete(testCases).where(eq(testCases.id, row.id));
        }
      } else if (body.pruneMissing) {
        const keep = new Set(keepKeys);
        const toDelete = existing.filter((row) => !keep.has(row.caseKey));
        removedCaseKeys = toDelete.map((row) => row.caseKey);
        for (const row of toDelete) {
          await tx.delete(testCases).where(eq(testCases.id, row.id));
        }
      }

      if (Array.isArray(body.categories)) {
        const categories = body.categories
          .filter((category) => category.name?.trim() && category.slug?.trim())
          .map((category) => ({
            slug: String(category.slug),
            name: String(category.name).trim(),
            caseKeys: [],
          }));
        const strategy = (active.strategy ?? {}) as Record<string, unknown>;
        await tx
          .update(planVersions)
          .set({ strategy: { ...strategy, categories } })
          .where(eq(planVersions.id, active.id));
      }
    });

    void logAudit({
      workspaceId: project.workspaceId,
      actorId: auth.user.id,
      action: "plan.edited",
      resource: projectId,
      metadata: { cases: prepared.length },
    });
    return { ok: true, cases: prepared.length };
  });

  app.get("/v1/projects/:projectId/plan", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });

    const [plan] = await db
      .select()
      .from(plans)
      .where(eq(plans.projectId, projectId))
      .limit(1);
    if (!plan) {
      return { planVersionId: null, version: 0, status: "none", strategy: null, cases: [] };
    }

    const versions = await db
      .select()
      .from(planVersions)
      .where(eq(planVersions.planId, plan.id))
      .orderBy(desc(planVersions.version))
      .limit(5);
    const active = versions.find(
      (version) => version.version === plan.activeVersion && version.status === "applied",
    );
    const newerProposed = versions.find(
      (version) =>
        version.status === "proposed" &&
        version.version > (plan.activeVersion ?? 0),
    );
    const selected = newerProposed ?? active ?? versions[0];
    if (!selected) {
      return { planVersionId: null, version: 0, status: "none", strategy: null, cases: [] };
    }

    const previousVersionId =
      selected.status === "proposed" && active && active.id !== selected.id
        ? active.id
        : null;
    const [cases, previousCases] = await Promise.all([
      db
        .select({
          id: testCases.id,
          caseKey: testCases.caseKey,
          slug: testCases.slug,
          title: testCases.title,
          description: testCases.description,
          priority: testCases.priority,
          categorySlug: testCases.categorySlug,
          runSettings: testCases.runSettings,
          isIntegration: testCases.isIntegration,
        })
        .from(testCases)
        .where(eq(testCases.planVersionId, selected.id))
        .limit(100),
      previousVersionId
        ? db
            .select({
              id: testCases.id,
              caseKey: testCases.caseKey,
              title: testCases.title,
              priority: testCases.priority,
              description: testCases.description,
            })
            .from(testCases)
            .where(eq(testCases.planVersionId, previousVersionId))
            .limit(100)
        : Promise.resolve(null),
    ]);

    const caseIds = [
      ...new Set([...cases, ...(previousCases ?? [])].map((row) => row.id)),
    ];
    const stepRows = caseIds.length
      ? await db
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

    let diff: ReturnType<typeof diffPlanCases>["diff"] | null = null;
    let changeByKey = new Map<string, "added" | "changed" | "unchanged">();
    if (previousCases) {
      ({ diff, changeByKey } = diffPlanCases(previousCases, cases, stepsByCase));
    }

    const resultCases = cases.map((testCase) => ({
      caseKey: testCase.caseKey,
      slug: testCase.slug,
      title: testCase.title,
      description: testCase.description,
      priority: normalizePriority(testCase.priority),
      categorySlug: testCase.categorySlug,
      runSettings: testCase.runSettings ?? null,
      isIntegration: testCase.isIntegration,
      change: changeByKey.get(testCase.caseKey) ?? null,
      steps: stepsByCase.get(testCase.id) ?? [],
    }));

    return {
      planVersionId: selected.id,
      version: selected.version,
      status: selected.status,
      strategy: selected.strategy,
      diff,
      cases: resultCases,
    };
  });


  app.get("/v1/projects/:projectId/test-cases", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });

    const [plan] = await db
      .select()
      .from(plans)
      .where(eq(plans.projectId, projectId))
      .limit(1);
    if (!plan) return { cases: [], lastRunAt: null };

    const versions = await db
      .select()
      .from(planVersions)
      .where(eq(planVersions.planId, plan.id))
      .orderBy(desc(planVersions.version))
      .limit(5);
    const active =
      versions.find(
        (version) => version.version === plan.activeVersion && version.status === "applied",
      ) ?? versions[0];
    if (!active) return { cases: [], lastRunAt: null };

    const [caseRows, recentRuns] = await Promise.all([
      db
        .select({
          id: testCases.id,
          caseKey: testCases.caseKey,
          title: testCases.title,
          description: testCases.description,
          priority: testCases.priority,
          categorySlug: testCases.categorySlug,
          codeGeneratedAt: testCases.codeGeneratedAt,
        })
        .from(testCases)
        .where(eq(testCases.planVersionId, active.id))
        .limit(200),
      db
        .select({ id: executions.id, createdAt: executions.createdAt })
        .from(executions)
        .where(eq(executions.projectId, projectId))
        .orderBy(desc(executions.createdAt))
        .limit(20),
    ]);
    const recentRunOrder = new Map(recentRuns.map((run, index) => [run.id, index]));
    const [results, stepRows] = await Promise.all([
      recentRuns.length
        ? db
            .select({
              executionId: executionCaseResults.executionId,
              caseKey: executionCaseResults.caseKey,
              status: executionCaseResults.status,
              updatedAt: executionCaseResults.updatedAt,
            })
            .from(executionCaseResults)
            .where(
              inArray(
                executionCaseResults.executionId,
                recentRuns.map((run) => run.id),
              ),
            )
        : Promise.resolve([]),
      caseRows.length
        ? db
            .select({
              testCaseId: testCaseSteps.testCaseId,
              type: testCaseSteps.type,
              description: testCaseSteps.description,
            })
            .from(testCaseSteps)
            .where(
              inArray(
                testCaseSteps.testCaseId,
                caseRows.map((row) => row.id),
              ),
            )
            .orderBy(testCaseSteps.stepIndex)
        : Promise.resolve([]),
    ]);
    results.sort((left, right) => {
      const runDiff =
        (recentRunOrder.get(left.executionId) ?? 999) -
        (recentRunOrder.get(right.executionId) ?? 999);
      if (runDiff !== 0) return runDiff;
      return right.updatedAt.getTime() - left.updatedAt.getTime();
    });
    const resultByKey = new Map<string, (typeof results)[number]>();
    for (const row of results) {
      if (!resultByKey.has(row.caseKey)) resultByKey.set(row.caseKey, row);
    }
    const categoryNames = new Map(
      (
        (active.strategy as {
          categories?: Array<{ slug: string; name: string }>;
        } | null)?.categories ?? []
      ).map((category) => [category.slug, category.name]),
    );
    const stepsByCase = groupStepsByCase(stepRows);

    return {
      lastRunAt: recentRuns[0]?.createdAt.toISOString() ?? null,
      cases: caseRows.map((testCase) => ({
        caseKey: testCase.caseKey,
        title: testCase.title,
        description: testCase.description,
        priority: normalizePriority(testCase.priority),
        categorySlug: testCase.categorySlug,
        categoryName: testCase.categorySlug
          ? categoryNames.get(testCase.categorySlug) ?? null
          : null,
        steps: stepsByCase.get(testCase.id) ?? [],
        codeGeneratedAt: testCase.codeGeneratedAt?.toISOString() ?? null,
        status: resultByKey.get(testCase.caseKey)?.status ?? "not_run",
        statusAt: resultByKey.get(testCase.caseKey)?.updatedAt?.toISOString() ?? null,
      })),
    };
  });

  app.post(
    "/v1/projects/:projectId/plan/reject",
    { schema: { body: RejectPlanBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId } = request.params as { projectId: string };
      const { planVersionId } = request.body as { planVersionId: string };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const updated = await db
        .update(planVersions)
        .set({ status: "archived" })
        .where(
          and(
            eq(planVersions.id, planVersionId),
            eq(planVersions.status, "proposed"),
            eq(
              planVersions.planId,
              db
                .select({ id: plans.id })
                .from(plans)
                .where(eq(plans.projectId, projectId))
                .limit(1),
            ),
          ),
        )
        .returning();
      if (updated.length > 0) {
        const awaitingHeals = await db
          .select()
          .from(healRuns)
          .where(
            and(
              eq(healRuns.planVersionId, planVersionId),
              eq(healRuns.status, "awaiting_approval"),
            ),
          );
        for (const heal of awaitingHeals) {
          await db
            .update(healRuns)
            .set({
              status: "skipped",
              reason: `${heal.reason ?? ""}\n用户拒绝了修改建议。`.trim(),
              updatedAt: new Date(),
            })
            .where(eq(healRuns.id, heal.id));
        }
        void logAudit({
          workspaceId: project.workspaceId,
          actorId: auth.user.id,
          action: "plan.rejected",
          resource: projectId,
          metadata: { planVersionId },
        });
      }
      return { planVersionId, rejected: updated.length > 0 };
    },
  );

  app.post(
    "/v1/projects/:projectId/plan/apply",
    { schema: { body: ApplyPlanBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId } = request.params as { projectId: string };
      const body = request.body as {
        planVersionId: string;
        caseKeys?: string[];
        run?: boolean;
        environmentId?: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const shouldRun = body.run ?? Boolean(project.settings?.autoRunOnApply);
      const result = await db.transaction(async (tx) => {
        const [version] = await tx
          .select({ version: planVersions, plan: plans })
          .from(planVersions)
          .innerJoin(plans, eq(plans.id, planVersions.planId))
          .where(
            and(
              eq(planVersions.id, body.planVersionId),
              eq(plans.projectId, projectId),
            ),
          )
          .limit(1);
        if (!version) return { kind: "not_found" as const };
        if (version.version.status === "archived") {
          return { kind: "conflict" as const, status: version.version.status };
        }

        const allCases = await tx
          .select()
          .from(testCases)
          .where(eq(testCases.planVersionId, version.version.id));
        const selectedCases = body.caseKeys?.length
          ? allCases.filter((item) => body.caseKeys!.includes(item.caseKey))
          : allCases;

        await tx
          .update(planVersions)
          .set({ status: "archived" })
          .where(
            and(
              eq(planVersions.planId, version.plan.id),
              eq(planVersions.status, "applied"),
            ),
          );
        await tx
          .update(planVersions)
          .set({ status: "applied" })
          .where(eq(planVersions.id, version.version.id));
        await tx
          .update(plans)
          .set({
            activeVersion: version.version.version,
            activeHash: version.version.hash,
            updatedAt: new Date(),
          })
          .where(eq(plans.id, version.plan.id));

        if (!shouldRun || selectedCases.length === 0) {
          const awaitingHeals = await tx
            .select()
            .from(healRuns)
            .where(
              and(
                eq(healRuns.projectId, projectId),
                eq(healRuns.planVersionId, version.version.id),
                eq(healRuns.status, "awaiting_approval"),
              ),
            );
          for (const heal of awaitingHeals) {
            if (!selectedCases.some((item) => item.caseKey === heal.caseKey)) continue;
            await tx
              .update(healRuns)
              .set({
                status: "completed",
                reason: `${heal.reason ?? ""}\n已应用修改（未运行验证）。`.trim(),
                updatedAt: new Date(),
              })
              .where(eq(healRuns.id, heal.id));
          }
          return {
            kind: "ok" as const,
            executionId: null,
            environmentId: null,
            cases: selectedCases.map((item) => ({ caseKey: item.caseKey, resultId: null })),
          };
        }

        const environmentRows = await tx
          .select()
          .from(environments)
          .where(eq(environments.projectId, projectId));
        let environment = body.environmentId
          ? environmentRows.find((row) => row.id === body.environmentId)
          : environmentRows.length === 1
            ? environmentRows[0]
            : undefined;
        if (body.environmentId && !environment) {
          return { kind: "environment_not_found" as const };
        }
        if (!environment) {
          return { kind: "environment_required" as const };
        }
        const [execution] = await tx
          .insert(executions)
          .values({
            projectId,
            environmentId: environment?.id ?? null,
            status: "dispatching",
            expectedCount: selectedCases.length,
            idempotencyKey: `plan:${version.version.id}:${randomUUID()}`,
          })
          .returning();
        if (!execution) throw new Error("failed to create execution");

        const createdResults = [];
        for (const testCase of selectedCases) {
          const [caseResult] = await tx
            .insert(executionCaseResults)
            .values({
              executionId: execution.id,
              caseKey: testCase.caseKey,
              status: "pending",
            })
            .returning();
          if (!caseResult) throw new Error("failed to create case result");
          createdResults.push({
            caseKey: testCase.caseKey,
            resultId: caseResult.id,
            testCaseId: testCase.id,
            categorySlug: testCase.categorySlug,
          });
        }
        const stepsByCase = new Map(
          await Promise.all(
            selectedCases.map(async (testCase) => {
              const steps = await tx
                .select()
                .from(testCaseSteps)
                .where(eq(testCaseSteps.testCaseId, testCase.id))
                .orderBy(testCaseSteps.stepIndex);
              return [
                testCase.id,
                steps.map((step) => ({ type: step.type, description: step.description })),
              ] as const;
            }),
          ),
        );
        const selectedById = new Map(
          selectedCases.map((testCase) => [testCase.id, testCase]),
        );
        const { chains, classes } = classifyExecutionClasses(
          createdResults.map((item) => {
            const testCase = selectedById.get(item.testCaseId);
            return {
              caseKey: item.caseKey,
              testCaseId: item.testCaseId,
              resultId: item.resultId,
              categorySlug: item.categorySlug,
              title: testCase?.title ?? item.caseKey,
              runSettings: testCase?.runSettings ?? null,
              steps: stepsByCase.get(item.testCaseId) ?? [],
            };
          }),
        );
        await tx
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
          })
          .where(eq(executions.id, execution.id));
        const awaitingHeals = await tx
          .select()
          .from(healRuns)
          .where(
            and(
              eq(healRuns.projectId, projectId),
              eq(healRuns.planVersionId, version.version.id),
              eq(healRuns.status, "awaiting_approval"),
            ),
          );
        for (const heal of awaitingHeals) {
          const result = createdResults.find((item) => item.caseKey === heal.caseKey);
          if (!result) continue;
          await tx
            .update(healRuns)
            .set({
              status: "verifying",
              verifyExecutionId: execution.id,
              verifyCaseResultId: result.resultId,
              error: null,
              updatedAt: new Date(),
            })
            .where(eq(healRuns.id, heal.id));
        }
        return {
          kind: "ok" as const,
          executionId: execution.id,
          cases: createdResults,
          baseUrl: environment?.baseUrl ?? "",
          environmentId: environment?.id ?? null,
          groups: chains.map((chain) => {
            const meta = classes.find((item) => item.groupKey === chain.groupKey);
            return {
              groupKey: chain.groupKey,
              classMeta: meta
                ? {
                    accessMode: meta.accessMode,
                    resources: meta.resources,
                    dependsOn: meta.dependsOn,
                  }
                : null,
              cases: chain.cases.map((item) => ({
                caseKey: item.caseKey,
                resultId: item.resultId,
                testCaseId: item.testCaseId,
                steps: item.steps,
              })),
            };
          }),
        };
      });

      if (result.kind === "not_found") {
        return reply.code(404).send({ error: "plan_version_not_found" });
      }
      if (result.kind === "conflict") {
        return reply.code(409).send({ error: "plan_version_conflict", status: result.status });
      }
      if (result.kind === "environment_required") {
        return reply.code(400).send({ error: "environment_required" });
      }
      if (result.kind === "environment_not_found") {
        return reply.code(404).send({ error: "environment_not_found" });
      }
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "plan.applied",
        resource: projectId,
        metadata: { cases: result.cases.length, ran: Boolean(result.executionId) },
      });
      const enqueueWarning: string | null = null;
      if (result.executionId && "groups" in result) {
        // Queue in the background so the browser can open the run tab as soon
        // as the execution row exists; the UI already shows pending cases.
        void Promise.allSettled(
          result.groups.map((group, groupIndex) =>
            sendCodegenRun({
              workspaceId: project.workspaceId,
              projectId,
              executionId: result.executionId,
              groupKey: group.groupKey,
              chainId: `${result.executionId}:chain:${groupIndex}`,
              baseUrl: result.baseUrl,
              environmentId: result.environmentId,
              classMeta: group.classMeta ?? undefined,
              cases: group.cases,
            }),
          ),
        ).then((enqueued) => {
          for (const [index, outcome] of enqueued.entries()) {
            if (outcome.status === "rejected") {
              request.log.error(
                { err: outcome.reason, groupKey: result.groups[index]?.groupKey },
                "failed to enqueue codegen",
              );
            }
          }
        });
      }

      return reply.code(202).send({
        planVersionId: body.planVersionId,
        executionId: result.executionId,
        cases: result.cases,
        warning: enqueueWarning,
      });
    },
  );

  // ---- Project context (memory) -------------------------------------------
  // The agents read active entries every turn. Humans can read everything and
  // edit/accept proposals in project settings.

  const CONTEXT_STATUSES: ProjectContextStatus[] = [
    "active",
    "proposed",
    "rejected",
    "stale",
    "archived",
  ];
  const CONTEXT_CONFIDENCES: ProjectConfidence[] = [
    "verified",
    "observed",
    "hypothesis",
  ];

  const contextBody = (body: unknown) => {
    const raw = (body ?? {}) as Record<string, unknown>;
    const category = String(raw.category ?? "");
    if (!(PROJECT_CONTEXT_CATEGORIES as readonly string[]).includes(category)) {
      return { error: "invalid_category" as const };
    }
    const title = String(raw.title ?? "").trim();
    const content = String(raw.content ?? "").trim();
    if (!title || title.length > 120) return { error: "invalid_title" as const };
    if (!content || content.length > 4000) return { error: "invalid_content" as const };
    const status = raw.status;
    const normalizedStatus: ProjectContextStatus = CONTEXT_STATUSES.includes(
      status as ProjectContextStatus,
    )
      ? (status as ProjectContextStatus)
      : "active";
    const summary =
      typeof raw.summary === "string" ? raw.summary.trim() : undefined;
    if (summary && summary.length > 200) return { error: "invalid_summary" as const };
    const sourceRef =
      typeof raw.sourceRef === "string" ? raw.sourceRef.trim() : undefined;
    if (sourceRef && sourceRef.length > 500) {
      return { error: "invalid_source_ref" as const };
    }
    const confidence = CONTEXT_CONFIDENCES.includes(
      raw.confidence as ProjectConfidence,
    )
      ? (raw.confidence as ProjectConfidence)
      : undefined;
    return {
      category: category as ProjectContextCategory,
      title,
      content,
      status: normalizedStatus,
      summary,
      sourceRef,
      confidence,
    };
  };

  const toContextEntry = (row: typeof projectContext.$inferSelect) => ({
    id: row.id,
    projectId: row.projectId,
    category: row.category,
    title: row.title,
    content: row.content,
    summary: row.summary,
    sourceRef: row.sourceRef,
    confidence: row.confidence,
    lastVerifiedAt: row.lastVerifiedAt ? row.lastVerifiedAt.toISOString() : null,
    status: row.status,
    source: row.source,
    agentKey: row.agentKey,
    version: row.version,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

  app.get("/v1/projects/:projectId/context", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const rows = await db
      .select()
      .from(projectContext)
      .where(eq(projectContext.projectId, projectId))
      .orderBy(projectContext.category, projectContext.title);
    return { entries: rows.map(toContextEntry) };
  });

  app.post("/v1/projects/:projectId/context", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, project.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });
    const parsed = contextBody(request.body);
    if ("error" in parsed) return reply.code(400).send({ error: parsed.error });

    const now = new Date();
    const [existing] = await db
      .select()
      .from(projectContext)
      .where(
        and(
          eq(projectContext.projectId, projectId),
          eq(projectContext.category, parsed.category),
          eq(projectContext.title, parsed.title),
          eq(projectContext.status, parsed.status),
        ),
      )
      .limit(1);
    const summary = parsed.summary || deriveSummary(parsed.content);
    const confidence: ProjectConfidence = parsed.confidence ?? "verified";
    const lastVerifiedAt = confidence === "hypothesis" ? null : now;
    const sourceRef =
      parsed.sourceRef ?? deriveSourceRef(parsed.content) ?? existing?.sourceRef ?? null;
    const [row] = existing
      ? await db
          .update(projectContext)
          .set({
            content: parsed.content,
            summary,
            sourceRef,
            confidence,
            lastVerifiedAt,
            status: parsed.status,
            source: "user",
            version: existing.version + 1,
            updatedAt: now,
          })
          .where(eq(projectContext.id, existing.id))
          .returning()
      : await db
          .insert(projectContext)
          .values({
            projectId,
            category: parsed.category,
            title: parsed.title,
            content: parsed.content,
            summary,
            sourceRef,
            confidence,
            lastVerifiedAt,
            status: parsed.status,
            source: "user",
            createdBy: auth.user.id,
          })
          .returning();
    if (!row) return reply.code(500).send({ error: "context_write_failed" });
    void logAudit({
      workspaceId: project.workspaceId,
      actorId: auth.user.id,
      action: existing ? "project_context.update" : "project_context.create",
      resource: `project_context:${row.id}`,
      metadata: { category: row.category, title: row.title },
    });
    return reply.code(existing ? 200 : 201).send(toContextEntry(row));
  });

  app.patch(
    "/v1/projects/:projectId/context/:entryId",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, entryId } = request.params as {
        projectId: string;
        entryId: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const [existing] = await db
        .select()
        .from(projectContext)
        .where(
          and(
            eq(projectContext.id, entryId),
            eq(projectContext.projectId, projectId),
          ),
        )
        .limit(1);
      if (!existing) return reply.code(404).send({ error: "not_found" });
      const body = (request.body ?? {}) as {
        category?: unknown;
        title?: unknown;
        content?: unknown;
        summary?: unknown;
        sourceRef?: unknown;
        confidence?: unknown;
        status?: unknown;
        expectedVersion?: unknown;
      };
      if (
        body.expectedVersion !== undefined &&
        Number(body.expectedVersion) !== existing.version
      ) {
        return reply.code(409).send({ error: "version_conflict" });
      }
      const category =
        body.category === undefined ? existing.category : String(body.category);
      if (!(PROJECT_CONTEXT_CATEGORIES as readonly string[]).includes(category)) {
        return reply.code(400).send({ error: "invalid_category" });
      }
      const title =
        body.title === undefined ? existing.title : String(body.title).trim();
      if (!title || title.length > 120) {
        return reply.code(400).send({ error: "invalid_title" });
      }
      const content =
        body.content === undefined ? existing.content : String(body.content).trim();
      if (!content || content.length > 4000) {
        return reply.code(400).send({ error: "invalid_content" });
      }
      const summary =
        typeof body.summary === "string"
          ? body.summary.trim()
          : deriveSummary(content);
      if (summary.length > 200) return reply.code(400).send({ error: "invalid_summary" });
      const sourceRef =
        typeof body.sourceRef === "string"
          ? body.sourceRef.trim() || null
          : (deriveSourceRef(content) ?? existing.sourceRef);
      if (sourceRef && sourceRef.length > 500) {
        return reply.code(400).send({ error: "invalid_source_ref" });
      }
      const status: ProjectContextStatus = CONTEXT_STATUSES.includes(
        body.status as ProjectContextStatus,
      )
        ? (body.status as ProjectContextStatus)
        : (existing.status as ProjectContextStatus);
      const confidence: ProjectConfidence = CONTEXT_CONFIDENCES.includes(
        body.confidence as ProjectConfidence,
      )
        ? (body.confidence as ProjectConfidence)
        : existing.confidence === "hypothesis"
          ? "verified"
          : (existing.confidence as ProjectConfidence);
      const now = new Date();
      const [row] = await db
        .update(projectContext)
        .set({
          category,
          title,
          content,
          summary,
          sourceRef,
          confidence,
          lastVerifiedAt: confidence === "hypothesis" ? null : now,
          status,
          source: "user",
          version: existing.version + 1,
          updatedAt: now,
        })
        .where(eq(projectContext.id, existing.id))
        .returning();
      if (!row) return reply.code(500).send({ error: "context_write_failed" });
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "project_context.update",
        resource: `project_context:${row.id}`,
        metadata: { category: row.category, title: row.title },
      });
      return toContextEntry(row);
    },
  );

  app.post(
    "/v1/projects/:projectId/context/:entryId/accept",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, entryId } = request.params as {
        projectId: string;
        entryId: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const [proposal] = await db
        .select()
        .from(projectContext)
        .where(
          and(
            eq(projectContext.id, entryId),
            eq(projectContext.projectId, projectId),
          ),
        )
        .limit(1);
      if (!proposal) return reply.code(404).send({ error: "not_found" });
      if (proposal.status !== "proposed") {
        return reply.code(409).send({ error: "not_proposed" });
      }
      const now = new Date();
      const row = await db.transaction(async (tx) => {
        const [active] = await tx
          .select()
          .from(projectContext)
          .where(
            and(
              eq(projectContext.projectId, projectId),
              eq(projectContext.category, proposal.category),
              eq(projectContext.title, proposal.title),
              eq(projectContext.status, "active"),
            ),
          )
          .limit(1);
        if (active) {
          await tx
            .update(projectContext)
            .set({ status: "archived", updatedAt: now })
            .where(eq(projectContext.id, active.id));
        }
        const [updated] = await tx
          .update(projectContext)
          .set({
            status: "active",
            confidence: "verified",
            lastVerifiedAt: now,
            reviewedBy: auth.user.id,
            reviewedAt: now,
            version: proposal.version + 1,
            updatedAt: now,
          })
          .where(eq(projectContext.id, proposal.id))
          .returning();
        return updated ?? null;
      });
      if (!row) return reply.code(500).send({ error: "context_write_failed" });
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "project_context.accept",
        resource: `project_context:${row.id}`,
        metadata: { category: row.category, title: row.title },
      });
      return toContextEntry(row);
    },
  );

  app.post(
    "/v1/projects/:projectId/context/:entryId/reject",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, entryId } = request.params as {
        projectId: string;
        entryId: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const [proposal] = await db
        .select()
        .from(projectContext)
        .where(
          and(
            eq(projectContext.id, entryId),
            eq(projectContext.projectId, projectId),
          ),
        )
        .limit(1);
      if (!proposal) return reply.code(404).send({ error: "not_found" });
      if (proposal.status !== "proposed") {
        return reply.code(409).send({ error: "not_proposed" });
      }
      const now = new Date();
      const [row] = await db
        .update(projectContext)
        .set({
          status: "rejected",
          reviewedBy: auth.user.id,
          reviewedAt: now,
          version: proposal.version + 1,
          updatedAt: now,
        })
        .where(eq(projectContext.id, proposal.id))
        .returning();
      if (!row) return reply.code(500).send({ error: "context_write_failed" });
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "project_context.reject",
        resource: `project_context:${row.id}`,
        metadata: { category: row.category, title: row.title },
      });
      return toContextEntry(row);
    },
  );

  app.delete(
    "/v1/projects/:projectId/context/:entryId",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, entryId } = request.params as {
        projectId: string;
        entryId: string;
      };
      const project = await findProjectForUser(projectId, auth.user.id);
      if (!project) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const now = new Date();
      const [row] = await db
        .update(projectContext)
        .set({
          status: "archived",
          reviewedBy: auth.user.id,
          reviewedAt: now,
          version: sql`${projectContext.version} + 1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(projectContext.id, entryId),
            eq(projectContext.projectId, projectId),
          ),
        )
        .returning({ id: projectContext.id });
      if (!row) return reply.code(404).send({ error: "not_found" });
      void logAudit({
        workspaceId: project.workspaceId,
        actorId: auth.user.id,
        action: "project_context.delete",
        resource: `project_context:${row.id}`,
        metadata: { soft: true },
      });
      return reply.code(204).send();
    },
  );

  app.delete("/v1/projects/:projectId", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const project = await findProjectForUser(projectId, auth.user.id);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const membership = auth.workspaces.find(
      (workspace) => workspace.workspaceId === project.workspaceId,
    );
    if (!membership || !["owner", "admin"].includes(membership.role)) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const cleanup = await db.transaction((tx) =>
      deleteProjectRows(tx, projectId, project.workspaceId),
    );
    await finalizeDeletionCleanup(cleanup);
    void logAudit({
      workspaceId: project.workspaceId,
      actorId: auth.user.id,
      action: "project.deleted",
      resource: projectId,
      metadata: { name: project.name },
    });
    return { ok: true };
  });
}
