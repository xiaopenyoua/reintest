import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { rm, stat, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { Type } from "typebox";
import { and, asc, eq, gt, isNull, notLike, or, sql } from "drizzle-orm";
import {
  agentSessions,
  agents,
  environments,
  memberships,
  projects,
  repoSnapshots,
  sessionEvents,
} from "@reintest/db";
import type {
  CreateDraftSessionRequest,
  CreateDraftSessionResponse,
  CreateSessionRequest,
  SendMessageRequest,
  SessionSummary,
  SlashCommandName,
} from "@reintest/shared";
import {
  buildSlashCommandPrompt,
  isSlashCommandName,
  parseSlashCommandInput,
} from "@reintest/shared";
import { db } from "../db.js";
import { env } from "../env.js";
import { requireWorkspaceRole } from "../auth.js";
import { buildRepoSnapshot } from "../gitea.js";
import {
  mergeDraftSourceInputs,
  moveStagedDocumentsIntoProject,
  normalizeDocuments,
  normalizeRepoFullName,
  recordProjectSources,
} from "../project-sources.js";
import { kickQueuedJob, sendAgentControl, sendAgentRun, writeAgentRunJob } from "../queue.js";
import {
  apiSessionOutputsDir,
  apiSessionScopeKey,
  apiWorkspaceRoot,
  projectScopeFor,
  sessionScopeFor,
  storageKeyToAbs,
} from "../storage.js";
import { deleteCodexThread } from "../codex-thread.js";
import { ensureProjectCodexInitialized } from "../codex-project.js";

const CreateDraftSessionBody = Type.Object({
  workspaceId: Type.Optional(Type.String({ format: "uuid" })),
  title: Type.Optional(Type.String({ maxLength: 200 })),
});

const CreateSessionBody = Type.Object({
  title: Type.Optional(Type.String({ maxLength: 200 })),
});

const SendMessageBody = Type.Object({
  text: Type.String({ minLength: 1, maxLength: 20_000 }),
  documents: Type.Optional(
    Type.Array(
      Type.Object({
        name: Type.String({ minLength: 1, maxLength: 200 }),
        path: Type.String({ minLength: 1, maxLength: 1000 }),
      }),
      { maxItems: 20 },
    ),
  ),
  repoFullName: Type.Optional(Type.String({ maxLength: 200 })),
  command: Type.Optional(Type.String({ maxLength: 20 })),
  commandArgs: Type.Optional(Type.String({ maxLength: 4000 })),
});

const SessionEnvironmentBody = Type.Object({
  environmentId: Type.String({ format: "uuid" }),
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

/**
 * Sessions are private to their creator. Workspace membership is NOT enough:
 * two members of the same workspace must never see each other's session,
 * transcript, screenshots or pending actions. Workspace owners/admins get
 * metadata only through audit/admin surfaces, never through this lookup.
 */
async function findSessionForOwner(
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
    .where(
      and(
        eq(agentSessions.id, sessionId),
        eq(agentSessions.userId, userId),
      ),
    )
    .limit(1);
  return rows[0]?.session;
}

export async function sessionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/agent/model", async (request) => {
    const auth = request.auth!;
    const query = request.query as { workspaceId?: string };
    const workspaceId =
      query.workspaceId &&
      auth.workspaces.some((item) => item.workspaceId === query.workspaceId)
        ? query.workspaceId
        : auth.workspaces[0]?.workspaceId;
    if (workspaceId) {
      const [row] = await db
        .select({ model: agents.model })
        .from(agents)
        .where(
          and(
            eq(agents.workspaceId, workspaceId),
            eq(agents.isOrchestrator, true),
            eq(agents.system, "generation"),
          ),
        )
        .limit(1);
      if (row?.model?.trim()) return { model: row.model.trim() };
    }
    return { model: env.llmModel };
  });
  // Session-first New Project entry. Creates a visible draft project plus the
  // session in one transaction; nothing is status='created' until confirm.
  app.post(
    "/v1/sessions",
    { schema: { body: CreateDraftSessionBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const body = request.body as CreateDraftSessionRequest;
      const workspaceId = body.workspaceId ?? auth.workspaces[0]?.workspaceId;
      if (!workspaceId) return reply.code(400).send({ error: "no_workspace" });

      const membership = requireWorkspaceRole(auth, workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });

      const created = await db.transaction(async (tx) => {
        const [project] = await tx
          .insert(projects)
          .values({
            workspaceId,
            name: "New project",
            type: "frontend",
            status: "draft",
            createdBy: auth.user.id,
          })
          .returning();
        if (!project) throw new Error("Failed to create draft project");

        const [session] = await tx
          .insert(agentSessions)
          .values({
            workspaceId,
            projectId: project.id,
            userId: auth.user.id,
            title: body.title ?? "New session",
            status: "idle",
          })
          .returning();
        if (!session) throw new Error("Failed to create session");

        return { project, session };
      });

      await ensureProjectCodexInitialized({
        workspaceId,
        projectId: created.project.id,
      }).catch((error) => {
        request.log.warn(
          { err: error, projectId: created.project.id },
          "failed to initialize project codex directory",
        );
      });

      const response: CreateDraftSessionResponse = {
        session: toSummary(created.session),
        projectId: created.project.id,
        draft: true,
      };
      return reply.code(201).send(response);
    },
  );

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

      await ensureProjectCodexInitialized({
        workspaceId: project.workspaceId,
        projectId: project.id,
      }).catch((error) => {
        request.log.warn(
          { err: error, projectId: project.id },
          "failed to initialize project codex directory",
        );
      });

      return reply.code(201).send(toSummary(session));
    },
  );

  app.get("/v1/projects/:projectId/sessions", async (request) => {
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
      .where(
        and(
          eq(agentSessions.projectId, projectId),
          eq(agentSessions.userId, auth.user.id),
          or(
            isNull(agentSessions.title),
            notLike(agentSessions.title, "脚本生成 · %"),
          ),
        ),
      )
      .orderBy(asc(agentSessions.createdAt));
    return rows.map(({ session }) => toSummary(session));
  });

  app.get("/v1/sessions/:sessionId", async (request, reply) => {
    const auth = request.auth!;
    const { sessionId } = request.params as { sessionId: string };
    const session = await findSessionForOwner(sessionId, auth.user.id);
    if (!session) return reply.code(404).send({ error: "not_found" });
    return toSummary(session);
  });

  app.delete("/v1/sessions/:sessionId", async (request, reply) => {
    const auth = request.auth!;
    const { sessionId } = request.params as { sessionId: string };
    const session = await findSessionForOwner(sessionId, auth.user.id);
    if (!session) return reply.code(404).send({ error: "not_found" });
    const membership = requireWorkspaceRole(auth, session.workspaceId, [
      "owner",
      "admin",
      "member",
    ]);
    if (!membership) return reply.code(403).send({ error: "forbidden" });

    if (session.status === "running") {
      // The replica that owns the run aborts and then cleans its own resources
      // in `finally` once it notices the row is gone. Sending cleanup here
      // could delete the workspace under a still-running session on another
      // replica.
      await sendAgentControl({ sessionId, action: "abort" }).catch(() => undefined);
    } else {
      await sendAgentControl({ sessionId, action: "cleanup" }).catch(() => undefined);
    }

    const runtimeSessionFile = session.runtimeSessionFile;
    // Delete DB rows first. session_events and pending_actions cascade.
    await db.delete(agentSessions).where(eq(agentSessions.id, sessionId));

    const workspaceRoot = apiWorkspaceRoot();
    if (runtimeSessionFile) {
      // runtime_session_file stores a relative storage key under the data root.
      const abs = storageKeyToAbs(runtimeSessionFile);
      if (abs && abs.startsWith(`${workspaceRoot}${sep}`)) {
        await rm(abs, { force: true }).catch(() => undefined);
      }
    }
    // Removing the session scope deletes its temp docs, work state, outputs and
    // any subagent codex homes; the shared project `.codex` stays intact.
    if (session.workspaceId) {
      const scopeKey = apiSessionScopeKey(
        session.workspaceId,
        session.projectId ?? null,
        sessionId,
      );
      const sessionDir = storageKeyToAbs(scopeKey);
      if (sessionDir && sessionDir.startsWith(`${workspaceRoot}${sep}`)) {
        await rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
    // Remove the Codex thread from the shared project CODEX_HOME when possible.
    await deleteCodexThread({
      workspaceId: session.workspaceId,
      projectId: session.projectId ?? null,
      threadId: session.runtimeSessionId,
    }).catch(() => false);

    return reply.code(204).send();
  });

  app.post("/v1/sessions/:sessionId/internal-message", async (request, reply) => {
    const auth = request.auth!;
    const { sessionId } = request.params as { sessionId: string };
    const body = request.body as { text?: string };
    if (!body?.text || body.text.length > 4000) {
      return reply.code(400).send({ error: "invalid_text" });
    }
    const session = await findSessionForOwner(sessionId, auth.user.id);
    if (!session) return reply.code(404).send({ error: "not_found" });
    await sendAgentRun({ sessionId, text: body.text, kind: "internal" });
    return { ok: true };
  });

  app.post("/v1/sessions/:sessionId/abort", async (request, reply) => {
    const auth = request.auth!;
    const { sessionId } = request.params as { sessionId: string };
    const session = await findSessionForOwner(sessionId, auth.user.id);
    if (!session) return reply.code(404).send({ error: "not_found" });
    // The flag reaches the replica that owns the run; the control job wakes a
    // local session immediately when it happens to land on the same process.
    // An idle session has nothing to abort: writing the flag there would make
    // the next user message skip its run.
    if (session.status === "running" || session.status === "queued") {
      await db
        .update(agentSessions)
        .set({ stopReason: "abort_requested", updatedAt: new Date() })
        .where(eq(agentSessions.id, sessionId));
    }
    await sendAgentControl({ sessionId, action: "abort" });
    return { ok: true };
  });

  app.patch(
    "/v1/sessions/:sessionId/environment",
    { schema: { body: SessionEnvironmentBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { sessionId } = request.params as { sessionId: string };
      const { environmentId } = request.body as { environmentId: string };
      const session = await findSessionForOwner(sessionId, auth.user.id);
      if (!session) return reply.code(404).send({ error: "not_found" });
      if (!session.projectId) {
        return reply.code(400).send({ error: "project_required" });
      }
      const [environment] = await db
        .select()
        .from(environments)
        .where(
          and(
            eq(environments.id, environmentId),
            eq(environments.projectId, session.projectId),
          ),
        )
        .limit(1);
      if (!environment) return reply.code(404).send({ error: "environment_not_found" });
      await db
        .update(agentSessions)
        .set({ environmentId: environment.id, updatedAt: new Date() })
        .where(eq(agentSessions.id, sessionId));
      return { environmentId: environment.id };
    },
  );

  app.post(
    "/v1/sessions/:sessionId/messages",
    { schema: { body: SendMessageBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { sessionId } = request.params as { sessionId: string };
      const body = request.body as SendMessageRequest & {
        command?: string;
        commandArgs?: string;
      };
      let text = body.text;
      let command: SlashCommandName | null = null;
      let commandArgs = "";
      if (body.command?.trim()) {
        const candidate = body.command.trim().toLowerCase();
        if (!isSlashCommandName(candidate) || candidate === "new") {
          return reply.code(400).send({ error: "invalid_command" });
        }
        command = candidate;
        commandArgs = (body.commandArgs ?? "").trim();
      } else {
        // Tolerate raw slash-command text from API clients: translate known
        // tokens into the same deterministic task prompt instead of letting
        // the model guess what "/plan ..." means.
        const parsed = parseSlashCommandInput(text);
        if (parsed) {
          if (parsed.name === "new") {
            return reply.code(400).send({ error: "invalid_command" });
          }
          command = parsed.name;
          commandArgs = parsed.args;
          text = buildSlashCommandPrompt(parsed.name, parsed.args);
        }
      }
      let documents = normalizeDocuments(body.documents);
      const repoFullName = normalizeRepoFullName(body.repoFullName);

      const session = await findSessionForOwner(sessionId, auth.user.id);
      if (!session) return reply.code(404).send({ error: "not_found" });

      if (session.projectId) {
        const scope = await projectScopeFor(db, session.projectId);
        if (scope) {
          await ensureProjectCodexInitialized({
            workspaceId: scope.workspaceId,
            projectId: session.projectId,
          }).catch((error) => {
            request.log.warn(
              { err: error, projectId: session.projectId },
              "failed to initialize project codex directory",
            );
          });
          if (documents.some((doc) => doc.path.startsWith("tmp/"))) {
            documents = await moveStagedDocumentsIntoProject(db, {
              workspaceId: scope.workspaceId,
              projectId: session.projectId,
              documents,
            }).catch((error) => {
              request.log.warn(
                { err: error, projectId: session.projectId },
                "failed to move staged uploads into project",
              );
              return documents;
            });
          }
        }
      }

      let repoSnapshot: Awaited<ReturnType<typeof buildRepoSnapshot>> | null = null;
      if (repoFullName && session.projectId) {
        const [project] = await db
          .select({ status: projects.status })
          .from(projects)
          .where(eq(projects.id, session.projectId))
          .limit(1);
        if (project?.status === "created") {
          repoSnapshot = await buildRepoSnapshot(repoFullName).catch((error) => {
            request.log.warn(
              { err: error, repo: repoFullName },
              "failed to snapshot linked repository",
            );
            return null;
          });
        }
      }

      const { seq, outboxId } = await db.transaction(async (tx) => {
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
          payload: {
            text,
            ...(command ? { command, commandArgs } : {}),
            ...(documents.length ? { documents } : {}),
            ...(repoFullName ? { repoFullName } : {}),
          },
        });
        if (session.projectId && (documents.length || repoFullName)) {
          const [project] = await tx
            .select({ id: projects.id, status: projects.status, settings: projects.settings })
            .from(projects)
            .where(eq(projects.id, session.projectId))
            .limit(1);
          if (project?.status === "draft") {
            await tx
              .update(projects)
              .set({
                settings: mergeDraftSourceInputs(project.settings, {
                  documents,
                  repoFullName,
                }),
                updatedAt: new Date(),
              })
              .where(eq(projects.id, project.id));
          } else if (project) {
            if (repoSnapshot) {
              await tx.insert(repoSnapshots).values({
                projectId: project.id,
                repoFullName: repoSnapshot.repoFullName,
                defaultBranch: repoSnapshot.defaultBranch,
                commitSha: repoSnapshot.commitSha,
                tree: repoSnapshot.tree,
                summary: repoSnapshot.summary,
              });
            }
            await recordProjectSources(tx, {
              projectId: project.id,
              repoFullName,
              repoMeta: repoSnapshot
                ? {
                    defaultBranch: repoSnapshot.defaultBranch,
                    commitSha: repoSnapshot.commitSha,
                  }
                : undefined,
              createdBy: auth.user.id,
            });
          }
        }
        const outboxId = await writeAgentRunJob(tx, {
          sessionId,
          text,
          jobId: `session:${sessionId}:turn:${updated.lastSeq}`,
        });
        return { seq: updated.lastSeq, outboxId };
      });

      // The wake-up is durable now; delivery is best effort and relay-backed.
      void kickQueuedJob(outboxId);

      return reply.code(202).send({ seq });
    },
  );

  app.get("/v1/sessions/:sessionId/events", async (request, reply) => {
    const auth = request.auth!;
    const { sessionId } = request.params as { sessionId: string };
    const session = await findSessionForOwner(sessionId, auth.user.id);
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

    const poll = setInterval(() => void flush(), 400);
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

  app.get(
    "/v1/sessions/:sessionId/exploration/:fileName",
    async (request, reply) => {
      const auth = request.auth!;
      const { sessionId, fileName } = request.params as {
        sessionId: string;
        fileName: string;
      };
      const session = await findSessionForOwner(sessionId, auth.user.id);
      if (!session) return reply.code(404).send({ error: "not_found" });
      if (!/^[A-Za-z0-9._-]+\.(png|jpe?g|webp)$/i.test(fileName)) {
        return reply.code(400).send({ error: "invalid_file" });
      }
      const scope = await sessionScopeFor(db, sessionId);
      if (!scope) return reply.code(404).send({ error: "not_found" });
      const explorationDir = join(
        apiSessionOutputsDir(scope.workspaceId, scope.projectId, sessionId),
        "exploration",
      );
      const filePath = join(explorationDir, fileName);
      if (fileName.startsWith("live")) {
        // Marks that a UI is watching the live preview; the agent's capture
        // loop stays idle while this marker is stale.
        void writeFile(join(explorationDir, ".live-watch"), String(Date.now())).catch(
          () => undefined,
        );
      }
      let found = false;
      try {
        const info = await stat(filePath);
        found = info.isFile();
      } catch {
        found = false;
      }
      if (!found) return reply.code(404).send({ error: "not_found" });
      reply.header(
        "cache-control",
        fileName.startsWith("live") ? "no-store" : "private, max-age=300",
      );
      return reply
        .type(fileName.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg")
        .send(createReadStream(filePath));
    },
  );
}
