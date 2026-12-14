import type { AgentToolInfo } from "./agent-types.js";

/**
 * Selectable platform tools. `run_specialist` is intentionally absent: it is
 * enabled automatically when an agent declares child agents.
 */
export const AGENT_TOOL_CATALOG: AgentToolInfo[] = [
  {
    name: "echo",
    label: "回声",
    description: "原样返回输入文本，用于验证工具循环。",
    category: "system",
  },
  {
    name: "create_environment",
    label: "创建测试环境",
    description: "在已选的 team 项目下创建测试环境（地址、变量）。",
    category: "platform",
  },
  {
    name: "update_environment",
    label: "更新测试环境",
    description: "从对话创建或更新测试环境（地址、变量、测试账号），供探索与运行使用。",
    category: "platform",
  },
  {
    name: "AskUserQuestion",
    label: "询问用户",
    description: "向用户提出结构化问题，并在对话中等待回答。",
    category: "platform",
  },
  {
    name: "control_panel",
    label: "切换右侧面板",
    description: "选择右侧面板页签（setup / exploration / plan）并展开或收起。",
    category: "platform",
  },
  {
    name: "get_project_context",
    label: "读取项目上下文",
    description: "读取项目、环境、代码仓摘要与已有测试计划。",
    category: "platform",
  },
  {
    name: "get_run_context",
    label: "读取运行上下文",
    description: "读取最近测试运行的状态、失败原因、步骤与产物。",
    category: "platform",
  },
  {
    name: "propose_test_plan",
    label: "提交测试计划",
    description: "生成待审阅的测试计划版本（用例与步骤）。",
    category: "platform",
  },
  {
    name: "save_test_code",
    label: "保存测试脚本",
    description: "把已生成并自检过的 Playwright Python 脚本写入当前用例。",
    category: "platform",
  },
  {
    name: "read_web_page",
    label: "读取网页",
    description: "抓取网页标题、标题层级、导航与可见文本。",
    category: "web",
  },
  {
    name: "browser_open",
    label: "打开浏览器页面",
    description: "用真实浏览器打开被测页面并推送实时截图。",
    category: "web",
  },
  {
    name: "browser_click",
    label: "浏览器点击",
    description: "在真实浏览器中点击元素并读取点击后的页面。",
    category: "web",
  },
  {
    name: "browser_read",
    label: "浏览器读取",
    description: "读取当前浏览器页面的 URL、标题、导航与可见文本。",
    category: "web",
  },
  {
    name: "gitea_tree",
    label: "代码目录",
    description: "读取 Gitea 仓库目录树。",
    category: "code",
  },
  {
    name: "gitea_read_file",
    label: "读取代码文件",
    description: "读取 Gitea 仓库中的文件内容。",
    category: "code",
  },
  {
    name: "gitea_search_code",
    label: "搜索代码",
    description: "在 Gitea 仓库内按关键词搜索代码。",
    category: "code",
  },
  {
    name: "get_repo_summary",
    label: "代码仓摘要",
    description: "读取已关联仓库的目录与关键文件摘要。",
    category: "code",
  },
];

export const AGENT_TOOL_NAMES = AGENT_TOOL_CATALOG.map((tool) => tool.name);

/**
 * The orchestrator keeps the conversational tools but hands live browsing and
 * deep repository inspection to the discovery specialist. This keeps a single
 * owner for the live browser and guarantees exploration is delegated.
 */
const DISCOVERY_OWNED_TOOLS = new Set([
  "browser_open",
  "browser_click",
  "browser_read",
  "gitea_tree",
  "gitea_read_file",
  "gitea_search_code",
]);

/** Tools every orchestrator starts with. */
export const DEFAULT_ORCHESTRATOR_TOOLS = AGENT_TOOL_NAMES.filter(
  (name) => !DISCOVERY_OWNED_TOOLS.has(name),
);

export const DEFAULT_SPECIALIST_TOOLS: Record<string, string[]> = {
  discovery: [
    "read_web_page",
    "browser_open",
    "browser_click",
    "browser_read",
    "get_project_context",
    "update_environment",
    "gitea_tree",
    "gitea_read_file",
    "gitea_search_code",
    "get_repo_summary",
  ],
  planner: [
    "read_web_page",
    "get_project_context",
    "update_environment",
    "propose_test_plan",
    "gitea_tree",
    "gitea_read_file",
    "gitea_search_code",
    "get_repo_summary",
  ],
  generator: [
    "read_web_page",
    "browser_open",
    "browser_click",
    "browser_read",
    "get_project_context",
    "get_run_context",
    "gitea_read_file",
    "gitea_tree",
    "save_test_code",
  ],
  healer: [
    "get_project_context",
    "get_run_context",
    "update_environment",
    "propose_test_plan",
    "read_web_page",
    "browser_open",
    "browser_read",
    "gitea_read_file",
    "gitea_tree",
  ],
};
