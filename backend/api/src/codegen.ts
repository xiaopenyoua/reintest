import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "./env.js";

const SKILL_DIR = fileURLToPath(
  new URL("../../agent/skills/playwright-python-test-scripts", import.meta.url),
);
let skillCache: string | null = null;

function playwrightSkill(): string {
  if (skillCache !== null) return skillCache;
  try {
    const parts = [readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8").trim()];
    try {
      for (const name of readdirSync(join(SKILL_DIR, "references"))
        .filter((item) => item.endsWith(".md"))
        .sort()) {
        parts.push(
          `\n\n## Reference: ${name}\n\n${readFileSync(
            join(SKILL_DIR, "references", name),
            "utf8",
          ).trim()}`,
        );
      }
    } catch {
      // references are optional
    }
    skillCache = parts.join("\n");
    return skillCache;
  } catch {
    skillCache = "";
    return "";
  }
}

export interface CodegenStep {
  type: string;
  description: string;
}

export interface CodegenEvidenceStep {
  stepIndex?: number;
  plannedType?: string | null;
  status?: string;
  actualAction?: string | null;
  pageUrl?: string | null;
  pageTitle?: string | null;
  error?: string | null;
  durationMs?: number | null;
  screenshotPath?: string | null;
  htmlPath?: string | null;
}

export interface CodegenTouch {
  seq?: number;
  pageUrl?: string | null;
  pageTitle?: string | null;
  action?: string | null;
  elementMeta?: {
    index?: number;
    role?: string;
    name?: string;
    label?: string;
    placeholder?: string;
    type?: string;
    inputName?: string;
    testId?: string;
    elementId?: string;
    tag?: string;
    href?: string;
    box?: { x: number; y: number; width: number; height: number };
  } | null;
}

export interface CodegenInput {
  caseKey: string;
  title: string;
  goal: string;
  priority: string;
  baseUrl: string;
  environmentName: string;
  steps: CodegenStep[];
  runSteps: CodegenEvidenceStep[];
  touches: CodegenTouch[];
}

function slug(value: string): string {
  return (
    value
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase() || "test_case"
  );
}

function stripFence(text: string): string {
  return text
    .replace(/^```(?:python)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function validPython(code: string): { ok: boolean; error?: string } {
  const result = spawnSync("python3", ["-c", "import ast,sys; ast.parse(sys.stdin.read())"], {
    input: code,
    encoding: "utf8",
    timeout: 10_000,
  });
  if (result.status === 0) return { ok: true };
  return { ok: false, error: (result.stderr || "python syntax error").slice(0, 500) };
}

function validateGeneratedCode(
  code: string,
  steps: CodegenStep[],
): { ok: boolean; error?: string } {
  const forbidden: Array<[RegExp, string]> = [
    [/\bwait_for_timeout\s*\(/, "wait_for_timeout is forbidden"],
    [/\bnetworkidle\b/, "networkidle is forbidden"],
    [/\btime\.sleep\s*\(/, "time.sleep is forbidden"],
    [/\basyncio\.sleep\s*\(/, "asyncio.sleep is forbidden"],
    [/\bfrom\s+playwright\.sync_api\b/, "sync_api is forbidden"],
    [/\bimport\s+pytest\b/, "pytest is forbidden"],
    [/\bimport\s+time\b/, "import time is forbidden; use one timestamp mechanism"],
    [/\.or_\s*\(/, ".or_() fallback locators are forbidden"],
    [/\bif\s+TEST_USERNAME\s+and\s+TEST_PASSWORD\b/, "do not silently skip required login"],
    [/^\s*(?:TODO|FIXME)\b/m, "TODO placeholder remains"],
  ];
  for (const [pattern, error] of forbidden) {
    if (pattern.test(code)) return { ok: false, error };
  }
  if (!/^\s*#\s*plan:\s*\S+/m.test(code) || !/^\s*#\s*case:\s*\S+/m.test(code)) {
    return { ok: false, error: "missing # plan: / # case: headers" };
  }
  if (!/\bset_default_timeout\s*\(\s*15_?000\s*\)/.test(code)) {
    return { ok: false, error: "missing 15s default timeout" };
  }
  if (!/\bBASE_URL\s*=\s*os\.getenv\s*\(\s*["']BASE_URL["']/.test(code)) {
    return { ok: false, error: "BASE_URL must come from os.getenv" };
  }
  if (!/\basync\s+def\s+run_test\s*\(/.test(code)) {
    return { ok: false, error: "missing async def run_test()" };
  }
  if (!/\basyncio\.run\s*\(\s*run_test\s*\(\s*\)\s*\)/.test(code)) {
    return { ok: false, error: "missing asyncio.run(run_test())" };
  }
  if (!/\bfrom\s+playwright\s+import\s+async_api\b/.test(code)) {
    return { ok: false, error: "missing async_api import" };
  }
  if (!/\bawait\s+expect\s*\(/.test(code)) {
    return { ok: false, error: "no awaited Playwright expect() assertion" };
  }
  if (!/\bfinally\s*:/.test(code) || !/\bcontext\.close\s*\(/.test(code)) {
    return { ok: false, error: "missing finally context.close() cleanup" };
  }
  const anchors = new Map<number, string>();
  const anchorMatches: Array<{ index: number; start: number }> = [];
  const anchorPattern = /^\s*#\s*@@ts-step\s+(\{.*\})\s*$/gm;
  for (const match of code.matchAll(anchorPattern)) {
    let parsed: { i?: unknown; type?: unknown };
    try {
      parsed = JSON.parse(match[1]!) as { i?: unknown; type?: unknown };
    } catch {
      return { ok: false, error: "invalid @@ts-step JSON anchor" };
    }
    const index = Number(parsed.i);
    if (!Number.isInteger(index) || index < 0) {
      return { ok: false, error: "invalid @@ts-step index" };
    }
    if (anchors.has(index)) {
      return { ok: false, error: `duplicate @@ts-step index ${index}` };
    }
    anchors.set(index, String(parsed.type ?? ""));
    anchorMatches.push({ index, start: match.index ?? 0 });
  }
  const firstAnchor = anchorMatches[0]?.start;
  const firstGoto = code.indexOf("page.goto");
  if (firstGoto >= 0 && firstAnchor !== undefined && firstGoto < firstAnchor) {
    return {
      ok: false,
      error: "initial page.goto must be inside the first action anchor",
    };
  }
  if (anchors.size !== steps.length) {
    return {
      ok: false,
      error: `expected ${steps.length} @@ts-step anchors, got ${anchors.size}`,
    };
  }
  for (let index = 0; index < steps.length; index += 1) {
    if (!anchors.has(index)) {
      return { ok: false, error: `missing @@ts-step index ${index}` };
    }
    const expectedType = steps[index]!.type === "assertion" ? "assertion" : "action";
    if (anchors.get(index) && anchors.get(index) !== expectedType) {
      return {
        ok: false,
        error: `@@ts-step ${index} type ${anchors.get(index)} != ${expectedType}`,
      };
    }
    if (expectedType === "assertion") {
      const position = anchorMatches.findIndex((entry) => entry.index === index);
      const start = anchorMatches[position]?.start ?? 0;
      const end = anchorMatches[position + 1]?.start ?? code.length;
      if (!/\bawait\s+expect\s*\(/.test(code.slice(start, end))) {
        return {
          ok: false,
          error: `assertion step ${index} has no awaited expect()`,
        };
      }
    }
  }
  return { ok: true };
}

function buildPrompt(input: CodegenInput, previousError?: string): string {
  const evidence = {
    caseKey: input.caseKey,
    title: input.title,
    goal: input.goal,
    planSteps: input.steps,
    environment: { name: input.environmentName, baseUrl: input.baseUrl },
    observedRun: {
      steps: input.runSteps.slice(0, 40),
      touches: input.touches.slice(-80),
    },
  };
  return [
    "You are the 🎭 generator agent from the Playwright Test Agents pipeline: you transform an approved Markdown/IR test plan into executable standalone Playwright Python scripts and verify selectors/assertions against observed page evidence.",
    "Convert one natural-language test plan into a complete, executable standalone Playwright Python script.",
    "",
    "Requirements:",
    "- Output ONLY Python source code. No markdown fences, no explanation.",
    "- Start with header comments `# plan: <caseKey>` and `# case: <title>` (the generator's `// spec:` equivalent), then imports.",
    "- Generate one standalone async Playwright script for this scenario, not a pytest test.",
    "- Use playwright.async_api: `async def run_test() -> None:` plus `asyncio.run(run_test())` at the end.",
    "- Import `asyncio`, `os`, `re`, `from playwright import async_api`, `from playwright.async_api import expect`; add `from datetime import datetime` only if dynamic test data is needed.",
    "- Include an explicit lifecycle shell: `pw = browser = context = None`, `async_api.async_playwright().start()`, `pw.chromium.launch(headless=True, args=[...])`, `browser.new_context(viewport={'width':1920,'height':1080}, ...)`, `context.set_default_timeout(15000)`, `page = await context.new_page()`, and close context/browser/pw in `finally`.",
    "- Put the initial `page.goto(BASE_URL, ...)` inside the first action step's anchor segment; do not add an unanchored navigation before step 0.",
    "- Use one timestamp mechanism only: a literal from the plan, or `TEST_TIMESTAMP = os.getenv(\"TEST_TIMESTAMP\") or datetime.now().strftime(\"%Y%m%d%H%M%S\")`. Do not mix `time.time()` and `datetime.now()` or invent multiple variables.",
    "- If login is required, fail loudly when TEST_USERNAME/TEST_PASSWORD are missing; never wrap login in `if TEST_USERNAME and TEST_PASSWORD:` and continue unauthenticated.",
    "- Use exactly one locator per action. `.or_()` and synonym alternation such as `Actions|More|Options` are forbidden as a fallback; alternation is only for genuine language variants/dynamic text. Use `.first`/`.nth` only when evidence proves the order.",
    "- Scope status/amount assertions to the affected row, detail panel, or dialog; do not assert a page-global status word or amount that can match a filter/menu/another row.",
    "- Action steps: assign `elem = <semantic locator>`, `await elem.wait_for(state=\"visible\", timeout=10000)`, then click/fill/press with `timeout=10000`. Use exactly one locator per action; no try/except fallback chains.",
    "- Assertion steps: inline retrying `await expect(...)` with `timeout=15000`; do not move all assertions to the end.",
    "- Keep `# -> <step description>` and `# @@ts-step {...}` comments for every plan step; indices are zero-based and must match the plan exactly.",
    "- Do not add `asyncio.sleep(...)`, `page.wait_for_timeout(...)`, `networkidle`, `time.sleep(...)`, pytest, or sync_api.",
    "- Use `BASE_URL = os.getenv(\"BASE_URL\", <baseUrl>)` and for login use `TEST_USERNAME` / `TEST_PASSWORD` from env if the steps require credentials.",
    "- Every plan step must become executable code. Do not leave TODO placeholders.",
    "- Put a comment with the step text before each step execution; do not duplicate the comment when one step needs several actions.",
    "- Prefer semantic locators grounded in observed evidence: get_by_role, get_by_label, get_by_placeholder, get_by_text, get_by_test_id. Only use locator(\"xpath=...\") when evidence provides one.",
    "- Observed labels are exact: if the evidence shows 'Email', use 'Email', never expand it to 'Email Address'. When the plan uses Chinese but evidence shows English, use the observed English text. If no observation exists for a label, use a short root-word regex such as re.compile(r\"Email\", re.I) instead of inventing a longer label.",
    "- observedRun.steps[].stepIndex maps to the plan step. Use actualAction/pageUrl/pageTitle/error there, and the nearest `touches` entries (by seq/action) for element evidence. elementMeta.role/name/testId/label/placeholder are authoritative; prefer role+name, then label/testId, then text.",
    "- Never use autogenerated framework ids (`:r1:`, `react-select-N`, `headlessui-*`), structural CSS chains, or positional `.nth(N)` as the primary locator; prefer names, labels, row-scoped locators, and test ids.",
    "- Assertions must use `await expect(...)` with meaningful, retrying checks: URL, title, visible text, visibility, count, value. Use `timeout=15000` where useful.",
    "- Preserve the plan's step order and add a short comment mapping each step index.",
    "- If evidence is ambiguous, choose the most robust semantic locator and assert visible behavior; never invent hidden APIs.",
    "- At the start, navigate to the environment base URL or the URL stated by the plan.",
    "- Keep the script self-contained; no custom imports beyond the standard library and playwright.",
    "- Emit a `# @@ts-step {json}` anchor before each plan step with {i,type,action,selector,desc,input}. The input value for credentials must be `TEST_USERNAME`/`TEST_PASSWORD`, never the real value.",
    "- Use the page's actual language for visible text; if both languages are possible use a regex (例如 /Log ?In|登录/i). Do not translate selectors into Chinese just because the plan is Chinese.",
    "- Set a 15s default timeout and a 1920x1080 viewport assumption; never use wait_for_timeout/networkidle.",
    "",
    playwrightSkill(),
    "Test case evidence (observed run data is authoritative for selectors/labels):",
    JSON.stringify(evidence, null, 2),
    previousError ? `\nThe previous attempt failed Python syntax validation: ${previousError}\nReturn corrected Python only.` : "",
  ].join("\n");
}

async function chat(prompt: string): Promise<string> {
  if (!env.llmBaseUrl || !env.llmApiKey) {
    throw new Error("LLM is not configured");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 300_000);
  try {
    const response = await fetch(`${env.llmBaseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.llmApiKey}`,
      },
      body: JSON.stringify({
        model: env.llmModel,
        temperature: 0.1,
        max_tokens: 8192,
        reasoning_effort: "none",
        messages: [
          {
            role: "system",
            content:
              "You are the Playwright Test Agents 🎭 generator. You write production-grade Playwright Python tests. Always return a complete executable script only.",
          },
          { role: "user", content: prompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`LLM request failed: ${response.status}`);
    }
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = body.choices?.[0]?.message?.content ?? "";
    if (!content.trim()) throw new Error("LLM returned empty code");
    return content;
  } finally {
    clearTimeout(timer);
  }
}

export async function generatePlaywrightCode(input: CodegenInput): Promise<string> {
  let previousError: string | undefined;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await chat(buildPrompt(input, previousError));
    const code = stripFence(raw);
    const syntax = validPython(code);
    if (!syntax.ok) {
      previousError = syntax.error;
      continue;
    }
    const structure = validateGeneratedCode(code, input.steps);
    if (structure.ok) return code;
    previousError = structure.error;
  }
  throw new Error(
    `generated code did not pass validation: ${previousError ?? "unknown error"}`,
  );
}

export function testFunctionSlug(caseKey: string, title: string): string {
  return slug(caseKey || title);
}
