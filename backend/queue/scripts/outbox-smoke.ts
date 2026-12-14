import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { jobOutbox } from "@reintest/db";
import { createDb } from "@reintest/db/client";
import { Worker } from "bullmq";
import {
  redisConnectionOptions,
  startOutboxRelay,
  writeOutbox,
} from "../src/index.js";

config({ path: "../../.env" });
const { db, pool } = createDb(process.env.DATABASE_URL ?? "");

const queueName = `reintest.outbox-smoke.${randomUUID()}`;
const payload = { ok: true, at: new Date().toISOString() };

const received = new Promise<unknown>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("outbox smoke timed out")), 15_000);
  const worker = new Worker(
    queueName,
    async (job) => {
      clearTimeout(timer);
      resolve(job.data);
      await worker.close();
    },
    { connection: redisConnectionOptions() },
  );
});

const rowId = await writeOutbox(db, {
  queueName,
  jobName: "smoke",
  payload,
  jobId: `outbox-smoke:${randomUUID()}`,
  options: { removeOnComplete: true },
});
const stopRelay = startOutboxRelay(db, 500);

try {
  const data = await received;
  const [row] = await db.select().from(jobOutbox).where(eq(jobOutbox.id, rowId)).limit(1);
  await db.delete(jobOutbox).where(eq(jobOutbox.id, rowId));
  const receivedPayload = data as { ok?: boolean; at?: string };
  if (
    receivedPayload.ok !== true ||
    typeof receivedPayload.at !== "string" ||
    row?.status !== "enqueued"
  ) {
    console.error("outbox smoke failed", { data, status: row?.status });
    process.exit(1);
  }
  console.log("outbox smoke ok", rowId);
} catch (error) {
  const [row] = await db.select().from(jobOutbox).where(eq(jobOutbox.id, rowId)).limit(1);
  console.error("outbox smoke failed", {
    error: error instanceof Error ? error.message : String(error),
    status: row?.status,
    attempts: row?.attempts,
    lastError: row?.lastError,
  });
} finally {
  stopRelay();
  await pool.end();
  process.exit(0);
}
