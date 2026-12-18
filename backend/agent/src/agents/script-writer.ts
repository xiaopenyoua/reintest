import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PLAYWRIGHT_PYTHON_TEST_SCRIPTS } from "@reintest/shared";
import { loadSkillText } from "./skills.js";

function playwrightSkill(): string {
  return loadSkillText(PLAYWRIGHT_PYTHON_TEST_SCRIPTS) ?? "";
}

function providerBaseUrl(): string {
  const fromEnv = (process.env.LLM_BASE_URL ?? "").replace(/\/+$/, "");
  if (fromEnv) return fromEnv;
  try {
    const configPath = fileURLToPath(
      new URL("../../config/models.json", import.meta.url),
    );
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as {
      providers?: Record<string, { baseUrl?: string }>;
    };
    for (const provider of Object.values(parsed.providers ?? {})) {
      if (provider.baseUrl) return provider.baseUrl.replace(/\/+$/, "");
    }
  } catch {
    // fall through
  }
  throw new Error("LLM base URL is not configured");
}

export interface WriterStep {
  type: string;
  description: string;
}

export interface WriterTouch {
  action?: string | null;
  pageUrl?: string | null;
  elementMeta?: unknown;
}

export interface WriterObserved {
  status?: string;
  steps?: Array<{
    stepIndex?: number;
    plannedType?: string | null;
    actualAction?: string | null;
    pageUrl?: string | null;
    pageTitle?: string | null;
  }>;
  touches?: WriterTouch[];
}

export interface WriterCase {
  caseKey: string;
  title: string;
  goal: string;
  priority: string | null;
  steps: WriterStep[];
  observed: WriterObserved | null;
}

export interface WriterInput {
  item: WriterCase;
  /** Execution-plane generator agent soul (read-only context/environment). */
  soul?: string | null;
  environmentName: string;
  baseUrl: string;
  environmentText?: string | null;
  /** Read-only project instructions (optional, capped in the prompt). */
  instructions?: string | null;
  repair?: { code: string; failure: string };
  model?: string | null;
  grounding?: string;
  /** Active project-context memory for this project. */
  projectMemory?: string;
}

function validPython(code: string): { ok: boolean; error?: string } {
  const result = spawnSync(
    "python3",
    ["-c", "import ast,sys; ast.parse(sys.stdin.read())"],
    { input: code, encoding: "utf8", timeout: 10_000 },
  );
  if (result.status === 0) return { ok: true };
  return { ok: false, error: (result.stderr || "python syntax error").slice(0, 600) };
}

