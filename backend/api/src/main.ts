import Fastify, { type FastifyError } from "fastify";
import cors from "@fastify/cors";
import { env } from "./env.js";
import { db, pool } from "./db.js";
import { requireAuth } from "./auth.js";
import { projectRoutes } from "./routes/projects.js";
import { giteaRoutes } from "./routes/gitea.js";
import { sessionRoutes } from "./routes/sessions.js";
import { executionRoutes } from "./routes/executions.js";
import { pendingRoutes } from "./routes/pending.js";
import { workspaceRoutes } from "./routes/workspaces.js";
import { testListRoutes } from "./routes/test-lists.js";
import { scheduleRoutes, tickSchedules } from "./routes/schedules.js";
import { apiKeyRoutes } from "./routes/api-keys.js";
import { uploadRoutes } from "./routes/uploads.js";
import { agentRoutes } from "./routes/agents.js";
import { teamRoutes } from "./routes/team.js";
import { registerScheduleTick, startQueue, stopQueue } from "./queue.js";
import { isApiKeyRequest, teamActor } from "./team/actor.js";
import { syncIdentity } from "./team/identity.js";
import { triggerOutboxDrain } from "./team/dispatcher.js";
import { teamEnv } from "./team/env.js";
import { sql } from "drizzle-orm";

process.on("uncaughtException", (error) => {
  const message = error instanceof Error ? error.message : String(error);
  if (/Connection terminated|ECONNRESET|connection timeout/i.test(message)) {
    console.error("[api] transient database connection error", message);
    return;
  }
  console.error("[api] uncaught exception", error);
  process.exit(1);
});

const app = Fastify({
  logger: {
    level: env.nodeEnv === "production" ? "info" : "debug",
    redact: {
      paths: [
        "req.headers.authorization",
        "request.headers.authorization",
        "headers.authorization",
        "headers.x-api-key",
        "req.headers.x-api-key",
        "*.token",
        "*.apiKey",
      ],
      censor: "[redacted]",
    },
  },
});

await app.register(cors, {
  origin: env.webOrigin,
  allowedHeaders: [
      "Authorization",
      "Content-Type",
      "Last-Event-ID",
      "Idempotency-Key",
      "X-API-Key",
    ],
  methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
});

const healthHandler = async () => {
  await db.execute(sql`select 1`);
  return { ok: true };
};
app.get("/health", healthHandler);
app.get("/v1/health", healthHandler);

app.addHook("preHandler", async (request, reply) => {
  if (request.url.startsWith("/health") || request.url.startsWith("/v1/health")) return;
  await requireAuth(request, reply);
  if (request.auth && request.authToken && request.authKind === "jwt") {
    // A user request is the only place a team write can reuse a live JWT.
    triggerOutboxDrain({
      token: request.authToken,
      userId: request.auth.user.id,
      sub: request.auth.user.keycloakSub,
    });
  }
});

app.get("/v1/me", async (request, reply) => {
  const auth = request.auth!;
  if (isApiKeyRequest(request)) {
    return reply.code(403).send({ error: "team_jwt_required" });
  }
  // Team linkage is temporarily disabled: serve the locally projected user.
  if (!teamEnv.enabled) {
    return { user: auth.user, workspaces: auth.workspaces };
  }
  const actor = teamActor(request);
  if (!actor?.token) {
    return reply.code(403).send({ error: "team_jwt_required" });
  }
  try {
    const workspaces = await syncIdentity(actor.token, actor.userId, actor.sub);
    triggerOutboxDrain(actor);
    return {
      user: auth.user,
      workspaces,
    };
  } catch (error) {
    request.log.warn({ err: error }, "team identity sync failed");
    return reply.code(502).send({ error: "team_unavailable" });
  }
});

await app.register(projectRoutes);
await app.register(giteaRoutes);
await app.register(sessionRoutes);
await app.register(executionRoutes);
await app.register(pendingRoutes);
await app.register(workspaceRoutes);
await app.register(testListRoutes);
await app.register(scheduleRoutes);
await app.register(apiKeyRoutes);
await app.register(uploadRoutes);
await app.register(agentRoutes);
await app.register(teamRoutes);

app.setErrorHandler((error: FastifyError, request, reply) => {
  request.log.error({ err: error }, "request failed");
  if (reply.sent) return;
  const status = error.statusCode ?? 500;
  reply.code(status).send({
    error: status >= 500 ? "internal_error" : error.code ?? "request_error",
    message: status >= 500 ? undefined : error.message,
  });
});

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await stopQueue();
  await app.close();
  await pool.end();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await startQueue();
await registerScheduleTick(async () => {
  await tickSchedules();
});
// Warm a few connections so the first user request does not pay connection setup.
void Promise.all(
  Array.from({ length: Math.min(4, Number(process.env.PG_POOL_MAX ?? 16) || 16) }, () =>
    pool.query("select 1").catch(() => undefined),
  ),
);
await app.listen({ host: "0.0.0.0", port: env.port });
