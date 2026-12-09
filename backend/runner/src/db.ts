import { createDb } from "@reintest/db/client";
import { env } from "./env.js";

export const { db, pool } = createDb(env.databaseUrl);
