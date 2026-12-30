ALTER TABLE "environments" ADD COLUMN "roles" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "secrets" ADD COLUMN "role" text DEFAULT 'default' NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "secrets_env_role_idx" ON "secrets" USING btree ("environment_id","role");--> statement-breakpoint
ALTER TABLE "test_cases" ADD COLUMN "role" text;
