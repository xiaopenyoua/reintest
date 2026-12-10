import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { AgentSummary } from "@reintest/shared";

const DEFAULT_DESCRIPTION =
  "Delegate a sub-task to an isolated specialist agent and receive its concise result. Roles follow the Playwright Test Agents pipeline: discovery (inspect pages/repos), planner (produce a test plan via propose_test_plan), generator (turn the plan into verified Playwright Test code), healer (diagnose a failed run and repair the test plan).";
const DEFAULT_KEYS = ["discovery", "planner", "generator", "healer"];

export function createDelegationTool(
  children: AgentSummary[],
  dispatch: (key: string, task: string) => Promise<string>,
): ToolDefinition {
  const keyList = children.map((child) => child.key);
  const literals = keyList.map((key) => Type.Literal(key));
  const roleSchema =
    literals.length > 1 ? Type.Union(literals) : literals[0] ?? Type.String();
  const params = Type.Object({
    role: roleSchema,
    task: Type.String({ minLength: 1, maxLength: 12_000 }),
  });
  const roster = children
    .map((child) => `- ${child.key}: ${child.description || child.name}`)
    .join("\n");
  const isDefaultRoster =
    keyList.length === DEFAULT_KEYS.length &&
    keyList.every((key, index) => key === DEFAULT_KEYS[index]);

  return {
    name: "run_specialist",
    label: "Run specialist agent",
    description:
      isDefaultRoster
        ? DEFAULT_DESCRIPTION
        : `Delegate a focused sub-task to an isolated specialist agent and receive its concise result. ` +
          `Available specialists:\n${roster}`,
    parameters: params,
    async execute(_toolCallId, rawParams) {
      const params = rawParams as { role: string; task: string };
      const role = String(params.role);
      const task = String(params.task).trim();
      if (!task) {
        return {
          content: [{ type: "text", text: "Specialist task is empty." }],
          details: { ok: false, role },
          isError: true,
        } as never;
      }
      try {
        const text = await dispatch(role, task);
        return {
          content: [
            {
              type: "text",
              text: text.trim() || "Specialist finished without a written result.",
            },
          ],
          details: { ok: true, role },
        } as never;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          content: [{ type: "text", text: `Specialist failed: ${message}` }],
          details: { ok: false, role, error: message },
          isError: true,
        } as never;
      }
    },
  };
}
