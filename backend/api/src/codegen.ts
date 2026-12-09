import { spawnSync } from "node:child_process";
import { env } from "./env.js";

export interface CodegenStep {
  type: string;
  description: string;
}

export interface CodegenEvidenceStep {
  status?: string;
  actualAction?: string | null;
  pageUrl?: string | null;
}

export interface CodegenTouch {
  pageUrl?: string | null;
  action?: string | null;
  elementMeta?: {
    label?: string;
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

function buildPrompt(input: CodegenInput, previousError?: string): string {
  const evidence = {
    caseKey: input.caseKey,
    title: input.title,
    goal: input.goal,
    planSteps: input.steps,
    environment: { name: input.environmentName, baseUrl: input.baseUrl },
    observedRun: {
      steps: input.runSteps.slice(-20),
      touches: input.touches.slice(-30),
    },
  };
  return [
    "You are the 🎭 generator agent from the Playwright Test Agents pipeline: you transform an approved Markdown/IR test plan into executable Playwright Test files and verify selectors/assertions against observed page evidence.",
    "Convert one natural-language test plan into a complete, executable Playwright Python test.",
    "",
    "Requirements:",
    "- Output ONLY Python source code. No markdown fences, no explanation.",
    "- Start with header comments `# plan: <caseKey>` and `# case: <title>` (the generator's `// spec:` equivalent), then imports.",
    "- Generate a single test for this one scenario; the test function name must be fs-friendly and derived from the case.",
    "- Use playwright.sync_api (NOT async_api), pytest style: `def test_<slug>(page: Page) -> None:`.",
    "- Import `os`, `re`, `pytest`, `from playwright.sync_api import Page, expect`.",
    "- Use `BASE_URL = os.getenv(\"BASE_URL\", <baseUrl>)` and for login use `TEST_USERNAME` / `TEST_PASSWORD` from env if the steps require credentials.",
    "- Every plan step must become executable code. Do not leave TODO placeholders.",
    "- Put a comment with the step text before each step execution; do not duplicate the comment when one step needs several actions.",
    "- Prefer semantic locators grounded in observed evidence: get_by_role, get_by_label, get_by_placeholder, get_by_text, get_by_test_id. Only use locator(\"xpath=...\") when evidence provides one.",
    "- Assertions must use `expect(...)` with meaningful, retrying checks: URL, title, visible text, visibility, count, value. Use `timeout=15000` where useful.",
    "- Preserve the plan's step order and add a short comment mapping each step index.",
    "- If evidence is ambiguous, choose the most robust semantic locator and assert visible behavior; never invent hidden APIs.",
    "- At the start, navigate to the environment base URL or the URL stated by the plan.",
    "- Keep the script self-contained; no custom imports beyond the standard library and playwright.",
    "",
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
  const timer = setTimeout(() => controller.abort(), 120_000);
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
    const validation = validPython(code);
    if (validation.ok) return code;
    previousError = validation.error;
  }
  throw new Error(`generated code is not valid Python: ${previousError ?? "unknown error"}`);
}

export function testFunctionSlug(caseKey: string, title: string): string {
  return slug(caseKey || title);
}
