import type { AgentToolInfo } from "./agent-types.js";

/**
 * Selectable tools.
 *
 * Two kinds live here:
 * - platform tools implemented by Reintest (browser, plan, environment, ...);
 * - workspace tools supplied by the Pi runtime: the session working copy is
 *   inspected with Pi's own read/grep/find/ls and bash runs inside the
 *   per-session sandbox. They are listed so agent definitions can select them
 *   and the settings UI can render them.
 *
 * `list_agents` and `run_specialist` are intentionally absent: they are enabled
 * automatically when enabled subagents exist in the workspace registry.
 */
export const AGENT_TOOL_CATALOG: AgentToolInfo[] = [
  {
    name: "echo",
    label: "回声",
    description: "原样返回输入文本，用于验证工具循环。",
    category: "system",
  },
  {
    name: "create_project",
    label: "创建项目",
    description: "提交创建项目（需要用户确认），打开 Setup 面板。",
    category: "platform",
  },
  {
    name: "update_environment",
    label: "更新测试环境",
    description: "从对话创建或更新测试环境（地址、变量、测试账号），供探索与运行使用。",
    category: "platform",
  },
  {
    name: "request_secret",
    label: "安全输入凭据",
    description:
      "弹出安全卡片让用户直接输入测试账号密码：密码加密直存环境，不进入对话、事件或工具参数。",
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
    name: "get_project_info",
    label: "读取项目信息",
    description: "读取当前项目的名称、类型、状态、项目级指令与基础元数据。",
    category: "platform",
  },
  {
    name: "get_environment_info",
    label: "读取环境信息",
    description:
      "读取项目测试环境列表与当前环境的地址、安全变量、测试账号可用性（不返回密码明文）。",
    category: "platform",
  },
  {
    name: "get_repo_info",
    label: "读取代码仓信息",
    description: "读取最近关联代码仓的仓库名、默认分支、提交与摘要。",
    category: "platform",
  },
  {
    name: "list_test_cases",
    label: "列出项目用例",
    description:
      "获取项目当前全部生效用例的摘要：caseKey、标题、优先级、描述、分类；支持 category、search、includeSteps、limit、offset。",
    category: "platform",
  },
  {
    name: "get_test_case",
    label: "读取单条用例",
    description:
      "按 caseKey 读取单条用例的标题、描述、优先级、完整步骤与依赖/资源设置。",
    category: "platform",
  },
  {
    name: "get_test_case_code",
    label: "读取用例脚本",
    description: "按 caseKey 读取该用例当前编译出的 Playwright Python 脚本及生成时间。",
    category: "platform",
  },
  {
    name: "create_test_cases",
    label: "创建用例",
    description:
      "创建单个或批量用例（cases 数组，1 条即单个创建）；生成待用户确认的提案，不直接生效。",
    category: "platform",
  },
  {
    name: "update_test_cases",
    label: "修改用例",
    description:
      "修改单个或批量已有用例（cases 数组，1 条即单个修改）；生成待用户确认的提案，不直接生效。",
    category: "platform",
  },
  {
    name: "list_project_memory",
    label: "列出项目记忆目录",
    description:
      "列出项目记忆文件目录：按分类分组返回标题、状态、置信度、摘要、来源、版本、更新时间等元数据（不含正文）；支持 status、updatedAfter、limit。",
    category: "platform",
  },
  {
    name: "read_project_memory",
    label: "读取项目记忆文件",
    description:
      "按分类与标题读取单条项目记忆正文、摘要、置信度、来源指针与状态警告。",
    category: "platform",
  },
  {
    name: "write_project_memory",
    label: "写入项目记忆文件",
    description:
      "创建或更新单条项目记忆文件（按分类+标题）；可传 summary/confidence/sourceRef；写入经过确定性护栏，重复/受保护条目/配额限制会转为待确认提案；只记录已验证事实，不记录密钥。",
    category: "platform",
  },
  {
    name: "delete_project_memory",
    label: "归档项目记忆文件",
    description:
      "按分类与标题软归档单条项目记忆文件（不删除审计记录）；人工/系统条目不可由 Agent 归档。",
    category: "platform",
  },
  {
    name: "propose_project_memory",
    label: "提交项目记忆提案",
    description:
      "提交单条 proposed 项目记忆提案（仅接受 repair_lessons 分类）；只有用户在项目设置中确认后才会成为项目记忆。",
    category: "platform",
  },
  {
    name: "save_evidence_brief",
    label: "保存证据简报",
    description:
      "保存探索阶段的结构化 Evidence Brief（JSON 契约，服务端校验：目标/范围/覆盖清单/事实与引用/行为矩阵 behaviors/未验证项/建议关系与测试数据），写入会话工作区并记录事件，供用例编写阶段读取。",
    category: "platform",
  },
  {
    name: "get_evidence_brief",
    label: "读取证据简报",
    description:
      "从会话事件日志读取 Evidence Brief（按 briefId 或最新一份）；当工作区文件不可读时作为兜底。",
    category: "platform",
  },
  {
    name: "get_coverage_snapshot",
    label: "读取覆盖快照",
    description:
      "读取项目当前生效用例的覆盖快照（caseKey/标题/分类/步骤摘要，可选仓库历史测试资产只读清单），用于避免重复用例。",
    category: "platform",
  },
  {
    name: "declare_evidence_gap",
    label: "声明证据缺口",
    description:
      "在用浏览器或文件工具补充探索前，先声明本次补验的证据缺口（原因、目标、用例意图）；返回剩余调用与时间预算。",
    category: "platform",
  },
  {
    name: "verify_page_facts",
    label: "校验页面事实",
    description:
      "对 Evidence Brief 中的少量事实做同源只读校验（≤4 URL / ≤12 facts，约 30s）：返回 confirmed/conflict/unreachable/skipped；不证明可见性或可点击性。",
    category: "platform",
  },
  {
    name: "list_test_runs",
    label: "列出测试运行",
    description:
      "列出项目最近的测试运行（id、状态、时间、来源、总数/通过/失败数）；支持 status 与 limit。",
    category: "platform",
  },
  {
    name: "get_test_run",
    label: "读取单次运行",
    description:
      "读取单次运行的用例结果列表；支持 status（如 failed）、caseKey、limit、offset 过滤，返回失败摘要与分页信息。",
    category: "platform",
  },
  {
    name: "get_test_case_result",
    label: "读取用例运行结果",
    description:
      "读取单次运行中某条用例的完整失败信息（分类/签名/错误/原因/修复提示）、执行步骤、触点与产物。",
    category: "platform",
  },
  {
    name: "save_test_code",
    label: "保存测试脚本",
    description: "把已生成并自检过的 Playwright Python 脚本写入当前用例。",
    category: "platform",
  },
  {
    name: "browser",
    label: "浏览器（CDP）",
    description:
      "通过 CDP 驱动会话的真实浏览器：open / snapshot / click(ref) / type(ref) / screenshot；快照返回稳定元素 ref，步骤与截图实时推送到探索面板。",
    category: "web",
  },
  {
    name: "workspace_sync",
    label: "同步会话代码目录",
    description:
      "把项目关联仓库的指定分支下载/切换到当前会话的工作目录，并返回目录清单。",
    category: "code",
  },
  {
    name: "read",
    label: "读取文件",
    description: "读取会话工作目录中的文件内容。",
    category: "code",
  },
  {
    name: "grep",
    label: "搜索代码",
    description: "在会话工作目录中按正则搜索文件内容。",
    category: "code",
  },
  {
    name: "find",
    label: "查找文件",
    description: "在会话工作目录中按 glob 查找文件。",
    category: "code",
  },
  {
    name: "ls",
    label: "列出目录",
    description: "列出会话工作目录中的文件和子目录。",
    category: "code",
  },
  {
    name: "bash",
    label: "执行命令（沙箱）",
    description: "在会话专属沙箱容器内执行 shell 命令，只能访问本会话的工作目录。",
    category: "code",
  },
];

