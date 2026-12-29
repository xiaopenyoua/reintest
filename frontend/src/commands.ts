import type { SlashCommand } from "./components/Composer";

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: "setup", description: "了解应用，生成项目简介", prompt: "帮我了解这个应用，生成一份项目简介" },
  { name: "plan", description: "根据代码规划测试", prompt: "帮我为这个项目规划测试" },
  { name: "run", description: "应用并运行当前计划", prompt: "请应用并运行当前的测试计划" },
  { name: "failures", description: "分析失败原因并修复测试", prompt: "帮我分析一下最近的失败用例，判断是产品问题还是用例问题" },
  { name: "new", description: "开始一个新会话", prompt: "" },
];

/** 创建项目页面只允许使用 /setup 指令。 */
export const NEW_PROJECT_SLASH_COMMANDS = SLASH_COMMANDS.filter(
  (command) => command.name === "setup",
);

/**
 * 解析以完整指令 token 开头的输入（例如 "/plan" 或 "/plan xxx"）。
 * 仅当 token 命中已知指令时返回指令，否则返回 null（按普通文本处理）。
 */
export function parseSlashCommand(
  value: string,
  commands: SlashCommand[] = SLASH_COMMANDS,
): SlashCommand | null {
  const match = /^\/([^\s]+)(?:\s|$)/.exec(value.trim());
  const name = match?.[1]?.toLowerCase();
  if (!name) return null;
  return commands.find((command) => command.name === name) ?? null;
}
