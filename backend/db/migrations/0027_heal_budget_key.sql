ALTER TABLE "heal_runs" ADD COLUMN "budget_key" text;--> statement-breakpoint
CREATE INDEX "heal_runs_budget_case_idx" ON "heal_runs" USING btree ("budget_key","case_result_id");
