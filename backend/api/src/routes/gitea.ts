import type { FastifyInstance } from "fastify";
import { listRepos } from "../gitea.js";

export async function giteaRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/gitea/repos", async (request, reply) => {
    try {
      return await listRepos();
    } catch (error) {
      request.log.error({ err: error }, "failed to list gitea repos");
      return reply.code(502).send({ error: "gitea_unavailable" });
    }
  });
}
