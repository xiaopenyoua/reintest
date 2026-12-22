ALTER TABLE "test_cases" ADD COLUMN IF NOT EXISTS "script_status" text;--> statement-breakpoint
ALTER TABLE "test_cases" ADD COLUMN IF NOT EXISTS "script_failure_kind" text;--> statement-breakpoint
ALTER TABLE "test_cases" ADD COLUMN IF NOT EXISTS "script_diagnostics" jsonb;--> statement-breakpoint
ALTER TABLE "test_cases" ADD COLUMN IF NOT EXISTS "script_code_hash" text;--> statement-breakpoint
ALTER TABLE "test_cases" ADD COLUMN IF NOT EXISTS "script_validated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "test_cases" ADD COLUMN IF NOT EXISTS "script_validation_env" text;
