import type { FastifyRequest } from "fastify";
import type { TeamSyncActor } from "./dispatcher.js";

/** Build the sync actor for the current request, or null when unauthenticated. */
export function teamActor(request: FastifyRequest): TeamSyncActor | null {
  const auth = request.auth;
  if (!auth) return null;
  return {
    token: request.authToken ?? null,
    userId: auth.user.id,
    sub: auth.user.keycloakSub,
  };
}

/** team-backed routes require a user JWT; API keys are rejected. */
export function isApiKeyRequest(request: FastifyRequest): boolean {
  return request.authKind === "api_key";
}
