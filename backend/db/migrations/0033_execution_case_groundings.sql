CREATE TABLE IF NOT EXISTS "execution_case_groundings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "execution_id" uuid NOT NULL REFERENCES "executions"("id") ON DELETE CASCADE,
  "case_key" text NOT NULL,
  "case_result_id" uuid REFERENCES "execution_case_results"("id") ON DELETE CASCADE,
  "grounding" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "execution_case_groundings_exec_case_idx" ON "execution_case_groundings" ("execution_id","case_key");
