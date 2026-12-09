export function buildPlaywrightCode(
  title: string,
  caseKey: string,
  goal: string,
  steps: Array<{ type: "action" | "assertion"; description: string }>,
  baseUrl: string,
): string {
  const slug =
    caseKey
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase() || "test_case";
  const quote = (value: string) => JSON.stringify(value);
  const lines = [
    "# 由 Reintest 根据测试计划生成（Playwright / Python）",
    `# ${title}`,
    goal ? `# 目标：${goal}` : "",
    "import re",
    "from playwright.sync_api import Page, expect",
    "",
    "",
    `def test_${slug}(page: Page) -> None:`,
    `    """${title.replace(/"""/g, '\\"\\"\\"')}"""`,
  ].filter((line, index) => !(index === 2 && !line));
  for (const [index, step] of steps.entries()) {
    const label = step.type === "assertion" ? "断言" : "操作";
    const url = step.description.match(/https?:\/\/[^\s，。；、）)]+/)?.[0];
    lines.push(`    # 步骤 ${index + 1}（${label}）：${step.description}`);
    if (url && step.type === "action") {
      lines.push(`    page.goto(${quote(url)})`);
    } else if (url) {
      lines.push(`    expect(page).to_have_url(re.compile(${quote(url)}))`);
    } else if (step.type === "action") {
      lines.push("    # TODO: 使用真实 locator 完成该操作");
    } else {
      lines.push("    # TODO: 用 expect(locator) 实现该断言");
    }
    lines.push("");
  }
  if (baseUrl) lines.push(`    # 环境入口：${baseUrl}`);
  return lines.join("\n");
}
