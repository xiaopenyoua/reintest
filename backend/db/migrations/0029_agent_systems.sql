ALTER TABLE "agents" ADD COLUMN "system" text DEFAULT 'authoring' NOT NULL;--> statement-breakpoint
UPDATE "agents" SET "system" = 'execution' WHERE "key" = 'generator' AND "is_builtin" = true;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_system_ck" CHECK ("system" in ('authoring', 'execution'));--> statement-breakpoint
DROP INDEX IF EXISTS "agents_one_orchestrator_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "agents_one_orchestrator_per_system_uq" ON "agents" ("workspace_id", "system") WHERE "is_orchestrator" = true;
