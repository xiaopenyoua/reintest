import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  agentSessions,
  memberships,
  projects,
  users,
  workspaces,
} from "@reintest/db";
import { enqueueDurable, closeQueueSystem, QUEUES } from "@reintest/queue";
import { db, pool } from "./db.js";

const sub = "dev-agent-test";

let [user] = await db.select().from(users).where(eq(users.keycloakSub, sub)).limit(1);
if (!user) {
  [user] = await db
    .insert(users)
    .values({ keycloakSub: sub, email: "dev@example.com", name: "Dev User" })
    .returning();
}
if (!user) throw new Error("failed to create dev user");

let [workspace] = await db.select().from(workspaces).limit(1);
if (!workspace) {
  [workspace] = await db
    .insert(workspaces)
    .values({ name: "Dev Workspace", createdBy: user.id })
    .returning();
}
if (!workspace) throw new Error("failed to create workspace");

await db
  .insert(memberships)
  .values({ workspaceId: workspace.id, userId: user.id, role: "owner" })
  .onConflictDoNothing();

let [project] = await db
  .select()
  .from(projects)
  .where(eq(projects.workspaceId, workspace.id))
  .limit(1);
if (!project) {
  [project] = await db
    .insert(projects)
    .values({
      workspaceId: workspace.id,
      name: "Dev Project",
      createdBy: user.id,
    })
    .returning();
}
if (!project) throw new Error("failed to create project");

const [session] = await db
  .insert(agentSessions)
  .values({
    workspaceId: workspace.id,
    projectId: project.id,
    userId: user.id,
    title: "Dev chat",
    status: "idle",
  })
  .returning();
if (!session) throw new Error("failed to create session");

await enqueueDurable(db, {
  queueName: QUEUES.agentRun,
  jobName: "agent.run",
  payload: {
    sessionId: session.id,
    text: "Use the echo tool with 'hello worker', then reply with exactly what it echoed.",
  },
  jobId: `agent.run:${session.id}:${randomUUID()}`,
  options: { attempts: 3, backoff: { type: "exponential", delay: 2_000 } },
});
await closeQueueSystem();
await pool.end();

console.log(
  JSON.stringify(
    {
      sessionId: session.id,
      projectId: project.id,
      workspaceId: workspace.id,
      userId: user.id,
      runId: randomUUID(),
    },
    null,
    2,
  ),
);
process.exit(0);
