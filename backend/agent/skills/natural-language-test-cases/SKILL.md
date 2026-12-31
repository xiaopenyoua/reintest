---
name: natural-language-test-cases
description: Turn verified behavior evidence from record_behaviors into competitor-grade end-to-end natural-language test cases: top-level What counts as a pass criterion, concrete action/assertion steps with real UI labels, unique-prefix data + Purge cleanup assertions, behaviorRefs traceability, grouping, priorities and dependency metadata.
---

# Natural-Language Test Cases

Every case is a self-contained behavioral contract that another person or an autonomous browser agent can run without guessing. The **top-level pass criterion is the verdict**: the run is judged against it, while assertion steps are the evidence that it holds.

## Preconditions

- `get_test_design_status` must show the inventory, probing, cleanup **and understanding** milestones passed (or explicit blocked reasons exist for uncovered behaviors). The deterministic understanding gate blocks `create_test_cases` until:
  1. `record_understanding` has a `summary` of the app’s modules, rules, roles and key flows,
  2. no open `blocking` unknown and no open `contradiction` remain in `knowledge` (resolve, refute, or mark blocked with a reason),
  3. `draftStrategy` exists with `slices` covering every core entity (each slice lists its entities and focus; `mode: "single" | "parallel"`).
- Never submit while cleanup is pending/stale — `create_test_cases` is blocked until cleanup is verified or explicitly blocked.
- Trust the behavior ledger: write assertions from verified `claim`/`evidence` values and exact UI literals you actually observed. Do not guess labels, routes, amounts, or statuses.
- Parallel drafting: when `draftStrategy.mode === "parallel"` (or several slices are marked `assignee: "subagent"`), spawn 2–3 read-only native subagents (the native sub-agent tools in your tool list, e.g. `spawn_agent` / `wait_agent` / `send_input` / `close_agent`) for disjoint slices. Each reads the current session’s `work/.reintest/test-design-state.json` and notes, uses only verified behavior ids and observed literals, and returns a JSON array of candidate cases (key, title, category, priority, role, behaviorRefs, description, steps, mutates, dependsOn, isolationScope, scenarioFamily) — it must not call `create_test_cases`/`update_test_cases` or write state. You merge, dedupe (including across slices), fill gaps, and call `create_test_cases` yourself.

## Case anatomy

```json
{
  "key": "invoices-multi-line-discount-total",
  "category": "Invoices",
  "title": "多条行项目与百分比折扣的发票合计计算正确",
  "priority": "High",
  "behaviorRefs": ["B4", "B7", "B12"],
  "description": "通过标准（What counts as a pass）：新增两条行项目（A: 100 × 2，B: 50.5 × 3）且 Discount 输入 10% 后，页面显示 Subtotal 351.50、Discount 35.15、Total 316.35；保存后提示 \"Successfully created invoice\"，刷新详情页金额与状态保持不变；清理后发票、客户与自动生成的产品均从 Active/Deleted 视图消失。\n目标：验证多行项目与百分比折扣的精确合计及保存持久化。\n前置：无。\n测试数据：客户 RT-${TIMESTAMP}-Calc LLC、产品 RT-${TIMESTAMP}-A/B。\n清理：删除发票并 Purge，再删除/Purge 产品与客户，复查 Active 与 Deleted 视图无残留。\n不覆盖：税额配置。",
  "mutates": ["invoices", "clients", "products"],
  "dependsOn": [],
  "isolationScope": null,
  "steps": [
    {"type": "action", "description": "访问 ${BASE_URL}/clients/create，在 Name 填入 RT-${TIMESTAMP}-Calc LLC 并点击 Save"},
    {"type": "assertion", "description": "页面跳转到客户详情且显示 RT-${TIMESTAMP}-Calc LLC"},
    {"type": "action", "description": "访问 ${BASE_URL}/invoices/create，在 Client 选择器搜索并点选 RT-${TIMESTAMP}-Calc LLC"},
    {"type": "action", "description": "点击 Add Item，填入第一条行项目 ..."}
  ]
}
```

## Required fields

- **key**: stable ASCII slug, lowercase words separated by hyphens. Reuse the existing `caseKey` when updating.
- **category**: user-visible module/flow group name (use the real module name observed in navigation, e.g. Clients/Invoices/Payments/Products/Quotes/Reports; Chinese/English both fine as long as consistent).
- **title**: one sentence stating the behavior and expected outcome.
- **priority**: only `High`, `Medium`, or `Low`.
  - `High`: authentication/session, payments/amount calculations, state transitions/lifecycle, destructive actions/data loss, permission boundaries, conversion/reversal.
  - `Medium`: main browsing/search/CRUD happy paths, cross-entity sync, reports.
  - `Low`: cosmetic/copy, rare empty states, non-critical settings.
