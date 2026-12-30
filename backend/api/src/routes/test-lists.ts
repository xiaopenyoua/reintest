import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  environments,
  executionCaseResults,
  executions,
  memberships,
  planVersions,
  plans,
  projects,
  testCases,
  testListItems,
  testLists,
  testListProjectEnvironments,
} from "@reintest/db";
import { db } from "../db.js";
import { logAudit } from "../audit.js";
import { requireWorkspaceRole } from "../auth.js";
import { dispatchCases } from "../run-dispatch.js";
import { normalizePriority } from "../plan-cases.js";

const CreateListBody = Type.Object({
  workspaceId: Type.String({ format: "uuid" }),
  name: Type.String({ minLength: 1, maxLength: 120 }),
  items: Type.Optional(
    Type.Array(
      Type.Object({
        projectId: Type.String({ format: "uuid" }),
        caseKey: Type.String({ minLength: 1 }),
      }),
      { maxItems: 200 },
    ),
  ),
});

const AddItemsBody = Type.Object({
  items: Type.Array(
    Type.Object({
      projectId: Type.String({ format: "uuid" }),
      caseKey: Type.String({ minLength: 1 }),
    }),
    { minItems: 1, maxItems: 200 },
  ),
  pins: Type.Optional(
    Type.Array(
      Type.Object({
        projectId: Type.String({ format: "uuid" }),
        environmentId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
      }),
      { maxItems: 50 },
    ),
  ),
});

const PinBody = Type.Object({
  environmentId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
});

const RenameBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 }),
});

const DeleteItemsBody = Type.Object({
  itemIds: Type.Array(Type.String({ format: "uuid" }), { minItems: 1, maxItems: 500 }),
});

interface StatusCounts {
  passed: number;
  failed: number;
  blocked: number;
  running: number;
  notRun: number;
  total: number;
}

function statusCounts(statuses: string[]): StatusCounts {
  const counts: StatusCounts = {
    passed: 0,
    failed: 0,
    blocked: 0,
    running: 0,
    notRun: 0,
    total: statuses.length,
  };
  for (const status of statuses) {
    if (status === "passed" || status === "success" || status === "succeeded") counts.passed += 1;
    else if (status === "failed" || status === "error") counts.failed += 1;
    else if (status === "skipped" || status === "blocked") counts.blocked += 1;
    else if (status === "running" || status === "pending") counts.running += 1;
    else counts.notRun += 1;
  }
  return counts;
}

function aggregateStatus(counts: StatusCounts): string {
  if (!counts.total) return "empty";
  if (counts.running > 0) return "running";
  const ran = counts.total - counts.notRun;
  if (!ran) return "not_run";
  if (counts.failed === 0 && counts.blocked === 0 && counts.passed === ran) return "passed";
  if (counts.passed === 0 && counts.failed === ran) return "failed";
  if (counts.failed > 0 || counts.blocked > 0) return "warning";
  return "passed";
}

interface CaseStatusEntry {
  status: string;
  updatedAt: Date;
}

/** Per project + case, the status from the most recent execution that ran it. */
async function latestStatusByProject(
  projectIds: string[],
): Promise<Map<string, Map<string, CaseStatusEntry>>> {
  const result = new Map<string, Map<string, CaseStatusEntry>>();
  if (!projectIds.length) return result;
  const executionResult = await db.execute(sql`
    select distinct on (e.project_id, r.case_key)
      e.project_id,
      r.case_key,
      r.status,
      r.updated_at
    from execution_case_results r
    join executions e on e.id = r.execution_id
    where e.project_id in (${sql.join(
      projectIds.map((projectId) => sql`${projectId}::uuid`),
      sql`, `,
    )})
    order by e.project_id, r.case_key, e.created_at desc, r.updated_at desc
  `);
  const rows = (
    executionResult as unknown as {
      rows?: Array<{
        project_id: string;
        case_key: string;
        status: string;
        updated_at: Date | string;
      }>;
    }
  ).rows ?? [];
  for (const row of rows) {
    const projectId = row.project_id;
    const byCase = result.get(projectId) ?? new Map<string, CaseStatusEntry>();
    byCase.set(row.case_key, {
      status: row.status,
      updatedAt:
        row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
    });
    result.set(projectId, byCase);
  }
  return result;
}

