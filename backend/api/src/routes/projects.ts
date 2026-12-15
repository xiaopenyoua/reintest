import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  artifacts,
  auditEvents,
  environments,
  executionCaseResults,
  executionTouches,
  executions,
  healRuns,
  memberships,
  planVersions,
  plans,
  projectContext,
  projects,
  repoSnapshots,
  resultSteps,
  secrets,
  testCaseSteps,
  testCases,
  users,
  workspaces,
} from "@reintest/db";
import type {
  ProjectContextCategory,
  ProjectContextStatus,
  ProjectStatus,
  ProjectSummary,
} from "@reintest/shared";
import { PROJECT_CONTEXT_CATEGORIES } from "@reintest/shared";
import { caseSemanticHash } from "@reintest/shared/test-case-hash";
import { db } from "../db.js";
import { logAudit } from "../audit.js";
import { decryptSecret, encryptSecret } from "../crypto.js";
import { dispatchCases, dispatchCasesWithCodegen } from "../run-dispatch.js";
import { requireWorkspaceRole } from "../auth.js";
import { buildRepoSnapshot } from "../gitea.js";
import { sendCodegenRun } from "../queue.js";
import { buildExecutionChains, classifyExecutionClasses } from "../scheduling.js";
import { isApiKeyRequest, teamActor } from "../team/actor.js";
import { syncProjectsForWorkspace } from "../team/projection.js";
import {
  syncActiveCasesNow,
  syncCaseNow,
  syncExecutionNow,
  triggerCaseReconcile,
} from "../team/dispatcher.js";
import { teamEnv } from "../team/env.js";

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

