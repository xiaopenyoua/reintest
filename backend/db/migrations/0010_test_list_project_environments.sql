CREATE TABLE IF NOT EXISTS "test_list_project_environments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "list_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "environment_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
DO $$ BEGIN
  ALTER TABLE "test_list_project_environments" ADD CONSTRAINT "test_list_project_environments_list_id_test_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "test_lists"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "test_list_project_environments" ADD CONSTRAINT "test_list_project_environments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "test_list_project_environments" ADD CONSTRAINT "test_list_project_environments_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "test_list_project_env_uq" ON "test_list_project_environments" ("list_id","project_id");
CREATE INDEX IF NOT EXISTS "test_list_project_env_list_idx" ON "test_list_project_environments" ("list_id");
