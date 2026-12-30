import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ToolDefinition } from "../tool-types.js";
import { createWorkspaceToolDefinitions } from "../workspace-file-tools.js";
import {
  AGENT_SKILL_CATALOG,
  EXECUTION_FORBIDDEN_TOOLS,
  skillsForAgentKey,
} from "@reintest/shared";
import { isAllowedPath } from "../policy.js";
import { createPlatformTools, selectPlatformTools } from "./tool-catalog.js";
import { createDelegationTool, createListAgentsTool } from "./delegation-tool.js";
import { skillPathsForAgentKey } from "./skills.js";
import { redactSecrets } from "./event-utils.js";
import {
  canDelegate,
  resolveAvailableAgents,
  type CreateRuntimeInput,
} from "./runtime.js";

const SKILLS_ROOT = fileURLToPath(new URL("../../skills/", import.meta.url));
const PATH_TOOLS = new Set(["read", "grep", "find", "ls"]);

export interface RuntimeToolSet {
  tools: ToolDefinition[];
  workspaceDir: string;
  skillPaths: string[];
  systemPrompt: string;
  sessionId: string;
}

export interface RuntimeToolResult {
  content: Array<Record<string, unknown>>;
  isError: boolean;
}

export function buildSkillCatalog(
  agentKey: string,
  options: { projectSkills?: boolean } = {},
): string {
  const lines: string[] = [];
  for (const key of skillsForAgentKey(agentKey)) {
    const info = AGENT_SKILL_CATALOG.find((skill) => skill.key === key);
    const path = options.projectSkills
      ? `skills/${key}/SKILL.md`
      : join(SKILLS_ROOT, key, "SKILL.md");
    lines.push(
      `- ${info?.name ?? key} (${key}): ${info?.description ?? ""}\n  SKILL.md: ${path}`,
    );
  }
  if (!lines.length) return "";
  return `\n\n<available_skills>\n${lines.join("\n")}\n</available_skills>`;
}

/**
 * Assemble the same minimal-permission tool set used by every runtime:
 * selected platform tools + workspace file tools + optional delegation tools.
 */
export function buildRuntimeToolSet(
  input: CreateRuntimeInput,
  workspaceDir: string,
  systemPrompt: string,
): RuntimeToolSet {
  const allowedToolNames =
    input.definition.system === "execution"
      ? input.definition.tools.filter(
          (name) => !EXECUTION_FORBIDDEN_TOOLS.has(name),
        )
      : input.definition.tools;
  const browserKey = input.agentRunId
    ? `${input.sessionId}:${input.agentRunId}`
    : input.sessionId;
  const platformTools = createPlatformTools(
    input.sessionId,
    input.definition.key,
    browserKey,
    input.agentRunId ?? null,
  );
  const selected = selectPlatformTools(platformTools, allowedToolNames);
  const workspaceTools = createWorkspaceToolDefinitions(
    workspaceDir,
    allowedToolNames,
    input.sessionId,
  );
  const children =
    !input.disableDelegation && canDelegate(input)
      ? resolveAvailableAgents({ definition: input.definition, agents: input.agents })
      : [];
  const activeDelegates = new Map<string, number>();
  const delegateDependencies: Record<string, string[]> = {
    planner: ["discovery"],
    "coverage-reviewer": ["planner"],
  };
  const tools: ToolDefinition[] =
    children.length && input.onDelegate
      ? [
          ...selected,
          ...workspaceTools,
          createListAgentsTool(children),
          createDelegationTool(children, (key, task) => {
            const child = children.find((item) => item.key === key);
            if (!child) {
              return Promise.resolve({
                runId: "",
                agentKey: key,
                ok: false,
                status: "error" as const,
                summary: "",
                error: `Unknown or disabled subagent: ${key}`,
                durationMs: 0,
              });
            }
            const blocking = (delegateDependencies[key] ?? []).find(
              (dependency) => (activeDelegates.get(dependency) ?? 0) > 0,
            );
            if (blocking) {
              return Promise.resolve({
                runId: "",
                agentKey: key,
                ok: false,
                status: "error" as const,
                summary: "",
                error: `Dependency violation: ${key} depends on ${blocking}; wait for ${blocking} to finish before delegating ${key} (do not run them in parallel).`,
                durationMs: 0,
              });
            }
            activeDelegates.set(key, (activeDelegates.get(key) ?? 0) + 1);
            return Promise.resolve()
              .then(() => input.onDelegate!(child, task))
              .finally(() => {
                const remaining = (activeDelegates.get(key) ?? 1) - 1;
                if (remaining <= 0) activeDelegates.delete(key);
                else activeDelegates.set(key, remaining);
              });
          }),
        ]
      : [...selected, ...workspaceTools];
  return {
    tools,
    workspaceDir,
    skillPaths: skillPathsForAgentKey(input.definition.key),
    systemPrompt,
    sessionId: input.sessionId,
  };
}

export function resultToMcpContent(result: unknown): Array<Record<string, unknown>> {
  const content = (result as { content?: unknown })?.content;
  if (!Array.isArray(content)) return [];
  const mapped: Array<Record<string, unknown>> = [];
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const record = part as Record<string, unknown>;
    if (record.type === "text" && typeof record.text === "string") {
      mapped.push({ type: "text", text: redactSecrets(record.text) });
    } else if (record.type === "image" && typeof record.data === "string") {
      mapped.push({
        type: "image",
        data: record.data,
        mimeType: typeof record.mimeType === "string" ? record.mimeType : "image/png",
      });
    } else if (typeof record.text === "string") {
      mapped.push({ type: "text", text: redactSecrets(record.text) });
    }
  }
  return mapped;
}

export async function executeRuntimeTool(
  definition: ToolDefinition,
  args: Record<string, unknown>,
  context: {
    workspaceDir: string;
    skillPaths: string[];
    sessionId?: string;
    gate?: CreateRuntimeInput["toolCallGate"];
    onTerminate?: () => void;
    signal?: AbortSignal;
    toolCallId?: string;
    threadId?: string;
    primaryThreadId?: string | null;
    restrictReadOnly?: boolean;
  },
): Promise<RuntimeToolResult> {
  const gate = context.gate?.(definition.name, args);
  if (gate) {
    if (gate.terminate) context.onTerminate?.();
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: false,
            error: "tool_blocked",
            tool: definition.name,
            reason: gate.reason,
            terminate: Boolean(gate.terminate),
          }),
        },
      ],
      isError: true,
    };
  }
  if (PATH_TOOLS.has(definition.name)) {
    const targetPath = (args as { path?: unknown }).path;
    if (
      targetPath !== undefined &&
      !(await isAllowedPath(
        context.workspaceDir,
        context.skillPaths,
        targetPath,
        context.sessionId,
      ))
    ) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: false,
              error: "path_outside_workspace",
              path: String(targetPath),
            }),
          },
        ],
        isError: true,
      };
    }
  }
  try {
    const result = await definition.execute(
      context.toolCallId ?? `mcp_${randomUUID()}`,
      args as never,
      context.signal,
      undefined,
      {
        threadId: context.threadId,
        primaryThreadId: context.primaryThreadId ?? null,
        restrictReadOnly: context.restrictReadOnly === true,
      } as never,
    );
    const content = resultToMcpContent(result);
    return {
      content:
        content.length > 0
          ? content
          : [{ type: "text", text: JSON.stringify({ ok: true }) }],
      isError: Boolean((result as { isError?: unknown } | undefined)?.isError),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: false,
            error: "tool_execution_failed",
            tool: definition.name,
            message,
          }),
        },
      ],
      isError: true,
    };
  }
}
