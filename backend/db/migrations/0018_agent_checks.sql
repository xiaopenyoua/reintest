ALTER TABLE "agents" ADD CONSTRAINT "agents_runtime_ck" CHECK ("runtime" in ('pi', 'claude-code'));--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_tools_array_ck" CHECK (jsonb_typeof("tools") = 'array');--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_subagents_array_ck" CHECK (jsonb_typeof("subagents") = 'array');