---
name: coverage-audit
description: Audit a proposed natural-language E2E plan against verified behavior evidence and the pass-criterion/cleanup contracts, then fix gaps with update_test_cases/create_test_cases until every verified behavior is traceable and every case is decidable.
---

# Coverage Audit & Refinement

Run this after drafting the first case proposal and again before finishing. You are checking whether the plan proves the behaviors that were actually verified, using cases another agent can reliably execute and judge.

## Inputs

Query these rather than recalling from memory:

1. `get_test_design_status` — milestones, behavior ledger (`B1...`), coverage gaps, cleanup gate, `caseCoverage` (`uncoveredBehaviors`, `invalidBehaviorRefs`), nextActions.
2. `list_test_cases` (and `get_test_case` / `get_coverage_snapshot` when needed) — current active + proposed cases with titles, categories, priorities, descriptions, steps, behaviorRefs, relation metadata.

## Audit checklist

### 0. Understanding & blackboard
- `get_test_design_status.understanding.status` must be `passed`; every core entity appears in `draftStrategy.slices`; open `blocking` unknowns and open contradictions are resolved/refuted/blocked with reasons; the summary matches the evidence (no claims without verified behaviors).
- If drafting used subagents, verify their returned slices were merged without duplicate/subset cases and all `behaviorRefs` point to existing verified behavior ids.

### A. Evidence & coverage
- [ ] `cleanup` is verified or explicitly blocked with reason; no pending/stale markers.
- [ ] Every `verified` behavior in the ledger is referenced by at least one case (`uncoveredBehaviors` empty) and that case actually asserts it, not just lists the ref.
- [ ] No case references an unknown behavior id (`invalidBehaviorRefs` empty) and no assertion relies on unverified/guessed behavior.
- [ ] Every core inventory entity has at least one end-to-end transaction case (create prerequisite → action → exact cross-page result → cleanup).
- [ ] High-value rules observed in the app are represented: exact multi-line/discount/tax calculations, full and partial payment settlement, deleting/reversing a child record restoring a parent balance, picker prefill from an existing record, conversion/clone chains, unsaved-changes guard, report/aggregate amounts, state transitions and confirmation copy, soft-delete/lifecycle behavior, validation/negative paths where evidence exists.
- [ ] Plan is not dominated by shallow static “shows columns/buttons” cases; secondary modules without writable evidence are lightweight reads only.
- [ ] Case count reflects app richness (rich apps typically ≥10); variants of the same rule are merged instead of padded; no exact/subset duplicates of active or proposed cases.

### B. Pass criterion (`description`)
- [ ] Starts with `通过标准（What counts as a pass）：`.
- [ ] States 1–3 sentences of final observable outcomes (exact statuses, amounts/balances/formatting, cross-page/list/detail results, cleanup outcome); it does not merely summarize steps or say “works correctly”.
- [ ] Consistent with the assertion steps and behaviorRefs; if you change what a case proves, update the pass criterion and refs together.
- [ ] Includes target/preconditions/test data/cleanup/out-of-scope metadata as needed; known product defects are labeled `【已知缺陷观察：…】` while assertions keep the reasonable expectation.

### C. Steps & data contract
- [ ] Every step uses a real label/route/status/amount observed in evidence; no invented selectors or copy.
- [ ] Both action and assertion steps exist; assertions are decidable; no conditional/branching wording (“若出现…则…”, “如果…”, “如有确认弹窗则确认”, “若被拦截”) and no placeholders (“运行时确认”, “待确认”, “可能”, “只看看”, “不点 Save”).
- [ ] Write cases (mutates non-empty or write-kind behaviorRefs) use a unique `${TIMESTAMP}` prefix, have cleanup action steps and cleanup assertion steps, and clean up in reverse dependency order without depending on another case (cross-role chains linked with `dependsOn` clean up in reverse role/dependency order).
- [ ] Every cleanup action/assertion matches observed cleanup capability: when Purge/permanent delete is observed, include it and verify Active + Deleted/Archived absence; when evidence shows soft delete only with no Purge (Deleted view offers only Edit/Restore), use Delete, assert removal from Active/list, and document the Deleted-view residual as `【已知缺陷观察：…】` — never invent `Purge` steps or assert absence from Deleted/Archived.
- [ ] `mutates` lists only resources the case actually writes; validation/unsaved-guard cases that never persist should use `mutates: []` (while still cleaning any defect-created record).

### D. Metadata
- [ ] `priority` is one of High/Medium/Low with a sensible rubric (High for auth, money/calculations, state transitions, destructive/lifecycle, permissions, conversion/reversal).
- [ ] `category` groups cases by the app's real module/flow, consistent casing/names.
- [ ] `behaviorRefs` valid and meaningful; `mutates` resource families lowercase/stable; `dependsOn` only for real ordering, no self/dangling/cycles; `isolationScope` only when auth/session state changes.
- [ ] `role`: every case that runs as a specific role declares `role` matching a configured environment role name (see `get_environment_info` → `environment.roles`); cross-role scenarios exist as separate cases per role linked with `dependsOn` (e.g. admin configures → member verifies → admin cleans), with cleanup in reverse order. Flag invalid/missing role on multi-role environments.

## Low-quantity diagnosis (before concluding)

If the proposed case count is below the user's quantity target (default ≥5× competitor baseline; use the explicit multiplier if higher), do not just add similar cases. First compute and report:
- number of modules in inventory vs modules with verified behaviors vs modules with cases;
- verified behavior count and cases-per-verified-behavior ratio;
- for each core entity/module: which required behavior families are missing or blocked/partial;
- a scenario coverage audit: list business scenarios/variants/roles/negative branches with verified evidence but no dedicated E2E scenario case (note: a single coherent scenario may legitimately assert multiple related behaviors; do not treat that as a defect).
Then choose the fix:
- **Insufficient exploration information**: expand inventory/probe missing modules, capabilities, negative/validation/permission/state/boundary/cross-entity behaviors, unblock credentials/roles, and record evidence before drafting.
- **Sufficient information but under-designed**: add missing distinct E2E scenarios (different preconditions, roles, numeric/rule variants, negative/boundary/state-reversal paths) for verified behaviors, keeping each case a coherent business chain that may cover multiple related functional points. Do not mechanically split one journey into micro-cases and do not duplicate near-identical cases.

## Fix loop

1. For each gap decide: (a) map an existing case by adding/updating its `behaviorRefs` if it already asserts the behavior, (b) add a new case with `create_test_cases`, or (c) if evidence is genuinely missing, run the minimum targeted probe in `behavior-probing` (safe write, record_behaviors, clean up + record_cleanup verify) before writing the case. Never invent evidence or weaken an assertion to fit missing data.
2. Use `update_test_cases` with existing `caseKey` to fix pass criteria, steps, cleanup, refs, metadata; keep the original test intent. Do not delete/weaken assertions that already prove a verified behavior.
3. Re-run `get_test_design_status` and `list_test_cases` until: `caseCoverage.uncoveredBehaviors` empty, `invalidBehaviorRefs` empty, `cleanup` verified/blocked, and the checklist passes.
4. Render the review summary via `render_a2ui` (module counts, key money/state assertions, known defects, open questions, cleanup status) and conclude with a concise Chinese summary. Changes stay as a pending proposal until the user applies them.
