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
    name: "request_heal",
    label: "准备 Healer 任务",
    description:
      "对失败用例执行确定性的修复准备层（失败分类、轮次预算、用例级锁），返回证据包；随后由主 Agent 调用 Healer。",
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
    name: "write_project_context",
    label: "写入项目上下文",
    description:
      "把已验证的项目事实（路由、账号、业务规则、测试数据、已知问题）写入项目上下文，作为后续所有 Agent 的记忆。",
    category: "platform",
  },
  {
    name: "propose_context_entry",
    label: "提交上下文提案",
    description:
      "把修复经验作为上下文提案提交；只有用户在项目设置中确认后才会成为项目记忆。",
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
 * The orchestrator is the conversational control plane: it owns project /
 * environment / credential / plan-approval tools, but delegates plan authoring
 * (propose_test_plan) and script authoring (save_test_code) to specialists.
 * Workspace inspection and context proposals also stay with specialists.
 */
const ORCHESTRATOR_EXCLUDED_TOOLS = new Set([
  ...WORKSPACE_TOOL_NAMES,
  "propose_context_entry",
  "propose_test_plan",
  "save_test_code",
]);

/** Tools every authoring orchestrator starts with. */
export const DEFAULT_ORCHESTRATOR_TOOLS = AGENT_TOOL_NAMES.filter(
  (name) => !ORCHESTRATOR_EXCLUDED_TOOLS.has(name),
);

/**
 * Execution-plane agents share project context/environment read-only. Even if
 * an execution agent definition lists one of these tools, runtime selection
 * strips them so execution can never mutate project, environment or plans.
 */
export const EXECUTION_FORBIDDEN_TOOLS = new Set([
  "create_project",
  "update_environment",
  "request_secret",
  "AskUserQuestion",
  "control_panel",
  "request_heal",
  "propose_test_plan",
  "write_project_context",
  "propose_context_entry",
]);

/** Tools every execution orchestrator starts with. */
export const DEFAULT_EXECUTION_ORCHESTRATOR_TOOLS = [
  "get_project_context",
  "get_run_context",
  "browser",
  "save_test_code",
  ...WORKSPACE_READ_TOOLS,
];

export const DEFAULT_SPECIALIST_TOOLS: Record<string, string[]> = {
  executor: [
    "get_project_context",
    "get_run_context",
    "browser",
    "save_test_code",
    ...WORKSPACE_READ_TOOLS,
  ],
  discovery: [
    "browser",
    "get_project_context",
    "write_project_context",
    ...WORKSPACE_TOOL_NAMES,
  ],
  planner: [
    "browser",
    "get_project_context",
    "propose_test_plan",
    ...WORKSPACE_READ_TOOLS,
  ],
  generator: [
    "browser",
    "get_project_context",
    "get_run_context",
    "save_test_code",
    ...WORKSPACE_READ_TOOLS,
  ],
  healer: [
    "get_project_context",
    "get_run_context",
    "propose_test_plan",
    "propose_context_entry",
    "browser",
    ...WORKSPACE_READ_TOOLS,
  ],
};
