ALTER TABLE "agent_sessions" RENAME COLUMN "pi_session_file" TO "runtime_session_file";--> statement-breakpoint
ALTER TABLE "agent_sessions" DROP COLUMN IF EXISTS "pi_session_id";--> statement-breakpoint
UPDATE "agents" SET "runtime" = 'codex' WHERE "runtime" <> 'codex';--> statement-breakpoint
UPDATE "agent_sessions" SET "runtime" = 'codex' WHERE "runtime" <> 'codex';--> statement-breakpoint
ALTER TABLE "agents" DROP CONSTRAINT IF EXISTS "agents_runtime_ck";--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_runtime_ck" CHECK ("runtime" = 'codex');--> statement-breakpoint
ALTER TABLE "agents" ALTER COLUMN "runtime" SET DEFAULT 'codex';--> statement-breakpoint
ALTER TABLE "agent_sessions" ALTER COLUMN "runtime" SET DEFAULT 'codex';
