import type { FastifyInstance } from "fastify";
import { isApiKeyRequest, teamActor } from "../team/actor.js";
import { drainOutboxForUser, teamHealth } from "../team/dispatcher.js";

export async function teamRoutes(app: FastifyInstance): Promise<void> {
  // Re-deliver this user's pending team sync rows using their current JWT.
  app.post("/v1/team-sync/drain", async (request, reply) => {
    if (isApiKeyRequest(request)) {
      return reply.code(403).send({ error: "team_jwt_required" });
    }
    const actor = teamActor(request);
    if (!actor?.token) {
      return reply.code(403).send({ error: "team_jwt_required" });
    }
    return drainOutboxForUser(actor);
  });

  app.get("/v1/integrations/team/health", async (request, reply) => {
    if (isApiKeyRequest(request)) {
      return reply.code(403).send({ error: "team_jwt_required" });
    }
    const actor = teamActor(request);
    if (!actor?.token) {
      return reply.code(403).send({ error: "team_jwt_required" });
    }
    return teamHealth(actor);
  });
}
