CREATE TABLE "project_context" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"source" text DEFAULT 'agent' NOT NULL,
	"agent_key" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_context_status_ck" CHECK ("status" in ('active', 'proposed', 'rejected')),
	CONSTRAINT "project_context_source_ck" CHECK ("source" in ('agent', 'user'))
);
--> statement-breakpoint
ALTER TABLE "project_context" ADD CONSTRAINT "project_context_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_context" ADD CONSTRAINT "project_context_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_context_project_category_title_uq" ON "project_context" USING btree ("project_id","category","title");--> statement-breakpoint
CREATE INDEX "project_context_project_idx" ON "project_context" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_context_status_idx" ON "project_context" USING btree ("project_id","status");--> statement-breakpoint
CREATE TABLE "heal_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"case_result_id" uuid NOT NULL,
	"case_key" text NOT NULL,
	"session_id" uuid,
	"entry" text DEFAULT 'button' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"classification" text,
	"reason" text,
	"round" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "heal_runs_status_ck" CHECK ("status" in ('queued', 'running', 'completed', 'failed', 'skipped', 'escalated'))
);
--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_execution_id_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_case_result_id_execution_case_results_id_fk" FOREIGN KEY ("case_result_id") REFERENCES "public"."execution_case_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "heal_runs_project_case_idx" ON "heal_runs" USING btree ("project_id","case_key");--> statement-breakpoint
CREATE INDEX "heal_runs_case_result_idx" ON "heal_runs" USING btree ("case_result_id");--> statement-breakpoint
CREATE UNIQUE INDEX "heal_runs_one_active_uq" ON "heal_runs" USING btree ("case_result_id") WHERE "status" in ('queued', 'running');
