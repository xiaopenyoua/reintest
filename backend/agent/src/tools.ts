import { randomUUID } from "node:crypto";
import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

const echoParams = Type.Object({
  text: Type.String(),
});

export const echoTool: ToolDefinition<typeof echoParams> = {
  name: "echo",
  label: "Echo",
  description: "Echo the given text back. Use this to verify the tool loop.",
  parameters: echoParams,
  async execute(_toolCallId, params) {
    return {
      content: [{ type: "text", text: params.text }],
      details: { echoed: true },
    };
  },
};

const createProjectParams = Type.Object({
  name: Type.String(),
  baseUrl: Type.String(),
});

export const createProjectTool: ToolDefinition<typeof createProjectParams> = {
  name: "create_project",
  label: "Create project",
  description:
    "Create a project after the user confirms. Only call when the name and base URL are known.",
  parameters: createProjectParams,
  async execute(toolCallId, params, _signal, _onUpdate, ctx) {
    const pendingActionId = randomUUID();
    console.log("[agent] pending action", {
      pendingActionId,
      toolCallId,
      sessionId: ctx.sessionManager.getSessionId(),
      params,
    });
    return {
      content: [
        {
          type: "text",
          text: `Awaiting user confirmation (action ${pendingActionId}). Do not retry; stop and let the user confirm.`,
        },
      ],
      details: { pendingActionId, status: "proposed" },
    };
  },
};
