---
name: behavior-probing
description: Verify real app behaviors with safe, self-created data and turn them into traceable evidence: dependency-ordered writes, exact calculations/state transitions/cross-entity checks, incremental record_behaviors, and a cleanup gate (Purge + Active/Deleted/Archived verification) before any case is written.
---

## Evidence breadth checklist (generic)

For every core entity/module, probe and record distinct verified behaviors whenever the UI exposes them:
- create happy path + required-field validation/negative + duplicate/invalid input;
- read/list/search/filter (including empty/no-match/boundary filters) and detail persistence after reload;
- update/edit + persistence + cancel/unsaved-changes guard;
- delete/archive/restore/purge lifecycle and cleanup outcome;
- calculations (line items, discounts, tax if present, totals/balances/boundaries) with exact formatted values before/after save;
- state transitions and reversals (each distinct transition/confirmation/rollback is evidence);
- cross-entity effects (parent/child status/balance/list sync), picker prefill, conversion/clone;
- permissions/role differences when multiple roles are configured in the environment (`update_environment(roles:[...])` + `request_secret(environmentName, role)`; switch account with `browser({action:"open", url, role:"<roleName>"})` and probe each role).

Do not stop at one read behavior per entity when actions are visible. If a capability yields only a blocked/partial result, record the concrete blocker and try the next available path. Rich verified evidence is the prerequisite for meeting quantity targets without padding cases.

# Behavior Probing & Cleanup Gate

This skill turns the inventory from `web-app-exploration` into verified behavior evidence. The desired end state of this phase is:

1. Every required behavior on `get_test_design_status` is `covered` (verified evidence) or explicitly `blocked` with a concrete reason.
2. The application contains **zero** leftover data created during this exploration — every record is removed (Purge included when soft-delete is the default) and every Active/Deleted/Archived view was checked.
3. `get_test_design_status` reports `probing` and `cleanup` milestones passed, with next actions pointing at case drafting.

## Probe loop

```
get_test_design_status -> pick next gap -> minimal safe probe -> record_behaviors -> cleanup own records -> (record_cleanup verify when done) -> repeat
```

- Call `get_test_design_status` before each loop when unsure what remains. It returns gaps with suggested probes, cleanup pending markers, and nextActions.
- Record evidence **immediately** after each probe using `record_behaviors` — do not batch everything to the end. Send 1–6 behaviors per call (max 8) with concise claims to avoid single-response output truncation; `get_test_design_status` re-checks the ledger as you go.
- After a probe, clean up its records right away in reverse dependency order (generated children before prerequisites), unless the next probe reuses the same record (e.g. create invoice then partial payment then full payment). In that case keep the chain, then clean the whole chain before moving to another entity.
- Re-run `record_cleanup(action:"verify", checks:[...])` whenever you cleaned data; if you create new data afterwards, run it again (the status becomes pending/stale automatically when new browser-observed markers appear).

## Data & safety boundaries

- Use a unique prefix containing `${TIMESTAMP}` or the actual timestamp, e.g. `RT-20261224-MyEntity`, for every record and identifying field (name, email, reference). Never touch pre-existing site data; the browser safety guard allows destructive actions only when your own marker/record is on screen.
- Fill 2–3 representative fields beyond the first name field when the form exposes them (contact/email, address, description, amount/date, etc.) and verify save result + detail/list display + reload persistence.
- Turn off any email/notification/external-send toggle. If an irreversible external action cannot be disabled, stop before final submit and record `blocked`.
- Do not submit blank forms that leave unmarked junk records. For validation probes, use invalid/empty values and verify the page blocks/handles them; if it unexpectedly saves, treat it as a defect observation and clean it immediately.
- App labels/toasts may be English, Chinese, or localized; record exact literals including typos (a misspelled confirmation toast is a real finding).

## Knowledge blackboard (unknowns, hypotheses, contradictions)

- Record the evidence source on each behavior (`source: {channel:"browser"|"repo"|"doc"|"run"|"inference", ref, observer}`). `verified` requires real browser observation; code/doc/run inferences can only be `partial` until verified in the browser.
- When you meet a rule you cannot confirm, a cross-source conflict (e.g. UI shows an action the code restricts), or an untested assumption that would change case expectations, do not guess: record it via `record_understanding` as `knowledge` (`kind: "unknown" | "hypothesis" | "contradiction"`; `blocking: true` for unknowns that block case design; contradictions default blocking). Resolve them with a probe and update with `status: "confirmed" | "refuted" | "resolved"` + `resolution`; if genuinely out of scope/unresolvable, mark `status: "blocked"` or `blocking: false` with the reason.
- Native read-only investigation subagents may return findings and unknowns, but only the main agent writes behaviors/knowledge/cleanup. Treat subagent claims as leads to verify, not as evidence.

## Evidence contract for `record_behaviors`

Each entry:

```json
{
  "entity": "<inventory entity name>",
  "kind": "create|read|search_filter|update|delete|state_transition|calculation|validation|negative|persistence|cross_entity|picker_prefill|conversion|reversal|unsaved_guard|report|auth_session|cleanup",
  "status": "verified|partial|blocked|missing",
  "claim": "exact observed outcome with concrete values/labels/statuses",
  "expected": "optional expected business rule",
  "evidence": {
    "url": "page URL where observed",
    "before": "status/balance/list before",
    "after": "status/balance/list after",
    "observed": "exact UI text / row values / toast",
    "values": {"field": "exact value"},
    "toast": "exact toast text",
    "refs": ["element/label ids/text observed"]
  },
  "tags": ["optional", "e.g. multi_line_item, percent_discount, full_settlement, purge"]
}
```