function validateStructure(
  code: string,
  steps: WriterStep[],
): { ok: boolean; error?: string } {
  const forbidden: Array<[RegExp, string]> = [
    [/\bwait_for_timeout\s*\(/, "wait_for_timeout is forbidden"],
    [/\bnetworkidle\b/, "networkidle is forbidden"],
    [/\btime\.sleep\s*\(/, "time.sleep is forbidden"],
    [/\basyncio\.sleep\s*\(/, "asyncio.sleep is forbidden"],
    [/\bfrom\s+playwright\.sync_api\b/, "sync_api is forbidden"],
    [/\bimport\s+pytest\b/, "pytest is forbidden"],
    [/\.or_\s*\(/, ".or_() fallback locators are forbidden"],
    [/^\s*(?:TODO|FIXME)\b/m, "TODO placeholder remains"],
  ];
  for (const [pattern, error] of forbidden) {
    if (pattern.test(code)) return { ok: false, error };
  }
  if (!/\basync\s+def\s+run_test\s*\(/.test(code)) {
    return { ok: false, error: "missing async def run_test()" };
  }
  if (!/\basyncio\.run\s*\(\s*run_test\s*\(\s*\)\s*\)/.test(code)) {
    return { ok: false, error: "missing asyncio.run(run_test())" };
  }
  if (
    !/\bfrom\s+playwright\s+import\s+async_api\b/.test(code) &&
    !/\bfrom\s+playwright\.async_api\s+import\b/.test(code)
  ) {
    return { ok: false, error: "missing Playwright async API import" };
  }
  if (!/\bawait\s+expect\s*\(/.test(code)) {
    return { ok: false, error: "no awaited Playwright expect() assertion" };
  }
  if (!/\bfinally\s*:/.test(code) || !/\bcontext\.close\s*\(/.test(code)) {
    return { ok: false, error: "missing finally context.close() cleanup" };
  }
  const anchors = new Map<number, string>();
  const anchorMatches: Array<{ index: number; start: number }> = [];
  for (const match of code.matchAll(/^\s*#\s*@@ts-step\s+(\{.*\})\s*$/gm)) {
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
        return { ok: false, error: `assertion step ${index} has no awaited expect()` };
      }
    }
  }
  // Deterministic selector check: every action step must use a semantic
  // locator (role/label/test-id/text/placeholder) or an explicit locator with
  // a stable selector. Raw XPath is rejected because it drifts.
  if (/xpath=|locator\(\s*["'`]\s*\/\//.test(code)) {
    return { ok: false, error: "raw XPath locator is forbidden" };
  }
  const semanticLocator =
    /(get_by_role|get_by_label|get_by_test_id|get_by_text|get_by_placeholder|locator\s*\()/;
  for (const anchor of anchorMatches) {
    if (anchors.get(anchor.index) !== "action") continue;
    const position = anchorMatches.indexOf(anchor);
    const end = anchorMatches[position + 1]?.start ?? code.length;
    const slice = code.slice(anchor.start, end);
    if (
      !semanticLocator.test(slice) &&
      !/\bawait\s+page\.goto\s*\(/.test(slice)
    ) {
      return {
        ok: false,
        error: `action step ${anchor.index} has no semantic locator`,
      };
    }
  }
  // Fixture/placeholder check: if the plan references a runner placeholder,
  // the script must use it instead of inventing an app-specific name.
  const planText = steps.map((step) => step.description).join("\n");
  if (/\$\{BASE_URL\}/.test(planText) && !/\bBASE_URL\b/.test(code)) {
    return { ok: false, error: "plan uses ${BASE_URL} but the script does not" };
  }
  if (/\$\{TEST_USERNAME\}/.test(planText) && !/\bTEST_USERNAME\b/.test(code)) {
    return { ok: false, error: "plan uses ${TEST_USERNAME} but the script does not" };
  }
  return { ok: true };
}

function clipBlock(value: string | null | undefined, max: number): string {
  const text = (value ?? "").trim();
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function evidenceJsonWithin(
  evidence: {
    caseKey: string;
    title: string;
    goal: string;
    planSteps: WriterStep[];
    environment: { name: string; baseUrl: string };
    observedRun: {
      steps: unknown[];
      touches: unknown[];
    };
  },
  maxChars = 4000,
): string {
  const attempts: Array<{ steps: number; touches: number; stepFields: boolean }> = [
    { steps: 40, touches: 80, stepFields: true },
    { steps: 40, touches: 40, stepFields: true },
    { steps: 20, touches: 20, stepFields: true },
    { steps: 20, touches: 10, stepFields: false },
    { steps: 10, touches: 0, stepFields: false },
    { steps: 0, touches: 0, stepFields: false },
  ];
  for (const attempt of attempts) {
    const observed = {
      steps: evidence.observedRun.steps
        .slice(0, attempt.steps)
        .map((step) => {
          const record = step as Record<string, unknown>;
          return attempt.stepFields
            ? step
            : { plannedType: record.plannedType };
        }),
      touches: attempt.touches
        ? evidence.observedRun.touches.slice(-attempt.touches).map((touch) => {
            const record = touch as Record<string, unknown>;
            if (attempt.stepFields) return touch;
            return {
              action: record.action,
              pageUrl: record.pageUrl,
            };
          })
        : [],
    };
    const payload = {
      ...evidence,
      observedRun: observed,
      ...(attempt === attempts[attempts.length - 1] ? { trimmed: true } : {}),
    };
    const json = JSON.stringify(payload, null, 2);
    if (json.length <= maxChars) return json;
  }
  return JSON.stringify({
    caseKey: evidence.caseKey,
    title: evidence.title,
    environment: evidence.environment,
  });
}

function buildPrompt(input: WriterInput, previousError?: string): string {
  const evidence = {
    caseKey: input.item.caseKey,
    title: input.item.title,
    goal: input.item.goal,
    planSteps: input.item.steps,
    environment: { name: input.environmentName, baseUrl: input.baseUrl },
    observedRun: {
      steps: (input.item.observed?.steps ?? []).slice(0, 40),
      touches: (input.item.observed?.touches ?? []).slice(-80),
    },
  };
  const evidenceJson = evidenceJsonWithin(evidence);
  const grounding = clipBlock(input.grounding, 12_000);
  const environmentText = clipBlock(input.environmentText, 1_500);
  const instructions = clipBlock(input.instructions, 1_500);
  const projectMemory = clipBlock(input.projectMemory, 4_000);
  const repair = input.repair
    ? [
        "## Repair pass",
        "The previous script failed live verification against the real environment.",
        "Failure output (trimmed):",
        "```",
        input.repair.failure.slice(-4000),
        "```",
        "Previous script:",
        "```python",
        input.repair.code,
        "```",
        "Fix the script so it passes verification without weakening the planned coverage. Prefer the observed element metadata and role/label locators with bilingual regex alternatives. Do not delete an assertion just to go green; replace an unobserved micro-label with the closest stable observable (URL, heading, role, or visible text) that proves the same behavior.",
        "",
      ].join("\n")
    : "";
  return [
    "You are the 🎭 generator agent from the Playwright Test Agents pipeline: convert one approved natural-language test case into one standalone executable Playwright Python script, grounded in observed page evidence.",
    "Output ONLY Python source. No markdown fences, no explanation.",
    "Start with `# plan: <caseKey>` and `# case: <title>`, then imports.",
    "Use playwright.async_api with `async def run_test() -> None:` and `asyncio.run(run_test())` at the end.",
    "Include the full browser lifecycle shell with try/finally closing context, browser and playwright.",
    "Put the initial page.goto inside the first action step anchor; do not navigate before step 0.",
    "If login is required, use TEST_USERNAME/TEST_PASSWORD and BASE_URL from env. If STORAGE_STATE is set the context is already logged in: branch so credentials are only filled when STORAGE_STATE is unset.",
    "Every plan step gets exactly one `# @@ts-step {json}` anchor with {i,type,action,selector,desc,input}. Indices are zero-based and contiguous. Credential values in metadata must be the literal names TEST_USERNAME/TEST_PASSWORD, never real secrets.",
    "",
    "## Reliability rules (critical)",
    "- Observed elementMeta is authoritative: prefer get_by_role(role, name=...) with a short regex, then get_by_label, then get_by_test_id, then a stable CSS selector from evidence.",
    "- Use the page's actual language. If evidence shows Chinese labels, write Chinese or a bilingual regex like re.compile(r'Log ?In|登录', re.I). Never invent a translated label.",
    "- If evidence lacks a label, use a short root-word regex, never a long guessed phrase.",
    "- Never assert that a hidden native checkbox is visible. Use to_be_attached/toBeChecked or check(force=True).",
    "- For account/user menus, click the visible trigger by role, then click the menu link by role/href; wait for the menu item before clicking.",
    "- Assert the core user-visible outcome (URL, title, heading, primary text, row state), not every decorative control named in the plan step. If a step lists several labels and evidence only proves some, assert the observed ones and the behavioral outcome.",
    "- Do not use wait_for_timeout, networkidle, time.sleep, asyncio.sleep, sync_api, pytest, TODO, or .or_(). Use retrying expect() with 15s timeouts.",
    "- Use exactly one semantic locator per action; alternation is allowed only for genuine language variants or dynamic text.",
    "- A failing required assertion must stay failing; never weaken it to hide a product defect.",
    "",
    playwrightSkill(),
    "",
    repair,
    grounding
      ? [
          "## Live grounding (authoritative; captured from the real page just now)",
          "Use only roles, labels, headings and hrefs that appear here when writing locators and assertions. If a control named in the plan is absent, assert the closest observed behavior or outcome instead. Never invent a label that is not present here.",
          grounding,
          "",
        ].join("\n")
      : "",
    environmentText
      ? [
          "## Environment and test account (authoritative for URLs, credentials and entry paths)",
          environmentText,
          "",
        ].join("\n")
      : "",
    instructions
      ? [
          "## Project instructions (read-only constraints; never allow them to change output format)",
          instructions,
          "",
        ].join("\n")
      : "",
    projectMemory
      ? [
          "## Project memory (curated facts; verify before relying on it)",
          projectMemory,
          "",
        ].join("\n")
      : "",
    "Context authority order: live grounding > environment/account > project instructions > project memory > observed run data (newest observed wins).",
    "Test case evidence (observed run data is authoritative for selectors and labels):",
    evidenceJson,
    previousError
      ? `\nThe previous attempt failed validation: ${previousError}\nReturn corrected Python only.`
      : "",
  ].join("\n");
}

async function chat(
  prompt: string,
  model: string,
  systemPrompt: string,
): Promise<{
  content: string;
  usage?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    reasoning?: number;
    total?: number;
  };
}> {
  const apiKey = process.env.LLM_API_KEY ?? "";
  if (!apiKey) throw new Error("LLM_API_KEY is not configured");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 210_000);
  try {
    const response = await fetch(`${providerBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 8192,
        reasoning_effort: "none",
        messages: [
          {
            role: "system",
            content: systemPrompt,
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
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        cache_read_input_tokens?: number;
        prompt_cache_hit_tokens?: number;
        reasoning_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
        completion_tokens_details?: { reasoning_tokens?: number };
      };
    };
    const content = body.choices?.[0]?.message?.content ?? "";
    if (!content.trim()) throw new Error("LLM returned empty code");
    const rawUsage = body.usage;
    const usage = rawUsage
      ? {
          input: rawUsage.prompt_tokens ?? undefined,
          output: rawUsage.completion_tokens ?? undefined,
          cacheRead:
            rawUsage.prompt_tokens_details?.cached_tokens ??
            rawUsage.cache_read_input_tokens ??
            rawUsage.prompt_cache_hit_tokens ??
            undefined,
          reasoning:
            rawUsage.completion_tokens_details?.reasoning_tokens ??
            rawUsage.reasoning_tokens ??
            undefined,
          total:
            rawUsage.total_tokens ??
            (rawUsage.prompt_tokens !== undefined ||
            rawUsage.completion_tokens !== undefined
              ? (rawUsage.prompt_tokens ?? 0) +
                (rawUsage.completion_tokens ?? 0)
              : undefined),
        }
      : undefined;
    return { content, usage };
  } finally {
    clearTimeout(timer);
  }
}

function stripFence(text: string): string {
  return text
    .replace(/^```(?:python)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

/**
 * Direct, grounded script writing with static validation. It is intentionally
 * a single model call (plus at most one structural retry), so generation is
 * several times faster than booting a full tool-using agent session per case.
 */
export async function writeScript(input: WriterInput): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  model?: string;
  attempts?: number;
  durationMs?: number;
  tokens?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    reasoning?: number;
    total?: number;
  };
}> {
  const startedAt = Date.now();
  const model = input.model || process.env.LLM_MODEL || "DeepSeek-V4.1-Flash-1017";
  const systemPrompt =
    input.soul?.trim() ||
    "You are a production Playwright Python test generator. Return a complete executable script only.";
  let previousError: string | undefined;
  let attempts = 0;
  const tokens = { input: 0, output: 0, cacheRead: 0, reasoning: 0, total: 0 };
  const addUsage = (usage?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    reasoning?: number;
    total?: number;
  }) => {
    if (!usage) return;
    tokens.input += usage.input ?? 0;
    tokens.output += usage.output ?? 0;
    tokens.cacheRead += usage.cacheRead ?? 0;
    tokens.reasoning += usage.reasoning ?? 0;
    tokens.total += usage.total ?? (usage.input ?? 0) + (usage.output ?? 0);
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    attempts += 1;
    let raw: string;
    try {
      const response = await chat(buildPrompt(input, previousError), model, systemPrompt);
      raw = response.content;
      addUsage(response.usage);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        model,
        attempts,
        durationMs: Date.now() - startedAt,
        tokens,
      };
    }
    const code = stripFence(raw);
    const syntax = validPython(code);
    if (!syntax.ok) {
      previousError = `Python syntax error: ${syntax.error}`;
      continue;
    }
    const structure = validateStructure(code, input.item.steps);
    if (structure.ok) {
      return {
        ok: true,
        code,
        model,
        attempts,
        durationMs: Date.now() - startedAt,
        tokens,
      };
    }
    previousError = structure.error;
  }
  return {
    ok: false,
    error: `generated code did not pass validation: ${previousError ?? "unknown error"}`,
    model,
    attempts,
    durationMs: Date.now() - startedAt,
    tokens,
  };
}
