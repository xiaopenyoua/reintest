import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { eq } from "drizzle-orm";
import { agentSessions, projects } from "@reintest/db";
import { db } from "../db.js";
import { requireWorkspaceRole } from "../auth.js";
import {
  projectDocumentKey,
  sessionTempDocumentKey,
} from "@reintest/shared/storage-paths";
import { ensureProjectCodexInitialized } from "../codex-project.js";
import {
  apiStagingUploadKey,
  writeBufferToStorageKey,
} from "../storage.js";

const UploadBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 200 }),
  mimeType: Type.Optional(Type.String({ maxLength: 120 })),
  data: Type.String({ minLength: 1, maxLength: 12_000_000 }),
  scope: Type.Optional(Type.Union([Type.Literal("project"), Type.Literal("session")])),
  projectId: Type.Optional(Type.String({ maxLength: 120 })),
  sessionId: Type.Optional(Type.String({ maxLength: 120 })),
  workspaceId: Type.Optional(Type.String({ maxLength: 120 })),
});

const MAX_BYTES = 8 * 1024 * 1024;

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/v1/uploads",
    { bodyLimit: 12_000_000, schema: { body: UploadBody } },
    async (request, reply) => {
      const auth = request.auth!;
      if (!auth) return reply.code(401).send({ error: "unauthorized" });
      const body = request.body as {
        name: string;
        mimeType?: string;
        data: string;
        scope?: "project" | "session";
        projectId?: string;
        sessionId?: string;
        workspaceId?: string;
      };
      const buffer = Buffer.from(body.data, "base64");
      if (!buffer.length) return reply.code(400).send({ error: "empty_file" });
      if (buffer.length > MAX_BYTES) {
        return reply.code(413).send({ error: "file_too_large", maxBytes: MAX_BYTES });
      }
      const name = basename(body.name).slice(0, 200) || "attachment";
      const documentId = randomUUID().slice(0, 8);
      let key: string | null = null;
      let workspaceId: string | null = null;
      let ensureProjectId: string | null = null;

      if (body.scope === "project" && body.projectId) {
        const [project] = await db
          .select({ workspaceId: projects.workspaceId })
          .from(projects)
          .where(eq(projects.id, body.projectId))
          .limit(1);
        if (!project) return reply.code(404).send({ error: "project_not_found" });
        workspaceId = project.workspaceId;
        ensureProjectId = body.projectId;
        key = projectDocumentKey(workspaceId, body.projectId, documentId, name);
      } else if (body.sessionId) {
        const [session] = await db
          .select({
            workspaceId: agentSessions.workspaceId,
            projectId: agentSessions.projectId,
          })
          .from(agentSessions)
          .where(eq(agentSessions.id, body.sessionId))
          .limit(1);
        if (!session) return reply.code(404).send({ error: "session_not_found" });
        workspaceId = session.workspaceId;
        ensureProjectId = session.projectId;
        key = sessionTempDocumentKey(
          workspaceId,
          session.projectId,
          body.sessionId,
          documentId,
          name,
        );
      } else if (body.workspaceId) {
        workspaceId = body.workspaceId;
        key = apiStagingUploadKey(documentId, name, workspaceId);
      } else {
        return reply.code(400).send({ error: "scope_required" });
      }

      const membership = requireWorkspaceRole(auth, workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      if (!key) return reply.code(400).send({ error: "invalid_scope" });

      if (ensureProjectId && workspaceId) {
        await ensureProjectCodexInitialized({
          workspaceId,
          projectId: ensureProjectId,
        }).catch((error) => {
          request.log.warn(
            { err: error, projectId: ensureProjectId },
            "failed to initialize project codex directory",
          );
        });
      }

      await writeBufferToStorageKey(key, buffer);
      return reply.code(201).send({
        id: documentId,
        name,
        mimeType: body.mimeType ?? "application/octet-stream",
        size: buffer.length,
        // Opaque relative storage key; never an absolute host path.
        path: key,
      });
    },
  );
}
