---
name: playwright-python-test-scripts
description: Write or repair production-grade standalone Playwright Python test scripts from a test plan. Use when converting natural-language steps into an async Playwright script with semantic locators, step anchors, retrying assertions, and explicit browser lifecycle.
---

# Playwright Python Test Scripts

A script is a standalone executable artifact. A reviewer should be able to read it top to bottom and see exactly how each plan step maps to browser behavior.

## Output contract

- Return **only** Python source. No markdown fences, no commentary before/after the code.
- Produce one standalone async Playwright script per plan case.
- Use `playwright.async_api`, not `sync_api` and not pytest fixtures.
- The script must end with `asyncio.run(run_test())`.
- Start with two identifying comments:

```python
# plan: <caseKey>
# case: <case title>
```

- Include this lifecycle shell:

```python
import asyncio
import os
import re

from playwright.async_api import async_playwright, expect

BASE_URL = os.getenv("BASE_URL", "<environment base URL>")
TEST_USERNAME = os.getenv("TEST_USERNAME")
TEST_PASSWORD = os.getenv("TEST_PASSWORD")
STORAGE_STATE = os.getenv("STORAGE_STATE")


def page_url(path: str = "") -> str:
    raw = BASE_URL or ""
    if not path:
        return raw if raw.endswith("/") else raw + "/"
    return raw.rstrip("/") + "/" + path.lstrip("/")


async def run_test() -> None:
    pw = None
    browser = None
    context = None
    try:
        pw = await async_playwright().start()
        browser = await pw.chromium.launch(
            headless=True,
            args=[
                "--window-size=1920,1080",
                "--disable-dev-shm-usage",
                "--ipc=host",
                "--single-process",
            ],
        )
        context = await browser.new_context(
            viewport={"width": 1920, "height": 1080},
            screen={"width": 1920, "height": 1080},
            device_scale_factor=1.0,
            is_mobile=False,
            has_touch=False,
            storage_state=STORAGE_STATE or None,
        )
        context.set_default_timeout(15_000)
        page = await context.new_page()

        # steps go here
    finally:
        if context:
            await context.close()
        if browser:
            await browser.close()
        if pw:
            await pw.stop()


asyncio.run(run_test())
```

## Step mapping

Every plan action must become an executable action in order. Every plan assertion must become a real assertion in order.

Before each step:

```python
# -> <natural-language step description>
# @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name='Clients')","desc":"<original description>","input":null}
```

- `i` is the zero-based plan step index.
- `type` is `action` or `assertion`.
- `action` is `navigate`, `click`, `fill`, `press`, `select`, `expect_visible`, `expect_url`, `expect_text`, etc.
- `desc` is the original step description (Chinese is fine).
- `input` is the value used for fill/press, or `null`.
- `selector` records the locator strategy used; prefer the semantic expression, not a DOM path.
- A step that needs several Playwright calls gets one anchor only; put it before the first call.

Do not skip, merge, or reorder plan steps. If a step cannot be implemented, raise a clear error in the script or keep the step failing; do not silently drop it.

The initial `page.goto(page_url(), ...)` must live inside the first action step's anchor segment. Do not add an unanchored navigation before step `0`; if the first plan step assumes the page is already open, put the navigation immediately after that step's anchor.

## Action pattern

Use a locator variable, wait for visible, then act with a 10-second timeout:

```python
# -> Open the Clients page using the visible Clients navigation link.
# @@ts-step {"i":0,"type":"action","action":"click","selector":"get_by_role('link', name='Clients')","desc":"Open the Clients page","input":null}
elem = page.get_by_role("link", name="Clients")
await elem.wait_for(state="visible", timeout=10_000)
await elem.click(timeout=10_000)
```

For a text field:

```python
elem = page.get_by_role("textbox", name="Filter")
await elem.wait_for(state="visible", timeout=10_000)
await elem.fill("QA Client 20261210")
```

For navigation:

```python
await page.goto(page_url(), wait_until="domcontentloaded")
try:
    await page.wait_for_load_state("domcontentloaded", timeout=5_000)
except Exception:
    pass
```

