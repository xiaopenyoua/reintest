export type SlashCommandName = "setup" | "plan" | "run" | "failures" | "new";

export interface SlashCommandDefinition {
  name: SlashCommandName;
  description: string;
  /** Canonical instruction sent to the agent when the command needs a turn. */
  prompt: string;
  /** Placeholder shown after the command token (optional arguments). */
  argsPlaceholder: string;
}

export const SLASH_COMMANDS: SlashCommandDefinition[] = [
  {
    name: "setup",
    description: "了解应用并生成项目简介",
    prompt:
      "帮我了解这个应用，生成一份项目简介，并把探索到的页面、核心实体与业务流程写入探索笔记。",
    argsPlaceholder: "可补充要先了解的信息，直接发送开始",
  },
  {
    name: "plan",
    description: "基于探索证据规划测试",
    prompt: "帮我为这个项目规划测试，基于已有探索证据提交待审阅的测试用例提案。",
    argsPlaceholder: "可指定要重点规划的功能，直接发送规划主要流程",
  },
  {
    name: "run",
    description: "应用测试计划并运行",
    prompt: "请应用当前测试计划并运行其中的测试用例。",
    argsPlaceholder: "可补充运行前说明，直接发送开始运行",
  },
  {
    name: "failures",
    description: "分析失败用例并修复测试",
    prompt: "帮我分析最近一次运行中的失败用例，判断是产品问题还是用例问题，并给出修复方案。",
    argsPlaceholder: "可指定失败的用例名，直接发送处理全部失败用例",
  },
  {
    name: "new",
    description: "开始一个新会话",
    prompt: "",
    argsPlaceholder: "输入新会话的第一条消息，直接发送创建空会话",
  },
];

/** 创建项目页面只允许使用 /setup 指令。 */
export const NEW_PROJECT_SLASH_COMMANDS = SLASH_COMMANDS.filter(
  (command) => command.name === "setup",
);

const COMMAND_NAMES = new Set<string>(SLASH_COMMANDS.map((command) => command.name));

export function isSlashCommandName(value: string): value is SlashCommandName {
  return COMMAND_NAMES.has(value.toLowerCase());
}

export interface SlashCommandInput<T extends { name: string } = SlashCommandDefinition> {
  command: T;
  name: SlashCommandName;
  args: string;
}

/**
 * Parse a leading slash token (`/plan focus this page`) into a known command
 * and its optional trailing arguments. Unknown tokens return null.
 */
export function parseSlashCommandInput<T extends { name: string }>(
  value: string,
  commands: T[] = SLASH_COMMANDS as unknown as T[],
): SlashCommandInput<T> | null {
  const trimmed = value.trim();
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  const name = match?.[1]?.toLowerCase();
  if (!name) return null;
  const command = commands.find(
    (item) => item.name.toLowerCase() === name,
  );
  if (!command || !isSlashCommandName(command.name)) return null;
  return { command, name: command.name, args: (match?.[2] ?? "").trim() };
}

/**
 * Build the canonical task prompt for a command. Optional user arguments are
 * preserved as a clearly separated addendum; /new returns the first message.
 */
export function buildSlashCommandPrompt(name: SlashCommandName, args = ""): string {
  const command = SLASH_COMMANDS.find((item) => item.name === name);
  const trimmed = args.trim();
  if (!command) return trimmed;
  if (name === "new") return trimmed;
  if (!trimmed) return command.prompt;
  return `${command.prompt}\n\n用户补充说明：${trimmed}`;
}
