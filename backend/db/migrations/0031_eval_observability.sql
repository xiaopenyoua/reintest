CREATE TABLE "eval_experiments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"tag" text NOT NULL,
	"name" text NOT NULL,
	"git_sha" text DEFAULT 'unknown' NOT NULL,
	"fixture_id" text DEFAULT 'adhoc' NOT NULL,
	"fixture_version" integer DEFAULT 1 NOT NULL,
	"model_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "eval_experiments" ADD CONSTRAINT "eval_experiments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "eval_experiments_workspace_tag_uq" ON "eval_experiments" ("workspace_id", "tag");--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "experiment_id" uuid;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "plan_version_id" uuid;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "relation_hash" text;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "source_path" text;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "executions" ADD CONSTRAINT "executions_experiment_id_eval_experiments_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."eval_experiments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "executions" ADD CONSTRAINT "executions_plan_version_id_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."plan_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "executions_experiment_idx" ON "executions" ("experiment_id");--> statement-breakpoint
ALTER TABLE "execution_case_results" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "execution_case_results" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "execution_case_results" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "execution_case_results" ADD COLUMN "retry_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE "eval_codegen_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"execution_id" uuid NOT NULL,
	"case_key" text NOT NULL,
	"case_result_id" uuid,
	"reused" boolean DEFAULT false NOT NULL,
	"semantic_hash" text,
	"model" text,
	"initial_static_ok" boolean,
	"static_attempts" integer DEFAULT 0 NOT NULL,
	"first_verify_ok" boolean,
	"repair_rounds" integer DEFAULT 0 NOT NULL,
	"final_ok" boolean DEFAULT false NOT NULL,
	"tokens_input" integer,
	"tokens_output" integer,
	"tokens_cache_read" integer,
	"tokens_reasoning" integer,
	"tokens_total" integer,
	"stages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"duration_ms" integer,
	"error_class" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "eval_codegen_runs" ADD CONSTRAINT "eval_codegen_runs_execution_id_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_codegen_runs" ADD CONSTRAINT "eval_codegen_runs_case_result_id_execution_case_results_id_fk" FOREIGN KEY ("case_result_id") REFERENCES "public"."execution_case_results"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "eval_codegen_runs_execution_case_uq" ON "eval_codegen_runs" ("execution_id", "case_key");--> statement-breakpoint
CREATE INDEX "eval_codegen_runs_execution_idx" ON "eval_codegen_runs" ("execution_id");--> statement-breakpoint
CREATE TABLE "eval_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"experiment_id" uuid,
	"execution_id" uuid,
	"session_id" uuid,
	"case_key" text,
	"type" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "eval_events" ADD CONSTRAINT "eval_events_experiment_id_eval_experiments_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."eval_experiments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_events" ADD CONSTRAINT "eval_events_execution_id_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_events" ADD CONSTRAINT "eval_events_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "eval_events_experiment_type_idx" ON "eval_events" ("experiment_id", "type", "created_at");--> statement-breakpoint
CREATE INDEX "eval_events_execution_idx" ON "eval_events" ("execution_id", "created_at");
