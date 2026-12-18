ALTER TABLE "project_context" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "project_context" ADD COLUMN "source_ref" text;--> statement-breakpoint
ALTER TABLE "project_context" ADD COLUMN "confidence" text DEFAULT 'observed' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_context" ADD COLUMN "last_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_context" ADD COLUMN "reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "project_context" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_context" ADD CONSTRAINT "project_context_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "project_context" SET "summary" = left(
  btrim(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          btrim(split_part(regexp_replace("content", '^\s*(#[^\n]*\n\s*)+', ''), E'\n', 1)),
          '^\s*[-*+]\s+', ''
        ),
        '^\s*[0-9]+[.)]\s+', ''
      ),
      '\*\*|__|`', '', 'g'
    )
  ), 160
);--> statement-breakpoint
UPDATE "project_context" SET "summary" = left(btrim(regexp_replace("content", '\s+', ' ', 'g')), 160) WHERE "summary" IS NULL OR "summary" = '';--> statement-breakpoint
UPDATE "project_context" SET "summary" = left("summary", 200) WHERE length("summary") > 200;--> statement-breakpoint
UPDATE "project_context" SET "confidence" = CASE
  WHEN "content" ~* '未验证|未核实|待确认|假设|hypothesis' THEN 'hypothesis'
  WHEN "content" ~* '已验证|已核实|实测|已确认|verified' THEN 'verified'
  ELSE 'observed'
END;--> statement-breakpoint
UPDATE "project_context" SET "source_ref" = left(substring("content" from 'https?://[^\s)`"''>]+'), 500) WHERE "content" ~ 'https?://';--> statement-breakpoint
UPDATE "project_context" SET "source_ref" = left(substring("content" from '[A-Za-z0-9_./-]+\.(php|ts|tsx|js|jsx|py|json|md|yml|yaml|sql)'), 500) WHERE "source_ref" IS NULL AND "content" ~ '[A-Za-z0-9_./-]+\.(php|ts|tsx|js|jsx|py|json|md|yml|yaml|sql)';--> statement-breakpoint
UPDATE "project_context" SET "last_verified_at" = "updated_at" WHERE "confidence" <> 'hypothesis';--> statement-breakpoint
ALTER TABLE "project_context" ALTER COLUMN "summary" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "project_context" DROP CONSTRAINT "project_context_status_ck";--> statement-breakpoint
ALTER TABLE "project_context" ADD CONSTRAINT "project_context_status_ck" CHECK ("status" in ('active', 'proposed', 'rejected', 'stale', 'archived'));--> statement-breakpoint
ALTER TABLE "project_context" DROP CONSTRAINT "project_context_source_ck";--> statement-breakpoint
ALTER TABLE "project_context" ADD CONSTRAINT "project_context_source_ck" CHECK ("source" in ('agent', 'user', 'system'));--> statement-breakpoint
UPDATE "project_context" SET "source" = 'system' WHERE "category" = 'sources' AND "source" = 'user' AND "agent_key" IS NULL AND "version" = 1 AND "content" LIKE '关联代码仓库：%';--> statement-breakpoint
ALTER TABLE "project_context" ADD CONSTRAINT "project_context_confidence_ck" CHECK ("confidence" in ('verified', 'observed', 'hypothesis'));--> statement-breakpoint
DROP INDEX IF EXISTS "project_context_project_category_title_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "project_context_active_uq" ON "project_context" ("project_id", "category", "title") WHERE "status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "project_context_proposed_uq" ON "project_context" ("project_id", "category", "title") WHERE "status" = 'proposed';--> statement-breakpoint
CREATE TABLE "project_memory_write_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"entry_id" uuid,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"operation" text NOT NULL,
	"decision" text NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content_hash" text,
	"actor_kind" text NOT NULL,
	"actor_id" text,
	"agent_key" text,
	"agent_run_id" text,
	"session_id" text,
	"tool_call_id" text,
	"source_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "project_memory_write_events" ADD CONSTRAINT "project_memory_write_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_memory_write_events_project_idx" ON "project_memory_write_events" ("project_id", "created_at");--> statement-breakpoint
CREATE INDEX "project_memory_write_events_run_idx" ON "project_memory_write_events" ("agent_run_id");--> statement-breakpoint
CREATE INDEX "project_memory_write_events_session_idx" ON "project_memory_write_events" ("session_id");
