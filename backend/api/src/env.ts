import { config } from "dotenv";

config({ path: "../../.env" });

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env: ${name}`);
  return value;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.API_PORT ?? 36023),
  webOrigin: required("WEB_ORIGIN"),
  databaseUrl: required("DATABASE_URL"),
  keycloakUrl: required("KEYCLOAK_URL").replace(/\/$/, ""),
  keycloakRealm: required("KEYCLOAK_REALM"),
  keycloakClientId: required("KEYCLOAK_CLIENT_ID"),
  llmModel: process.env.LLM_MODEL ?? "DeepSeek-V4.1-Flash-1017",
  llmBaseUrl: process.env.LLM_BASE_URL ?? "",
  llmApiKey: process.env.LLM_API_KEY ?? "",
  giteaBaseUrl: (process.env.GITEA_BASE_URL ?? "").replace(/\/$/, ""),
  giteaToken: process.env.GITEA_TOKEN ?? "",
  giteaTlsInsecure: process.env.GITEA_TLS_INSECURE === "true",
} as const;

if (!env.giteaBaseUrl || !env.giteaToken) {
  console.warn("[api] Gitea is not configured; /v1/gitea routes will fail");
}