export const AGENT_TOOL_NAMES = AGENT_TOOL_CATALOG.map((tool) => tool.name);

/** Tools built by the Pi runtime itself against the session workspace. */
export const RUNTIME_TOOL_NAMES = new Set(["read", "grep", "find", "ls", "bash"]);

/** Everything that operates on the session workspace, including the sync tool. */
export const WORKSPACE_TOOL_NAMES = new Set([
  "workspace_sync",
  ...RUNTIME_TOOL_NAMES,
]);

/** Read-only workspace tools, safe for every specialist that inspects code. */
export const WORKSPACE_READ_TOOLS = [
  "workspace_sync",
  "read",
  "grep",
  "find",
  "ls",
];

/**
 * Tool groups shared across agents. Assignments are explicit per agent so a
 * new platform tool is never silently granted to every default agent.
 */
const PROJECT_META_READ_TOOLS = [
  "get_project_info",
  "get_environment_info",
  "get_repo_info",
];

const CASE_LIST_READ_TOOLS = ["list_test_cases", "get_test_case"];
const CASE_CODE_READ_TOOLS = ["get_test_case_code"];
const RUN_READ_TOOLS = [
  "list_test_runs",
  "get_test_run",
  "get_test_case_result",
];
const MEMORY_READ_TOOLS = ["list_project_memory", "read_project_memory"];

/**
 * Authoring control plane (conversational entry). It owns project, environment
 * and credential writes plus active project-memory curation, and reads all
 * platform evidence, but delegates case authoring and script authoring to
 * specialists. `echo` remains an opt-in debug tool for workspace custom agents.
 */
