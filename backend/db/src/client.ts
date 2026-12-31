import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

export function createDb(connectionString: string) {
  const max = Number(process.env.PG_POOL_MAX ?? 16);
  // A row lock held by another writer must not pin a request forever: without
  // these, a blocked UPDATE (for example the per-session lastSeq counter)
  // waits indefinitely and stalls everything queued behind it.
  const positive = (value: unknown, fallback: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  const pool = new Pool({
    connectionString,
    max: Number.isFinite(max) && max > 0 ? max : 16,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 300_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    lock_timeout: positive(process.env.PG_LOCK_TIMEOUT_MS, 10_000),
    statement_timeout: positive(process.env.PG_STATEMENT_TIMEOUT_MS, 120_000),
  });
  pool.on("error", (error) => {
    console.error("[db] unexpected idle client error", error);
  });
  const db = drizzle(pool, { schema });
  return { pool, db };
}

export type Db = ReturnType<typeof createDb>["db"];
