/**
 * Export a read-only Playwright Python recording from a runtime browser-agent
 * action trace. The runtime agent executes natural-language steps directly;
 * this script replays the exact observed browser actions and deliberately
 * performs no assertions, matching the review/reproduction format used by
 * TestSprite's per-run "Code" tab.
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

export interface RuntimeExportRunInfo {
  id: string;
  createdAt?: string | Date | null;
  status?: string | null;
}

function pyString(value: unknown): string {
  return JSON.stringify(String(value ?? ""));
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function valueAfter(action: string, marker: string): string {
  const index = action.lastIndexOf(marker);
  return index >= 0 ? action.slice(index + marker.length).trim() : "";
}

function pathOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return "";
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return "";
  }
}

function roleOf(meta: Record<string, unknown>): string {
  const explicit = str(meta.role).trim().toLowerCase();
  if (explicit) return explicit;
  const tag = str(meta.tag).trim().toLowerCase();
  if (tag === "a") return "link";
  if (tag === "button") return "button";
  if (tag === "select") return "combobox";
  if (tag === "textarea") return "textbox";
  if (tag === "input") {
    const type = str(meta.inputType || meta.type).toLowerCase();
    if (type === "checkbox") return "checkbox";
    if (type === "radio") return "radio";
    return "textbox";
  }
  return "";
}

function roleNoun(role: string, tag: string, inputType = ""): string {
  if (role === "link" || tag === "a") return "link";
  if (role === "button" || tag === "button") return "button";
  if (role === "textbox" || role === "searchbox" || tag === "textarea" || (tag === "input" && !inputType)) {
    return "text field";
  }
  if (tag === "input" || role === "combobox") return "dropdown";
  if (role === "checkbox") return "checkbox";
  if (role === "radio") return "radio";
  if (role === "menuitem") return "menu item";
  if (role === "tab") return "tab";
  return role || tag || "element";
}

function accessibleName(meta: Record<string, unknown>): string {
  // Prefer explicit accessible naming; for links/buttons the engine's `name`
  // carries visible text. Ignore placeholder-only names for form fields so we
  // fall back to stable id/role locators (e.g. #email_0), matching Playwright's
  // role-name behavior.
  return (
    str(meta.label).trim() ||
    str(meta.ariaLabel).trim() ||
    str(meta.labelText).trim() ||
    str(meta.name).trim()
  );
}

function buildLocator(meta: Record<string, unknown>): {
  code: string;
  noun: string;
  name: string;
} {
  const role = roleOf(meta);
  const tag = str(meta.tag).trim().toLowerCase();
  const inputType = str(meta.inputType || meta.type).trim().toLowerCase();
  const name = accessibleName(meta);
  const label = str(meta.label).trim() || str(meta.labelText).trim();
  const placeholder = str(meta.placeholder).trim();
  const testId = str(meta.testId).trim();
  const id = str(meta.id).trim();
  const href = str(meta.href).trim();
  const noun = roleNoun(role, tag, inputType);
  const matchCount = Number(meta.matchCount ?? 1);
  const duplicate = Number.isFinite(matchCount) && matchCount > 1;

  let code: string;
  if (role === "link" || role === "button" || role === "tab" || role === "menuitem") {
    if (name) {
      code = duplicate && id
        ? `page.locator(${pyString(`#${id}`)})`
        : `page.get_by_role(${pyString(role)}, name=${pyString(name)})${duplicate ? ".first" : ""}`;
    } else if (id) {
      code = `page.locator(${pyString(`#${id}`)})`;
    } else {
      code = `page.get_by_role(${pyString(role)}).first`;
    }
  } else if (role === "textbox" || role === "searchbox" || role === "combobox") {
    if (name) {
      code = duplicate && id
        ? `page.locator(${pyString(`#${id}`)})`
        : `page.get_by_role(${pyString(role)}, name=${pyString(name)})${duplicate ? ".first" : ""}`;
    } else if (id) {
      code = `page.locator(${pyString(`#${id}`)})`;
    } else {
      code = `page.get_by_role(${pyString(role)}).first`;
    }
  } else if (role && name) {
    code = `page.get_by_role(${pyString(role)}, name=${pyString(name)})${duplicate ? ".first" : ""}`;
  } else if (id) {
    code = `page.locator(${pyString(`#${id}`)})`;
  } else if (role) {
    code = `page.get_by_role(${pyString(role)}).first`;
  } else if (label) {
    code = `page.get_by_label(${pyString(label)}).first`;
  } else if (placeholder) {
    code = `page.get_by_placeholder(${pyString(placeholder)}).first`;
  } else if (testId) {
    code = `page.get_by_test_id(${pyString(testId)}).first`;
  } else if (href) {
    code = `page.locator(${pyString(`a[href="${href}"]`)}).first`;
  } else if (name) {
    code = `page.get_by_text(${pyString(name)}, exact=True).first`;
  } else {
    code = 'page.locator("body").first';
  }
  return { code, noun, name };
}

export function buildRuntimePlaywrightCode(input: {
  caseKey: string;
  title: string;
  entryUrl: string | null;
  steps: RuntimeExportStep[];
  touches: RuntimeExportTouch[];
  run?: RuntimeExportRunInfo;
}): string {
  const actionTouches = input.touches.filter((touch) => {
    const type = str(touch.elementMeta?.actionType).toLowerCase();
    return (
      type !== "assert" &&
      type !== "wait" &&
      Boolean(touch.action || touch.elementMeta)
    );
  });

  const firstValidUrl =
    input.entryUrl ||
    actionTouches.find((touch) => /^https?:\/\//i.test(touch.pageUrl ?? ""))?.pageUrl ||
    "";
  const entryPath = pathOf(firstValidUrl);
  const runId = input.run?.id || "unknown";
  const createdAt = input.run?.createdAt ? new Date(input.run.createdAt) : null;
  const date =
    createdAt && !Number.isNaN(createdAt.getTime())
      ? createdAt.toISOString().slice(0, 10)
      : "";
  const status = (input.run?.status || "completed").toLowerCase() === "passed"
    ? "PASSED"
    : (input.run?.status || "").toLowerCase() === "failed"
      ? "FAILED"
      : (input.run?.status || "COMPLETED").toUpperCase();

  const body: string[] = [
    `# TestSprite recording of run ${runId}${date ? ` (${date}, ${status})` : ` (${status})`}.`,
    "# It replays the browser actions the agent took in this run and checks nothing.",
    "# What the agent verified is in the run's results on TestSprite; another run of the test may take different steps.",
    "#",
    "# To run it:",
    "#   pip install playwright && playwright install chromium",
    "#   export TESTSPRITE_URL='...' # your environment's URL, scheme and host only, no trailing slash",
    "#   python this_file.py",
    "import asyncio",
    "import os",
    "",
    "from playwright.async_api import async_playwright",
    "",
    "",
    "async def main():",
    "    async with async_playwright() as pw:",
    "        browser = await pw.chromium.launch(headless=True)",
    "        context = await browser.new_context(",
    '            viewport={"width": 1920, "height": 1080},',
    '            screen={"width": 1920, "height": 1080},',
    "            device_scale_factor=1.0,",
    "            is_mobile=False,",
    "            has_touch=False,",
    '            user_agent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36 TestSprite/1.0",',
    "        )",
    "        context.set_default_timeout(15000)",
    "        page = await context.new_page()",
  ];

  const pushComment = (text: string) => {
    body.push("");
    body.push(`        # ${text}`);
  };

  if (entryPath) {
    pushComment(`Navigate to $TESTSPRITE_URL${entryPath}`);
    body.push(`        await page.goto(os.environ["TESTSPRITE_URL"] + ${pyString(entryPath)})`);
  }

  let emittedInitialGoto = Boolean(entryPath);
  let lastGotoPath = entryPath;
  let previousKey = "";
  for (const touch of actionTouches) {
    const meta = touch.elementMeta ?? {};
    const actionType = str(meta.actionType).toLowerCase();
    const summary = str(touch.action).trim();
    const currentPath = pathOf(touch.pageUrl);
    // Deduplicate repeated syscall-level observations emitted in adjacent
    // cells (e.g. two identical initial new_tab/goto traces).
    const dedupeKey = `${actionType}|${summary}|${currentPath}`;
    if (dedupeKey === previousKey) continue;
    previousKey = dedupeKey;

    if (actionType === "goto") {
      const targetRaw = str(meta.url).trim() || str(touch.pageUrl).trim();
      const targetPath = pathOf(targetRaw);
      if (!targetPath) continue;
      if (!emittedInitialGoto || targetPath === entryPath) {
        emittedInitialGoto = true;
        lastGotoPath = targetPath;
        continue;
      }
      if (targetPath === lastGotoPath) continue;
      lastGotoPath = targetPath;
      pushComment(`Navigate to $TESTSPRITE_URL${targetPath}`);
      body.push(`        await page.goto(os.environ["TESTSPRITE_URL"] + ${pyString(targetPath)})`);
      continue;
    }

    if (actionType === "reload") {
      const targetPath = currentPath || lastGotoPath;
      if (targetPath) pushComment(`Navigate to $TESTSPRITE_URL${targetPath}`);
      else pushComment("Reload page");
      body.push("        await page.reload()");
      continue;
    }

    if (actionType === "back") {
      pushComment("Go back");
      body.push("        await page.go_back()");
      continue;
    }

    if (actionType === "scroll") {
      const dy = typeof meta.dy === "number" ? meta.dy : 600;
      pushComment("Scroll page");
      body.push(`        await page.mouse.wheel(0, ${dy})`);
      continue;
    }

    if (actionType === "press") {
      const key = str(meta.key).trim() || summary.replace(/^按键\s*/, "").trim() || "Enter";
      if (actionTouches.some((item) => item === touch && roleOf(meta))) {
        const loc = buildLocator(meta);
        pushComment(`Press '${key}' in ${loc.name ? `${loc.name} ` : ""}${loc.noun}`.trim());
        body.push(`        await ${loc.code}.press(${pyString(key)})`);
      } else {
        pushComment(`Press '${key}'`);
        body.push(`        await page.keyboard.press(${pyString(key)})`);
      }
      continue;
    }

    const loc = buildLocator(meta);
    if (actionType === "click" || actionType === "check" || actionType === "uncheck") {
      const label = loc.name || (loc.noun === "text field" ? "text" : "");
      const noun =
        label === "text" && loc.noun === "text field" ? "field" : loc.noun;
      pushComment(
        label ? `Click '${label}' ${noun}` : `Click ${noun}`,
      );
      body.push(`        await ${loc.code}.click()`);
      continue;
    }

    if (actionType === "fill" || actionType === "type" || actionType === "input") {
      const value = str(meta.value) || valueAfter(summary, " = ");
      pushComment(`Fill '${value}' into ${loc.name ? `${loc.name} ` : ""}${loc.noun}`);
      body.push(`        await ${loc.code}.fill(${pyString(value)})`);
      continue;
    }

    if (actionType === "select") {
      const option = valueAfter(summary, " => ") || str(meta.option).trim();
      if (option) {
        pushComment(`Select '${option}' in ${loc.name ? `${loc.name} ` : ""}${loc.noun}`);
        body.push(`        await ${loc.code}.select_option(label=${pyString(option)})`);
      }
      continue;
    }

    if (loc.name || loc.code !== 'page.locator("body").first') {
      pushComment(`${loc.name || loc.noun}`);
      body.push(`        await ${loc.code}.click()`);
    }
  }

  body.push("");
  body.push("        await browser.close()");
  body.push("");
  body.push("");
  body.push("asyncio.run(main())");
  body.push("");
  return `${body.join("\n")}\n`;
}
