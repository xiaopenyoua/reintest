import type { SlashCommand } from "./components/Composer";
import {
  NEW_PROJECT_SLASH_COMMANDS as SHARED_NEW_PROJECT_SLASH_COMMANDS,
  SLASH_COMMANDS as SHARED_SLASH_COMMANDS,
  buildSlashCommandPrompt,
  parseSlashCommandInput,
} from "@reintest/shared";

export const SLASH_COMMANDS: SlashCommand[] = SHARED_SLASH_COMMANDS;

/** 创建项目页面只允许使用 /setup 指令。 */
export const NEW_PROJECT_SLASH_COMMANDS: SlashCommand[] =
  SHARED_NEW_PROJECT_SLASH_COMMANDS;

/**
 * 解析以完整指令 token 开头的输入（例如 "/plan" 或 "/plan xxx"）。
 * 仅当 token 命中已知指令时返回指令，否则返回 null（按普通文本处理）。
 */
export function parseSlashCommand(
  value: string,
  commands: SlashCommand[] = SLASH_COMMANDS,
): SlashCommand | null {
  const parsed = parseSlashCommandInput(value, commands);
  if (!parsed) return null;
  return parsed.command;
}

/** 提取指令 token 之后的自然语言补充说明（例如 "/failures 登录用例" → "登录用例"）。 */
export function slashCommandArgs(value: string): string {
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(value.trim());
  return (match?.[2] ?? "").trim();
}

export { buildSlashCommandPrompt };
