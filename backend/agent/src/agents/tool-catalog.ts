import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import {
  createAskUserQuestionTool,
  createControlPanelTool,
  createCreateProjectTool,
  createGetProjectContextTool,
  createGetRunContextTool,
  createProposeTestPlanTool,
  createRequestSecretTool,
  createSaveTestCodeTool,
  createUpdateEnvironmentTool,
  echoTool,
} from "../tools.js";
import { createBrowserTool } from "../browser-tool.js";
import { createWorkspaceSyncTool } from "../workspace-tools.js";
import {
  createProposeContextEntryTool,
  createWriteProjectContextTool,
} from "../context-tools.js";
import { createRequestHealTool } from "../heal-tool.js";

/** All platform tools, keyed by the name an agent definition stores. */
export function createPlatformTools(
  sessionId: string,
  agentKey = "orchestrator",
  browserKey = sessionId,
): Map<string, ToolDefinition> {
  const tools: ToolDefinition[] = [
    echoTool,
    createCreateProjectTool(sessionId),
    createAskUserQuestionTool(sessionId),
    createControlPanelTool(sessionId),
    createGetProjectContextTool(sessionId),
    createGetRunContextTool(sessionId),
    createRequestHealTool(sessionId),
    createProposeTestPlanTool(sessionId),
    createSaveTestCodeTool(sessionId),
    createUpdateEnvironmentTool(sessionId),
    createRequestSecretTool(sessionId),
    createBrowserTool(sessionId, browserKey),
    createWorkspaceSyncTool(sessionId),
    createWriteProjectContextTool(sessionId, agentKey),
    createProposeContextEntryTool(sessionId, agentKey),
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
