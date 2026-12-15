import { sql } from "drizzle-orm";
import { db, pool } from "./db.js";

console.log("[agent] starting worker");

process.on("uncaughtException", (error) => {
  const message = error instanceof Error ? error.message : String(error);
  if (/Connection terminated|ECONNRESET|connection timeout/i.test(message)) {
    console.error("[agent] transient database connection error", message);
    return;
  }
  // One session must not take every other in-flight session down. The job
  // that raised the exception is failed by the queue; the process keeps serving.
  console.error("[agent] uncaught exception (worker continues)", error);
});

process.on("unhandledRejection", (reason) => {
  console.error("[agent] unhandled rejection (worker continues)", reason);
});

try {
  await db.execute(sql`select "runtime" from "agent_sessions" limit 0`);
} catch (error) {
  console.error(
    "[agent] database schema is missing the agent runtime columns; run `pnpm db:migrate` before starting the worker",
    error instanceof Error ? error.message : error,
  );
  await pool.end().catch(() => undefined);
  process.exit(1);
}

await import("./worker.js");
