DROP TABLE "team_sync_outbox";--> statement-breakpoint
DROP INDEX "projects_team_present_idx";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "team_state";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "team_present";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "team_synced_at";--> statement-breakpoint
ALTER TABLE "workspaces" DROP COLUMN "team_workspace_slug";--> statement-breakpoint
ALTER TABLE "executions" DROP COLUMN "actor_sub";
