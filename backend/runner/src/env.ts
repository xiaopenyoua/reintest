import { config } from "dotenv";
import { fileURLToPath } from "node:url";

config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)) });

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env: ${name}`);
  return value;
}

export const env = {
  databaseUrl: required("DATABASE_URL"),
  artifactDir: process.env.ARTIFACT_DIR ?? "./data/artifacts",
  secretMasterKey: process.env.SECRET_MASTER_KEY ?? "",
  headless: process.env.HEADLESS !== "false",
} as const;
