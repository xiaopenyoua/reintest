import { PgBoss } from "pg-boss";
import { env } from "./env.js";

export const AGENT_RUN_QUEUE = "agent.run";
export const SCHEDULE_TICK_QUEUE = "schedule.tick";
export const AGENT_CONTROL_QUEUE = "agent.control";
export const EXECUTION_RUN_QUEUE = "execution.run";
export const CODEGEN_RUN_QUEUE = "codegen.run";

export interface ExecutionRunJob {
  executionId: string;
  caseResultId: string;
  projectId: string;
  caseKey: string;
  baseUrl: string;
  runSettings?: Record<string, unknown> | null;
  steps: Array<{ type: string; description: string }>;
  scriptMode?: boolean;
  code?: string;
}

export interface AgentRunJob {
  sessionId: string;
  text: string;
  kind?: "user_message" | "pending_result" | "internal";
}

export interface CodegenRunJob {
  sessionId?: string;
  workspaceId: string;
  projectId: string;
  executionId: string;
  groupKey: string;
  /** Stable id for one serial execution chain (sibling chains run in parallel). */
  chainId?: string;
  baseUrl: string;
  environmentId?: string | null;
  force?: boolean;
  cases: Array<{
    caseKey: string;
    resultId: string;
    testCaseId: string;
    steps: Array<{ type: string; description: string }>;
  }>;
}

const boss = new PgBoss({
  connectionString: env.databaseUrl,
  schema: "pgboss",
  useListenNotify: true,
  max: Math.max(1, Number(process.env.PG_BOSS_POOL_MAX) || 2),
});

boss.on("error", (error: Error) => {
  console.error("[api] pg-boss error", error);
});

let started = false;

export async function startQueue(): Promise<void> {
  if (started) return;
  await boss.start();
  await boss.createQueue(CODEGEN_RUN_QUEUE);
  started = true;
}

export async function sendAgentRun(job: AgentRunJob): Promise<string | null> {
  return boss.send(AGENT_RUN_QUEUE, job, {
    retryLimit: 2,
    retryDelay: 2,
    expireInSeconds: 600,
  });
}

export async function sendExecutionRun(
  job: ExecutionRunJob,
): Promise<string | null> {
  return boss.send(EXECUTION_RUN_QUEUE, job, {
    retryLimit: 1,
    retryDelay: 2,
    expireInSeconds: 900,
  });
}

export async function sendCodegenRun(
  job: CodegenRunJob,
): Promise<string | null> {
  return boss.send(CODEGEN_RUN_QUEUE, job, {
    retryLimit: 1,
    retryDelay: 2,
    expireInSeconds: 900,
  });
}

export interface ExecutionChainJob {
  executionId: string;
  projectId: string;
  baseUrl: string;
  cases: Array<{
    caseResultId: string;
    caseKey: string;
    steps: Array<{ type: string; description: string }>;
    code: string | null;
  }>;
}

export async function sendExecutionChain(
  job: ExecutionChainJob,
): Promise<string | null> {
  return boss.send("execution.chain", job, {
    retryLimit: 1,
    retryDelay: 2,
    expireInSeconds: 1800,
  });
}

export async function stopQueue(): Promise<void> {
  if (!started) return;
  await boss.stop({ graceful: true });
  started = false;
}

export async function registerScheduleTick(
  handler: () => Promise<void>,
): Promise<void> {
  await boss.work(SCHEDULE_TICK_QUEUE, async () => {
    await handler();
  });
  await boss.createQueue(SCHEDULE_TICK_QUEUE, { policy: "exclusive" });
  // pg-boss stores the cron in its schedule table; re-registering is idempotent.
  await boss.schedule(SCHEDULE_TICK_QUEUE, "* * * * *");
}

export async function sendAgentControl(job: {
  sessionId: string;
  action: "abort";
}): Promise<string | null> {
  return boss.send(AGENT_CONTROL_QUEUE, job, { retryLimit: 1 });
}
