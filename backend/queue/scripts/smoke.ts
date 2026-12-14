import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { Queue, Worker } from "bullmq";
import { redisConnectionOptions } from "../src/index.js";

config({ path: "../../.env" });

const queueName = `reintest.smoke.${randomUUID()}`;
const queue = new Queue(queueName, { connection: redisConnectionOptions() });
const payload = { ok: true, at: new Date().toISOString() };

const received = new Promise<unknown>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("smoke job timed out")), 10_000);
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

await queue.add("smoke", payload, { removeOnComplete: true });
const data = (await received) as { ok?: boolean; at?: string };
await queue.close();

if (data.ok !== true || typeof data.at !== "string") {
  console.error("smoke failed: payload mismatch", data);
  process.exit(1);
}
console.log("queue smoke ok", queueName);
process.exit(0);
