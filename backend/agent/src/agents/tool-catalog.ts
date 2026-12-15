import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import {
  createAskUserQuestionTool,
  createControlPanelTool,
  createCreateEnvironmentTool,
  createGetProjectContextTool,
  createGetRunContextTool,
  createProposeTestPlanTool,
  createSaveTestCodeTool,
  createUpdateEnvironmentTool,
  echoTool,
} from "../tools.js";
import { createBrowserTool } from "../browser-tool.js";
import { createWorkspaceSyncTool } from "../workspace-tools.js";

/** All platform tools, keyed by the name an agent definition stores. */
export function createPlatformTools(
  sessionId: string,
): Map<string, ToolDefinition> {
  const tools: ToolDefinition[] = [
    echoTool,
    createCreateEnvironmentTool(sessionId),
    createAskUserQuestionTool(sessionId),
    createControlPanelTool(sessionId),
    createGetProjectContextTool(sessionId),
    createGetRunContextTool(sessionId),
    createProposeTestPlanTool(sessionId),
    createSaveTestCodeTool(sessionId),
    createUpdateEnvironmentTool(sessionId),
    createBrowserTool(sessionId),
    createWorkspaceSyncTool(sessionId),
  ];
  return new Map(tools.map((tool) => [tool.name, tool]));
}

export function selectPlatformTools(
  available: Map<string, ToolDefinition>,
  names: string[],
): ToolDefinition[] {
  const selected: ToolDefinition[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) continue;
    const tool = available.get(name);
    if (!tool) continue;
    seen.add(name);
    selected.push(tool);
  }
  return selected;
}
