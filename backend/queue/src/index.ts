import { createHash, randomUUID } from "node:crypto";
import {
  Queue,
  Worker,
  type Job,
  type JobsOptions,
  type WorkerOptions,
} from "bullmq";
import { and, asc, eq, lt, lte } from "drizzle-orm";
import { jobOutbox } from "@reintest/db";
import type { Db } from "@reintest/db/client";

/** Queue names shared by API, agent and runner. */
export const QUEUES = {
  agentRun: "agent.run",
  agentControl: "agent.control",
  healRequest: "heal.request",
  codegenRun: "codegen.run",
  executionRun: "execution.run",
  executionChain: "execution.chain",
  scheduleTick: "schedule.tick",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export interface AgentRunJob {
  sessionId: string;
  text: string;
  kind?: "user_message" | "pending_result" | "internal";
  /** Set by the heal preparation layer so the run can close its heal_runs row. */
  healRunId?: string;
  /** Batch heal request: close all heal rows produced by one run-level click. */
  healRunIds?: string[];
}

export interface HealRequestJob {
  healRunId: string;
  /** One run-level "让 Agent 看看" click processes all failed cases as one batch. */
  healRunIds?: string[];
  /** Budget scope for this click/request; a new click gets a new key. */
  budgetKey?: string;
  sessionId: string;
  projectId: string;
  executionId: string;
  caseKey: string;
  entry?: "button" | "chat";
  createdBy?: string | null;
}

export interface AgentControlJob {
  sessionId: string;
  action: "abort" | "cleanup";
}

export type ExecutionMode = "script" | "agent";

export interface ExecutionRunJob {
  executionId: string;
  caseResultId: string;
  projectId: string;
  caseKey: string;
  caseTitle?: string;
  caseGoal?: string;
  baseUrl: string;
  runSettings?: Record<string, unknown> | null;
  steps: Array<{ type: string; description: string }>;
  executionMode?: ExecutionMode;
  scriptMode?: boolean;
  code?: string;
  entry?: string;
  planVersionId?: string | null;
  experimentId?: string | null;
}

export interface CodegenRunJob {
  sessionId?: string;
  workspaceId: string;
  projectId: string;
  executionId: string;
  groupKey: string;
  chainId?: string;
  baseUrl: string;
  environmentId?: string | null;
  force?: boolean;
  entry?: string;
  planVersionId?: string | null;
  experimentId?: string | null;
  /** Whether this group should auto-run after scripts are ready (default true). */
  execute?: boolean;
  /** Failure evidence carried over from a previous verification/heal round. */
  priorFailures?: Record<
    string,
    { failure: string; diagnostics?: Record<string, unknown> }
  >;
  /** Deterministic class metadata used for scheduling/observability. */
  classMeta?: {
    accessMode: "read" | "write" | "mixed";
    resources: string[];
    dependsOn: string[];
  };
  cases: Array<{
    caseKey: string;
    resultId: string;
    testCaseId: string;
    steps: Array<{ type: string; description: string }>;
    runSettings?: Record<string, unknown> | null;
  }>;
}

export interface ExecutionChainJob {
  executionId: string;
  projectId: string;
  baseUrl: string;
  executionMode?: ExecutionMode;
  chainId?: string;
  entry?: string;
  planVersionId?: string | null;
  experimentId?: string | null;
  classMeta?: {
    accessMode: "read" | "write" | "mixed";
    resources: string[];
    dependsOn: string[];
  };
  cases: Array<{
    caseResultId: string;
    caseKey: string;
    caseTitle?: string;
    caseGoal?: string;
    steps: Array<{ type: string; description: string }>;
    code: string | null;
    runSettings?: Record<string, unknown> | null;
  }>;
}

/** Db or a Drizzle transaction: both expose the same query builder surface. */
export type DbLike = Pick<
  Db,
  "insert" | "select" | "update" | "delete" | "execute"
>;

export interface RedisConnectionOptions {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db: number;
  maxRetriesPerRequest: number | null;
  enableOfflineQueue?: boolean;
  connectTimeout?: number;
}

/**
 * Read Redis settings at call time so services can load .env first.
 * `REDIS_URL` wins; `REDIS_PASSWORD` is the fallback for the local compose file.
 *
 * Workers block on Redis and must retry forever; producers must fail fast so a
 * Redis outage leaves a retryable outbox row instead of hanging the request.
 */
export function redisConnectionOptions(
  role: "worker" | "producer" = "worker",
): RedisConnectionOptions {
  const raw = process.env.REDIS_URL?.trim() || "redis://127.0.0.1:6379";
  const url = new URL(raw);
  const password = url.password
    ? decodeURIComponent(url.password)
    : process.env.REDIS_PASSWORD || undefined;
  const db = url.pathname && url.pathname !== "/" ? Number(url.pathname.slice(1)) : 0;
  const base = {
    host: url.hostname || "127.0.0.1",
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password,
    db: Number.isFinite(db) ? db : 0,
  };
  if (role === "producer") {
    return {
      ...base,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 3_000,
    };
  }
  return { ...base, maxRetriesPerRequest: null };
}

/** Deterministic, Redis-key-safe job id. Never derive it from a display key. */
export function stableJobId(prefix: string, ...parts: string[]): string {
  const hash = createHash("sha256")
    .update(parts.join("\u0000"))
    .digest("hex")
    .slice(0, 32);
  return `${prefix}-${hash}`;
}

/**
 * BullMQ reserves ":" in custom job ids. ASCII ids keep their readable shape;
 * anything else is hashed so distinct ids can never collapse into one key.
 */
function safeJobId(raw: string): string {
  if (/^[A-Za-z0-9_-]+$/.test(raw)) return raw;
  if (/^[A-Za-z0-9:_-]+$/.test(raw)) return raw.replaceAll(":", "-");
  return stableJobId("job", raw);
}

const queues = new Map<string, Queue>();
const workers = new Set<Worker>();

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function getQueue(name: string): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, { connection: redisConnectionOptions("producer") });
    queue.on("error", (error) => console.error(`[queue:${name}] error`, error));
    queues.set(name, queue);
  }
  return queue;
}

