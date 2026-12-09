CREATE TABLE IF NOT EXISTS "execution_touches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "case_result_id" uuid NOT NULL,
  "seq" integer NOT NULL,
  "page_url" text,
  "page_title" text,
  "action" text,
  "screenshot_path" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
DO $$ BEGIN
  ALTER TABLE "execution_touches" ADD CONSTRAINT "execution_touches_case_result_id_execution_case_results_id_fk" FOREIGN KEY ("case_result_id") REFERENCES "execution_case_results"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "execution_touches_case_idx" ON "execution_touches" ("case_result_id");
