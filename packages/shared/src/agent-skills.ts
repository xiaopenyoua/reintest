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
export const BEHAVIOR_PROBING = "behavior-probing";
export const COVERAGE_AUDIT = "coverage-audit";
export const LIVE_PAGE_RECONNAISSANCE = "live-page-reconnaissance";
export const RUNTIME_BROWSER_EXECUTION = "runtime-browser-execution";

/**
 * Skill metadata shown in the Agent settings UI. The skill itself is a
 * standalone testing standard; this catalog only describes it.
 */
export const AGENT_SKILL_CATALOG: AgentSkillInfo[] = [
  {
    key: NATURAL_LANGUAGE_TEST_CASES,
    name: "自然语言测试用例",
    description:
      "把已验证行为写成竞品级端到端用例：顶层 What counts as a pass 通过标准、真实 UI 文案的 action/assertion 步骤、唯一前缀数据与 Purge 清理断言、behaviorRefs 追踪、分组/优先级/依赖关系。",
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
    name: "Web 应用勘察与清单",
    description:
      "用真实浏览器完成入口/导航/页面/表单/Actions/鉴权勘察，识别 core 实体的真实能力与风险入口，并用 record_inventory 建立可计算的测试设计清单与探索笔记。",
    location: "backend/agent/skills/web-app-exploration",
  },
  {
    key: BEHAVIOR_PROBING,
    name: "安全写入与行为验证",
    description:
      "用唯一前缀自建数据对真实应用做端到端行为探测：计算/状态流转/跨实体/选择器预填/转换/删除回退/未保存离开/报表等，逐条 record_behaviors、立即清理并 record_cleanup 验证清理闸门。",
    location: "backend/agent/skills/behavior-probing",
  },
  {
    key: COVERAGE_AUDIT,
    name: "覆盖审计",
    description:
      "基于 get_test_design_status 与现有用例做覆盖审计：verified 行为是否全部被引用、通过标准/清理/步骤是否可判定、重复与关系元数据，修复后复查。",
    location: "backend/agent/skills/coverage-audit",
  },
  {
    key: LIVE_PAGE_RECONNAISSANCE,
    name: "写前真实页面摸排",
    description:
      "在写脚本前用真实浏览器按用例步骤逐步走查页面，记录每步页面、可交互元素、真实文案与定位器候选，禁止凭空猜测定位器。",
    location: "backend/agent/skills/live-page-reconnaissance",
  },
  {
    key: RUNTIME_BROWSER_EXECUTION,
    name: "运行时浏览器执行",
    description:
      "按自然语言步骤在真实浏览器中逐步观察页面、决策下一步动作并判断断言是否成立；强调真实元素清单、运行时定位自愈与不生成脚本。",
    location: "backend/agent/skills/runtime-browser-execution",
  },
];

/** Which skills the runtime currently injects for each built-in agent key. */
const SKILL_KEYS_BY_AGENT: Record<string, string[]> = {
  orchestrator: [WEB_APP_EXPLORATION, BEHAVIOR_PROBING, NATURAL_LANGUAGE_TEST_CASES, COVERAGE_AUDIT],
  executor: [RUNTIME_BROWSER_EXECUTION],
  "code-exporter": [PLAYWRIGHT_PYTHON_TEST_SCRIPTS],
  "page-scout": [LIVE_PAGE_RECONNAISSANCE],
  // Legacy script-mode fallbacks (not part of the default workspace roster).
  generator: [PLAYWRIGHT_PYTHON_TEST_SCRIPTS],
  "script-fixer": [PLAYWRIGHT_PYTHON_TEST_SCRIPTS],
};

export function skillsForAgentKey(key: string): string[] {
  return [...(SKILL_KEYS_BY_AGENT[key] ?? [])];
}

export function agentSkillInfos(keys: string[]): AgentSkillInfo[] {
  const wanted = new Set(keys);
  return AGENT_SKILL_CATALOG.filter((skill) => wanted.has(skill.key));
}