For a login step when the runner may supply `STORAGE_STATE`, keep one anchor and branch on the environment. Use `LOGIN_URL` or `page_url("/login")` with stable CSS field selectors (do not use bilingual alternation regexes):

```python
# -> Log in with the test account (skip when the runner already supplied a session).
# @@ts-step {"i":0,"type":"action","action":"navigate","selector":"get_by_label('Email') / get_by_label('Password')","desc":"Log in","input":null}
if STORAGE_STATE:
    await page.goto(page_url(), wait_until="domcontentloaded")
else:
    await page.goto(os.getenv("LOGIN_URL") or page_url("/login"), wait_until="domcontentloaded")
    email = page.locator(
        'input[type="email"], input[name="email"], input[name="username"], #email, #username'
    ).first
    await email.wait_for(state="visible", timeout=10_000)
    await email.fill(TEST_USERNAME)
    password = page.locator('input[type="password"]').first
    await password.wait_for(state="visible", timeout=10_000)
    await password.fill(TEST_PASSWORD)
    await page.locator('button[type="submit"], input[type="submit"]').first.click(timeout=10_000)
```

If the same target is used more than once and a semantic locator is ambiguous, use `.first` / `.nth(n)` only when the page evidence proves the order. Prefer `get_by_role(..., exact=True)` or a narrower accessible name over positional locators.

Use exactly **one** locator per action. Do not generate `try/except` chains that try several locators in sequence: they hide selector drift, make failure ambiguous, and turn a missing element into a silent timeout. Do not use `.or_()` or synonym alternation (for example `Actions|More|Options`) as a fallback for “I don’t know which element it is”; alternation is reserved for genuine language variants and dynamic text. If a label is uncertain, choose one root-word regex from the evidence; if the element is genuinely absent, let the action fail loudly.

Use `.first` / `.last` / `.nth(n)` only when the page evidence proves that multiple matches are expected and the order is part of the behavior (for example line-item rows). Never use them to paper over an ambiguous locator.

## Locator rules, in priority order

1. `page.get_by_test_id(...)` when the app provides a stable test id.
2. `page.get_by_role(role, name=..., exact=True)` for buttons, links, headings, tabs, checkboxes, textboxes, options.
3. `page.get_by_label(...)` for labeled form fields.
4. `page.get_by_placeholder(...)` for inputs without labels.
5. `page.get_by_text(..., exact=True)` for unique visible copy.
6. `page.locator(...)` with a stable CSS selector when the evidence provides one.
7. XPath only as a last resort; keep it in the `@@ts-step` selector metadata, not as the primary code locator.

Additional rules:

- **Use the page's actual language.** Copy the exact observed literal from live reconnaissance with `exact=True` (English page → `Log In`, `Email`, `Password`; Chinese page → `登录`, `邮箱`, `密码`). Do not translate and do not use bilingual alternation regexes like `re.compile(r"Log ?In|登录", re.I)` — they trigger strict-mode duplicates and are rejected by static validation.
- **Copy observed labels exactly.** If evidence shows `Email`, use `Email`; never expand it to `Email Address`. If a label was not observed, do not invent one; use another observed locator or fail loudly.
- Dynamic text (dates, ids, counts) must use `re.compile(...)` or a placeholder, not an exact literal.
- Do not assert implementation details (CSS classes, internal ids, DOM depth) instead of visible behavior.
- Never use absolute DOM paths as the primary locator.
- Never use autogenerated framework ids such as `:r1:`, `react-select-19-option-1`, or `headlessui-switch-*`; they change between renders.
- Avoid structural CSS chains and positional `.nth(3)` as the primary way to find an overflow/actions menu. Prefer an accessible name or a row-scoped locator.
- Do not drop plan steps. Anchor indices must be contiguous from `0` to `n-1`.

## Assertion pattern

Put assertions inline at the plan step position, not all at the end:

```python
# -> A success message says the client was archived and the client shows an archived status.
# @@ts-step {"i":2,"type":"assertion","action":"expect_visible","selector":"get_by_text('Successfully archived')","desc":"A success message says the client was archived","input":null}
await expect(
    page.get_by_text("Successfully archived", exact=True)
).to_be_visible(timeout=15_000)

await expect(
    page.get_by_role("cell", name=re.compile(r"Archived", re.I)).first
).to_be_visible(timeout=15_000)
```

