import http from "node:http";
import type { AddressInfo } from "node:net";
import type { ToolDefinition } from "../tool-types.js";
import {
  executeRuntimeTool,
  type RuntimeToolResult,
  type RuntimeToolSet,
} from "./runtime-tools.js";

const MCP_PROTOCOL_VERSION = "2025-06-18";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface RuntimeMcpServer {
  url: string;
  close(): Promise<void>;
}

function jsonRpcResult(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function jsonRpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

/**
 * Expose the current runtime's Pi ToolDefinitions over MCP Streamable HTTP so
 * the Codex app-server can call them as ordinary MCP tools. The server lives
 * inside the agent worker, so browser sessions, pending actions and event logs
 * share one process with the runtime.
 */
export async function startRuntimeMcpServer(
  toolSet: RuntimeToolSet,
  options: {
    gate?: Parameters<typeof executeRuntimeTool>[2]["gate"];
    onTerminate?: () => void;
  } = {},
): Promise<RuntimeMcpServer> {
  const toolsByName = new Map<string, ToolDefinition>(
    toolSet.tools.map((tool) => [tool.name, tool]),
  );
  const toolCatalog = toolSet.tools.map((tool) => ({
    name: tool.name,
    description: tool.description || tool.label || tool.name,
    inputSchema:
      tool.parameters && typeof tool.parameters === "object"
        ? tool.parameters
        : { type: "object", properties: {} },
  }));

  const server = http.createServer(async (req, res) => {
    const url = req.url ?? "/";
    if (!url.startsWith("/mcp")) {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.method === "GET") {
      // No server-initiated SSE stream; Streamable HTTP allows 405 here.
      res.writeHead(405, { allow: "POST, DELETE" });
      res.end();
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end();
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += String(chunk);
    let payload: JsonRpcRequest | JsonRpcRequest[];
    try {
      payload = JSON.parse(raw) as JsonRpcRequest | JsonRpcRequest[];
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify(jsonRpcError(null, -32700, "Parse error")));
      return;
    }
    const messages = Array.isArray(payload) ? payload : [payload];
    const responses: Array<Record<string, unknown>> = [];
    let hasNotification = false;
    for (const message of messages) {
      const id = message?.id;
      const method = message?.method ?? "";
      const params = message?.params ?? {};
      if (method === "initialize") {
        const requested =
          typeof params.protocolVersion === "string"
            ? params.protocolVersion
            : MCP_PROTOCOL_VERSION;
        responses.push(
          jsonRpcResult(id, {
            protocolVersion: requested,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "reintest", version: "1.0.0" },
          }),
        );
        continue;
      }
      if (!id && id !== 0) {
        // Notification (notifications/initialized, cancelled, ...).
        hasNotification = true;
        continue;
      }
      if (method === "ping") {
        responses.push(jsonRpcResult(id, {}));
        continue;
      }
      if (method === "tools/list") {
        responses.push(jsonRpcResult(id, { tools: toolCatalog }));
        continue;
      }
      if (method === "resources/list") {
        responses.push(jsonRpcResult(id, { resources: [] }));
        continue;
      }
      if (method === "prompts/list") {
        responses.push(jsonRpcResult(id, { prompts: [] }));
        continue;
      }
      if (method === "tools/call") {
        const toolName = typeof params.name === "string" ? params.name : "";
        const definition = toolsByName.get(toolName);
        if (!definition) {
          responses.push(
            jsonRpcResult(id, {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    ok: false,
                    error: "unknown_tool",
                    tool: toolName,
                  }),
                },
              ],
              isError: true,
            }),
          );
          continue;
        }
        const toolArgs =
          params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};
        const toolCallId =
          typeof params._meta === "object" &&
          params._meta &&
          typeof (params._meta as { callId?: unknown }).callId === "string"
            ? String((params._meta as { callId?: unknown }).callId)
            : undefined;
        let result: RuntimeToolResult;
        try {
          result = await executeRuntimeTool(definition, toolArgs, {
            workspaceDir: toolSet.workspaceDir,
            skillPaths: toolSet.skillPaths,
            gate: options.gate,
            onTerminate: options.onTerminate,
            toolCallId,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          result = {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  error: "tool_dispatch_failed",
                  message,
                }),
              },
            ],
            isError: true,
          };
        }
        responses.push(jsonRpcResult(id, result));
        continue;
      }
      responses.push(jsonRpcError(id, -32601, `Method not found: ${method}`));
    }

    if (responses.length === 0) {
      res.writeHead(hasNotification ? 202 : 200);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify(Array.isArray(payload) ? responses : responses[0]),
    );
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
