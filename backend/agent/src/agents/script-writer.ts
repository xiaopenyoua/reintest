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

export interface WriterDiagnostics {
  kind?: string;
  errorType?: string | null;
  errorMessage?: string | null;
  traceback?: string | null;
  failedStepIndex?: number | null;
  failedStepType?: string | null;
  failedStepDesc?: string | null;
  pageUrl?: string | null;
  pageTitle?: string | null;
  pageText?: string | null;
  pageAria?: string | null;
  elements?: unknown[];
  consoleErrors?: string[];
  failedRequests?: string[];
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
  repair?: { code: string; failure: string; diagnostics?: WriterDiagnostics };
  /** Failure evidence carried over from a previous heal/verification round. */
  priorFailure?: { failure: string; diagnostics?: WriterDiagnostics } | null;
  /** Set when an old script exists but the case definition changed. */
  incremental?: { code: string; note: string };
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
  grounding?: string,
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
  if (/\bget_by_test_id\s*\(/.test(code) && grounding && !/\btestid=/.test(grounding)) {
    return {
      ok: false,
      error:
        "get_by_test_id used but no data-testid/data-test-id (testid=...) was observed in live reconnaissance; use locator('[data-test=\"...\"]') for data-test attributes or use an observed role/name locator",
    };
  }
  if (/locator\s*\(\s*["'`][^"'`]*\bname\s*=\s*\//.test(code)) {
    return {
      ok: false,
      error:
        "CSS locator name=/regex/ is invalid; use get_by_role(role, name=<observed exact text>, exact=True)",
    };
  }
  if (/get_by_role\s*\(\s*re\.compile/.test(code)) {
    return {
      ok: false,
      error:
        "get_by_role first argument must be a role string such as 'search' or 'button', not re.compile(...)",
    };
  }
  if (
    /(?:get_by_label|get_by_text|get_by_placeholder)\s*\([^)\n]*re\.compile\([^)\n]*\/[^)\n]*\)/.test(
      code,
    )
  ) {
    return {
      ok: false,
      error:
        "slash regex in get_by_label/get_by_text/get_by_placeholder breaks Playwright's selector engine; use the exact observed literal string with exact=True instead",
    };
  }
  for (const match of code.matchAll(
    /name\s*=\s*re\.compile\(\s*[rRuUbBfF]{0,2}(["'`])([\s\S]*?)\1/g,
  )) {
    const body = match[2] ?? "";
    if (/(^|[^\\])\//.test(body)) {
      return {
        ok: false,
        error:
          "role/label name regex containing '/' breaks Playwright's selector engine; use the exact observed literal string with exact=True instead",
      };
    }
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

function renderDiagnostics(diagnostics?: WriterDiagnostics): string {
  if (!diagnostics) return "";
  const lines: string[] = [];
  if (diagnostics.errorType || diagnostics.errorMessage) {
    lines.push(
      `错误：${diagnostics.errorType ?? "Error"}: ${(diagnostics.errorMessage ?? "").slice(0, 900)}`,
    );
  }
  if (diagnostics.failedStepIndex !== null && diagnostics.failedStepIndex !== undefined) {
    lines.push(
      `失败步骤：#${diagnostics.failedStepIndex}（${diagnostics.failedStepType ?? "step"}）${(diagnostics.failedStepDesc ?? "").slice(0, 300)}`,
    );
  }
  if (diagnostics.pageUrl) {
    lines.push(
      `失败时页面：${diagnostics.pageUrl}${diagnostics.pageTitle ? ` · 标题=${diagnostics.pageTitle}` : ""}`,
    );
  }
  if (diagnostics.pageText) {
    lines.push(`失败时可见文本（节选）：\n${diagnostics.pageText.slice(0, 900)}`);
  }
  if (Array.isArray(diagnostics.elements) && diagnostics.elements.length) {
    const elements = diagnostics.elements.slice(0, 30).map((entry) => {
      const item = (entry ?? {}) as Record<string, unknown>;
      const role = String(item.role || item.tag || "element");
      const name = String(item.name || "").slice(0, 60);
      const extra = [
        item.type ? `type=${item.type}` : "",
        item.placeholder ? `placeholder=${String(item.placeholder).slice(0, 40)}` : "",
        item.testId ? `testid=${String(item.testId).slice(0, 40)}` : "",
        item.href ? `href=${String(item.href).slice(0, 60)}` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `- ${role} "${name}"${extra ? ` (${extra})` : ""}`;
    });
    lines.push(`失败页面观察到的可交互元素：\n${elements.join("\n")}`);
  }
  if (diagnostics.pageAria) {
    lines.push(
      `失败时的 ARIA 快照（节选；标签/角色以此为准）：\n${diagnostics.pageAria.slice(0, 3500)}`,
    );
  }
  if (diagnostics.consoleErrors?.length) {
    lines.push(`控制台错误：\n${diagnostics.consoleErrors.slice(0, 6).join("\n")}`);
  }
  if (diagnostics.failedRequests?.length) {
    lines.push(`失败请求：\n${diagnostics.failedRequests.slice(0, 6).join("\n")}`);
  }
  return lines.join("\n");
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
  const grounding = clipBlock(input.grounding, 18_000);
  const environmentText = clipBlock(input.environmentText, 1_500);
  const instructions = clipBlock(input.instructions, 1_500);
  const projectMemory = clipBlock(input.projectMemory, 4_000);
  const renderedDiagnostics = input.repair?.diagnostics
    ? renderDiagnostics(input.repair.diagnostics)
    : "";
  const repair = input.repair
    ? [
        "## 修复轮次",
        "上一版脚本已生成，但在真实环境实跑验证失败。",
        renderedDiagnostics
          ? [
              "以下是从真实页面捕获的失败证据（权威依据——请据此修复定位器/断言，不要凭猜测）：",
              "```",
              renderedDiagnostics.slice(-6500),
              "```",
            ].join("\n")
          : `失败输出（截断）：\n\`\`\`\n${input.repair.failure.slice(-4000)}\n\`\`\``,
        "上一版脚本：",
        "```python",
        input.repair.code,
        "```",
        [
          "请修复脚本使其通过验证，且不得削弱原计划的覆盖。",
          "本次修复规则：",
          "- 只改导致本次失败的最小部分；保持所有 @@ts-step 锚点和步骤顺序不变。",
          "- 如果错误是 strict mode violation（定位器匹配到 N 个元素），把定位器限定到观察到的容器/行/区域，或使用更精确的可访问名称；除非页面证据证明目标元素排第一，不要盲目加 .first。同一冲突定位器可能在脚本多处出现（fill、expect 等），必须全部替换为精确 role/name/label；如果失败信息里已经给出 `aka get_by_role(...)` 等精确建议，直接采用。",
          "- 如果是输入框值/属性断言失败，核对是否误用 `to_have_attribute`：检查预填值或输入后 value 应使用 `to_have_value`；`to_have_attribute` 只检查 placeholder/name/type/href 等 HTML 属性。",
          "- 如果是等待元素超时，从上面的失败页面 ARIA/元素列表中选择确实存在的定位器（正确角色、标签、占位符或 href），并确认流程能到达该页面。",
          "- 如果断言失败是因为页面实际文本/URL 不同，改为断言观察到的、仍能证明同一行为的用户可见结果；绝不要为了变绿而删除断言。",
          "- 如果失败页面是登录页而用例需要已登录页面，正确根据 STORAGE_STATE 分支（设置了 STORAGE_STATE 时不要再次登录）。",
          "- 不要引入 wait_for_timeout/networkidle/sleep；使用可重试的 expect() 与定位器等待。",
        ].join("\n"),
        "",
      ].join("\n")
    : "";
  const priorFailureBlock = input.priorFailure
    ? [
        "## 该用例此前的失败证据",
        "这条用例之前失败过，请复用下面的证据并避免重复同样的错误：",
        "```",
        (
          renderDiagnostics(input.priorFailure.diagnostics) ||
          input.priorFailure.failure
        ).slice(-5000),
        "```",
        "",
      ].join("\n")
    : "";
  const incrementalBlock = input.incremental
    ? [
        "## 基于旧脚本增量更新",
        input.incremental.note,
        "旧脚本（请按当前计划步骤更新；保留可用的部分并对齐锚点）：",
        "```python",
        input.incremental.code.slice(0, 12_000),
        "```",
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
    "If login is required, use TEST_USERNAME/TEST_PASSWORD and page_url() from env. If STORAGE_STATE is set the context is already logged in: branch so credentials are only filled when STORAGE_STATE is unset.",
    "Every plan step gets exactly one `# @@ts-step {json}` anchor with {i,type,action,selector,desc,input}. Indices are zero-based and contiguous. Credential values in metadata must be the literal names TEST_USERNAME/TEST_PASSWORD, never real secrets.",
    "",
    "## Reliability rules (critical)",
    "- 写任何定位器之前，必须先在上面的“写前页面摸排报告（LIVE PAGE RECONNAISSANCE）”中确认目标元素真实存在；只允许使用报告中观察到的 role/name/label/placeholder/testid/href 与真实文案。禁止凭用例文字猜测或翻译标签；如果报告里找不到目标元素，宁可让脚本明确失败并说明缺失，也不要编造定位器。",
    "- Observed elementMeta and live reconnaissance are authoritative: prefer get_by_role(role, name=...) with a short regex, then get_by_label, then get_by_test_id, then a stable CSS selector from evidence.",
    "- Use the page's actual language. Copy the exact observed literal from live reconnaissance (e.g. Chinese `登录` or English `Log In`) with exact=True. Never translate and never use bilingual alternation regexes like `Log ?In|登录`; they cause strict-mode duplicates and are rejected by static validation. Login branch labels follow the same rule using the login page's observed language.",
    "- 登录分支（ST未登录时）不要用未观察到的双语正则猜标签：使用环境变量 LOGIN_URL（或 page_url('/login')）打开登录页，并用稳定的 CSS 选择器定位登录字段：`page.locator('input[type=\"email\"], input[name=\"email\"], input[name=\"username\"], #email, #username').first`、`page.locator('input[type=\"password\"]').first`、`page.locator('button[type=\"submit\"], input[type=\"submit\"]').first`；如果摸排报告明确观察到了登录页的精确 label 文案，也可以用精确文案 + exact=True，但禁止 `Email|邮箱`、`Password|密码` 这类 alternation 正则。",
    "- If evidence lacks a label, do not guess a long phrase; prefer an exact observed element or fail with a clear error.",
    "- Never assert that a hidden native checkbox is visible. Use to_be_attached/toBeChecked or check(force=True).",
    "- For account/user menus, click the visible trigger by role, then click the menu link by role/href; wait for the menu item before clicking.",
    "- Assert the core user-visible outcome (URL, title, heading, primary text, row state), not every decorative control named in the plan step. If a step lists several labels and evidence only proves some, assert the observed ones and the behavioral outcome.",
    "- Do not use wait_for_timeout, networkidle, time.sleep, asyncio.sleep, sync_api, pytest, TODO, or .or_(). Use retrying expect() with 15s timeouts.",
    "- Use exactly one semantic locator per action; alternation is allowed only for genuine language variants or dynamic text.",
    "- 如果页面证据显示同一 role/name 出现多次（例如页头和侧边栏都有 Search 按钮），把定位器限定到容器/区域，或使用更精确的可访问名称，不要用会匹配多个元素的裸 role+name。",
    "- 表单字段必须精确：如果页面同时存在 `Password` 与 `Confirm Password`、`Name` 与 `Company Name` 这类包含关系的字段，必须使用 `exact=True` 的精确名称（优先 `get_by_role('textbox', name='Password', exact=True)` 或 `get_by_label('Password', exact=True)`），禁止使用 `Password|密码`、`Name|名称`、`Description|描述` 这类子串/多语言 alternation 正则（会被静态校验拒绝），否则严格模式会同时命中多个字段；页面摸排报告显示当前页面固定为单一语言，直接使用观察到的精确字符串。",
    "- 同名元素消歧：当实体名称/标题可能同时出现在侧栏最近草稿、列表项、面包屑和主内容 heading 中时，必须把定位器限定到主内容区域（例如 `page.locator('main').get_by_role('heading', name=..., exact=True)` 或包含唯一结构的容器），或先定位行再断言行内文本；不要裸用全页 `get_by_role('heading', name=实体名)` / `get_by_text(...)`，否则 strict mode 会命中 2+ 个元素。",
    "- 以 ARIA 中的真实角色为准：ARIA 显示 `img \"Admin\"` + `text: Admin` 时，Admin 不是 link/button，不能写 `get_by_role('link', name='Admin')`；菜单项在下拉菜单里时要先点击菜单触发按钮再定位菜单项。",
    "- 页面标题断言：`to_have_title` 需匹配页面真实完整标题（常见为 `实体名 | 站点名`）；不要只写实体名部分。如果摸排报告中页面标题只是通用应用名（例如始终为 `Invoice Ninja`），不要按计划臆测 `New Client` / `New Invoice` 标题，改为断言证据中观察到的 URL 路由、heading、表单字段或按钮；计划中的断言与摸排证据冲突时，只能用证据中真实观察到的结果证明同一测试目标，无法证明时抛出清晰的 RuntimeError 说明冲突，禁止编造未观察的标题/数量/URL。",
    "- 如果用例步骤点名的控件（如 \"Source code\"、\"Inherit defaults\"、某角色链接）在写前页面摸排报告的 ELEMENTS/ARIA 中不存在：禁止凭步骤文字编造该控件定位器；应使用报告中真实存在且能完成同一目标的控件，或在脚本对应步骤抛出清晰的 `RuntimeError(\"页面未观察到控件：<名称>\")` 说明证据缺失。",
    "- 排版/全量元素证据：摸排报告中的 INTERACTIVE ELEMENTS 是当前页面的完整可交互元素清单；写定位器前先在其中核对 role/name/label/placeholder/testid/data-test/href，任何未在清单或 ARIA 中出现的控件都不能进入脚本。",
    "- 检查输入框预填值/输入结果使用 `to_have_value(...)`（或 `input_value()`）；`to_have_attribute(...)` 检查的是 HTML 属性（如 placeholder/name/type/href），不要把输入框的 value 当成属性去断言。",
    "- 如果页面观察到的名称/文案包含斜杠 `/`（例如日期 `11 /2018`、URL 文案、面包屑），不要在 `get_by_role/get_by_label/get_by_text` 的 `name=re.compile(...)` 里包含未转义的 `/`（Playwright 内部选择器会解析失败并抛 InvalidSelectorError）；直接使用观察到的精确字符串，例如 `get_by_role('row', name='Expiration 11 /2018', exact=True)` 或先定位行/单元格再断言其文本。",
    "- 禁止写 `locator('row[name=/regex/]')` 这类 CSS 正则属性选择器；按行/单元格/按钮的可访问名称匹配使用 `get_by_role('row', name=..., exact=True)`。",
    "- 测试 ID 规则：只有摸排报告明确显示 `testid=...`（即 data-testid/data-test-id）时才能用 `get_by_test_id(...)`；如果报告显示的是 `data-test=...`，必须使用 `page.locator('[data-test=\"...\"]')` 或先 `page.selectors.set_test_id_attribute('data-test')`（不要凭空假设 data-test 可被 get_by_test_id 识别）。",
    "- A failing required assertion must stay failing; never weaken it to hide a product defect.",
    "- URL 规则（关键）：BASE_URL 是环境配置的原始入口地址，可能带子路径或尾斜杠（例如 http://.../reinplan/ 或 https://sandbox.moodledemo.net/）。绝不能假设它没有尾斜杠；访问子路径时用 `page_url('/clients')`（实现为 BASE_URL.rstrip('/') + '/clients'），访问根入口时用 `page_url()`（保留配置的尾斜杠，无尾斜杠时补 '/'）。禁止直接写 `BASE_URL + 'path'` 或 `f'{BASE_URL}path'` 这种依赖尾斜杠的拼接。示例：",
    "```python",
    "BASE_URL = os.getenv(\"BASE_URL\", \"\")",
    "def page_url(path: str = \"\") -> str:",
    "    raw = BASE_URL or \"\"",
    "    if not path:",
    "        return raw if raw.endswith(\"/\") else raw + \"/\"",
    "    return raw.rstrip(\"/\") + \"/\" + path.lstrip(\"/\")",
    "```",
    "- 浏览器 locale 与发现/校验一致（默认 zh-CN）；不要假设英文页面标签，所有断言/定位器以摸排中实际页面语言为准；如果页面明确显示英文则用英文，中文则用中文。",
    "- 入口重定向与 404 规则（关键）：如果写前页面摸排报告包含 `EFFECTIVE_BASE_URL=...` 且与配置的 BASE_URL 不同（例如入口 `/demo` 重定向到 `/dashboard`），脚本中定义 `ENTRY_URL = os.getenv(\"BASE_URL\", \"\")` 与 `EFFECTIVE_BASE_URL = os.getenv(\"APP_BASE_URL\") or \"<报告中的 EFFECTIVE_BASE_URL>\"`，并让 `page_url(path)` 以 EFFECTIVE_BASE_URL 为根拼接（无重定向时仍用 BASE_URL）。**首次导航（第一个动作的初始 page.goto）必须使用 ENTRY_URL（保留配置的原入口，例如 `/demo`，以完成自动登录/初始会话）；之后的应用内路由使用 page_url(path)（基于 EFFECTIVE_BASE_URL）。**报告中已经被访问并显示 404 / Nothing to see here / 空白页的路由禁止再使用；必须通过报告里真实观察到的导航链接或按钮进入目标页面，或使用报告中成功访问过的真实 URL。",
    "",
    playwrightSkill(),
    "",
    priorFailureBlock,
    incrementalBlock,
    repair,
    grounding
      ? [
          "## Live page reconnaissance (authoritative; captured by a real stepwise browser walkthrough just now)",
          "Use ONLY roles, labels, headings, placeholders, testids and hrefs that appear here when writing locators and assertions. Every locator must be traceable to an observed INTERACTIVE ELEMENTS line or ARIA node in this report. If a control named in the plan is absent from the observed pages, do not invent a label or selector: implement the closest observed behavior/outcome or fail loudly. Never invent a label that is not present here.",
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
      ? `\n上一次输出未通过静态校验：${previousError}\n请只返回修正后的 Python 源码。`
      : "",
  ].join("\n");
}

export async function chat(
  prompt: string,
  model: string,
  systemPrompt: string,
  maxTokens = 8192,
  timeoutMs = 210_000,
): Promise<{
  content: string;
  finishReason?: string | null;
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
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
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
          max_tokens: maxTokens,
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
        const retryable = response.status >= 500 || response.status === 429;
        const error = new Error(`LLM request failed: ${response.status}`);
        if (retryable && attempt === 0) {
          lastError = error;
          continue;
        }
        throw error;
      }
      const body = (await response.json()) as {
        choices?: Array<{
          message?: { content?: string };
          finish_reason?: string | null;
        }>;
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
      const choice = body.choices?.[0];
      const content = choice?.message?.content ?? "";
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
      return { content, finishReason: choice?.finish_reason ?? null, usage };
    } catch (error) {
      lastError = error;
      const transient =
        error instanceof Error &&
        /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|aborted|socket hang up|terminated/i.test(
          error.message,
        );
      if (attempt === 0 && transient) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 1_500));
        continue;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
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
      if (response.finishReason === "length") {
        previousError =
          "上一次响应被截断（finish_reason=length）。请返回完整、可执行、包含全部步骤锚点的脚本。";
        continue;
      }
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
      previousError = `Python 语法错误：${syntax.error}`;
      continue;
    }
    const structure = validateStructure(code, input.item.steps, input.grounding);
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
