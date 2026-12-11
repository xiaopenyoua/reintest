import { config } from "dotenv";
import { fileURLToPath } from "node:url";

config({ path: "../../.env" });

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env: ${name}`);
  return value;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  databaseUrl: required("DATABASE_URL"),
  llmApiKey: required("LLM_API_KEY"),
  giteaBaseUrl: (process.env.GITEA_BASE_URL ?? "").replace(/\/$/, ""),
  giteaToken: process.env.GITEA_TOKEN ?? "",
  giteaTlsInsecure: process.env.GITEA_TLS_INSECURE === "true",
  llmModel: process.env.LLM_MODEL ?? "DeepSeek-V4.1-Flash-1017",
  secretMasterKey: process.env.SECRET_MASTER_KEY ?? "",
  modelsPath: fileURLToPath(new URL("../config/models.json", import.meta.url)),
  agentDir: fileURLToPath(new URL("../config/pi-agent", import.meta.url)),
  sessionDir: process.env.SESSION_DIR ?? "./data/sessions",
} as const;
