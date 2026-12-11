-- Ops-only purge for a credential that was written before the secure flow.
-- Do not run automatically. Review and back up the database first.
--
-- Usage:
--   PW='the-leaked-value' psql "$DATABASE_URL" -v pw="$PW" -f backend/db/scripts/purge-leaked-secret.sql
--
-- After running, rotate the test account password and verify the final SELECTs
-- return zero rows. The session JSONL files also need redaction:
--   PW='the-leaked-value' backend/db/scripts/redact-runtime-secrets.sh

begin;

update pending_actions
set args = replace(args::text, :'pw', '[redacted]')::jsonb
where args::text like '%' || :'pw' || '%';

update pending_actions
set display = replace(display::text, :'pw', '[redacted]')::jsonb
where display::text like '%' || :'pw' || '%';

update pending_actions
set result = replace(result::text, :'pw', '[redacted]')::jsonb
where result::text like '%' || :'pw' || '%';

update session_events
set payload = replace(payload::text, :'pw', '[redacted]')::jsonb
where payload::text like '%' || :'pw' || '%';

update test_case_steps
set description = replace(description, :'pw', '[redacted]')
where description like '%' || :'pw' || '%';

update test_case_steps
set input_spec = replace(input_spec::text, :'pw', '[redacted]')::jsonb
where input_spec::text like '%' || :'pw' || '%';

update result_steps
set actual_action = replace(actual_action, :'pw', '[redacted]')
where actual_action like '%' || :'pw' || '%';

update execution_touches
set action = replace(action, :'pw', '[redacted]')
where action like '%' || :'pw' || '%';

update execution_touches
set element_meta = replace(element_meta::text, :'pw', '[redacted]')::jsonb
where element_meta::text like '%' || :'pw' || '%';

update execution_case_results
set failure_cause = replace(failure_cause, :'pw', '[redacted]')
where failure_cause like '%' || :'pw' || '%';

update execution_case_results
set failure_error = replace(failure_error, :'pw', '[redacted]')
where failure_error like '%' || :'pw' || '%';

update execution_case_results
set failure_fix_prompt = replace(failure_fix_prompt, :'pw', '[redacted]')
where failure_fix_prompt like '%' || :'pw' || '%';

update agent_sessions
set stop_reason = replace(stop_reason, :'pw', '[redacted]')
where stop_reason like '%' || :'pw' || '%';

update agent_sessions
set title = replace(title, :'pw', '[redacted]')
where title like '%' || :'pw' || '%';

update executions
set stats = replace(stats::text, :'pw', '[redacted]')::jsonb
where stats::text like '%' || :'pw' || '%';

update tool_attempts
set result = replace(result::text, :'pw', '[redacted]')::jsonb
where result::text like '%' || :'pw' || '%';

update idempotency_keys
set response = replace(response::text, :'pw', '[redacted]')::jsonb
where response::text like '%' || :'pw' || '%';

update audit_events
set metadata = replace(metadata::text, :'pw', '[redacted]')::jsonb
where metadata::text like '%' || :'pw' || '%';

-- Verification (must return 0 for every row).
select 'pending_actions' as table_name, count(*) as remaining
from pending_actions where args::text like '%' || :'pw' || '%' or display::text like '%' || :'pw' || '%' or result::text like '%' || :'pw' || '%'
union all
select 'session_events', count(*) from session_events where payload::text like '%' || :'pw' || '%'
union all
select 'test_case_steps', count(*) from test_case_steps where description like '%' || :'pw' || '%' or input_spec::text like '%' || :'pw' || '%'
union all
select 'result_steps', count(*) from result_steps where actual_action like '%' || :'pw' || '%'
union all
select 'execution_touches', count(*) from execution_touches where action like '%' || :'pw' || '%' or element_meta::text like '%' || :'pw' || '%'
union all
select 'execution_case_results', count(*) from execution_case_results where failure_cause like '%' || :'pw' || '%' or failure_error like '%' || :'pw' || '%' or failure_fix_prompt like '%' || :'pw' || '%';

commit;
