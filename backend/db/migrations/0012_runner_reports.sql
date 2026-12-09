ALTER TABLE "result_steps" ADD COLUMN IF NOT EXISTS "page_url" text;
ALTER TABLE "result_steps" ADD COLUMN IF NOT EXISTS "page_title" text;
ALTER TABLE "execution_case_results" ADD COLUMN IF NOT EXISTS "failure_error" text;
ALTER TABLE "execution_case_results" ADD COLUMN IF NOT EXISTS "failure_cause" text;
ALTER TABLE "execution_case_results" ADD COLUMN IF NOT EXISTS "failure_fix_prompt" text;
ALTER TYPE "artifact_kind" ADD VALUE IF NOT EXISTS 'video';
