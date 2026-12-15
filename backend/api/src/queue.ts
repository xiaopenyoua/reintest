import {
  closeQueueSystem,
  createWorker,
  enqueueDurable,
  kickOutbox,
  QUEUES,
  stableJobId,
  startOutboxRelay,
  upsertCron,
  writeOutbox,
  type AgentControlJob,
  type AgentRunJob,
  type CodegenRunJob,
  type DbLike,
  type ExecutionChainJob,
  type ExecutionRunJob,
  type HealRequestJob,
} from "@reintest/queue";
import { db, pool } from "./db.js";

export {
  QUEUES,
  type AgentControlJob,
  type AgentRunJob,
  type CodegenRunJob,
  type ExecutionChainJob,
  type ExecutionRunJob,
  type HealRequestJob,
};

export const AGENT_RUN_QUEUE = QUEUES.agentRun;
export const SCHEDULE_TICK_QUEUE = QUEUES.scheduleTick;
export const AGENT_CONTROL_QUEUE = QUEUES.agentControl;
export const HEAL_REQUEST_QUEUE = QUEUES.healRequest;
export const EXECUTION_RUN_QUEUE = QUEUES.executionRun;
export const CODEGEN_RUN_QUEUE = QUEUES.codegenRun;

const JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 2_000 },
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
};

let started = false;
let stopRelay: (() => void) | null = null;
let scheduleTickHandler: (() => Promise<void>) | null = null;

export async function startQueue(): Promise<void> {
  if (started) return;
  started = true;
  stopRelay = startOutboxRelay(db);
  createWorker(
    QUEUES.scheduleTick,
    async () => {
      if (!scheduleTickHandler) return;
      // pg-boss used an exclusive queue policy; BullMQ has no equivalent, so
      // guard the tick cluster-wide. Overlapping ticks are skipped, not queued.
      const client = await pool.connect();
      try {
        const result = await client.query<{ locked: boolean }>(
          "select pg_try_advisory_lock(hashtext('schedule.tick')) as locked",
        );
        if (!result.rows[0]?.locked) return;
        await scheduleTickHandler();
      } finally {
        await client
          .query("select pg_advisory_unlock(hashtext('schedule.tick'))")
          .catch(() => undefined);
        client.release();
      }
    },
    { concurrency: 1 },
  );
}

export async function sendAgentRun(
  job: AgentRunJob & { jobId?: string },
): Promise<string | null> {
  return enqueueDurable(db, {
    queueName: QUEUES.agentRun,
    jobName: "agent.run",
    payload: {
      sessionId: job.sessionId,
      text: job.text,
      kind: job.kind,
      healRunId: job.healRunId,
      healRunIds: job.healRunIds,
    },
    jobId: job.jobId,
    options: JOB_OPTIONS,
  });
}

export async function sendHealRequest(job: HealRequestJob): Promise<string | null> {
  return enqueueDurable(db, {
    queueName: QUEUES.healRequest,
    jobName: "heal.request",
    payload: { ...job },
    jobId: `heal.request:${job.healRunId}`,
    options: JOB_OPTIONS,
  });
}

/**
 * Write the agent wake-up inside the caller's transaction. Pair with
 * `kickQueuedJob` after commit; a failed kick is retried by the relay.
 */
export async function writeAgentRunJob(
  tx: DbLike,
  job: AgentRunJob & { jobId?: string },
): Promise<string> {
  return writeOutbox(tx, {
    queueName: QUEUES.agentRun,
    jobName: "agent.run",
    payload: { sessionId: job.sessionId, text: job.text, kind: job.kind },
    jobId: job.jobId,
    options: JOB_OPTIONS,
  });
}

export async function kickQueuedJob(rowId: string): Promise<void> {
  await kickOutbox(db, rowId).catch((error) =>
    console.error("[api] failed to kick outbox row; relay will retry", rowId, error),
  );
}

export async function sendExecutionRun(job: ExecutionRunJob): Promise<string | null> {
  return enqueueDurable(db, {
    queueName: QUEUES.executionRun,
    jobName: "execution.run",
    payload: { ...job },
    jobId: `execution.run:${job.caseResultId}`,
    options: JOB_OPTIONS,
  });
}

export async function sendCodegenRun(job: CodegenRunJob): Promise<string | null> {
  return enqueueDurable(db, {
    queueName: QUEUES.codegenRun,
    jobName: "codegen.run",
    payload: { ...job },
    // groupKey is a display key and repeats across independent chains; the
    // chainId is unique per chain and must be the dedupe key.
    jobId: stableJobId(
      "codegen",
      job.executionId,
      job.chainId ?? job.cases[0]?.caseKey ?? job.groupKey,
    ),
    options: JOB_OPTIONS,
  });
}

export async function sendExecutionChain(
  job: ExecutionChainJob,
): Promise<string | null> {
  return enqueueDurable(db, {
    queueName: QUEUES.executionChain,
    jobName: "execution.chain",
    payload: { ...job },
    jobId: stableJobId(
      "chain",
      job.executionId,
      job.cases[0]?.caseKey ?? "empty",
    ),
    options: JOB_OPTIONS,
  });
}

export async function stopQueue(): Promise<void> {
  if (!started) return;
  started = false;
  stopRelay?.();
  stopRelay = null;
  await closeQueueSystem();
}

export async function registerScheduleTick(
  handler: () => Promise<void>,
): Promise<void> {
  scheduleTickHandler = handler;
  try {
    await upsertCron(QUEUES.scheduleTick, "schedule-tick", "* * * * *", "tick");
  } catch (error) {
    console.error("[api] failed to register schedule.tick; retrying in 30s", error);
    const timer = setTimeout(() => void registerScheduleTick(handler), 30_000);
    timer.unref();
  }
}

export async function sendAgentControl(
  job: AgentControlJob,
): Promise<string | null> {
  return enqueueDurable(db, {
    queueName: QUEUES.agentControl,
    jobName: "agent.control",
    payload: { ...job },
    jobId: `agent.control:${job.sessionId}:${Date.now()}`,
    options: { attempts: 1 },
  });
}
