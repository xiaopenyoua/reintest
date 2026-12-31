import http from "node:http";
import type { AddressInfo } from "node:net";
import type { ToolDefinition } from "../tool-types.js";
import {
  executeRuntimeTool,
  type RuntimeToolResult,
  type RuntimeToolSet,
} from "./runtime-tools.js";

const MCP_PROTOCOL_VERSION = "2025-06-18";
const MCP_SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-06-18", "2025-03-26"]);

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
 * Expose the current runtime's ToolDefinitions over MCP Streamable HTTP so
 * the Codex app-server can call them as ordinary MCP tools. The server lives
 * inside the agent worker, so browser sessions, pending actions and event logs
 * share one process with the runtime.
 */
/**
 * Hard ceiling for one MCP tool call. Tool implementations are supposed to
 * bound their own awaits, but a stuck browser call must not freeze the whole
 * session: past this budget the model gets an error result and the turn can
 * continue. Aborting the controller here would suppress the response (the
 * handler skips aborted calls), so the call is left to settle on its own.
 */
/**
 * Hard ceiling for tools that drive the live browser. Their awaits are
 * supposed to be bounded, but a stuck browser call must not freeze the whole
 * session: past this budget the model gets an error result and the turn can
 * continue. Aborting the controller here would suppress the response (the
 * handler skips aborted calls), so the call is left to settle on its own.
 *
 * Only `browser` is capped on purpose: `native_wait` legitimately blocks while
 * subagents work, and the user-facing tools (request_secret / AskUserQuestion
 * / render_a2ui) return immediately after posting a card — the wait for the
 * user happens after the turn ends and is never timed out.
 */
const TOOL_CALL_TIMEOUTS_MS: Record<string, number> = {
  browser: (() => {
    const raw = Number(
      process.env.AGENT_BROWSER_TOOL_TIMEOUT_MS ?? process.env.AGENT_TOOL_TIMEOUT_MS,
    );
    return Number.isFinite(raw) && raw > 0 ? raw : 300_000;
  })(),
};

const NATIVE_SUBAGENT_DENY_TOOLS = new Set([
  "record_inventory",
  "record_behaviors",
  "record_cleanup",
  "record_understanding",
  "record_slice_plan",
  "create_test_cases",
  "update_test_cases",
  "save_test_code",
  "create_project",
  "update_environment",
  "request_secret",
  "AskUserQuestion",
  "render_a2ui",
  "control_panel",
  "write_exploration_notes",
  "write_project_memory",
  "delete_project_memory",
  "propose_project_memory",
]);

export async function startRuntimeMcpServer(
  toolSet: RuntimeToolSet,
  options: {
    gate?: Parameters<typeof executeRuntimeTool>[2]["gate"];
    onTerminate?: () => void;
    getPrimaryThreadId?: () => string | null;
    subagentReadOnly?: boolean;
  } = {},
): Promise<RuntimeMcpServer> {
  const toolsByName = new Map<string, ToolDefinition>(
    toolSet.tools.map((tool) => [tool.name, tool]),
  );
  const activeCalls = new Map<string, AbortController>();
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
      if (method === "notifications/cancelled") {
        const requestId =
          typeof params.requestId === "string" || typeof params.requestId === "number"
            ? String(params.requestId)
            : "";
        if (requestId) activeCalls.get(requestId)?.abort();
        hasNotification = true;
        continue;
      }
      if (method === "initialize") {
        const requested =
          typeof params.protocolVersion === "string"
            ? params.protocolVersion
            : MCP_PROTOCOL_VERSION;
        const protocolVersion = MCP_SUPPORTED_PROTOCOL_VERSIONS.has(requested)
          ? requested
          : MCP_PROTOCOL_VERSION;
        responses.push(
          jsonRpcResult(id, {
            protocolVersion,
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
        const meta =
          params._meta && typeof params._meta === "object" && !Array.isArray(params._meta)
            ? (params._meta as Record<string, unknown>)
            : {};
        const metaThreadId =
          typeof meta.threadId === "string" ? meta.threadId : undefined;
        const primaryThreadId = options.getPrimaryThreadId?.() ?? null;
        const isSubagentThread = Boolean(
          metaThreadId && primaryThreadId && metaThreadId !== primaryThreadId,
        );
        if (
          isSubagentThread &&
          options.subagentReadOnly &&
          NATIVE_SUBAGENT_DENY_TOOLS.has(toolName)
        ) {
          responses.push(
            jsonRpcResult(id, {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    ok: false,
                    error: "subagent_read_only",
                    tool: toolName,
                    message:
                      "Native subagent threads cannot write platform state: do not record state, plans, notes, memory, environments or UI. Probing the live app is allowed; return findings to the parent agent, who is the only writer.",
                  }),
                },
              ],
              isError: true,
            }),
          );
          continue;
        }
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
          typeof meta.callId === "string"
            ? meta.callId
            : typeof meta.itemId === "string"
              ? meta.itemId
              : undefined;
        const callKey = String(id ?? "");
        const controller = new AbortController();
        if (callKey) activeCalls.set(callKey, controller);
        let result: RuntimeToolResult;
        let toolTimer: NodeJS.Timeout | undefined;
        try {
          const execution = executeRuntimeTool(definition, toolArgs, {
            workspaceDir: toolSet.workspaceDir,
            skillPaths: toolSet.skillPaths,
            sessionId: toolSet.sessionId,
            // Subagent threads have their own budgets/guards (read-only deny
            // list + browser read-only); they must not consume or be blocked
            // by the main thread's exploration budget / test-design gate.
            gate: isSubagentThread ? undefined : options.gate,
            onTerminate: options.onTerminate,
            toolCallId,
            signal: controller.signal,
            threadId: metaThreadId,
            primaryThreadId,
            restrictReadOnly: Boolean(options.subagentReadOnly && isSubagentThread),
          });
          const cancelled = new Promise<RuntimeToolResult>((resolve) => {
            controller.signal.addEventListener(
              "abort",
              () =>
                resolve({
                  content: [
                    {
                      type: "text",
                      text: JSON.stringify({
                        ok: false,
                        error: "tool_call_cancelled",
                        tool: toolName,
                      }),
                    },
                  ],
                  isError: true,
                }),
              { once: true },
            );
          });
          const toolTimeoutMs = TOOL_CALL_TIMEOUTS_MS[toolName];
          const timedOut = new Promise<RuntimeToolResult>((resolve) => {
            if (!toolTimeoutMs) return; // uncapped: races only against abort
            toolTimer = setTimeout(() => {
              console.error(
                `[agent] tool call timed out after ${toolTimeoutMs}ms: ${toolName} (session ${toolSet.sessionId})`,
              );
              resolve({
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      ok: false,
                      error: "tool_timeout",
                      tool: toolName,
                      timeoutMs: toolTimeoutMs,
                      message:
                        "The tool call did not return in time; it was skipped. Re-check the current page state before retrying, or narrow the step.",
                    }),
                  },
                ],
                isError: true,
              });
            }, toolTimeoutMs);
            toolTimer.unref?.();
          });
          result = await Promise.race([execution, cancelled, timedOut]);
          execution.catch(() => undefined);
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
        } finally {
          if (toolTimer) clearTimeout(toolTimer);
          if (callKey) activeCalls.delete(callKey);
        }
        if (controller.signal.aborted) {
          hasNotification = true;
          continue;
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