- **role**: environment role the case runs as. Required when the environment configures multiple roles (read configured roles from `get_environment_info` → `environment.roles`); must match one configured role name exactly. Omit for single-role/default environments. Each role's credentials are collected separately via `request_secret(environmentName, role)` and the runner injects that role's credentials as `${TEST_USERNAME}`/`${TEST_PASSWORD}`. Cross-role scenarios are **separate cases per role** linked with `dependsOn` (e.g. admin creates/configures → member verifies or acts → admin approves/cleans up).
- **behaviorRefs**: array of behavior ids from `record_behaviors` that this case proves (e.g. `["B4", "B7"]`). Every verified behavior must be referenced by at least one case; do not invent ids. Call `get_test_design_status` or `record_behaviors` output to get ids.
- **description**:
  - **Must start with** `通过标准（What counts as a pass）：` followed by 1–3 sentences stating the final observable pass condition (final status, exact amounts/balances, list/detail/cross-page results, cleanup result). Do not merely restate the steps or write “显示正确/功能正常”.
  - Then short metadata lines: `目标：`, `前置：`, `测试数据：`, `清理：`, and optional `不覆盖：`.
  - If the UI exposes a known defect (misspelled confirmation toast, saved value lost, total not recalculated, required field allowed empty, etc.), keep the assertion on the reasonable business expectation and mark `【已知缺陷观察：…】` in the title/description. Never encode defective behavior as the desired outcome.
- **steps**: array of `{ "type": "action" | "assertion", "description": "..." }`.
  - Use real UI labels/routes/status literals/exact amounts/currency formatting observed in probes.
  - Include at least one action and one assertion. Organize as one intent per step; assertion steps state an observable, decidable condition.
  - **Forbidden**: conditional/branching steps (“若出现…则…”, “如果…”, “如有确认弹窗则确认”, “若被拦截”), and non-decidable placeholders (“运行时确认”, “可能”, “待确认”, “只看看”, “不点 Save”, “不提交”).
- **Relation metadata** (all optional; cases run concurrently by default):
  - `mutates`: lowercase resource families this case writes (e.g. `["clients","invoices"]`). Cases touching the same family are serialized by the platform.
  - `dependsOn`: caseKeys that must finish first. Only use it for true ordering on the same entity or when `前置` names another case's artifact, **or for cross-role chains** (admin sets up/approves → member acts → admin cleans); never for merely visiting the same page. Self/cycles/dangling refs are rejected.
  - `isolationScope`: `"auth"` when the case changes shared login/session state; `"logged_out"` when it needs a fresh logged-out context; otherwise omit/null.
  - `orderIndex` is derived by the platform; set it only if you need a relative order hint.

## Data & cleanup contract (every write case)

- Use a unique prefix with `${TIMESTAMP}` (e.g. `RT-${TIMESTAMP}-Calc LLC`, `rt-${TIMESTAMP}@example.com`) on all created records so they are identifiable and isolated.
- Each standalone case creates its own prerequisites and cleans up **all** data it created, independent of other cases, in reverse dependency order (children → parents). Cross-role chains linked with `dependsOn` clean up in reverse role/dependency order (final actor or admin removes what earlier role steps created), with each step's cleanup matching its `role`.
- Include explicit cleanup **action** steps (Delete/Archive/Remove) and cleanup **assertion** steps proving records are gone. Cleanup steps and assertions must use **only cleanup actions actually observed in the behavior ledger**:
  - If a soft-deleted record exposes a working Purge (or an equivalent permanent delete from the Deleted/Archived view), include it and assert absence from both Active and Deleted/Archived views.
  - If the UI only supports soft Delete and the Deleted/Archived view exposes no Purge/Restore-to-delete path, use the observed Delete action, assert the record disappears from the Active/list view, and state the Deleted-view residual as `【已知缺陷观察：…】` in the description/assertion (do not claim absence from Deleted/Archived and do not invent a `Actions → Purge` step). Mention the limitation in `清理：`.
  - If no safe cleanup path exists at all, do not write the write-based case (mark it blocked in the summary instead).
