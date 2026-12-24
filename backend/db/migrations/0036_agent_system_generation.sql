ALTER TABLE "agents" DROP CONSTRAINT "agents_system_ck";--> statement-breakpoint
UPDATE "agents" SET "system" = 'generation' WHERE "system" = 'authoring';--> statement-breakpoint
ALTER TABLE "agents" ALTER COLUMN "system" SET DEFAULT 'generation';--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_system_ck" CHECK ("system" in ('generation', 'execution'));
