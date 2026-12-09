ALTER TABLE "executions" ADD COLUMN IF NOT EXISTS "test_list_id" uuid;
CREATE INDEX IF NOT EXISTS "executions_test_list_idx" ON "executions" ("test_list_id");
