# Competitor and Playwright test-script patterns

Reference for the `playwright-python-test-scripts` skill. These are the patterns Reintest wants to match.

## What a strong generated test looks like

- **One standalone executable script per plan case**, with `async def run_test()` and `asyncio.run(run_test())`.
- **Structured, not prose-dependent**:
  - imports and constants at top,
  - explicit `pw` / `browser` / `context` lifecycle with a `finally` cleanup,
  - one `run_test()` function,
  - step anchors before each action/assertion.
- **Semantic locators**:
  - `get_by_role("button", name=re.compile("Log ?In", re.I))`
  - `get_by_label("Email")`
  - `get_by_placeholder("Search")`
  - `get_by_test_id("submit")`
- **Retrying assertions**:
  - URL, title, visible text, visibility, enabled/disabled, count, input value.
  - No sleeps and no `networkidle`.
- **Environment substitution**:
  - `BASE_URL`, `TEST_USERNAME`, `TEST_PASSWORD`, `TENANT_ID` read from env.
  - No environment-specific literals in the body.
- **Real login reuse**:
  - login once per test when needed,
  - assert a post-login locator,
  - never assert the password.
- **Failure evidence**:
  - assert the user-visible state first,
  - keep the failing assertion when the product is broken,
  - name the exact step and expected state in the error path.

## Step anchor convention

The competitor annotates each step with a machine-readable comment so replay, failure triage, and auto-heal can map code back to the plan:

```python
# @@ts-step {"i":2,"type":"action","action":"click","selector":"get_by_role('button', name='Log In')","desc":"点击登录","input":null}
```

Reintest uses the same convention. The anchor is mandatory even though the current runtime does not consume it yet; it makes generated code reviewable and future execution mapping possible.

## Common failure classes to preserve

| Failure | Correct handling |
| --- | --- |
| Page language differs from plan wording | Update locator to actual visible language or a bilingual regex. Do not call it a product bug. |
| Login rejected | Check credentials/environment; keep the assertion that login succeeded. Report auth setup failure separately. |
| Selector no longer exists | Find the equivalent role/label in current DOM evidence; update the locator. |
| Dynamic data changed | Replace exact text with a regex/structural assertion. |
| Product truly broken | Keep the failing assertion. Never hide the defect. |
| Unreachable URL / missing seed | Report environment failure; do not rewrite the test to pass. |
