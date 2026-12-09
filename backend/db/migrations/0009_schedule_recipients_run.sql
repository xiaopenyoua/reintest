ALTER TABLE "schedules" ADD COLUMN IF NOT EXISTS "auto_pause_armed_at" timestamp with time zone;
ALTER TABLE "schedules" ADD COLUMN IF NOT EXISTS "recipients" text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE "executions" ADD COLUMN IF NOT EXISTS "schedule_run_id" uuid;