- `mutates` must list only resource families the case actually persists/changes. A no-submit validation or unsaved-changes-guard case that does not create records should use `mutates: []` (still clean up any record an observed defect unexpectedly created).
- `create_test_cases` / `update_test_cases` enforce: unique prefix placeholder, cleanup action + cleanup assertion for write cases, pass criterion prefix, and valid behaviorRefs. Fix contract errors and retry.

## Coverage composition (from evidence to plan)

Before drafting, build a behavior coverage matrix from inventory entities × behavior kinds/evidence:

1. **Every verified behavior** in `record_behaviors` must appear in at least one case's `behaviorRefs` and be asserted (not just mentioned).
2. **Every core entity** gets at least one end-to-end transaction case: create prerequisite → perform the business action → verify exact result/cross-entity state → clean up. Rich actions observed in the UI should get their own cases when they prove a distinct rule:
   - creation + persistence + list/search,
   - calculations with multiple line items and percentage/fixed discount or tax, exact formatted totals before/after save/reload,
   - state transitions (e.g. draft→sent, approval/confirmation toast spelling, conversion to another entity),
   - payments: full settlement to paid/complete, partial payment updating parent balance and child list, deleting/reversing payment restoring balance,
   - picker prefill from an existing saved record + quantity recalculation,
   - unsaved-changes navigation guard,
   - report/statement/aggregate matching an own record's amounts,
   - lifecycle archive/restore or soft-delete+purge behavior,
   - validation/error/negative paths when evidence exists.
3. Prefer **business-value transactions** over static smoke tests such as “page shows columns/buttons”. Include a lightweight list smoke case only for a genuinely read-only module with no writable flow, and never let static cases dominate.
4. For a functionally rich app expect **at least 5× the competitor baseline count** when the user requires full-module testing (for example 11 competitor baseline → ≥55 cases); do not stop at 10+ simply because coverage is complete. If the count is short, apply the low-quantity diagnosis: (a) if verified behavior evidence is thin or modules were skipped, go back to exploration/probing first; (b) if evidence is rich, design additional end-to-end business scenarios and variants (different preconditions, roles, numeric/rule variants, negative/boundary/state-reversal branches) — each case remains a coherent E2E transaction that may cover multiple related functional points. Never mechanically split one flow into micro-cases and never pad with near-duplicates.
5. To sustain ≥5× without padding, design distinct end-to-end business scenarios per entity/module: full CRUD transaction, validation/invalid/duplicate/boundary negative scenario, cancel/unsaved scenario, list/filter/search empty & no-result/pagination/sort scenario, each calculation variant (fixed/percent/tax/quantity boundary), each state transition & reversal scenario, cross-entity sync, picker prefill, conversion/clone, per-role permission, reload persistence, report/export/audit. A scenario should chain its necessary steps and multiple related assertions into one coherent E2E flow; create separate cases for different preconditions/roles/variants/independent risks, not for individual micro-steps.
6. An E2E case should represent **one coherent business scenario/transaction**, and may therefore cover **multiple related functional points and rules** (for example create customer → create multi-line invoice with calculation → mark sent → pay → verify cross-page balance). Do not artificially split a continuous user journey into micro rule cases; do split when preconditions, role, data variant, or expected business outcome differ (e.g. fixed vs percent discount, partial vs full settlement, admin vs member permission, archive vs delete).
7. Do not repeat or subset an existing active/proposed case. Call `list_test_cases` / `get_coverage_snapshot` first. If an existing case is wrong or incomplete, revise it with `update_test_cases` preserving its intent and key.

## Submitting

- Use `create_test_cases` (batch by module if helpful; repeated calls merge into one proposed plan) or `update_test_cases` (keyed by `caseKey`).
- Never call `save_test_code` during test generation — execution artifacts are generated later by the runtime. `save_test_code` is only used on failure-repair (heal) turns, after `update_test_cases`, to attach a revised script to the proposal.
- The tool writes per-case Markdown artifacts under the current session's `work/.reintest/test-cases/<caseKey>.md` and shows the proposal in the Plan panel; changes remain pending until the user applies them.
- After submitting, run the audit in `coverage-audit`, update any gaps, call `render_a2ui` with a clear review summary (counts per module, key money/state assertions, open questions/known defects), then give a concise Chinese final summary: modules & case count, exact key assertions, known defects, remaining uncertainties/uncovered items, cleanup outcome (including any blocked leftovers), and the Plan panel review/apply hint.
