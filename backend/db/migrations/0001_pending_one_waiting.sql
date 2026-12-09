CREATE UNIQUE INDEX IF NOT EXISTS "pending_actions_one_proposed_uq" ON "pending_actions" USING btree ("session_id") WHERE "status" = 'proposed';
