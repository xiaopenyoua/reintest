import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { and, desc, eq } from "drizzle-orm";
import {
  environments,
  memberships,
  projects,
  repoSnapshots,
  type ProjectStatus,
} from "@reintest/db";
import type { CreateProjectRequest, ProjectSummary } from "@reintest/shared";
import { db } from "../db.js";
import { requireWorkspaceRole } from "../auth.js";
import { buildRepoSnapshot } from "../gitea.js";

const CreateProjectBody = Type.Object({
  workspaceId: Type.String({ format: "uuid" }),
  name: Type.String({ minLength: 1, maxLength: 120 }),
  baseUrl: Type.Optional(Type.String({ format: "uri" })),
});

const LinkRepoBody = Type.Object({
  fullName: Type.String({ pattern: "^[^/]+/[^/]+$" }),
});

function toSummary(row: typeof projects.$inferSelect): ProjectSummary {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    type: row.type,
    status: row.status as ProjectStatus,
    instructions: row.instructions,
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
    .where(and(eq(projects.id, projectId), eq(memberships.userId, userId)))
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

    return rows.map(toSummary);
  });

  app.post(
    "/v1/projects",
    { schema: { body: CreateProjectBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const body = request.body as CreateProjectRequest;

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
            name: body.name,
            createdBy: auth.user.id,
          })
          .returning();
        if (!created) throw new Error("Failed to create project");

        if (body.baseUrl) {
          await tx.insert(environments).values({
            projectId: created.id,
            name: "Default",
            baseUrl: body.baseUrl,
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

    if (!rows[0]) return reply.code(404).send({ error: "no_snapshot" });
    return {
      id: rows[0].id,
      repoFullName: rows[0].repoFullName,
      defaultBranch: rows[0].defaultBranch,
      commitSha: rows[0].commitSha,
      summary: rows[0].summary,
      createdAt: rows[0].createdAt.toISOString(),
    };
  });
}
