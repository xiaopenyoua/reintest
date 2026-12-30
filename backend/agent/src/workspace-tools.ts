import { Type } from "typebox";
import type { ToolDefinition } from "./tool-types.js";
import { syncSessionWorkspace } from "./workspace.js";

const params = Type.Object({
  branch: Type.Optional(
    Type.String({
      minLength: 1,
      description:
        "Branch to download or switch to. Omit to use the repository's default branch.",
    }),
  ),
});

export function createWorkspaceSyncTool(sessionId: string): ToolDefinition<typeof params> {
  return {
    name: "workspace_sync",
    label: "Sync the session workspace",
    description:
      "Download the project's linked repository at the chosen branch into the shared project `.codex/inputs/repo` snapshot, or switch it to another branch. The branch is required on the first sync and must come from the conversation; if it is unclear, ask the user first. Later calls may omit it to keep the current branch.",
    parameters: params,
    async execute(_toolCallId, toolParams) {
      try {
        const result = await syncSessionWorkspace(sessionId, toolParams.branch ?? null);
        const text = [
          result.created ? "Workspace created." : "Workspace updated.",
          result.text,
          "The repository snapshot is shared by all sessions of this project under inputs/repo. Use read/grep/find/ls to inspect it, and bash for git or project commands (sandboxed, workspace-only).",
        ].join("\n\n");
        return {
          content: [{ type: "text", text }],
          details: {
            ok: true,
            branch: result.branch,
            repoFullName: result.repoFullName,
            commitSha: result.commitSha,
            created: result.created,
          },
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `同步代码目录失败：${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          details: { ok: false, branch: toolParams.branch ?? null },
          isError: true,
        } as never;
      }
    },
  };
}