export function createWorker<T>(
  name: string,
  processor: (job: Job<T, void, string>) => Promise<void>,
  options: Omit<WorkerOptions, "connection"> = {},
): Worker<T, void, string> {
  const worker = new Worker<T, void, string>(name, processor, {
    connection: redisConnectionOptions("worker"),
    ...options,
  });
  worker.on("error", (error) => console.error(`[queue:${name}] worker error`, error));
  worker.on("failed", (job, error) =>
    console.error(`[queue:${name}] job ${job?.id ?? "-"} failed`, error),
  );
  workers.add(worker as unknown as Worker);
  return worker;
}

export interface DurableJobInput {
  queueName: string;
  jobName: string;
  payload?: Record<string, unknown>;
  jobId?: string;
  options?: JobsOptions;
}

/**
 * Persist the intent to enqueue. Call this inside the caller's transaction
 * when the business state change and the wake-up must commit together.
 * Every row always gets a job id, so redelivery is deduplicated by BullMQ.
 */
export async function writeOutbox(
  db: DbLike,
  input: DurableJobInput,
): Promise<string> {
  const [row] = await db
    .insert(jobOutbox)
    .values({
      queueName: input.queueName,
      jobName: input.jobName,
      jobId: input.jobId ?? `job-${randomUUID()}`,
      payload: input.payload ?? {},
      options: (input.options ?? {}) as Record<string, unknown>,
    })
    .returning();
  if (!row) throw new Error("failed to write job outbox");
  return row.id;
}

/**
 * Persist + best-effort deliver. Delivery failure never fails the request:
 * the row stays pending and the relay retries it with backoff.
 */
export async function enqueueDurable(
  db: DbLike,
  input: DurableJobInput,
): Promise<string> {
  const rowId = await writeOutbox(db, input);
  await kickOutbox(db, rowId).catch(() => undefined);
  return rowId;
}

