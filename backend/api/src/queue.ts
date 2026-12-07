import { PgBoss } from "pg-boss";
import { env } from "./env.js";

export const AGENT_RUN_QUEUE = "agent.run";

export interface AgentRunJob {
  sessionId: string;
  text: string;
}

const boss = new PgBoss({
  connectionString: env.databaseUrl,
  schema: "pgboss",
  useListenNotify: true,
});

boss.on("error", (error: Error) => {
  console.error("[api] pg-boss error", error);
});

let started = false;

export async function startQueue(): Promise<void> {
  if (started) return;
  await boss.start();
  started = true;
}

export async function sendAgentRun(job: AgentRunJob): Promise<string | null> {
  return boss.send(AGENT_RUN_QUEUE, job, {
    retryLimit: 2,
    retryDelay: 2,
    expireInSeconds: 600,
  });
}

export async function stopQueue(): Promise<void> {
  if (!started) return;
  await boss.stop({ graceful: true });
  started = false;
}
