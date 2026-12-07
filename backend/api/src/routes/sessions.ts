import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import {
  agentSessions,
  memberships,
  projects,
  sessionEvents,
} from "@reintest/db";
import type {
  CreateSessionRequest,
  SendMessageRequest,
  SessionSummary,
} from "@reintest/shared";
import { db } from "../db.js";
import { requireWorkspaceRole } from "../auth.js";
import { sendAgentRun } from "../queue.js";

const CreateSessionBody = Type.Object({
  title: Type.Optional(Type.String({ maxLength: 200 })),
});

const SendMessageBody = Type.Object({
  text: Type.String({ minLength: 1, maxLength: 20_000 }),
});

function toSummary(row: typeof agentSessions.$inferSelect): SessionSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    status: row.status,
    lastSeq: row.lastSeq,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findSessionForUser(
  sessionId: string,
  userId: string,
): Promise<typeof agentSessions.$inferSelect | undefined> {
  const rows = await db
    .select({ session: agentSessions })
    .from(agentSessions)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, agentSessions.workspaceId),
        eq(memberships.userId, userId),
      ),
    )
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  return rows[0]?.session;
}

export async function sessionRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/v1/projects/:projectId/sessions",
    { schema: { body: CreateSessionBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { projectId } = request.params as { projectId: string };
      const body = request.body as CreateSessionRequest;

      const projectRows = await db
        .select({ project: projects })
        .from(projects)
        .innerJoin(memberships, eq(memberships.workspaceId, projects.workspaceId))
        .where(and(eq(projects.id, projectId), eq(memberships.userId, auth.user.id)))
        .limit(1);
      const project = projectRows[0]?.project;
      if (!project) return reply.code(404).send({ error: "not_found" });

      const membership = requireWorkspaceRole(auth, project.workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const [session] = await db
        .insert(agentSessions)
        .values({
          workspaceId: project.workspaceId,
          projectId: project.id,
          userId: auth.user.id,
          title: body.title ?? "New session",
          status: "idle",
        })
        .returning();
      if (!session) return reply.code(500).send({ error: "create_failed" });

      return reply.code(201).send(toSummary(session));
    },
  );

  app.get("/v1/projects/:projectId/sessions", async (request, reply) => {
    const auth = request.auth!;
    const { projectId } = request.params as { projectId: string };
    const rows = await db
      .select({ session: agentSessions })
      .from(agentSessions)
      .innerJoin(
        memberships,
        and(
          eq(memberships.workspaceId, agentSessions.workspaceId),
          eq(memberships.userId, auth.user.id),
        ),
      )
      .where(eq(agentSessions.projectId, projectId))
      .orderBy(asc(agentSessions.createdAt));
    return rows.map(({ session }) => toSummary(session));
  });

  app.get("/v1/sessions/:sessionId", async (request, reply) => {
    const auth = request.auth!;
    const { sessionId } = request.params as { sessionId: string };
    const session = await findSessionForUser(sessionId, auth.user.id);
    if (!session) return reply.code(404).send({ error: "not_found" });
    return toSummary(session);
  });

  app.post(
    "/v1/sessions/:sessionId/messages",
    { schema: { body: SendMessageBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { sessionId } = request.params as { sessionId: string };
      const { text } = request.body as SendMessageRequest;

      const session = await findSessionForUser(sessionId, auth.user.id);
      if (!session) return reply.code(404).send({ error: "not_found" });

      const seq = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(agentSessions)
          .set({
            lastSeq: sql`${agentSessions.lastSeq} + 1`,
            status: "queued",
            updatedAt: new Date(),
          })
          .where(eq(agentSessions.id, sessionId))
          .returning();
        if (!updated) throw new Error("session disappeared");
        await tx.insert(sessionEvents).values({
          sessionId,
          seq: updated.lastSeq,
          type: "user_message",
          actor: "user",
          payload: { text },
        });
        return updated.lastSeq;
      });

      try {
        await sendAgentRun({ sessionId, text });
      } catch (error) {
        request.log.error({ err: error, sessionId }, "failed to enqueue agent run");
        return reply.code(503).send({ error: "queue_unavailable", seq });
      }

      return reply.code(202).send({ seq });
    },
  );

  app.get("/v1/sessions/:sessionId/events/recent", async (request, reply) => {
    const auth = request.auth!;
    const { sessionId } = request.params as { sessionId: string };
    const session = await findSessionForUser(sessionId, auth.user.id);
    if (!session) return reply.code(404).send({ error: "not_found" });

    const query = request.query as { limit?: string };
    const limit = Math.min(Math.max(Number(query.limit ?? 100), 1), 300);
    const rows = await db
      .select()
      .from(sessionEvents)
      .where(eq(sessionEvents.sessionId, sessionId))
      .orderBy(desc(sessionEvents.seq))
      .limit(limit);
    rows.reverse();
    return rows.map((row) => ({
      seq: row.seq,
      type: row.type,
      payload: row.payload,
      createdAt: row.createdAt.toISOString(),
    }));
  });

  app.get("/v1/sessions/:sessionId/events", async (request, reply) => {
    const auth = request.auth!;
    const { sessionId } = request.params as { sessionId: string };
    const session = await findSessionForUser(sessionId, auth.user.id);
    if (!session) return reply.code(404).send({ error: "not_found" });

    const query = request.query as { since?: string };
    let cursor = Number(query.since ?? request.headers["last-event-id"] ?? 0);
    if (!Number.isFinite(cursor) || cursor < 0) cursor = 0;

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    reply.raw.write(": connected\n\n");

    let closed = false;
    let sending = false;

    const flush = async () => {
      if (closed || sending) return;
      sending = true;
      try {
        const rows = await db
          .select()
          .from(sessionEvents)
          .where(
            and(
              eq(sessionEvents.sessionId, sessionId),
              gt(sessionEvents.seq, cursor),
            ),
          )
          .orderBy(asc(sessionEvents.seq))
          .limit(200);
        for (const row of rows) {
          if (closed) break;
          cursor = row.seq;
          reply.raw.write(`id: ${row.seq}\n`);
          reply.raw.write(`event: session_event\n`);
          reply.raw.write(
            `data: ${JSON.stringify({
              seq: row.seq,
              type: row.type,
              payload: row.payload,
              createdAt: row.createdAt.toISOString(),
            })}\n\n`,
          );
        }
      } catch (error) {
        request.log.error({ err: error, sessionId }, "SSE flush failed");
      } finally {
        sending = false;
      }
    };

    const poll = setInterval(() => void flush(), 1000);
    const heartbeat = setInterval(() => {
      if (!closed) reply.raw.write(": ping\n\n");
    }, 15_000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(poll);
      clearInterval(heartbeat);
      reply.raw.end();
    };

    request.raw.on("close", cleanup);
    await flush();
  });
}
