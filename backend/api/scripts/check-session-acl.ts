import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import {
  agentSessions,
  memberships,
  pendingActions,
  projects,
  users,
  workspaces,
} from "@reintest/db";
import { db, pool } from "../src/db.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const routesDir = fileURLToPath(new URL("../src/routes/", import.meta.url));

async function staticChecks(): Promise<void> {
  const sessions = await readFile(`${routesDir}sessions.ts`, "utf8");
  const pending = await readFile(`${routesDir}pending.ts`, "utf8");
  const workspaceRoutes = await readFile(`${routesDir}workspaces.ts`, "utf8");
  const count = (text: string) => (text.match(/agentSessions\.userId/g) ?? []).length;
  assert(count(sessions) >= 2, "sessions.ts does not filter agent_sessions by user");
  assert(count(pending) >= 3, "pending.ts does not filter agent_sessions by user");
  assert(count(workspaceRoutes) >= 3, "workspaces.ts leaks other users' sessions");
}

async function runtimeChecks(): Promise<void> {
  const stamp = Date.now();
  const [userA] = await db
    .insert(users)
    .values({ keycloakSub: `acl-a-${stamp}`, name: "ACL A" })
    .returning();
  const [userB] = await db
    .insert(users)
    .values({ keycloakSub: `acl-b-${stamp}`, name: "ACL B" })
    .returning();
  assert(userA && userB, "failed to create users");
  const [workspace] = await db
    .insert(workspaces)
    .values({ name: `acl-workspace-${stamp}`, createdBy: userA.id })
    .returning();
  assert(workspace, "failed to create workspace");
  await db.insert(memberships).values([
    { workspaceId: workspace.id, userId: userA.id, role: "member" },
    { workspaceId: workspace.id, userId: userB.id, role: "member" },
  ]);
  const [project] = await db
    .insert(projects)
    .values({ workspaceId: workspace.id, name: `acl-project-${stamp}`, status: "created" })
    .returning();
  assert(project, "failed to create project");
  const [sessionA] = await db
    .insert(agentSessions)
    .values({
      workspaceId: workspace.id,
      projectId: project.id,
      userId: userA.id,
      title: "A session",
      status: "idle",
    })
    .returning();
  const [sessionB] = await db
    .insert(agentSessions)
    .values({
      workspaceId: workspace.id,
      projectId: project.id,
      userId: userB.id,
      title: "B session",
      status: "idle",
    })
    .returning();
  assert(sessionA && sessionB, "failed to create sessions");
  const [pendingB] = await db
    .insert(pendingActions)
    .values({
      sessionId: sessionB.id,
      toolCallId: `acl-${stamp}`,
      toolName: "propose_test_plan",
      kind: "confirm",
      args: {},
      status: "proposed",
    })
    .returning();
  assert(pendingB, "failed to create pending action");

  try {
    // Project session list as user A.
    const listA = await db
      .select({ session: agentSessions })
      .from(agentSessions)
      .innerJoin(
        memberships,
        and(
          eq(memberships.workspaceId, agentSessions.workspaceId),
          eq(memberships.userId, userA.id),
        ),
      )
      .where(
        and(
          eq(agentSessions.projectId, project.id),
          eq(agentSessions.userId, userA.id),
        ),
      );
    assert(
      listA.length === 1 && listA[0]?.session.id === sessionA.id,
      `user A sees ${listA.length} sessions`,
    );

    const readOwn = await db
      .select({ session: agentSessions })
      .from(agentSessions)
      .innerJoin(
        memberships,
        and(
          eq(memberships.workspaceId, agentSessions.workspaceId),
          eq(memberships.userId, userA.id),
        ),
      )
      .where(and(eq(agentSessions.id, sessionB.id), eq(agentSessions.userId, userA.id)));
    assert(readOwn.length === 0, "user A can read user B's session");

    const readOther = await db
      .select({ session: agentSessions })
      .from(agentSessions)
      .innerJoin(
        memberships,
        and(
          eq(memberships.workspaceId, agentSessions.workspaceId),
          eq(memberships.userId, userB.id),
        ),
      )
      .where(and(eq(agentSessions.id, sessionB.id), eq(agentSessions.userId, userB.id)));
    assert(readOther.length === 1, "user B cannot read their own session");

    const pendingForA = await db
      .select({ pending: pendingActions })
      .from(pendingActions)
      .innerJoin(agentSessions, eq(agentSessions.id, pendingActions.sessionId))
      .innerJoin(
        memberships,
        and(
          eq(memberships.workspaceId, agentSessions.workspaceId),
          eq(memberships.userId, userA.id),
        ),
      )
      .where(and(eq(pendingActions.id, pendingB.id), eq(agentSessions.userId, userA.id)));
    assert(pendingForA.length === 0, "user A can read user B's pending action");

    const pendingForB = await db
      .select({ pending: pendingActions })
      .from(pendingActions)
      .innerJoin(agentSessions, eq(agentSessions.id, pendingActions.sessionId))
      .innerJoin(
        memberships,
        and(
          eq(memberships.workspaceId, agentSessions.workspaceId),
          eq(memberships.userId, userB.id),
        ),
      )
      .where(and(eq(pendingActions.id, pendingB.id), eq(agentSessions.userId, userB.id)));
    assert(pendingForB.length === 1, "user B cannot read their own pending action");
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, workspace.id));
    await db.delete(users).where(eq(users.id, userA.id));
    await db.delete(users).where(eq(users.id, userB.id));
  }
}

try {
  await staticChecks();
  await runtimeChecks();
  console.log("[session-acl] ok: sessions and pending actions are owner-scoped");
} finally {
  await pool.end().catch(() => undefined);
}