function normalizePriority(value: string | null | undefined): string | null | undefined {
  if (!value) return value;
  const map: Record<string, string> = {
    P0: "High",
    P1: "Medium",
    P2: "Low",
    high: "High",
    medium: "Medium",
    low: "Low",
    高: "High",
    中: "Medium",
    低: "Low",
  };
  return map[value] ?? value;
}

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
        eq(projects.teamPresent, true),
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
    // Team linkage is temporarily disabled: serve the locally projected rows.
    if (teamEnv.enabled) {
      if (isApiKeyRequest(request)) {
        return reply.code(403).send({ error: "team_jwt_required" });
      }
      const actor = teamActor(request);
      if (!actor?.token) {
        return reply.code(403).send({ error: "team_jwt_required" });
      }

      const [workspace] = await db
        .select({ id: workspaces.id, slug: workspaces.teamWorkspaceSlug })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .limit(1);
      if (!workspace?.slug) {
        return reply.code(502).send({ error: "team_unavailable" });
      }
      try {
        await syncProjectsForWorkspace(actor.token, actor.sub, {
          id: workspace.id,
          slug: workspace.slug,
        });
      } catch (error) {
        request.log.warn({ err: error }, "team project sync failed");
        return reply.code(502).send({ error: "team_unavailable" });
      }
    }

    const rows = await db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          eq(projects.teamPresent, true),
        ),
      )
      .orderBy(desc(projects.updatedAt));

    const projectIds = rows.map((row) => row.id);
    const latestRuns = projectIds.length
      ? await db
          .select({
            id: executions.id,
            projectId: executions.projectId,
            createdAt: executions.createdAt,
          })
          .from(executions)
          .where(inArray(executions.projectId, projectIds))
          .orderBy(desc(executions.createdAt))
      : [];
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
    const creatorIds = [...new Set(rows.map((row) => row.createdBy).filter(Boolean))] as string[];
    const creators = creatorIds.length
      ? await db
          .select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(inArray(users.id, creatorIds))
      : [];
    const creatorName = new Map(
      creators.map((row) => [row.id, row.name ?? row.email ?? null]),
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
      };
    });
  });

  // team owns projects; reintest reads them through and never creates them.
  app.post("/v1/projects", async (_request, reply) =>
    reply.code(405).send({ error: "read_only" }),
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

  app.patch("/v1/projects/:projectId", async (_request, reply) =>
    reply.code(405).send({ error: "read_only" }),
  );

  // Only local test settings are writable; team owns name/type/visibility.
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
    const actor = teamActor(request);
    if (actor) {
      await syncCaseNow(actor, projectId, project.workspaceId, caseKey, "upsert");
    }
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

  app.post(
    "/v1/projects/:projectId/test-cases/:caseKey/code",
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId, caseKey } = request.params as {
        projectId: string;
        caseKey: string;
      };
      const body = (request.body ?? {}) as {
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

      try {
        const [plan] = await db
          .select()
          .from(plans)
          .where(eq(plans.projectId, projectId))
          .limit(1);
        if (!plan) return reply.code(404).send({ error: "no_plan" });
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
        if (!active) return reply.code(404).send({ error: "no_plan" });
        const [testCase] = await db
          .select()
          .from(testCases)
          .where(and(eq(testCases.planVersionId, active.id), eq(testCases.caseKey, caseKey)))
          .limit(1);
        if (!testCase) return reply.code(404).send({ error: "not_found" });
        if (testCase.generatedCode) {
          return {
            code: testCase.generatedCode,
            generatedAt: testCase.codeGeneratedAt?.toISOString() ?? null,
            pending: false,
          };
        }
        const environmentRows = await db
          .select()
          .from(environments)
          .where(eq(environments.projectId, projectId));
        const environment = body.environmentId
          ? environmentRows.find((row) => row.id === body.environmentId)
          : environmentRows[0];
        const [execution] = await db
          .insert(executions)
          .values({
            projectId,
            environmentId: environment?.id ?? null,
            status: "dispatching",
            expectedCount: 1,
            idempotencyKey: `code:${testCase.id}:${randomUUID()}`,
          })
          .returning();
        if (!execution) return reply.code(500).send({ error: "execution_failed" });
        const [caseResult] = await db
          .insert(executionCaseResults)
          .values({
            executionId: execution.id,
            caseKey: testCase.caseKey,
            status: "pending",
          })
          .returning();
        if (!caseResult) return reply.code(500).send({ error: "execution_failed" });
        const steps = await db
          .select()
          .from(testCaseSteps)
          .where(eq(testCaseSteps.testCaseId, testCase.id))
          .orderBy(testCaseSteps.stepIndex);
        await sendCodegenRun({
          workspaceId: project.workspaceId,
          projectId,
          executionId: execution.id,
          groupKey: testCase.categorySlug ?? "default",
          chainId: `case:${testCase.caseKey}`,
          baseUrl: environment?.baseUrl ?? "",
          environmentId: environment?.id ?? null,
          cases: [
            {
              caseKey: testCase.caseKey,
              resultId: caseResult.id,
              testCaseId: testCase.id,
              steps: steps.map((step) => ({
                type: step.type,
                description: step.description,
              })),
            },
          ],
        });
        void logAudit({
          workspaceId: project.workspaceId,
          actorId: auth.user.id,
          action: "test_case.code_requested",
          resource: projectId,
          metadata: { caseKey },
        });
        return reply.code(202).send({
          code: null,
          generatedAt: null,
          pending: true,
          executionId: execution.id,
        });
      } catch (error) {
        request.log.error({ err: error, caseKey }, "test code generation failed");
        return reply.code(502).send({
          error: "codegen_failed",
          message: error instanceof Error ? error.message : String(error),
        });
      }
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
      const actor = teamActor(request);
      if (actor) {
        await syncCaseNow(actor, projectId, project.workspaceId, caseKey, "delete");
      }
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
      const actor = teamActor(request);
      const dispatch = await dispatchCasesWithCodegen(
        projectId,
        [caseKey],
        `case:${caseKey}`,
        {
          environmentId: body.environmentId,
          environmentName: body.environmentName,
          actorSub: actor?.sub ?? null,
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
      if (actor) {
        await syncExecutionNow(
          actor,
          projectId,
          project.workspaceId,
          result.executionId,
        );
      }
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
    const actor = teamActor(request);
    const dispatch = await dispatchCasesWithCodegen(
      projectId,
      keys,
      `selected:${randomUUID()}`,
      {
        environmentId: body.environmentId,
        actorSub: actor?.sub ?? null,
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
    if (actor) {
      await syncExecutionNow(
        actor,
        projectId,
        project.workspaceId,
        result.executionId,
      );
    }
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
    const actor = teamActor(request);
    if (actor) {
      await syncCaseNow(actor, projectId, project.workspaceId, caseKey, "upsert");
    }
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
    const actor = teamActor(request);
    if (actor) {
      await syncActiveCasesNow(
        actor,
        projectId,
        project.workspaceId,
        removedCaseKeys,
      );
    }
    return { ok: true, cases: prepared.length };
  });

  app.post("/v1/projects/:projectId/plan/categories", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const body = (request.body ?? {}) as { name?: string; slug?: string };
    const name = body.name?.trim();
    if (!name) return reply.code(400).send({ error: "name_required" });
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

    const slug =
      body.slug?.trim() ||
      `${name
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
        .replace(/^-+|-+$/g, "") || "usecase"}-${randomUUID().slice(0, 4)}`;
    const strategy = (active.strategy ?? {}) as {
      categories?: Array<{ slug: string; name: string; caseKeys?: string[] }>;
    };
    const categories = [...(strategy.categories ?? [])];
    if (!categories.some((category) => category.slug === slug)) {
      categories.push({ slug, name, caseKeys: [] });
    }
    await db
      .update(planVersions)
      .set({ strategy: { ...strategy, categories } })
      .where(eq(planVersions.id, active.id));

    void logAudit({
      workspaceId: project.workspaceId,
      actorId: auth.user.id,
      action: "plan.usecase_added",
      resource: projectId,
      metadata: { name, slug },
    });
    return reply.code(201).send({ ok: true, slug, name });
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

    // Read paths are the only place a live user JWT is guaranteed. Reconcile
    // the team mirror here (throttled) so cases removed by a plan version
    // switch in older builds are cleaned up without a manual migration.
    // Viewers must not issue team writes.
    const actor = teamActor(request);
    const canWrite = requireWorkspaceRole(auth, project.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (actor && canWrite) {
      triggerCaseReconcile(actor, projectId, project.workspaceId);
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

    const cases = await db
      .select()
      .from(testCases)
      .where(eq(testCases.planVersionId, selected.id))
      .limit(100);

    const signature = async (versionId: string) => {
      const rows = await db
        .select()
        .from(testCases)
        .where(eq(testCases.planVersionId, versionId))
        .limit(100);
      const map = new Map<string, string>();
      for (const row of rows) {
        const steps = await db
          .select({
            type: testCaseSteps.type,
            description: testCaseSteps.description,
          })
          .from(testCaseSteps)
          .where(eq(testCaseSteps.testCaseId, row.id))
          .orderBy(testCaseSteps.stepIndex);
        map.set(
          row.caseKey,
          JSON.stringify({
            title: row.title,
            priority: row.priority,
            description: row.description,
            steps,
          }),
        );
      }
      return map;
    };
    let diff: {
      added: number;
      changed: number;
      removed: number;
      unchanged: number;
      removedKeys: string[];
    } | null = null;
    const changeByKey = new Map<string, "added" | "changed" | "unchanged">();
    if (selected.status === "proposed" && active && active.id !== selected.id) {
      const previous = await signature(active.id);
      const next = await signature(selected.id);
      const removedKeys = [...previous.keys()].filter((key) => !next.has(key));
      let added = 0;
      let changed = 0;
      let unchanged = 0;
      for (const [key, value] of next) {
        if (!previous.has(key)) {
          added += 1;
          changeByKey.set(key, "added");
        } else if (previous.get(key) !== value) {
          changed += 1;
          changeByKey.set(key, "changed");
        } else {
          unchanged += 1;
          changeByKey.set(key, "unchanged");
        }
      }
      diff = { added, changed, removed: removedKeys.length, unchanged, removedKeys };
      for (const key of removedKeys) changeByKey.set(key, "unchanged");
    }

    const resultCases = [];
    for (const testCase of cases) {
      const steps = await db
        .select()
        .from(testCaseSteps)
        .where(eq(testCaseSteps.testCaseId, testCase.id))
        .orderBy(testCaseSteps.stepIndex);
      resultCases.push({
        caseKey: testCase.caseKey,
        slug: testCase.slug,
        title: testCase.title,
        description: testCase.description,
        priority: normalizePriority(testCase.priority),
        categorySlug: testCase.categorySlug,
        runSettings: testCase.runSettings ?? null,
        isIntegration: testCase.isIntegration,
        change: changeByKey.get(testCase.caseKey) ?? null,
        steps: steps.map((step) => ({
          type: step.type,
          description: step.description,
        })),
      });
    }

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

    const caseRows = await db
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
      .limit(200);

    const [latestRun] = await db
      .select()
      .from(executions)
      .where(eq(executions.projectId, projectId))
      .orderBy(desc(executions.createdAt))
      .limit(1);
    const recentRuns = await db
      .select({ id: executions.id })
      .from(executions)
      .where(eq(executions.projectId, projectId))
      .orderBy(desc(executions.createdAt))
      .limit(20);
    const recentRunOrder = new Map(recentRuns.map((run, index) => [run.id, index]));
    const results = recentRuns.length
      ? await db
          .select()
          .from(executionCaseResults)
          .where(
            inArray(
              executionCaseResults.executionId,
              recentRuns.map((run) => run.id),
            ),
          )
      : [];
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

    const stepRows = caseRows.length
      ? await db
          .select()
          .from(testCaseSteps)
          .where(
            inArray(
              testCaseSteps.testCaseId,
              caseRows.map((row) => row.id),
            ),
          )
          .orderBy(testCaseSteps.stepIndex)
      : [];
    const stepsByCase = new Map<string, Array<{ type: string; description: string }>>();
    for (const step of stepRows) {
      const bucket = stepsByCase.get(step.testCaseId) ?? [];
      bucket.push({ type: step.type, description: step.description });
      stepsByCase.set(step.testCaseId, bucket);
    }

    return {
      lastRunAt: latestRun?.createdAt.toISOString() ?? null,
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
      const actor = teamActor(request);
      if (actor) {
        // Team mirroring is bookkeeping and must not delay the user's run tab.
        void (async () => {
          await syncActiveCasesNow(actor, projectId, project.workspaceId);
          if (result.executionId) {
            await syncExecutionNow(
              actor,
              projectId,
              project.workspaceId,
              result.executionId,
            );
          }
        })().catch((error) => {
          request.log.error({ err: error }, "team sync after plan apply failed");
        });
      }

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

  const contextBody = (body: unknown) => {
    const raw = (body ?? {}) as Record<string, unknown>;
    const category = String(raw.category ?? "");
    if (!(PROJECT_CONTEXT_CATEGORIES as readonly string[]).includes(category)) {
      return { error: "invalid_category" as const };
    }
    const title = String(raw.title ?? "").trim();
    const content = String(raw.content ?? "").trim();
    if (!title || title.length > 120) return { error: "invalid_title" as const };
    if (!content || content.length > 8000) return { error: "invalid_content" as const };
    const status = raw.status;
    const normalizedStatus: ProjectContextStatus =
      status === "proposed" || status === "rejected" || status === "active"
        ? status
        : "active";
    return {
      category: category as ProjectContextCategory,
      title,
      content,
      status: normalizedStatus,
    };
  };

  const toContextEntry = (row: typeof projectContext.$inferSelect) => ({
    id: row.id,
    projectId: row.projectId,
    category: row.category,
    title: row.title,
    content: row.content,
    status: row.status,
    source: row.source,
    agentKey: row.agentKey,
    version: row.version,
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

    const [existing] = await db
      .select()
      .from(projectContext)
      .where(
        and(
          eq(projectContext.projectId, projectId),
          eq(projectContext.category, parsed.category),
          eq(projectContext.title, parsed.title),
        ),
      )
      .limit(1);
    const [row] = existing
      ? await db
          .update(projectContext)
          .set({
            content: parsed.content,
            status: parsed.status,
            source: "user",
            version: existing.version + 1,
            updatedAt: new Date(),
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
      if (!content || content.length > 8000) {
        return reply.code(400).send({ error: "invalid_content" });
      }
      const status: ProjectContextStatus =
        body.status === "active" ||
        body.status === "proposed" ||
        body.status === "rejected"
          ? body.status
          : (existing.status as ProjectContextStatus);
      const [row] = await db
        .update(projectContext)
        .set({
          category,
          title,
          content,
          status,
          source: "user",
          version: existing.version + 1,
          updatedAt: new Date(),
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
      const [row] = await db
        .update(projectContext)
        .set({ status: "active", version: sql`${projectContext.version} + 1`, updatedAt: new Date() })
        .where(
          and(
            eq(projectContext.id, entryId),
            eq(projectContext.projectId, projectId),
          ),
        )
        .returning();
      if (!row) return reply.code(404).send({ error: "not_found" });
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
      const [row] = await db
        .delete(projectContext)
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
      });
      return reply.code(204).send();
    },
  );

  app.delete("/v1/projects/:projectId", async (_request, reply) =>
    reply.code(405).send({ error: "read_only" }),
  );
}
