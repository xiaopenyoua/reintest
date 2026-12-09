ALTER TABLE "schedules" ADD COLUMN IF NOT EXISTS "auto_pause_after" integer NOT NULL DEFAULT 0;
ALTER TABLE "schedules" ADD COLUMN IF NOT EXISTS "consecutive_zero_pass" integer NOT NULL DEFAULT 0;
