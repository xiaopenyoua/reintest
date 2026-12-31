import type { ToolDefinition } from "../tool-types.js";
import {
  createAskUserQuestionTool,
  createControlPanelTool,
  createCreateProjectTool,
  createCreateTestCasesTool,
  createGetEnvironmentInfoTool,
  createGetProjectInfoTool,
  createGetRepoInfoTool,
  createGetTestCaseCodeTool,
  createGetTestCaseResultTool,
  createGetTestCaseTool,
  createGetTestRunTool,
  createListTestCasesTool,
  createListTestRunsTool,
  createRequestSecretTool,
  createSaveTestCodeTool,
  createUpdateEnvironmentTool,
  createUpdateTestCasesTool,
  echoTool,
} from "../tools.js";
import { createBrowserTool } from "../browser-tool.js";
import { createRenderA2UITool } from "../a2ui.js";
import { createWorkspaceSyncTool } from "../workspace-tools.js";
import { createReadExplorationNotesTool, createWriteExplorationNotesTool } from "../notes-tools.js";
import {
  createDeleteProjectMemoryTool,
  createListProjectMemoryTool,
  createProposeProjectMemoryTool,
  createReadProjectMemoryTool,
  createWriteProjectMemoryTool,
} from "../context-tools.js";
import {
  createGetTestDesignStatusTool,
  createRecordBehaviorsTool,
  createRecordCleanupTool,
  createRecordInventoryTool,
  createRecordSlicePlanTool,
  createRecordUnderstandingTool,
} from "../test-design/tools.js";
import { createGetCoverageSnapshotTool } from "../coverage-tools.js";

/** All platform tools, keyed by the name an agent definition stores. */
export function createPlatformTools(
  sessionId: string,
  agentKey = "orchestrator",
  browserKey = sessionId,
  agentRunId?: string | null,
  options: { healMode?: boolean } = {},
): Map<string, ToolDefinition> {
  // Heal turns are handled by the main orchestrator loop; the update-case and
  // save-script tools keep the stricter repair-mode guards (assertion strength,
  // proposal attachment) that were previously keyed on the specialist role.
  const repairKey = options.healMode ? "healer" : agentKey;
  const tools: ToolDefinition[] = [
    echoTool,
    createCreateProjectTool(sessionId),
    createAskUserQuestionTool(sessionId),
    createControlPanelTool(sessionId),
    createGetProjectInfoTool(sessionId),
    createGetEnvironmentInfoTool(sessionId),
    createGetRepoInfoTool(sessionId),
    createListTestCasesTool(sessionId),
    createGetTestCaseTool(sessionId),
    createGetTestCaseCodeTool(sessionId),
    createCreateTestCasesTool(sessionId, agentKey),
    createUpdateTestCasesTool(sessionId, repairKey),
    createListTestRunsTool(sessionId),
    createGetTestRunTool(sessionId),
    createGetTestCaseResultTool(sessionId),
    createListProjectMemoryTool(sessionId),
    createReadProjectMemoryTool(sessionId),
    createWriteProjectMemoryTool(sessionId, agentKey, agentRunId),
    createDeleteProjectMemoryTool(sessionId, agentKey),
    createProposeProjectMemoryTool(sessionId, agentKey, agentRunId),
    createRecordInventoryTool(sessionId),
    createRecordBehaviorsTool(sessionId),
    createRecordCleanupTool(sessionId),
    createRecordUnderstandingTool(sessionId),
    createRecordSlicePlanTool(sessionId),
    createGetTestDesignStatusTool(sessionId),
    createGetCoverageSnapshotTool(sessionId),
    createSaveTestCodeTool(sessionId, repairKey),
    createUpdateEnvironmentTool(sessionId),
    createRequestSecretTool(sessionId),
    createBrowserTool(sessionId, browserKey, agentKey),
    createWorkspaceSyncTool(sessionId),
    createWriteExplorationNotesTool(sessionId),
    createReadExplorationNotesTool(sessionId),
    createRenderA2UITool(sessionId, agentKey),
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