async function claimRow(
  db: DbLike,
  rowId: string,
): Promise<typeof jobOutbox.$inferSelect | undefined> {
  const rows = await db
    .update(jobOutbox)
    .set({ status: "delivering", updatedAt: new Date() })
    .where(and(eq(jobOutbox.id, rowId), eq(jobOutbox.status, "pending")))
    .returning();
  return rows[0];
}

/** Claim and deliver a persisted row without waiting on Redis indefinitely. */
export async function kickOutbox(db: DbLike, rowId: string): Promise<void> {
  const row = await claimRow(db, rowId);
  if (!row) return;
  await withTimeout(deliver(db, row), 4_000, "outbox delivery");
}

async function deliver(
  db: DbLike,
  row: typeof jobOutbox.$inferSelect,
): Promise<void> {
  try {
    const options = (row.options ?? {}) as JobsOptions;
    const jobId = safeJobId(row.jobId ?? row.id);
    await getQueue(row.queueName).add(row.jobName, row.payload, {
      ...options,
      jobId,
    });
    await db
      .update(jobOutbox)
      .set({ status: "enqueued", lastError: null, updatedAt: new Date() })
      .where(eq(jobOutbox.id, row.id));
  } catch (error) {
    const attempts = row.attempts + 1;
    const delayMs = Math.min(60_000, 2_000 * 2 ** Math.min(attempts, 4));
    await db
      .update(jobOutbox)
      .set({
        status: "pending",
        attempts,
        nextAttemptAt: new Date(Date.now() + delayMs),
        lastError: error instanceof Error ? error.message : String(error),
        updatedAt: new Date(),
      })
      .where(eq(jobOutbox.id, row.id))
      .catch(() => undefined);
    throw error;
  }
}

/**
 * Retry pending outbox rows. Runs in every producing process; rows are claimed
 * atomically so only one relay delivers a given row.
 */
export function startOutboxRelay(db: DbLike, intervalMs = 2_000): () => void {
  let running = false;
  let lastCleanupAt = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (Date.now() - lastCleanupAt > 3_600_000) {
        lastCleanupAt = Date.now();
        await db
          .update(jobOutbox)
          .set({ status: "pending", nextAttemptAt: new Date() })
          .where(
            and(
              eq(jobOutbox.status, "delivering"),
              lt(jobOutbox.updatedAt, new Date(Date.now() - 120_000)),
            ),
          )
          .catch((error: unknown) =>
            console.error("[queue] stale outbox recovery failed", error),
          );
        await db
          .delete(jobOutbox)
          .where(
            and(
              eq(jobOutbox.status, "enqueued"),
              lt(jobOutbox.createdAt, new Date(Date.now() - 7 * 86_400_000)),
            ),
          )
          .catch((error: unknown) => console.error("[queue] outbox cleanup failed", error));
      }
      const rows = await db
        .select({ id: jobOutbox.id })
        .from(jobOutbox)
        .where(
          and(eq(jobOutbox.status, "pending"), lte(jobOutbox.nextAttemptAt, new Date())),
        )
        .orderBy(asc(jobOutbox.createdAt))
        .limit(50);
      for (const row of rows) {
        const claimed = await claimRow(db, row.id);
        if (!claimed) continue;
        await deliver(db, claimed).catch(() => undefined);
      }
    } catch (error) {
      console.error("[queue] outbox relay failed", error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}

/** Register or replace a cron schedule (BullMQ job scheduler). */
export async function upsertCron(
  queueName: string,
  schedulerId: string,
  pattern: string,
  jobName = "tick",
  data: Record<string, unknown> = {},
): Promise<void> {
  await withTimeout(
    getQueue(queueName).upsertJobScheduler(
      schedulerId,
      { pattern },
      {
        name: jobName,
        data,
        opts: {
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 100 },
        },
      },
    ),
    5_000,
    "upsertJobScheduler",
  );
}

export async function closeQueueSystem(): Promise<void> {
  await Promise.all([...workers].map((worker) => worker.close().catch(() => undefined)));
  workers.clear();
  await Promise.all([...queues.values()].map((queue) => queue.close().catch(() => undefined)));
  queues.clear();
}
