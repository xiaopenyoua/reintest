# Test pipeline: planning, code generation, and script execution

## What actually runs

The platform is now script-first:

1. **Script generation (Agent + skill)** — `backend/agent/src/agents/codegen.ts` runs one isolated `generator` Pi session per case. The generator receives the plan steps, the environment, and the latest observed run evidence, follows the `playwright-python-test-scripts` skill, and persists the result through the `save_test_code` tool. There is no direct single-shot LLM path in the production apply/run flow.
2. **Script execution** — `backend/runner/engine/run_script_case.py` executes the saved standalone async Playwright script in a subprocess. The script is written to disk before the subprocess starts, so a stored result always has a stored script. The legacy step engine (`run_case.py`) is only a fallback for cases that have no generated code (for example manual reruns of older plans).

The Code tab reads `test_cases.generated_code`; it does not generate code when the page opens. If code is absent it shows an explicit empty state and can request generation through the Agent queue.

## Scheduling: chains instead of one global batch

`backend/api/src/scheduling.ts` turns the selected cases into **execution chains**:

- explicit `dependsOn` edges from the plan;
- cases that mutate the same resource family (`mutates`, inferred from observed text) run in plan order;
- cases with `isolationScope=auth` are serialized;
- everything else is independent and runs concurrently.

`plan/apply` then sends one `codegen.run` job per chain. The Agent worker generates each case in the chain concurrently (bounded by `CODEGEN_CONCURRENCY` and `CODEGEN_CASE_CONCURRENCY`), and once the chain's scripts are ready it sends one `execution.chain` job. The runner executes cases inside a chain sequentially and processes independent chains with `EXECUTION_CONCURRENCY` workers. Consequently:

- a case's result cannot appear before its script exists;
- independent cases do not wait for each other;
- dependent cases are ordered.

## Script versioning and reuse

A generated script is a compiled artifact of a natural-language case definition, not the source of truth.

- `packages/shared/src/test-case-hash.ts` hashes the normalized title, description and ordered action/assertion steps (`TEST_CASE_HASH_VERSION`). Priority, `runSettings`, dependencies, environment URL and credentials are excluded.
- `test_cases.semantic_hash` stores the definition hash a script was compiled from.
- Plain reruns reuse the saved script when the hash matches; `force` is only used by the explicit regenerate endpoint.
- New plan versions copy `generated_code` from the previous version when the case key **and** hash match. Editing steps/title/description in the Test Case editor changes the hash and clears the cached script, so only changed cases regenerate.
- Legacy rows with no stored hash adopt the current hash on first reuse/save.
- There is deliberately no user-facing “recompile every run” switch. Saving a run does not create a new test version; editing the natural-language definition does.

## Execution evidence, map and replay

`backend/runner/engine/run_script_case.py` never rewrites the saved script. At run time it creates an instrumented sibling copy:

- injects `record_video_dir` into `browser.new_context(...)` and records a `.webm` per case;
- inserts an `async __reintest_capture(page, index, desc)` at the end of every plan step;
- captures a JPEG screenshot, HTML snapshot, URL/title and up to 80 interactive element candidates per step (no input values/passwords);
- emits `touch` NDJSON events that the TS worker writes to `execution_touches`; the existing touch asset endpoint serves the images to Map view;
- includes `finish.videoPath` so the worker inserts a video artifact;
- maps Python traceback lines back to the instrumented `@@ts-step` anchors, and classifies failures as script/environment/test fragility.

This is generic for any generated async Playwright script and any project/environment; it does not assume a specific login page or app.

## Live run map and automatic camera

`GET /v1/executions/:id/live` is an SSE invalidation stream. It emits `snapshot` when the execution row, case results or touches change, so the UI refreshes within ~1s instead of 2.5-3s polling (the client still falls back to 1.5s polling if SSE fails). Touches continue to be persisted live by the runner; step rows are finalized with the case.

The run map is a left-to-right DAG (`dagre`) of normalized page URLs. One node per visited URL, with real screenshot, `N tests · M touches`, a pending spinner/shimmer, red `N failed here`, and stacked activity pills (`test title + seconds`) for running cases. Edges are generated from consecutive touch URLs and are recolored for active/failed paths. The bottom dark pill shows the latest live action (`Reading /url`, click/fill text). The right Tests panel lists grouped cases with thumbnail, page count, last action, and status.

The canvas has an automatic camera director, not a manual-only view: when a new page node appears it smoothly zooms/focuses it at ~3.4x, holds for ~2.8s, then returns to a fit-all overview; consecutive new nodes interrupt and retarget the camera. Node transforms never animate—only the viewport does. A completed run settles in the final overview.

## Run report and stats

When the last case completes, the runner writes `midscene_run/executions/<id>/report.html` and registers an `artifacts(kind=report)` row, and stores `executions.stats` with passed/failed/blocked/total/passRate. The UI exposes View Report. Script failures are classified into `script_error`, `environment_issue`, `test_fragility` or `product_defect` using Playwright assertion/timeout/network signatures rather than a blanket fragility label.

## Authentication and environments

A project can have multiple environments (`environments.project_id`), each with its own base URL, custom variables and encrypted test account. Environments are first-class: the project **设置 → 环境** tab lists them and opens a full editor (name, website URL, test account, custom variables, delete), mirroring the competitor's Edit Environment dialog. The environment selected at a bulk run entry point is written to `agent_sessions.environment_id`, and every discovery/planner/generator/healer run receives the environment context (name, base URL, login URL, username, variable names/values, password availability) in its system prompt. `get_project_context` returns the same information, including per-environment account status. The password itself is never sent to the model: scripts and the runner resolve `${TEST_PASSWORD}` from the encrypted secret only inside the Playwright fill call.