Rules:

- Use retrying `await expect(...)` with `timeout=15_000` for assertions that may need DOM settling.
- Assert the user-visible outcome: URL, title/H1, visible text, visibility, enabled/disabled state, count, empty state, error message, permission denial.
- **Scope state assertions to the affected entity.** A status word or amount must be checked inside the affected row, detail panel, or dialog — not as a page-global `get_by_text("Archived").first` that can match a filter label, menu item, or another row.
- Every plan `assertion` step must produce at least one real `await expect(...)`.
- Do **not** use `page.wait_for_timeout(...)`, `networkidle`, `time.sleep(...)`, or a trailing `asyncio.sleep(...)` as a substitute for an assertion.
- Do not weaken an assertion to make a broken product pass. If the expected behavior is genuinely absent, keep the failing assertion.

## 写前真实页面证据（必读，中文规则）

1. **先摸底再写脚本**：每个定位器与断言必须能在写前页面摸排报告的 `ELEMENTS` / `ARIA` / `ASSERTIONS` 中找到真实观察依据。禁止凭用例的自然语言文案翻译或猜测标签、角色、占位符；报告里没有的元素不能凭空写定位器。
2. **BASE_URL 必须原样保留**：`BASE_URL` 来自环境配置，可能包含子路径或尾斜杠（如 `http://host/reinplan/`、`https://sandbox.moodledemo.net/`）。统一使用 `page_url()`（无参数返回保留配置尾斜杠的根地址；有参数时用 `BASE_URL.rstrip("/") + "/" + path.lstrip("/")`）。禁止使用 `BASE_URL + "path"` / `f"{BASE_URL}path"` 等假设没有尾斜杠的写法；初始化根入口直接用 `page.goto(page_url())` 或在已登录会话下进入 `page_url()`。若写前摸排报告给出 `EFFECTIVE_BASE_URL`（入口重定向到不同路径前缀），让 `page_url` 使用 `os.getenv("APP_BASE_URL") or "<EFFECTIVE_BASE_URL>"` 作为根，且不要访问报告中已显示 404 的路由。
3. **页面语言一致**：浏览器 locale 统一为环境配置（默认 `zh-CN`）；页面实际显示英文就用英文标签，显示中文就用中文标签，不确定时使用从观察到的变体组成的短正则，不要自行翻译。
4. **元素冲突处理**：摸排报告显示同一 role/name 匹配多个元素时，按报告中的作用域/容器/行限定定位器，禁止用 `.first` 掩盖严格模式冲突。存在包含关系的字段（如 `Password` 与 `Confirm Password`）必须使用精确匹配 `exact=True`，不要用 `Password|密码` 之类的子串正则同时命中两个字段。
5. **输入值断言**：检查预填值/输入结果用 `to_have_value(...)`；`to_have_attribute(...)` 只用于 placeholder/name/type/href 等 HTML 属性，不要把 value 当属性断言。
6. **找不到目标元素**：不要静默跳过或用弱化断言掩饰；按报告中的 blocked 原因明确失败并给出可读错误，保留原计划的测试目标与断言强度。
7. **带斜杠的名称**：页面文案含 `/`（如 `11 /2018`）时，`name=re.compile(...)` 中的未转义 `/` 会破坏 Playwright 选择器；改用观察到的精确字符串 + `exact=True`，或先定位行/单元格再检查文本。禁止 `locator('row[name=/.../]')` 这类 CSS 正则属性选择器。
8. **禁止多语言/多候选 alternation 正则定位**：`get_by_role/get_by_label/get_by_text/get_by_placeholder` 的 name 不要使用 `Name|名称`、`Description|描述`、`Log ?Out|登出` 这类 `a|b` 正则——按摸排报告当前页面的实际语言使用精确字符串 + `exact=True`，否则严格模式容易命中多个元素。
9. **重复标题/实体名消歧**：实体名可能同时出现在侧栏、列表、面包屑和主内容时，将定位器限定到 `main`/主内容容器或行内作用域，避免全页 `heading`/`text` 命中多元素；按 ARIA 真实角色定位（如 `img "Admin"` 不是 link）。
10. **页面标题**：`to_have_title` 的期望应覆盖页面真实完整标题（常见 `实体名 | 站点名`），不要只写实体名片段。
11. **证据缺失不编造控件**：步骤提到的控件未出现在摸排报告中时，使用报告里真实存在的替代控件完成同一行为，或抛出清晰的 RuntimeError 说明证据缺失，禁止凭步骤文字编造不存在的按钮/链接名称。