async function findList(listId: string, userId: string, workspaceId?: string) {
  const rows = await db
    .select({ list: testLists })
    .from(testLists)
    .innerJoin(memberships, eq(memberships.workspaceId, testLists.workspaceId))
    .where(and(eq(testLists.id, listId), eq(memberships.userId, userId)))
    .limit(1);
  const found = rows[0];
  if (!found) return undefined;
  if (workspaceId && found.list.workspaceId !== workspaceId) return undefined;
  return found.list;
}

export async function testListRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/test-lists", async (request, reply) => {
    const auth = request.auth!;
    const query = request.query as { workspaceId?: string };
    const workspaceId = query.workspaceId ?? auth.workspaces[0]?.workspaceId;
    if (!workspaceId) return reply.code(400).send({ error: "no_workspace" });
    if (!auth.workspaces.some((item) => item.workspaceId === workspaceId)) {
      return reply.code(403).send({ error: "forbidden" });
    }

    const lists = await db
      .select()
      .from(testLists)
      .where(eq(testLists.workspaceId, workspaceId))
      .orderBy(desc(sql`coalesce(${testLists.lastRunAt}, ${testLists.createdAt})`));

    const ids = lists.map((item) => item.id);
    const itemRows = ids.length
      ? await db
          .select({
            listId: testListItems.listId,
            projectId: testListItems.projectId,
            caseKey: testListItems.caseKey,
          })
          .from(testListItems)
          .where(inArray(testListItems.listId, ids))
      : [];
    const linkedProjectIds = [...new Set(itemRows.map((row) => row.projectId))];
    const statusByProject = await latestStatusByProject(linkedProjectIds);
    const statusByList = new Map<string, string[]>();
    const projectsByList = new Map<string, Set<string>>();
    for (const item of itemRows) {
      const status =
        statusByProject.get(item.projectId)?.get(item.caseKey)?.status ?? "not_run";
      const bucket = statusByList.get(item.listId) ?? [];
      bucket.push(status);
      statusByList.set(item.listId, bucket);
      const projectSet = projectsByList.get(item.listId) ?? new Set<string>();
      projectSet.add(item.projectId);
      projectsByList.set(item.listId, projectSet);
    }

    return lists.map((list) => {
      const counts = statusCounts(statusByList.get(list.id) ?? []);
      return {
        id: list.id,
        name: list.name,
        itemCount: counts.total,
        projectCount: projectsByList.get(list.id)?.size ?? 0,
        status: aggregateStatus(counts),
        counts,
        lastRunAt: list.lastRunAt?.toISOString() ?? null,
        createdAt: list.createdAt.toISOString(),
      };
    });
  });

  app.post(
    "/v1/test-lists",
    { schema: { body: CreateListBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const body = request.body as {
        workspaceId: string;
        name: string;
        items?: Array<{ projectId: string; caseKey: string }>;
      };
      const membership = requireWorkspaceRole(auth, body.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const created = await db.transaction(async (tx) => {
        const [list] = await tx
          .insert(testLists)
          .values({
            workspaceId: body.workspaceId,
            name: body.name.trim(),
            createdBy: auth.user.id,
          })
          .returning();
        if (!list) throw new Error("failed to create test list");
        const seen = new Set<string>();
        const rows = (body.items ?? []).filter((item) => {
          const key = `${item.projectId}:${item.caseKey}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        if (rows.length) {
          await tx.insert(testListItems).values(
            rows.map((item) => ({
              listId: list.id,
              projectId: item.projectId,
              caseKey: item.caseKey,
            })),
          );
        }
        return list;
      });

      void logAudit({
        workspaceId: body.workspaceId,
        actorId: auth.user.id,
        action: "test_list.created",
        resource: created.id,
        metadata: { name: created.name },
      });
      return reply.code(201).send({
        id: created.id,
        name: created.name,
        itemCount: body.items?.length ?? 0,
      });
    },
  );

  app.get("/v1/test-lists/:listId", async (request, reply) => {
    const auth = request.auth!;
    const { listId } = request.params as { listId: string };
    const list = await findList(listId, auth.user.id);
    if (!list) return reply.code(404).send({ error: "not_found" });

    const items = await db
      .select()
      .from(testListItems)
      .where(eq(testListItems.listId, listId))
      .orderBy(testListItems.createdAt);
    const projectIds = [...new Set(items.map((item) => item.projectId))];
    const projectRows = projectIds.length
      ? await db
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(inArray(projects.id, projectIds))
      : [];
    const projectName = new Map(projectRows.map((row) => [row.id, row.name]));

    const caseKeys = [...new Set(items.map((item) => item.caseKey))];
    const caseRows =
      projectIds.length && caseKeys.length
        ? await db
            .select({
              projectId: plans.projectId,
              caseKey: testCases.caseKey,
              title: testCases.title,
              priority: testCases.priority,
              categorySlug: testCases.categorySlug,
              createdAt: testCases.createdAt,
              version: planVersions.version,
              versionStatus: planVersions.status,
              activeVersion: plans.activeVersion,
            })
            .from(testCases)
            .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(
              and(
                inArray(plans.projectId, projectIds),
                inArray(testCases.caseKey, caseKeys),
              ),
            )
        : [];
    caseRows.sort((a, b) => {
      const activeA = a.version === a.activeVersion && a.versionStatus === "applied" ? 1 : 0;
      const activeB = b.version === b.activeVersion && b.versionStatus === "applied" ? 1 : 0;
      if (activeA !== activeB) return activeB - activeA;
      return b.version - a.version;
    });
    const caseMeta = new Map<string, (typeof caseRows)[number]>();
    for (const row of caseRows) {
      const key = `${row.projectId}:${row.caseKey}`;
      if (!caseMeta.has(key)) caseMeta.set(key, row);
    }

    const statusByProject = await latestStatusByProject(projectIds);

    const environmentRows = projectIds.length
      ? await db
          .select({
            id: environments.id,
            projectId: environments.projectId,
            name: environments.name,
          })
          .from(environments)
          .where(inArray(environments.projectId, projectIds))
      : [];
    const environmentName = new Map(environmentRows.map((row) => [row.id, row.name]));
    const pinRows = projectIds.length
      ? await db
          .select()
          .from(testListProjectEnvironments)
          .where(eq(testListProjectEnvironments.listId, listId))
      : [];
    const pinByProject = new Map(
      pinRows.map((row) => [row.projectId, row.environmentId]),
    );

    const listItems = items.map((item) => {
      const meta = caseMeta.get(`${item.projectId}:${item.caseKey}`);
      const statusEntry = statusByProject.get(item.projectId)?.get(item.caseKey);
      const status = statusEntry?.status ?? "not_run";
      const lastModified = statusEntry?.updatedAt ?? meta?.createdAt ?? null;
      return {
        id: item.id,
        projectId: item.projectId,
        projectName: projectName.get(item.projectId) ?? "项目",
        caseKey: item.caseKey,
        title: meta?.title ?? item.caseKey,
        priority: normalizePriority(meta?.priority ?? null),
        categorySlug: meta?.categorySlug ?? null,
        status,
        statusAt: statusEntry?.updatedAt?.toISOString() ?? null,
        lastModified: lastModified?.toISOString() ?? null,
      };
    });
    const counts = statusCounts(listItems.map((item) => item.status));

    return {
      id: list.id,
      name: list.name,
      lastRunAt: list.lastRunAt?.toISOString() ?? null,
      counts,
      projects: projectIds.map((projectId) => {
        const pin = pinByProject.get(projectId) ?? null;
        return {
          projectId,
          projectName: projectName.get(projectId) ?? "项目",
          environmentId: pin,
          environmentName: pin ? environmentName.get(pin) ?? null : null,
          environments: environmentRows
            .filter((row) => row.projectId === projectId)
            .map((row) => ({ id: row.id, name: row.name })),
        };
      }),
      items: listItems,
    };
  });

  app.patch(
    "/v1/test-lists/:listId",
    { schema: { body: RenameBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { listId } = request.params as { listId: string };
      const list = await findList(listId, auth.user.id);
      if (!list) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, list.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const body = request.body as { name: string };
      const [updated] = await db
        .update(testLists)
        .set({ name: body.name.trim(), updatedAt: new Date() })
        .where(eq(testLists.id, listId))
        .returning();
      return { id: updated?.id, name: updated?.name };
    },
  );

  app.delete("/v1/test-lists/:listId", async (request, reply) => {
    const auth = request.auth!;
    const { listId } = request.params as { listId: string };
    const list = await findList(listId, auth.user.id);
    if (!list) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, list.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });
    await db.delete(testLists).where(eq(testLists.id, listId));
    void logAudit({
      workspaceId: list.workspaceId,
      actorId: auth.user.id,
      action: "test_list.deleted",
      resource: listId,
      metadata: { name: list.name },
    });
    return { ok: true };
  });

  app.post(
    "/v1/test-lists/:listId/items",
    { schema: { body: AddItemsBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { listId } = request.params as { listId: string };
      const list = await findList(listId, auth.user.id);
      if (!list) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, list.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const body = request.body as {
        items: Array<{ projectId: string; caseKey: string }>;
        pins?: Array<{ projectId: string; environmentId: string | null }>;
      };
      if (body.items.length) {
        await db
          .insert(testListItems)
          .values(
            body.items.map((item) => ({
              listId,
              projectId: item.projectId,
              caseKey: item.caseKey,
            })),
          )
          .onConflictDoNothing();
      }
      for (const pin of body.pins ?? []) {
        if (pin.environmentId) {
          const [environment] = await db
            .select({ id: environments.id })
            .from(environments)
            .where(
              and(
                eq(environments.id, pin.environmentId),
                eq(environments.projectId, pin.projectId),
              ),
            )
            .limit(1);
          if (!environment) continue;
          await db
            .insert(testListProjectEnvironments)
            .values({
              listId,
              projectId: pin.projectId,
              environmentId: pin.environmentId,
            })
            .onConflictDoUpdate({
              target: [
                testListProjectEnvironments.listId,
                testListProjectEnvironments.projectId,
              ],
              set: { environmentId: pin.environmentId, updatedAt: new Date() },
            });
        } else {
          await db
            .delete(testListProjectEnvironments)
            .where(
              and(
                eq(testListProjectEnvironments.listId, listId),
                eq(testListProjectEnvironments.projectId, pin.projectId),
              ),
            );
        }
      }
      const [count] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(testListItems)
        .where(eq(testListItems.listId, listId));
      return { id: listId, itemCount: Number(count?.count ?? 0) };
    },
  );

  app.delete("/v1/test-lists/:listId/items/:itemId", async (request, reply) => {
    const auth = request.auth!;
    const { listId, itemId } = request.params as { listId: string; itemId: string };
    const list = await findList(listId, auth.user.id);
    if (!list) return reply.code(404).send({ error: "not_found" });
    const [removed] = await db
      .delete(testListItems)
      .where(and(eq(testListItems.id, itemId), eq(testListItems.listId, listId)))
      .returning();
    if (removed) {
      const [remaining] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(testListItems)
        .where(
          and(
            eq(testListItems.listId, listId),
            eq(testListItems.projectId, removed.projectId),
          ),
        );
      if (Number(remaining?.count ?? 0) === 0) {
        await db
          .delete(testListProjectEnvironments)
          .where(
            and(
              eq(testListProjectEnvironments.listId, listId),
              eq(testListProjectEnvironments.projectId, removed.projectId),
            ),
          );
      }
    }
    return { ok: true };
  });

  app.delete(
    "/v1/test-lists/:listId/items",
    { schema: { body: DeleteItemsBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { listId } = request.params as { listId: string };
      const list = await findList(listId, auth.user.id);
      if (!list) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, list.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const { itemIds } = request.body as { itemIds: string[] };
      const removed = await db
        .delete(testListItems)
        .where(
          and(eq(testListItems.listId, listId), inArray(testListItems.id, itemIds)),
        )
        .returning({ id: testListItems.id, projectId: testListItems.projectId });
      const affectedProjects = [...new Set(removed.map((row) => row.projectId))];
      for (const projectId of affectedProjects) {
        const [remaining] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(testListItems)
          .where(
            and(
              eq(testListItems.listId, listId),
              eq(testListItems.projectId, projectId),
            ),
          );
        if (Number(remaining?.count ?? 0) === 0) {
          await db
            .delete(testListProjectEnvironments)
            .where(
              and(
                eq(testListProjectEnvironments.listId, listId),
                eq(testListProjectEnvironments.projectId, projectId),
              ),
            );
        }
      }
      return { ok: true, removed: removed.length };
    },
  );

  app.put(
    "/v1/test-lists/:listId/projects/:projectId/environment",
    { schema: { body: PinBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { listId, projectId } = request.params as {
        listId: string;
        projectId: string;
      };
      const list = await findList(listId, auth.user.id);
      if (!list) return reply.code(404).send({ error: "not_found" });
      const membership = requireWorkspaceRole(auth, list.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const [item] = await db
        .select({ id: testListItems.id })
        .from(testListItems)
        .where(
          and(
            eq(testListItems.listId, listId),
            eq(testListItems.projectId, projectId),
          ),
        )
        .limit(1);
      if (!item) return reply.code(404).send({ error: "not_found" });
      const body = request.body as { environmentId: string | null };
      if (body.environmentId) {
        const [environment] = await db
          .select({ id: environments.id })
          .from(environments)
          .where(
            and(
              eq(environments.id, body.environmentId),
              eq(environments.projectId, projectId),
            ),
          )
          .limit(1);
        if (!environment) {
          return reply.code(400).send({ error: "invalid_environment" });
        }
        await db
          .insert(testListProjectEnvironments)
          .values({ listId, projectId, environmentId: body.environmentId })
          .onConflictDoUpdate({
            target: [
              testListProjectEnvironments.listId,
              testListProjectEnvironments.projectId,
            ],
            set: { environmentId: body.environmentId, updatedAt: new Date() },
          });
      } else {
        await db
          .delete(testListProjectEnvironments)
          .where(
            and(
              eq(testListProjectEnvironments.listId, listId),
              eq(testListProjectEnvironments.projectId, projectId),
            ),
          );
      }
      return { ok: true, projectId, environmentId: body.environmentId };
    },
  );

  app.get("/v1/test-lists/:listId/addable-tests", async (request, reply) => {
    const auth = request.auth!;
    const { listId } = request.params as { listId: string };
    const list = await findList(listId, auth.user.id);
    if (!list) return reply.code(404).send({ error: "not_found" });
    const query = request.query as { search?: string };
    const search = (query.search ?? "").trim().toLowerCase();

    const projectRows = await db
      .select({
        id: projects.id,
        name: projects.name,
        type: projects.type,
        createdAt: projects.createdAt,
      })
      .from(projects)
      .where(eq(projects.workspaceId, list.workspaceId))
      .orderBy(desc(projects.createdAt));
    const filteredProjects = search
      ? projectRows.filter((project) => project.name.toLowerCase().includes(search))
      : projectRows;
    if (!filteredProjects.length) return [];

    const projectIds = filteredProjects.map((project) => project.id);
    const planRows = await db
      .select({
        id: plans.id,
        projectId: plans.projectId,
        activeVersion: plans.activeVersion,
      })
      .from(plans)
      .where(inArray(plans.projectId, projectIds));
    const versionRows = planRows.length
      ? await db
          .select()
          .from(planVersions)
          .where(inArray(planVersions.planId, planRows.map((row) => row.id)))
          .orderBy(desc(planVersions.version))
      : [];
    // Use the same active-version rule as GET /v1/projects/:id/test-cases so a
    // case that exists in several plan versions is offered only once.
    const activeVersionByProject = new Map<string, string>();
    for (const plan of planRows) {
      const versions = versionRows.filter((row) => row.planId === plan.id);
      const active =
        versions.find(
          (version) =>
            version.version === plan.activeVersion && version.status === "applied",
        ) ?? versions[0];
      if (active) activeVersionByProject.set(plan.projectId, active.id);
    }
    const activeVersionIds = [...activeVersionByProject.values()];
    const caseRows = activeVersionIds.length
      ? await db
          .select({
            projectId: plans.projectId,
            caseKey: testCases.caseKey,
            title: testCases.title,
            priority: testCases.priority,
            categorySlug: testCases.categorySlug,
            createdAt: testCases.createdAt,
          })
          .from(testCases)
          .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
          .innerJoin(plans, eq(plans.id, planVersions.planId))
          .where(inArray(testCases.planVersionId, activeVersionIds))
      : [];
    const statusByProject = await latestStatusByProject(projectIds);

    const items = await db
      .select()
      .from(testListItems)
      .where(eq(testListItems.listId, listId));
    const added = new Set(items.map((item) => `${item.projectId}:${item.caseKey}`));

    const byProject = new Map<string, Array<Record<string, unknown>>>();
    for (const row of caseRows) {
      const cases = byProject.get(row.projectId) ?? [];
      const statusEntry = statusByProject.get(row.projectId)?.get(row.caseKey);
      cases.push({
        caseKey: row.caseKey,
        title: row.title,
        priority: normalizePriority(row.priority),
        categorySlug: row.categorySlug,
        status: statusEntry?.status ?? "not_run",
        lastModified: (statusEntry?.updatedAt ?? row.createdAt).toISOString(),
        added: added.has(`${row.projectId}:${row.caseKey}`),
      });
      byProject.set(row.projectId, cases);
    }

    const environmentRows = await db
      .select({
        id: environments.id,
        projectId: environments.projectId,
        name: environments.name,
      })
      .from(environments)
      .where(inArray(environments.projectId, projectIds));
    const pinRows = await db
      .select()
      .from(testListProjectEnvironments)
      .where(eq(testListProjectEnvironments.listId, listId));
    const pinByProject = new Map(
      pinRows.map((row) => [row.projectId, row.environmentId]),
    );

    return filteredProjects
      .map((project) => {
        const cases = byProject.get(project.id) ?? [];
        return {
          projectId: project.id,
          name: project.name,
          type: project.type,
          createdAt: project.createdAt.toISOString(),
          pinnedEnvironmentId: pinByProject.get(project.id) ?? null,
          environments: environmentRows
            .filter((row) => row.projectId === project.id)
            .map((row) => ({ id: row.id, name: row.name })),
          counts: statusCounts(cases.map((item) => String(item.status ?? "not_run"))),
          cases,
        };
      })
      .filter((project) => project.cases.length > 0);
  });

  app.post("/v1/test-lists/from-execution", async (request, reply) => {
    const auth = request.auth!;
    const body = request.body as { executionId?: string; name?: string };
    if (!body.executionId) return reply.code(400).send({ error: "execution_required" });

    const [execution] = await db
      .select()
      .from(executions)
      .where(eq(executions.id, body.executionId))
      .limit(1);
    if (!execution) return reply.code(404).send({ error: "not_found" });
    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, execution.projectId))
      .limit(1);
    if (!project) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, project.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });

    const results = await db
      .select()
      .from(executionCaseResults)
      .where(eq(executionCaseResults.executionId, execution.id));
    if (!results.length) return reply.code(400).send({ error: "empty_run" });

    const name = (body.name ?? `${project.name} regression`).trim().slice(0, 120);
    const created = await db.transaction(async (tx) => {
      const [list] = await tx
        .insert(testLists)
        .values({
          workspaceId: project.workspaceId,
          name,
          createdBy: auth.user.id,
        })
        .returning();
      if (!list) throw new Error("failed to create test list");
      await tx
        .insert(testListItems)
        .values(
          results.map((item) => ({
            listId: list.id,
            projectId: execution.projectId,
            caseKey: item.caseKey,
          })),
        )
        .onConflictDoNothing();
      if (execution.environmentId) {
        await tx
          .insert(testListProjectEnvironments)
          .values({
            listId: list.id,
            projectId: execution.projectId,
            environmentId: execution.environmentId,
          })
          .onConflictDoUpdate({
            target: [
              testListProjectEnvironments.listId,
              testListProjectEnvironments.projectId,
            ],
            set: { environmentId: execution.environmentId },
          });
      }
      return list;
    });

    return reply.code(201).send({ id: created.id, name: created.name, itemCount: results.length });
  });

  app.get("/v1/test-lists/:listId/runs", async (request, reply) => {
    const auth = request.auth!;
    const { listId } = request.params as { listId: string };
    const list = await findList(listId, auth.user.id);
    if (!list) return reply.code(404).send({ error: "not_found" });

    const rows = await db
      .select({
        id: executions.id,
        projectId: executions.projectId,
        projectName: projects.name,
        status: executions.status,
        expectedCount: executions.expectedCount,
        runSource: executions.runSource,
        scheduleId: executions.scheduleId,
        createdAt: executions.createdAt,
      })
      .from(executions)
      .innerJoin(projects, eq(projects.id, executions.projectId))
      .where(eq(executions.testListId, listId))
      .orderBy(desc(executions.createdAt))
      .limit(50);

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
    for (const row of counts) {
      const bucket = countsByExecution.get(row.executionId) ?? {};
      bucket[row.status] = Number(row.count);
      countsByExecution.set(row.executionId, bucket);
    }

    return {
      runs: rows.map((row) => {
        const bucket = countsByExecution.get(row.id) ?? {};
        const total =
          Object.values(bucket).reduce((sum, value) => sum + value, 0) ||
          row.expectedCount;
        return {
          executionId: row.id,
          projectId: row.projectId,
          projectName: row.projectName,
          status: row.status,
          runSource: row.runSource,
          trigger: row.runSource === "schedule" && row.scheduleId ? "schedule" : row.runSource,
          passed: bucket.passed ?? 0,
          failed: bucket.failed ?? 0,
          blocked: bucket.skipped ?? 0,
          running:
            (bucket.running ?? 0) +
            (row.status === "running" || row.status === "dispatching"
              ? Math.max(0, row.expectedCount - total)
              : 0),
          pending: bucket.pending ?? 0,
          total,
          createdAt: row.createdAt.toISOString(),
        };
      }),
    };
  });

  app.post("/v1/test-lists/:listId/run", async (request, reply) => {
    const auth = request.auth!;
    const { listId } = request.params as { listId: string };
    const list = await findList(listId, auth.user.id);
    if (!list) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, list.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });

    const body = (request.body as { itemIds?: string[] } | undefined) ?? {};
    const allItems = await db
      .select()
      .from(testListItems)
      .where(eq(testListItems.listId, listId));
    if (!allItems.length) return reply.code(400).send({ error: "empty_list" });
    const selectedIds = Array.isArray(body.itemIds) ? new Set(body.itemIds) : null;
    const items = selectedIds
      ? allItems.filter((item) => selectedIds.has(item.id))
      : allItems;
    if (!items.length) return reply.code(400).send({ error: "empty_selection" });

    const pinRows = await db
      .select()
      .from(testListProjectEnvironments)
      .where(eq(testListProjectEnvironments.listId, listId));
    const pinByProject = new Map(
      pinRows.map((row) => [row.projectId, row.environmentId]),
    );
    const byProject = new Map<string, string[]>();
    for (const item of items) {
      const keys = byProject.get(item.projectId) ?? [];
      keys.push(item.caseKey);
      byProject.set(item.projectId, keys);
    }

    const created: Array<{
      projectId: string;
      executionId: string;
      cases: number;
      environmentId: string | null;
      environmentName: string | null;
    }> = [];
    let warning: string | null = null;

    for (const [projectId, caseKeys] of byProject) {
      const result = await dispatchCases(
        projectId,
        caseKeys,
        `list:${listId}:${randomUUID()}`,
        {
          environmentId: pinByProject.get(projectId) ?? null,
          testListId: listId,
        },
      );
      if (result.execution) {
        created.push({
          projectId,
          executionId: result.execution.executionId,
          cases: result.execution.cases,
          environmentId: result.execution.environmentId ?? null,
          environmentName: result.execution.environmentName ?? null,
        });
      }
      if (result.warning) warning = result.warning;
    }

    if (!created.length) {
      return reply.code(400).send({ error: "no_matching_cases" });
    }
    await db
      .update(testLists)
      .set({ lastRunAt: new Date(), updatedAt: new Date() })
      .where(eq(testLists.id, listId));
    return reply.code(202).send({ executions: created, warning });
  });
}

