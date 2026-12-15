ALTER TABLE "heal_runs" DROP CONSTRAINT "heal_runs_status_ck";--> statement-breakpoint
ALTER TABLE "heal_runs" ADD CONSTRAINT "heal_runs_status_ck" CHECK ("status" in ('queued', 'running', 'verifying', 'awaiting_approval', 'completed', 'failed', 'skipped', 'escalated'));--> statement-breakpoint
DROP INDEX "heal_runs_one_active_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "heal_runs_one_active_uq" ON "heal_runs" USING btree ("case_result_id") WHERE "status" in ('queued', 'running', 'verifying', 'awaiting_approval');
