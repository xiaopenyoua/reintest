# Playwright Python test script checklist

Before returning a script:

- [ ] Only Python source, no fences.
- [ ] `playwright.async_api`, one `async def run_test()`, `asyncio.run(run_test())`.
- [ ] Explicit `pw` / `browser` / `context` lifecycle closed in `finally`.
- [ ] `context.set_default_timeout(15_000)` and 1920×1080 viewport.
- [ ] Header comments `# plan:` and `# case:`.
- [ ] Every plan step has an anchor `# @@ts-step {...}` in order.
- [ ] Step anchors include index, type, action, selector, desc, input.
- [ ] Action steps use exactly one locator variable, `wait_for(state="visible")`, and `timeout=10_000`.
- [ ] No speculative `try/except` locator-fallback chains.
- [ ] Assertion steps use inline retrying `await expect(...)` with `timeout=15_000`.
- [ ] No TODO/pass placeholders.
- [ ] No `wait_for_timeout`, `networkidle`, `time.sleep`, or trailing `asyncio.sleep`.
- [ ] Semantic locators first; actual page language used for visible text.
- [ ] Dynamic text uses regex.
- [ ] Every assertion step maps to a real retrying `await expect(...)`.
- [ ] Credentials/URLs come from env, never hard-coded.
- [ ] Login (if needed) ends with a post-login assertion, not a timeout.
- [ ] Test is independent and can run alone.
- [ ] Product defects remain failing; no assertion was weakened.