Environments are also conversational. The `update_environment` tool lets the orchestrator/discovery/planner/healer create or edit an environment from chat: the user can say “新建一个 staging 环境，地址 …，变量 region=cn，测试账号 …”，or the Agent can ask for a missing login and then write the answer back to the environment. The tool accepts username only; the platform extracts the password from the recent user turn, encrypts it, stores it in `secrets`, and makes the environment current in the session. A successful write is visible immediately in the editor and is used by the next run.

Environment selection is exposed only where runs are started in bulk: the **测试用例** list (run selected / run all) and the **编辑测试计划** page (apply & run). When the project has more than one environment, those actions open a product modal (not `window.confirm`) listing each environment and its URL, and the selected id is sent with `plan/apply` or the test-case run request. The selection is also written to `agent_sessions.environment_id` so the Agent's current environment follows the user's choice; when no choice has been made the first environment is shown as the default. A single-case run from the case detail page and a plan apply/run from the chat card reuse the currently selected environment instead of showing another selector. The execution stores the environment, and reruns reuse the previous execution's environment.

`create_project` carries only `testAccount.username` (and optional login URL). If the user supplied a password in any recent chat turn, the Agent tool reads the recent `session_events` server-side, encrypts the match with AES-256-GCM, and stores only ciphertext in `pending_actions.args`; the raw tool arguments, display payload, tool events and result never contain the plaintext. The password text remains in the user's own chat message exactly as they typed it; it is not copied into any tool or run record. The confirmation card shows that the password was captured and can be confirmed without retyping it. If no password is found in chat, the card is the fallback; confirming a username without a password is rejected with `test_account_password_required` instead of silently creating an environment without credentials. The environment becomes `auth_type=basic`. On each run:

- the runner pre-logs in and writes a Playwright `storageState` when the case is an authenticated/content case. Login follows cross-origin redirects (Keycloak/SSO) instead of aborting them; the captured cookies/localStorage are reused for the target base URL;
- cases whose key indicates an unauthenticated baseline (`未登录`, `鉴权`, `AUTH-*`, login-page checks) start with an empty context;
- logout/session cases keep the logged-in state so they can exercise logout;
- plan placeholders `${BASE_URL}`, `${USERNAME}`, `${...EMAIL}`, `${...PASSWORD}`, `$(TIMESTAMP)` are resolved by the runner at fill time. Environment custom variables are injected into the script subprocess as environment variables (and resolved as `${KEY}` in legacy plan steps), so generated scripts can use `os.environ["REGION"]` or `${REGION}` consistently. The ACTION/ASSERT prompts may contain placeholder names, but the actual password is inserted only inside the Playwright `fill` call. Events, step descriptions and databases keep the placeholders, so credentials never leak into run logs.

Fallback for legacy rows: confirm still accepts a raw `args.testAccount.password` from pending created before this change, but immediately strips it from `args` and stores the encrypted copy. If a workspace ran the old flow, redact historical evidence with:

```bash
PW='the-leaked-value' psql "$DATABASE_URL" -v pw="$PW" -f backend/db/scripts/purge-leaked-secret.sql
PW='the-leaked-value' backend/db/scripts/redact-runtime-secrets.sh
```

## Script generation uses run evidence

The generator Agent receives, per case, the latest matching `execution_case_results`, `result_steps` and `execution_touches` (URL, page title, actual action, element role/name/label/placeholder/testId). When evidence exists the coding task explicitly forbids re-opening the browser: the authenticated evidence is the source of truth and avoids the old "browse the login page for two minutes" loop. When no evidence exists, the Agent may inspect public pages but must not pretend to have authenticated insight; uncertain labels become short root-word regexes rather than invented exact strings.

The apply/run flow does not pre-generate all scripts before starting any execution. Each chain starts its script-generation jobs immediately, and execution for a chain begins as soon as that chain's scripts are ready. Codegen runs up to `CODEGEN_CASE_CONCURRENCY` cases in parallel (default 6) with a `CODEGEN_CASE_TIMEOUT_MS` per-case budget (default 420s); the earlier 240s budget was shorter than real generation time on the configured model and produced false timeouts. `save_test_code` validates before persisting: one anchor per plan step, contiguous indices, async lifecycle, awaited `expect(...)` for every assertion anchor, and no `wait_for_timeout`/`networkidle`/`time.sleep`/`asyncio.sleep`/`sync_api`/pytest/`.or_()`.

`save_test_code` also enriches locators from the observed run narrative. If the evidence says `「儀表板」，即 Dashboard` or `「付款」(Paid)`, exact English literals in `get_by_*` calls and `re.compile(...)` patterns are rewritten to bilingual regexes (for example `re.compile(r"Dashboard|儀表板", re.I)`) before the script is stored. This prevents a healthy localized instance from failing only because the plan was written in English. If the Agent ignores the evidence and a script still fails on wording, the healer receives the run evidence and repairs it.

The standalone skill standards in `backend/agent/skills/` are injected into the relevant Agent prompts (case authoring for planner/healer, script authoring for generator/healer):

- one standalone async Playwright script per case (`async def run_test()` + `asyncio.run`);
- `# @@ts-step {...}` anchors for every plan step;
- Python syntax + structural validation: one anchor per plan step, matching action/assertion type, a `await expect(...)` inside every assertion step, `finally context.close()`, async lifecycle, and no `wait_for_timeout`/`networkidle`/`time.sleep`/`asyncio.sleep`/sync_api/pytest/TODO;
- semantic locators copied from observed labels (e.g. page shows `Email`, not invented `Email Address`);
- retrying `expect(...)`, no `wait_for_timeout`/`networkidle`;
- credentials/URLs from environment variables;
- healer never weakens an assertion to hide a product defect.
