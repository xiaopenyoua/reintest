ALTER TABLE "heal_runs" ADD COLUMN "plan_version_id" uuid;--> statement-breakpoint
ALTER TABLE "heal_runs" ADD COLUMN "verify_execution_id" uuid;--> statement-breakpoint
ALTER TABLE "heal_runs" ADD COLUMN "verify_case_result_id" uuid;--> statement-breakpoint
ALTER TABLE "heal_runs" DROP CONSTRAINT "heal_runs_status_ck";--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_status_ck" CHECK ("status" in ('queued', 'running', 'verifying', 'completed', 'failed', 'skipped', 'escalated'));--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_plan_version_id_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."plan_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_verify_execution_id_executions_id_fk" FOREIGN KEY ("verify_execution_id") REFERENCES "public"."executions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_verify_case_result_id_execution_case_results_id_fk" FOREIGN KEY ("verify_case_result_id") REFERENCES "public"."execution_case_results"("id") ON DELETE set null ON UPDATE no action;
