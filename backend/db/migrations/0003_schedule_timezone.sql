ALTER TABLE "schedules" ADD COLUMN IF NOT EXISTS "timezone" text NOT NULL DEFAULT 'Asia/Shanghai';
