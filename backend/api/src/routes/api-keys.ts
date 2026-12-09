import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { apiKeys, users } from "@reintest/db";
import { db } from "../db.js";
import { logAudit } from "../audit.js";
import { hashApiKey, requireWorkspaceRole } from "../auth.js";

const CreateKeyBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 80 }),
  expiresInDays: Type.Optional(Type.Integer({ minimum: 1, maximum: 3650 })),
});

export async function apiKeyRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/workspaces/:workspaceId/api-keys", async (request, reply) => {
    const auth = request.auth!;
    const { workspaceId } = request.params as { workspaceId: string };
    const membership = auth.workspaces.find((item) => item.workspaceId === workspaceId);
    if (!membership) return reply.code(403).send({ error: "forbidden" });
    if (membership.role === "viewer") return reply.code(403).send({ error: "forbidden" });
    const scopeToSelf = membership.role === "member";
    const rows = await db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        prefix: apiKeys.prefix,
        lastUsedAt: apiKeys.lastUsedAt,
        createdAt: apiKeys.createdAt,
        expiresAt: apiKeys.expiresAt,
        revokedAt: apiKeys.revokedAt,
        ownerName: users.name,
        ownerEmail: users.email,
      })
      .from(apiKeys)
      .innerJoin(users, eq(users.id, apiKeys.userId))
      .where(
        scopeToSelf
          ? and(eq(apiKeys.workspaceId, workspaceId), eq(apiKeys.userId, auth.user.id))
          : eq(apiKeys.workspaceId, workspaceId),
      )
      .orderBy(desc(apiKeys.createdAt));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
      owner: row.ownerName ?? row.ownerEmail ?? "成员",
    }));
  });

  app.post(
    "/v1/workspaces/:workspaceId/api-keys",
    { schema: { body: CreateKeyBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { workspaceId } = request.params as { workspaceId: string };
      const membership = requireWorkspaceRole(auth, workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const body = request.body as { name: string; expiresInDays?: number };

      const existing = await db
        .select({
          userId: apiKeys.userId,
          revokedAt: apiKeys.revokedAt,
          expiresAt: apiKeys.expiresAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.workspaceId, workspaceId));
      const active = existing.filter(
        (key) => !key.revokedAt && (!key.expiresAt || key.expiresAt.getTime() > Date.now()),
      );
      const scoped =
        membership.role === "member"
          ? active.filter((key) => key.userId === auth.user.id)
          : active;
      if (scoped.length >= 2) {
        return reply.code(409).send({
          error: "api_key_limit",
          message: "每个工作区最多只能有 2 把活跃的 API 密钥，请先吊销一把。",
        });
      }

      const raw = `rnt_${randomBytes(24).toString("hex")}`;
      const expiresAt = body.expiresInDays
        ? new Date(Date.now() + body.expiresInDays * 86_400_000)
        : null;

      const [created] = await db
        .insert(apiKeys)
        .values({
          workspaceId,
          userId: auth.user.id,
          name: body.name.trim(),
          prefix: raw.slice(0, 12),
          keyHash: hashApiKey(raw),
          expiresAt,
        })
        .returning();
      if (!created) return reply.code(500).send({ error: "failed" });

      void logAudit({
        workspaceId,
        actorId: auth.user.id,
        action: "api_key.created",
        resource: created.id,
        metadata: { name: created.name },
      });
      return reply.code(201).send({
        id: created.id,
        name: created.name,
        prefix: created.prefix,
        key: raw,
        createdAt: created.createdAt.toISOString(),
        expiresAt: created.expiresAt?.toISOString() ?? null,
      });
    },
  );

  app.delete(
    "/v1/workspaces/:workspaceId/api-keys/:keyId",
    async (request, reply) => {
      const auth = request.auth!;
      const { workspaceId, keyId } = request.params as {
        workspaceId: string;
        keyId: string;
      };
      const membership = requireWorkspaceRole(auth, workspaceId, [
        "owner",
        "admin",
        "member",
      ]);
      if (!membership) return reply.code(403).send({ error: "forbidden" });
      const [target] = await db
        .select({ userId: apiKeys.userId })
        .from(apiKeys)
        .where(and(eq(apiKeys.id, keyId), eq(apiKeys.workspaceId, workspaceId)))
        .limit(1);
      if (!target) return reply.code(404).send({ error: "not_found" });
      if (membership.role === "member" && target.userId !== auth.user.id) {
        return reply.code(403).send({ error: "forbidden" });
      }
      const [updated] = await db
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiKeys.id, keyId), eq(apiKeys.workspaceId, workspaceId)))
        .returning();
      if (!updated) return reply.code(404).send({ error: "not_found" });
      void logAudit({
        workspaceId,
        actorId: auth.user.id,
        action: "api_key.revoked",
        resource: updated.id,
        metadata: { name: updated.name },
      });
      return { ok: true, id: updated.id };
    },
  );
}
