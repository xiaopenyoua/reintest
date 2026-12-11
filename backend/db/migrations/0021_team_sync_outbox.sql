CREATE TABLE "team_sync_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"workspace_id" uuid,
	"project_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"operation" text DEFAULT 'upsert' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"token_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "actor_sub" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "team_state" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "team_present" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "team_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "team_workspace_slug" text;--> statement-breakpoint
ALTER TABLE "team_sync_outbox" ADD CONSTRAINT "team_sync_outbox_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_sync_outbox" ADD CONSTRAINT "team_sync_outbox_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_sync_outbox" ADD CONSTRAINT "team_sync_outbox_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_sync_outbox_pending_uq" ON "team_sync_outbox" USING btree ("entity_type","entity_id","operation") WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX "team_sync_outbox_drain_idx" ON "team_sync_outbox" USING btree ("user_id","status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "team_sync_outbox_project_idx" ON "team_sync_outbox" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "projects_team_present_idx" ON "projects" USING btree ("workspace_id","team_present");