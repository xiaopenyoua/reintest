/**
 * Export a readable Playwright Python script from a runtime browser-agent
 * action trace. This is a post-run audit artifact (the runtime agent executes
 * natural-language steps directly); it is intentionally generic and derives
 * selectors/actions only from observed element metadata and recorded actions.
 */
export interface RuntimeExportStep {
  stepIndex: number;
  plannedType: string | null;
  actualAction: string | null;
  status: string;
}

export interface RuntimeExportTouch {
  seq: number;
  action: string | null;
  pageUrl: string | null;
  elementMeta?: Record<string, unknown> | null;
}

function pyString(value: unknown): string {
  return JSON.stringify(String(value ?? ""));
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function buildLocator(meta: Record<string, unknown>): string {
  const role = str(meta.role).trim();
  const name = str(meta.name || meta.label).trim();
  const label = str(meta.label).trim();
  const placeholder = str(meta.placeholder).trim();
  const testId = str(meta.testId).trim();
  const href = str(meta.href).trim();
  if (testId) return `page.get_by_test_id(${pyString(testId)}).first`;
  if (role && name) {
    return `page.get_by_role(${pyString(role)}, name=${pyString(name)}).first`;
  }
  if (label) return `page.get_by_label(${pyString(label)}).first`;
  if (placeholder) return `page.get_by_placeholder(${pyString(placeholder)}).first`;
  if (href) return `page.locator(${pyString(`a[href="${href}"]`)}).first`;
  if (name) return `page.get_by_text(${pyString(name)}, exact=True).first`;
  return 'page.locator("body").first';
}

function valueAfter(action: string, marker: string): string {
  const index = action.lastIndexOf(marker);
  return index >= 0 ? action.slice(index + marker.length).trim() : "";
}

export function buildRuntimePlaywrightCode(input: {
  caseKey: string;
  title: string;
  entryUrl: string | null;
  steps: RuntimeExportStep[];
  touches: RuntimeExportTouch[];
}): string {
  const actionTouches = input.touches.filter((touch) => {
    const type = str(touch.elementMeta?.actionType).toLowerCase();
    return (
      type !== "assert" &&
      type !== "wait" &&
      Boolean(touch.action || touch.elementMeta)
    );
  });
  const firstUrl =
    input.entryUrl ||
    actionTouches.find((touch) => touch.pageUrl)?.pageUrl ||
    "";
  const stepDescriptions = new Map<number, string>();
  for (const touch of input.touches) {
    const index = touch.elementMeta?.stepIndex;
    const description = str(touch.elementMeta?.stepDescription);
    if (typeof index === "number" && description && !stepDescriptions.has(index)) {
      stepDescriptions.set(index, description);
    }
  }

  const body: string[] = [
    `# Reintest runtime trace export for ${input.caseKey}: ${input.title}`,
    "# Generated from observed browser-agent actions (audit / reproduction aid).",
    "",
    "import os",
    "from playwright.sync_api import sync_playwright",
    "",
    "",
    "def run(page, context):",
  ];

  if (firstUrl) {
    body.push(`    page.goto(${pyString(firstUrl)}, wait_until="domcontentloaded")`);
  }
  let skippedInitialGoto = !firstUrl;

  let currentStep: number | null | undefined = undefined;
  let lastStepComment = "";
  for (const touch of actionTouches) {
    const meta = touch.elementMeta ?? {};
    const actionType = str(meta.actionType).toLowerCase();
    const stepIndex = meta.stepIndex;
    const description =
      str(meta.stepDescription) ||
      (typeof stepIndex === "number" ? stepDescriptions.get(stepIndex) ?? "" : "");
    if (
      typeof stepIndex === "number" &&
      stepIndex !== currentStep &&
      description
    ) {
      body.push("");
      body.push(`    # Step ${stepIndex + 1}: ${description.replace(/\s+/g, " ")}`);
      currentStep = stepIndex;
    } else if (description && description !== lastStepComment && stepIndex === null) {
      // Entry navigation is already emitted above.
    }
    if (description) lastStepComment = description;

    const summary = str(touch.action).trim();
    const locator = buildLocator(meta);
    if (actionType === "click" || actionType === "check" || actionType === "uncheck") {
      body.push(`    ${locator}.click()`);
      body.push('    page.wait_for_load_state("networkidle")');
    } else if (actionType === "fill" || actionType === "type") {
      const value = valueAfter(summary, " = ");
      body.push(`    ${locator}.fill(${pyString(value)})`);
    } else if (actionType === "select") {
      const option = valueAfter(summary, " => ");
      const role = str(meta.role).toLowerCase();
      if (role === "combobox" || role === "listbox") {
        body.push(`    ${locator}.click()`);
        body.push(`    page.get_by_role("option", name=${pyString(option)}).first.click()`);
      } else {
        body.push(`    ${locator}.select_option(label=${pyString(option)})`);
      }
    } else if (actionType === "press") {
      const key = summary.replace(/^按键\s*/, "").trim() || "Enter";
      body.push(`    page.keyboard.press(${pyString(key)})`);
    } else if (actionType === "goto") {
      const url = touch.pageUrl || valueAfter(summary, "打开 ");
      if (url) {
        if (!skippedInitialGoto && url === firstUrl) {
          skippedInitialGoto = true;
        } else {
          skippedInitialGoto = true;
          body.push(`    page.goto(${pyString(url)}, wait_until="domcontentloaded")`);
          body.push('    page.wait_for_load_state("networkidle")');
        }
      }
    } else if (actionType === "reload") {
      body.push("    page.reload(wait_until=\"domcontentloaded\")");
      body.push('    page.wait_for_load_state("networkidle")');
    } else if (actionType === "back") {
      body.push("    page.go_back(wait_until=\"domcontentloaded\")");
    } else if (actionType === "scroll") {
      body.push("    page.mouse.wheel(0, 600)");
    } else if (actionType === "assert") {
      body.push(`    # Assertion: ${summary.replace(/\s+/g, " ")}`);
    } else if (locator && summary) {
      body.push(`    # ${summary}`);
    }
  }

  for (const step of input.steps) {
    if (step.plannedType !== "assertion") continue;
    const text = str(step.actualAction || "").replace(/\s+/g, " ").trim();
    if (text) body.push(`    # Check ${step.stepIndex + 1}: ${text}`);
  }

  body.push("");
  body.push("    page.wait_for_timeout(500)");
  body.push("");
  body.push("");
  body.push("if __name__ == \"__main__\":");
  body.push("    with sync_playwright() as p:");
  body.push("        browser = p.chromium.launch(headless=False)");
  body.push("        context = browser.new_context(viewport={\"width\": 1920, \"height\": 1080})");
  body.push("        page = context.new_page()");
  body.push("        run(page, context)");
  body.push("        context.close()");
  body.push("        browser.close()");
  return body.join("\n") + "\n";
}
