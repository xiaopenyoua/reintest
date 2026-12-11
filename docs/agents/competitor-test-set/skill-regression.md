# Skill regression: competitor cases → generated scripts

Target: `backend/agent/skills/playwright-python-test-scripts`

Method:
- 12 competitor natural-language cases from `cases.json`;
- each case sent to `generatePlaywrightCode` in a fresh call (no chat/session context, no competitor script in the prompt);
- base URL `https://react.invoicing.co/demo`;
- no Reintest run evidence, so this tests structure/honesty, not selector accuracy.

| Case | Lines | Chars | Anchors | awaited expect | asyncio.sleep | xpath locator | async runner |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| CLIENTS-001 | 183 | 9605 | 13 | 9 | 0 | 0 | yes |
| CLIENTS-002 | 192 | 10776 | 13 | 20 | 0 | 0 | yes |
| CLIENTS-003 | 189 | 10318 | 12 | 8 | 0 | 0 | yes |
| EXPENSES-001 | 242 | 12486 | 12 | 11 | 0 | 0 | yes |
| INVOICES-001 | 208 | 10838 | 12 | 12 | 0 | 0 | yes |
| INVOICES-002 | 253 | 15199 | 13 | 12 | 0 | 0 | yes |
| INVOICES-003 | 269 | 15762 | 16 | 24 | 0 | 0 | yes |
| PAYMENTS-001 | 237 | 13596 | 14 | 15 | 0 | 0 | yes |
| PAYMENTS-002 | 274 | 14503 | 14 | 13 | 0 | 0 | yes |
| PRODUCTS-001 | 278 | 15528 | 13 | 12 | 0 | 0 | yes |
| QUOTES-001 | 151 | 7413 | 7 | 3 | 0 | 0 | yes |
| QUOTES-002 | 235 | 12331 | 13 | 12 | 0 | 0 | yes |

Competitor reference: 157–244 lines, 9.3k–17.7k chars, 1–2 final `expect` checks, one async runner. Generated scripts use more assertions because the skill maps every plan assertion instead of only final state.

Limitations:
- Without a prior exploration run, selectors are inferred from the natural-language case and may not match the live DOM.
- This regression verifies structure, anchors, async lifecycle, awaited assertions, and absence of fixed sleeps/XPath-primary locators; it does not prove runtime pass rate.
- Selector accuracy must be tested after the platform collects per-step element evidence (see `docs/agents/capability-boundaries.md`).