export const DEFAULT_ORCHESTRATOR_TOOLS = [
  "create_project",
  "update_environment",
  "request_secret",
  "AskUserQuestion",
  "control_panel",
  ...PROJECT_META_READ_TOOLS,
  ...CASE_LIST_READ_TOOLS,
  ...CASE_CODE_READ_TOOLS,
  ...RUN_READ_TOOLS,
  ...MEMORY_READ_TOOLS,
  "write_project_memory",
  "delete_project_memory",
  "browser",
];

/**
 * Execution-plane agents share project context/environment/case/run evidence
 * read-only. Even if an execution agent definition lists one of these tools,
 * runtime selection strips them so execution can never mutate project,
 * environment, cases or memory.
 */
export const EXECUTION_FORBIDDEN_TOOLS = new Set([
  "create_project",
  "update_environment",
  "request_secret",
  "AskUserQuestion",
  "control_panel",
  "create_test_cases",
  "update_test_cases",
  "write_project_memory",
  "delete_project_memory",
  "propose_project_memory",
]);

const EXECUTION_READ_TOOLS = [
  ...PROJECT_META_READ_TOOLS,
  ...CASE_LIST_READ_TOOLS,
  ...CASE_CODE_READ_TOOLS,
  ...MEMORY_READ_TOOLS,
  ...RUN_READ_TOOLS,
];

/** Tools every execution orchestrator starts with. */
export const DEFAULT_EXECUTION_ORCHESTRATOR_TOOLS = [
  ...EXECUTION_READ_TOOLS,
  "browser",
  ...WORKSPACE_READ_TOOLS,
];

export const DEFAULT_SPECIALIST_TOOLS: Record<string, string[]> = {
  executor: [
    ...EXECUTION_READ_TOOLS,
    "browser",
    ...WORKSPACE_READ_TOOLS,
  ],
  discovery: [
    "browser",
    ...PROJECT_META_READ_TOOLS,
    ...CASE_LIST_READ_TOOLS,
    ...MEMORY_READ_TOOLS,
    "write_project_memory",
    "delete_project_memory",
    "save_evidence_brief",
    ...WORKSPACE_TOOL_NAMES,
  ],
  planner: [
    "browser",
    ...PROJECT_META_READ_TOOLS,
    ...CASE_LIST_READ_TOOLS,
    ...MEMORY_READ_TOOLS,
    "create_test_cases",
    "update_test_cases",
    "get_evidence_brief",
    "get_coverage_snapshot",
    "declare_evidence_gap",
    "verify_page_facts",
    ...WORKSPACE_READ_TOOLS,
  ],
  generator: [
    "browser",
    ...EXECUTION_READ_TOOLS,
    "save_test_code",
    ...WORKSPACE_READ_TOOLS,
  ],
  healer: [
    ...PROJECT_META_READ_TOOLS,
    ...CASE_LIST_READ_TOOLS,
    ...CASE_CODE_READ_TOOLS,
    ...RUN_READ_TOOLS,
    ...MEMORY_READ_TOOLS,
    "update_test_cases",
    "save_test_code",
    "propose_project_memory",
    "browser",
    ...WORKSPACE_READ_TOOLS,
  ],
  "requirements-analyst": [
    "browser",
    ...PROJECT_META_READ_TOOLS,
    ...CASE_LIST_READ_TOOLS,
    ...MEMORY_READ_TOOLS,
    "get_evidence_brief",
    "write_project_memory",
    ...WORKSPACE_READ_TOOLS,
  ],
  "coverage-reviewer": [
    ...PROJECT_META_READ_TOOLS,
    ...CASE_LIST_READ_TOOLS,
    "get_evidence_brief",
    "get_coverage_snapshot",
    ...MEMORY_READ_TOOLS,
    ...WORKSPACE_READ_TOOLS,
  ],
  diagnostician: [
    "browser",
    ...PROJECT_META_READ_TOOLS,
    ...CASE_LIST_READ_TOOLS,
    ...CASE_CODE_READ_TOOLS,
    ...RUN_READ_TOOLS,
    ...MEMORY_READ_TOOLS,
    "get_evidence_brief",
    ...WORKSPACE_READ_TOOLS,
  ],
  "data-designer": [
    "browser",
    ...PROJECT_META_READ_TOOLS,
    ...CASE_LIST_READ_TOOLS,
    ...MEMORY_READ_TOOLS,
    "get_evidence_brief",
    ...WORKSPACE_READ_TOOLS,
  ],
  "code-exporter": [
    ...EXECUTION_READ_TOOLS,
    ...WORKSPACE_READ_TOOLS,
  ],
  "script-fixer": [
    "browser",
    ...EXECUTION_READ_TOOLS,
    "save_test_code",
    ...WORKSPACE_READ_TOOLS,
  ],
  "page-scout": [
    "browser",
    ...EXECUTION_READ_TOOLS,
    ...WORKSPACE_READ_TOOLS,
  ],
};
