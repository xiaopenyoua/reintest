# Runner Slice — Midscene Test Smoke Verification

Status: **passing** (verified 2026-12-07)

## Scope

This slice makes the Midscene Test runner executable end to end inside
`backend/runner/**`:

- `fixtures/todo/midscene.config.ts` — self-contained TodoMVC test project
  (web project setup, file setup, Todo Nodes, Midscene AI Nodes).
- `fixtures/todo/cases/todo.yaml` — deterministic seed/state case plus one
  AI-driven manage case.
- `fixtures/todo/nodes/todo.ts` — DOM-based deterministic Todo Nodes adapted
  from the validated `/tmp/midscene_demo` scaffold.
- `src/smoke.ts` — calls `runTestProject({ projectRoot, configPath, resultDir })`
  from `@midscene/test/config`, prints the result paths/exit code, and exits
  non-zero on failure.
- `package.json` — adds the `smoke` script.

Environment is loaded from the repository root `.env`
(`MIDSCENE_MODEL_BASE_URL`, `MIDSCENE_MODEL_API_KEY`, `MIDSCENE_MODEL_NAME`,
`MIDSCENE_MODEL_FAMILY`). Midscene work artifacts are redirected to
`backend/runner/midscene_run/` so the fixture stays clean.

Playwright is used only as the browser execution engine inside Midscene here;
it is not used as a browsing tool.

## Exact commands

Run from the repository root `/Volumes/ssd/projects-work/reintest`:

```sh
pnpm --filter @reintest/runner typecheck
pnpm --filter @reintest/runner smoke
```

Chromium was already installed in the Playwright cache, so
`pnpm exec playwright install chromium` was not needed.

### Typecheck output

```text
$ tsc --noEmit
```

Exit code: 0.

### Smoke output (tail)

```text
$ tsx src/smoke.ts
◇ injected env (26) from ../../.env
[smoke] midscene-test: preflighted 1 projects, 1 documents, 2 cases, 0 collection errors
[smoke] [project 1/1] web
[smoke]   [document 1/1] cases/todo.yaml
[smoke]     ✓ beforeAll 1/1: setViewportSize (9 ms)
[smoke]     [case 1/2] Seed TodoMVC with deterministic Nodes
[smoke]       ✓ beforeEach 1/2: todo.setup (17132 ms)
[smoke]       ✓ beforeEach 2/2: todo.seed (114 ms)
[smoke]       ✓ step 1/1: todo.expectState (13 ms)
[smoke]       ✓ case attempt 1/1: Seed TodoMVC with deterministic Nodes (17273 ms)
[smoke]     [case 2/2] Manage TodoMVC with AI
[smoke]       ✓ beforeEach 1/2: todo.setup (162 ms)
[smoke]       ✓ beforeEach 2/2: todo.seed (35 ms)
[smoke]       ✓ step 1/4: aiAct (21073 ms)
[smoke]       ✓ step 2/4: aiAct (11022 ms)
[smoke]       ✓ step 3/4: aiAssert (3083 ms)
[smoke]       ✓ step 4/4: todo.expectState (8 ms)
[smoke]       ✓ case attempt 1/1: Manage TodoMVC with AI (35398 ms)
[smoke]       ✓ afterAll 1/1: recordToReport (21 ms)
summaryPath: /Volumes/ssd/projects-work/reintest/backend/runner/midscene_run/smoke-results/20261207145012-f5a0729d/summary.json
reportPath: /Volumes/ssd/projects-work/reintest/backend/runner/midscene_run/report/midscene-e2e-20261207145012-f5a0729d.html
exitCode: 0
```

## Result summary

From `summary.json`:

| Field | Value |
| --- | --- |
| `status` | `success` |
| `exitCode` | `0` |
| `durationMs` | `54517` |
| `summary.total` | `2` |
| `summary.passed` | `2` |
| `summary.failed` | `0` |
| `summary.notRun` | `0` |
| `summary.collectionErrors` | `0` |
| model calls | `9` |
| total tokens | `77988` |

Cases:

- `Seed TodoMVC with deterministic Nodes` — passed (DOM Nodes only).
- `Manage TodoMVC with AI` — passed (`aiAct` ×2 + `aiAssert` + exact DOM
  `todo.expectState`).

Artifacts:

- `backend/runner/midscene_run/smoke-results/<runId>/summary.json`
- `backend/runner/midscene_run/smoke-results/<runId>/result.md`
- `backend/runner/midscene_run/smoke-results/<runId>/records/`
- `backend/runner/midscene_run/report/midscene-e2e-<runId>.html`

## Non-fatal warning observed

On the first `todo.setup` of the run, Midscene logged:

```text
Midscene - Failed to add base-select appearance style: page.evaluate: Execution context was destroyed, most likely because of a navigation
```

This is a Midscene agent-style injection racing `todo.setup`'s
`page.goto`/`page.reload`. It did **not** fail the case: `todo.setup` completed
successfully (17.1 s) and the run finished 2/2 passed with `exitCode: 0`.

## API_PORT note

The user request to use `API_PORT=36023` is already satisfied in the current
working tree: both `.env` and `.env.example` have `API_PORT=36023`, and
`backend/api/src/env.ts` already falls back to `36023`. No further change was
required in this slice.
