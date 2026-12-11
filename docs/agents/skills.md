# Agent Skills

Two standalone authoring standards live under `backend/agent/skills/`:

```text
backend/agent/skills/
├── natural-language-test-cases/       # how to write/revise test cases
│   ├── SKILL.md
│   └── references/examples.md
└── playwright-python-test-scripts/    # how to write/repair Playwright scripts
    ├── SKILL.md
    └── references/
        ├── competitor-patterns.md
        └── checklist.md
```

The skill content is independent of any agent role: each skill describes a task standard only. The runtime mapping decides which agent receives which skill:

| Agent | Skills |
| --- | --- |
| planner | natural-language-test-cases |
| generator | playwright-python-test-scripts |
| healer | natural-language-test-cases + playwright-python-test-scripts |
| orchestrator / discovery | none |

The mapping and display metadata live in `packages/shared/src/agent-skills.ts`; the Agent settings page reads it to show tool and Skill usage.

## Natural-language test cases

`natural-language-test-cases` defines:

- use-case grouping by user flow;
- case fields: title, key, priority, description (goal / precondition / test data / out of scope), steps;
- action steps that name one observable intent and the exact UI target;
- assertion steps that name concrete visible evidence;
- Chinese narrative + observed page language for literals;
- `${BASE_URL}` / `${TEST_USERNAME}` / `${TEST_PASSWORD}` / `${TIMESTAMP}` placeholders;
- independent cases, explicit auth starting state, happy/boundary/error/permission coverage;
- revision rules that preserve case keys and never weaken assertions;
- a final completeness checklist.

The case-authoring skill does not name or invoke platform tools; it only defines how cases are written. Tool selection and persistence remain the runtime's responsibility.

## Playwright Python test scripts

`playwright-python-test-scripts` defines:

- one standalone async Playwright script per plan case (`async def run_test()` + `asyncio.run`);
- step anchors `# @@ts-step {...}` mapping script code back to plan steps;
- semantic locators (`get_by_role`, `get_by_label`, `get_by_placeholder`, `get_by_text`, `get_by_test_id`);
- actual page language in selectors, bilingual regex when needed;
- retrying `expect(...)` assertions, no sleeps/networkidle;
- credentials and URLs from `BASE_URL` / `TEST_USERNAME` / `TEST_PASSWORD` env vars;
- test independence, login reuse, and repair rules that never weaken assertions.

## How Pi loads skills (and why these are loaded server-side)

Pi follows the Agent Skills specification:

- a skill is a directory containing `SKILL.md` with `name` + `description` frontmatter;
- at startup Pi adds only the skill name/description/path to the system prompt;
- the model reads `SKILL.md` on demand through the `read` or `bash` tool.

Reintest agents run through the embedded Pi SDK with **only platform tools** (`noTools: "builtin"`, `noSkills: true` in `DefaultResourceLoader`). There is no `read`/`bash` tool, and `system-prompt.js` only injects the Pi skill catalog when `read`/`bash` is present. A plain `SKILL.md` would therefore never be discovered or loaded.

To keep the Agent Skills format without granting filesystem tools:

- `backend/agent/src/agents/skills.ts` reads `SKILL.md` plus its `references/*.md` once per skill, caches the text, and `buildSystemPrompt` appends every skill mapped to the agent key.
- `backend/api/src/codegen.ts` reads the Playwright script skill and appends it to the on-demand code-generation prompt, so the Code tab and the agent-produced script share one standard.
- The directories remain portable Agent Skills; if Pi later gains a safe read tool, they can be switched to native lazy loading without rewriting the content.

The Agent settings page shows the tool list and Skill cards (name, key, description, location) for each agent, and the agent list shows a `Skill` badge.