## Credentials and test data

- `BASE_URL` — target environment URL. Default to the environment URL supplied with the plan, but read `os.getenv("BASE_URL", ...)`; use `page_url(path)` for joins and `page_url()` for the root entry so a configured trailing slash/sub-path is preserved.
- `TEST_USERNAME` / `TEST_PASSWORD` — only when the plan requires login. Never hard-code real credentials.
- If the plan requires login but the credentials are absent, fail with a clear `RuntimeError` before interacting with the page. Never wrap the whole login flow in `if TEST_USERNAME and TEST_PASSWORD:` and silently continue unauthenticated.
- **If `STORAGE_STATE` is set, the browser context is already authenticated.** Do not log in again. Implement login plan steps conditionally: when `STORAGE_STATE` is unset, open the login page and fill the credentials; when it is set, navigate straight to the authenticated entry page. A `/login` visit in an authenticated context usually redirects, so an unconditional login step will fail even though the app is healthy.
- For a login action, use the semantic labels observed on the login page; never assert the password value.
- If the caller provides an already-authenticated context or storage state, do not add a login flow.
- For unique data, use one timestamp mechanism only: the literal timestamp supplied by the plan, or `TEST_TIMESTAMP = os.getenv("TEST_TIMESTAMP") or datetime.now().strftime("%Y%m%d%H%M%S")`. Reuse that one value; do not invent `time.time()`, `datetime.now()`, and `TEST_TIMESTAMP` in the same script.

## Repair rules

When repairing a failed script:

1. Read the run evidence first: failed step, actual action, URL, page title, visible text, screenshot/HTML, error/cause.
2. Classify the failure:
   - **product defect** — the app is genuinely broken; keep the assertion failing and say so.
   - **test drift** — labels/selectors/routes changed; update to the evidence-backed locator.
   - **timing** — replace sleeps with locator/state waits.
   - **environment/auth** — unreachable URL, expired credentials, missing seed data; fix environment assumptions or report them.
3. Change the smallest part of the script that restores the original intent.
4. Keep `@@ts-step` anchors aligned with the plan.
5. Return the full corrected script, not a diff.

## Checklist before returning the script

- [ ] Only Python source, no fences.
- [ ] `playwright.async_api`, one `async def run_test()`, `asyncio.run(run_test())`.
- [ ] `# plan:` and `# case:` headers.
- [ ] One `@@ts-step` anchor per plan step, in order, with zero-based indices.
- [ ] Each action uses exactly one semantic locator, `wait_for(state="visible")`, and a 10s action timeout.
- [ ] The initial navigation is inside the first action anchor, not unanchored before step 0.
- [ ] State/money assertions are scoped to the affected row/detail/dialog.
- [ ] No `.or_()` or synonym-alternation fallback; `.first`/`.nth` only when evidence proves order.
- [ ] No autogenerated framework ids (`:r1:`, `react-select-N`, `headlessui-*`), structural CSS chains, or absolute XPath as the primary selector.
- [ ] If login is required, missing credentials fail loudly before page interaction.
- [ ] Every plan step has exactly one anchor; indices are contiguous `0..n-1`.
- [ ] Each assertion uses retrying `await expect(...)` inline, with a 15s timeout.
- [ ] No `wait_for_timeout`, `networkidle`, `time.sleep`, or trailing `asyncio.sleep`.
- [ ] UI literals use the observed page language.
- [ ] Credentials/URLs come from env/placeholders, never hard-coded.
- [ ] Browser, context, and Playwright are closed in `finally`.
- [ ] Test data cleanup steps are included when the plan asks for them.
