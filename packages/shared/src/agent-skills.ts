export interface AgentSkillInfo {
  /** Stable Agent Skills key (directory name). */
  key: string;
  name: string;
  description: string;
  /** Repository-relative location of the SKILL.md directory. */
  location: string;
}

export const PLAYWRIGHT_PYTHON_TEST_SCRIPTS =
  "playwright-python-test-scripts";
export const NATURAL_LANGUAGE_TEST_CASES = "natural-language-test-cases";
export const WEB_APP_EXPLORATION = "web-app-exploration";
export const UI_REVIEW_CHECKLIST = "ui-review-checklist";

/**
 * Skill metadata shown in the Agent settings UI. The skill itself is a
 * standalone authoring standard; this catalog only describes it.
 */
export const AGENT_SKILL_CATALOG: AgentSkillInfo[] = [
  {
    key: NATURAL_LANGUAGE_TEST_CASES,
    name: "自然语言测试用例",
    description:
      "把用户目标与页面证据写成可审阅、可执行的测试用例：用例分组、优先级、前置条件、测试数据、action/assertion 步骤、独立性与覆盖范围。",
    location: "backend/agent/skills/natural-language-test-cases",
  },
  {
    key: PLAYWRIGHT_PYTHON_TEST_SCRIPTS,
    name: "Playwright Python 测试脚本",
    description:
      "把测试计划步骤写成 pytest + sync Playwright 脚本：语义定位器、步骤锚点、可重试断言、凭据走环境变量，并在修复时保持断言强度。",
    location: "backend/agent/skills/playwright-python-test-scripts",
  },
  {
    key: WEB_APP_EXPLORATION,
    name: "Web 应用勘察",
    description:
      "用真实浏览器与代码仓建立可验证的项目知识：范围控制、路由/表单/鉴权/权限/异常证据、清理测试数据与结构化上下文写入。",
    location: "backend/agent/skills/web-app-exploration",
  },
  {
    key: UI_REVIEW_CHECKLIST,
    name: "UI 审查清单",
    description:
      "只读的界面与可访问性审查清单：语义结构、视觉一致性、交互状态、本地化与可访问性风险，要求逐条给出证据与未验证项。",
    location: "backend/agent/skills/ui-review-checklist",
  },
];

/** Which skills the runtime currently injects for each built-in agent key. */
const SKILL_KEYS_BY_AGENT: Record<string, string[]> = {
  executor: [PLAYWRIGHT_PYTHON_TEST_SCRIPTS],
  discovery: [WEB_APP_EXPLORATION, UI_REVIEW_CHECKLIST],
  planner: [NATURAL_LANGUAGE_TEST_CASES],
  generator: [PLAYWRIGHT_PYTHON_TEST_SCRIPTS],
  healer: [NATURAL_LANGUAGE_TEST_CASES, PLAYWRIGHT_PYTHON_TEST_SCRIPTS],
};

export function skillsForAgentKey(key: string): string[] {
  return [...(SKILL_KEYS_BY_AGENT[key] ?? [])];
}

export function agentSkillInfos(keys: string[]): AgentSkillInfo[] {
  const wanted = new Set(keys);
  return AGENT_SKILL_CATALOG.filter((skill) => wanted.has(skill.key));
}
