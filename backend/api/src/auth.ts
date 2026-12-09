import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import type { FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { apiKeys, memberships, users, workspaces } from "@reintest/db";
import { db } from "./db.js";
import { env } from "./env.js";

const issuer = `${env.keycloakUrl}/realms/${env.keycloakRealm}`;
const jwks = createRemoteJWKSet(
  new URL(`${issuer}/protocol/openid-connect/certs`),
);

export interface AuthUser {
  id: string;
  keycloakSub: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
}

export interface WorkspaceMembership {
  workspaceId: string;
  name: string;
  role: "owner" | "admin" | "member" | "viewer";
}

export interface AuthContext {
  user: AuthUser;
  workspaces: WorkspaceMembership[];
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export async function verifyKeycloakToken(token: string): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, jwks, { issuer });
  if (payload.azp !== env.keycloakClientId) {
    throw new Error("Token was not issued for this client");
  }
  if (!payload.sub) throw new Error("Token has no subject");
  return payload;
}

async function ensureUser(payload: JWTPayload): Promise<AuthUser> {
  const keycloakSub = payload.sub!;
  const email = typeof payload.email === "string" ? payload.email : null;
  const name =
    typeof payload.name === "string"
      ? payload.name
      : typeof payload.preferred_username === "string"
        ? payload.preferred_username
        : null;

  const inserted = await db
    .insert(users)
    .values({ keycloakSub, email, name })
    .onConflictDoNothing({ target: users.keycloakSub })
    .returning();

  const user =
    inserted[0] ??
    (
      await db.select().from(users).where(eq(users.keycloakSub, keycloakSub)).limit(1)
    )[0];

  if (!user) throw new Error("Failed to create or load user");

  const existing = await db
    .select({ workspaceId: memberships.workspaceId })
    .from(memberships)
    .where(eq(memberships.userId, user.id))
    .limit(1);

  if (!existing.length) {
    await db.transaction(async (tx) => {
      const [workspace] = await tx
        .insert(workspaces)
        .values({ name: "Personal", createdBy: user.id })
        .returning();
      if (!workspace) throw new Error("Failed to create default workspace");
      await tx
        .insert(memberships)
        .values({ workspaceId: workspace.id, userId: user.id, role: "owner" });
    });
  }

  return {
    id: user.id,
    keycloakSub: user.keycloakSub,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
  };
}

export async function loadAuthContext(payload: JWTPayload): Promise<AuthContext> {
  const user = await ensureUser(payload);
  const rows = await db
    .select({
      workspaceId: memberships.workspaceId,
      name: workspaces.name,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, user.id));

  return { user, workspaces: rows };
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

async function loadApiKeyContext(rawKey: string): Promise<AuthContext | null> {
  const [row] = await db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.keyHash, hashApiKey(rawKey)))
    .limit(1);
  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt && row.expiresAt.getTime() < Date.now()) return null;

  const [user] = await db.select().from(users).where(eq(users.id, row.userId)).limit(1);
  if (!user) return null;

  await db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, row.id));

  const rows = await db
    .select({
      workspaceId: memberships.workspaceId,
      name: workspaces.name,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(
      and(
        eq(memberships.userId, user.id),
        eq(memberships.workspaceId, row.workspaceId),
      ),
    );

  if (!rows.length) return null;

  return {
    user: {
      id: user.id,
      keycloakSub: user.keycloakSub,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
    },
    workspaces: rows,
  };
}

export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const apiKeyHeader = request.headers["x-api-key"];
  if (typeof apiKeyHeader === "string" && apiKeyHeader.trim()) {
    try {
      const context = await loadApiKeyContext(apiKeyHeader.trim());
      if (context) {
        request.auth = context;
        return;
      }
    } catch (error) {
      request.log.warn({ err: error }, "api key verification failed");
    }
    await reply.code(401).send({ error: "invalid_api_key" });
    return;
  }

  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    await reply.code(401).send({ error: "missing_bearer_token" });
    return;
  }

  try {
    const payload = await verifyKeycloakToken(header.slice("Bearer ".length));
    request.auth = await loadAuthContext(payload);
  } catch (error) {
    request.log.warn({ err: error }, "token verification failed");
    await reply.code(401).send({ error: "invalid_token" });
  }
}

export function requireWorkspaceRole(
  context: AuthContext,
  workspaceId: string,
  allowed: ReadonlyArray<WorkspaceMembership["role"]>,
): WorkspaceMembership | undefined {
  const membership = context.workspaces.find((w) => w.workspaceId === workspaceId);
  if (!membership) return undefined;
  return allowed.includes(membership.role) ? membership : undefined;
}

export async function assertMembership(
  userId: string,
  workspaceId: string,
): Promise<boolean> {
  const row = await db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.workspaceId, workspaceId)))
    .limit(1);
  return row.length > 0;
}