Rules:
- `verified` requires at least one concrete evidence field (URL, observed text, before/after, values, toast, refs). Never write `verified` from memory or static page presence.
- `partial` when you verified part of the flow; include what remains.
- `blocked` when a capability exists but cannot be executed (access/irreversible/external side effect/etc.) — explain why in `claim`. This satisfies the coverage gate honestly instead of inventing evidence.
- `missing` is only for noting an unprobed gap; it does not satisfy coverage.
- Use the exact entity name from the inventory so coverage matches.

## Probe recipes by capability/kind

Choose the minimum safe probe that proves the business rule; keep the budget for breadth across entities.

- **create / persistence / read**: fill 2–3 fields, Save → capture toast, redirect/detail URL, assigned number/status, visible values, reload the detail/list and confirm values persist; open the list and note count/row values/columns/empty state.
- **search_filter**: type an identifier into the list Filter/Search, submit, verify filtered count/rows and the no-results empty state; clear it.
- **update**: edit a saved record field, Save → exact toast and updated display; reload to confirm.
- **calculation**: use concrete numbers. Verify quantity × unit price line total and totals with currency formatting; when the form offers multiple line items, add at least two with different values; when it offers both percent and fixed-amount discounts (or tax), test the variants and at least one combination; save, reload, and confirm totals/balances stay stable. For payment-like flows verify both a partial amount (new partial status + remaining balance) and full settlement (terminal paid/complete status).
- **state_transition**: execute the real state chain on your own record (e.g. draft → sent → approved/converted → partial → paid, depending on labels you saw). Record before/after status, exact toast, balance/amount changes, and whether each action remains available. Also test reversible lifecycle actions both ways (Archive → Archived view → Restore → Active).
- **picker_prefill**: create and save the prerequisite record first (e.g. product). On the dependent form, open the line-item/relation picker and **click the existing record option** (do not just type a new name). Record which fields auto-fill (name/description/price/quantity) and how changing quantity updates line/total amounts.
- **conversion**: execute Convert/Clone/Duplicate/Merge on your own record (open the action, follow prefilled form, save). Record the generated target entity's status/fields/amounts, source status change (e.g. Converted), cross-list appearance, and the cleanup chain for both records.
- **reversal**: delete/void/refund a child record that changed a parent balance/status (e.g. payment, credit, adjustment), then verify the parent's balance/status and related lists are restored. Record before/after numbers.
- **cross_entity**: verify parent detail tabs/related lists, client/customer balances, counters, and sibling lists agree with the action result; reload before concluding.
- **validation / negative**: test required/empty/invalid/duplicate inputs and capture the exact validation or blocked-save message; verify no invalid record was created.
- **unsaved_guard**: type a value into a create/edit form without saving, attempt to navigate away once, record whether an unsaved-changes/leave warning appears; confirm accepting/dismissing safely so no junk record is left.
- **report**: create/know one own record with exact amounts, then open the Reports/Dashboard/Statement page and verify a visible row/aggregate matches exactly; clean up the record and verify the report returns to baseline if applicable.
- **auth_session**: record entry redirect/auto-login, login/logout behavior, protected-page behavior; never write credentials.
- **cleanup**: see the Cleanup Gate below.

## Cleanup gate (mandatory before writing cases)

1. Delete your own records in reverse dependency order (soft-deleted children first, then parents) using the row/detail Actions — never touch pre-existing records.
2. If Delete only soft-deletes (record disappears from the Active list but remains in a Deleted/Archived lifecycle view), open the list's lifecycle filter — custom dropdowns appear as `clickable` refs in snapshots — switch to Deleted/Archived, find your record, and execute Purge (or the permanent-delete action) after confirming the dialog. If an entity has a direct Purge action on the Active list, use it on your own record.
3. For every marker/record you created, check at least the relevant Active list and the Deleted/Archived view after cleanup. Record `record_cleanup`:
   ```json
   {
     "action": "verify",
     "views": ["Clients Active", "Clients Deleted", "Products Active", "Invoices Deleted", "Payments Archived"],
     "checks": [
       {"marker": "rt-20261224-alpha", "view": "Clients Active", "present": false, "evidence": "Total results: 0 for filter RT-20261224"},
       {"marker": "rt-20261224-alpha", "view": "Clients Deleted", "present": false, "evidence": "no matching row after Purge"}
     ],
     "notes": "optional"
   }
   ```
4. `record_cleanup(action:"verify")` fails if any check has `present:true` or any known marker (registered records + browser-observed typed markers) lacks a `present:false` check. There must be no check claiming presence.
5. If cleanup is genuinely impossible (no Delete/Purge UI, permission blocked), call `record_cleanup(action:"blocked", notes:"<record names/URLs, what was tried>")` and report the leftover honestly. Never pretend cleanup succeeded.
6. After verification, if you create any new data (e.g. a targeted follow-up probe), clean it and re-run `record_cleanup(action:"verify")` before calling `create_test_cases` — the worker gate blocks case submission while cleanup is pending or stale.

## Wrap-up checklist

- [ ] `get_test_design_status` gaps empty (or every remaining item `blocked` with reason)
- [ ] Every core entity has create/read/update/lifecycle/calculation/state-transition/cross-entity evidence where the UI exposes it; secondary entities have a list observation or concrete `skipReason`
- [ ] Notes updated with flows, exact observations, open questions, uncovered items, cleanup outcome
- [ ] Cleanup verified (or honestly blocked) and no new data created afterwards
- [ ] Then read `natural-language-test-cases` and draft the case proposal.
