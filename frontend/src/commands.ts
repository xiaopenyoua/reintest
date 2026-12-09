import type { SlashCommand } from "./components/Composer";

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: "setup", description: "了解应用，生成项目简介", prompt: "帮我了解这个应用，生成一份项目简介" },
  { name: "plan", description: "制定首批测试", prompt: "帮我为这个项目规划测试" },
  { name: "run", description: "应用并运行当前计划", prompt: "请应用并运行当前的测试计划" },
  { name: "failures", description: "分析最近的失败用例", prompt: "帮我分析一下最近的失败用例，判断是产品问题还是用例问题" },
];
