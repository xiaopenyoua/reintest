import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

export function createDb(connectionString: string) {
  const max = Number(process.env.PG_POOL_MAX ?? 16);
  const pool = new Pool({
    connectionString,
    max: Number.isFinite(max) && max > 0 ? max : 16,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 300_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  pool.on("error", (error) => {
    console.error("[db] unexpected idle client error", error);
  });
  const db = drizzle(pool, { schema });
  return { pool, db };
}

export type Db = ReturnType<typeof createDb>["db"];
