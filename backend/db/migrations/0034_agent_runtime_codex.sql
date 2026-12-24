ALTER TABLE "agents" DROP CONSTRAINT IF EXISTS "agents_runtime_ck";--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_runtime_ck" CHECK ("runtime" in ('pi', 'codex', 'claude-code'));
