import { config } from "dotenv";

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
  sessionDir: process.env.SESSION_DIR ?? "./data/sessions",
  workspaceRoot:
    process.env.AGENT_DATA_ROOT ?? process.env.WORKSPACE_ROOT ?? "./data",
  sandboxEnabled: process.env.SANDBOX_ENABLED !== "false",
  sandboxImage: process.env.SANDBOX_IMAGE ?? "reintest-sandbox:local",
  sandboxNetwork: process.env.SANDBOX_NETWORK ?? "none",
  sandboxIdleMs: Number(process.env.SANDBOX_IDLE_MS) || 10 * 60 * 1000,
  sandboxMemory: process.env.SANDBOX_MEMORY ?? "1g",
  sandboxCpus: process.env.SANDBOX_CPUS ?? "1",
  chromePath: process.env.CHROME_PATH ?? "",
  browserIdleMs: Number(process.env.BROWSER_IDLE_MS) || 30 * 60 * 1000,
  agentStallMs: Number(process.env.AGENT_STALL_MS) || 10 * 60 * 1000,
  agentConcurrency: Math.max(1, Number(process.env.AGENT_CONCURRENCY) || 5),
} as const;
