ALTER TABLE "executions" ADD COLUMN IF NOT EXISTS "run_source" text NOT NULL DEFAULT 'manual';
ALTER TABLE "executions" ADD COLUMN IF NOT EXISTS "schedule_id" uuid;
