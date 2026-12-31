import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import type { AgentSummary } from "@reintest/shared";
import { env } from "../env.js";
import type { SessionLayout } from "../storage-paths.js";
import { ensureAgentWorkspace } from "../workspace.js";
import {
  buildSystemPrompt,
  type CreateRuntimeInput,
  type RuntimeEvent,
  type RuntimeListener,
  type RuntimeSession,
} from "./runtime.js";
import {
  buildRuntimeToolSet,
  buildSkillCatalog,
  type RuntimeToolSet,
} from "./runtime-tools.js";
import { startRuntimeMcpServer, type RuntimeMcpServer } from "./mcp-server.js";
import { startLlmOutputProxy, type LlmOutputProxy } from "./llm-output-proxy.js";
import { closeBrowser } from "../browser.js";

const SKILLS_ROOT = fileURLToPath(new URL("../../skills/", import.meta.url));
const CODEX_MCP_SERVER = "reintest";
const CODEX_FEATURE_DISABLES = [
  "shell_tool",
  "unified_exec",
  "shell_snapshot",
  "view_image",
  "multi_agent",
  "computer_use",
  "browser_use",
  "browser_use_external",
  "apps",
  "plugins",
];

function resolveCodexBinary(): string {
  const candidates = [
    process.env.REINTEST_CODEX_BIN,
    process.env.CODEX_BIN,
    process.env.HOME
      ? join(process.env.HOME, ".codex/plugins/.plugin-appserver/codex-cli/bin/codex")
      : undefined,
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0] ?? "codex";
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

function safeToolResultContent(item: Record<string, unknown>): Array<Record<string, unknown>> {
  const result = item.result as { content?: unknown } | null | undefined;
  const content = result && Array.isArray(result.content) ? result.content : [];
  const mapped = content
    .filter(
      (part): part is Record<string, unknown> =>
        Boolean(part) && typeof part === "object",
    )
    .map((part) => ({ ...part }));
  if (mapped.length) return mapped;
  const error = item.error as { message?: unknown } | null | undefined;
  if (error && typeof error.message === "string" && error.message) {
    return [{ type: "text", text: error.message }];
  }
  return [];
}

function errorTextFromTurnError(error: unknown): string {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object" && error && "message" in error) {
    return String((error as { message?: unknown }).message ?? "");
  }
  return JSON.stringify(error);
}

function reasoningTextFromItem(item: Record<string, unknown>): string {
  const collect = (value: unknown): string => {
    if (typeof value === "string") return value;
    if (!Array.isArray(value)) return "";
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const text = (part as Record<string, unknown>).text;
          return typeof text === "string" ? text : "";
        }
        return "";
      })
      .join("");
  };
  const summary = collect(item.summary);
  if (summary.trim()) return summary;
  return collect(item.content);
}

function renderAgentDefinitionMarkdown(agent: AgentSummary): string {
  const quote = (value: string) => JSON.stringify(value);
  return [
    "---",
    `key: ${quote(agent.key)}`,
    `name: ${quote(agent.name)}`,
    `description: ${quote(agent.description)}`,
    `system: ${quote(agent.system)}`,
    `model: ${agent.model ? quote(agent.model) : "null"}`,
    `tools: [${agent.tools.map(quote).join(", ")}]`,
    `skills: [${agent.skills.map(quote).join(", ")}]`,
    `isOrchestrator: ${agent.isOrchestrator}`,
    `enabled: ${agent.enabled}`,
    `version: ${agent.version}`,
    "---",
    "",
    agent.soul.trim(),
    "",
  ].join("\n");
}

/** Write a file atomically only when content changed (safe across concurrent sessions). */
async function writeFileIfChanged(target: string, content: Buffer | string): Promise<void> {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  const existing = await readFile(target).catch(() => null);
  if (existing && existing.equals(buffer)) return;
  await mkdir(dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await writeFile(tmp, buffer);
  await rename(tmp, target);
}

async function syncDirIfChanged(sourceDir: string, targetDir: string): Promise<void> {
  const entries = await readdir(sourceDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const source = join(sourceDir, entry.name);
    const target = join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await syncDirIfChanged(source, target);
    } else if (entry.isFile()) {
      const content = await readFile(source).catch(() => null);
      if (content) await writeFileIfChanged(target, content);
    }
  }
}

/** Idempotently sync platform skills and current agent definitions into `.codex`. */
async function syncProjectAgentAssets(
  layout: SessionLayout,
  agents: AgentSummary[],
): Promise<void> {
  const skillsTarget = join(layout.workspaceDir, "skills");
  await mkdir(skillsTarget, { recursive: true });
  const skillEntries = await readdir(SKILLS_ROOT, { withFileTypes: true }).catch(
    () => [],
  );
  for (const entry of skillEntries) {
    if (!entry.isDirectory()) continue;
    const sourceDir = join(SKILLS_ROOT, entry.name);
    const hasSkill = await stat(join(sourceDir, "SKILL.md"))
      .then((info) => info.isFile())
      .catch(() => false);
    if (!hasSkill) continue;
    await syncDirIfChanged(sourceDir, join(skillsTarget, entry.name));
  }
  const agentsTarget = join(layout.workspaceDir, "agents");
  await mkdir(agentsTarget, { recursive: true });
  for (const agent of agents) {
    const safeKey = agent.key.replace(/[^A-Za-z0-9._-]/g, "_");
    await writeFileIfChanged(
      join(agentsTarget, `${safeKey}.md`),
      renderAgentDefinitionMarkdown(agent),
    );
  }
}

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  method: string;
  timer: NodeJS.Timeout;
}

class CodexAppServerProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly lineReader: readline.Interface;
  private readonly pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private closed = false;
  private lastExitCode: number | null = null;
  private stderrBuffer = "";
  notificationHandler: (method: string, params: Record<string, unknown>) => void =
    () => undefined;
  serverRequestHandler: (
    method: string,
    params: Record<string, unknown>,
  ) => Promise<Record<string, unknown> | undefined> = async () => undefined;

  constructor(binary: string, childEnv: Record<string, string>) {
    this.child = spawn(binary, ["app-server", "--listen", "stdio://"], {
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.lineReader = readline.createInterface({
      input: this.child.stdout,
      crlfDelay: Infinity,
    });
    this.lineReader.on("line", (line) => this.handleLine(line));
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderrBuffer += chunk.toString("utf8");
      if (this.stderrBuffer.length > 8000) {
        this.stderrBuffer = this.stderrBuffer.slice(-8000);
      }
    });
    this.child.on("exit", (code) => {
      this.closed = true;
      this.lastExitCode = code;
      this.failPending(
        new Error(
          `Codex app-server exited (code=${code})${this.stderrBuffer.trim() ? `: ${this.stderrBuffer.trim().slice(-1200)}` : ""}`,
        ),
      );
    });
    this.child.on("error", (error) => {
      this.closed = true;
      this.failPending(new Error(`Codex app-server process error: ${error.message}`));
    });
  }

  private failPending(error: Error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private handleLine(line: string) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    const hasId = message.id !== undefined && message.id !== null;
    const hasMethod = typeof message.method === "string";
    if (hasId && !hasMethod && ("result" in message || "error" in message)) {
      const pending = this.pending.get(Number(message.id));
      if (!pending) return;
      this.pending.delete(Number(message.id));
      clearTimeout(pending.timer);
      if (message.error) {
        const error = message.error as { message?: unknown; code?: unknown };
        pending.reject(
          new Error(
            `Codex app-server ${pending.method} failed: ${
              typeof error.message === "string"
                ? error.message
                : JSON.stringify(error)
            }`,
          ),
        );
      } else {
        pending.resolve((message.result ?? {}) as Record<string, unknown>);
      }
      return;
    }
    if (hasId && hasMethod) {
      const requestId = message.id as string | number;
      const method = String(message.method);
      const params = (message.params ?? {}) as Record<string, unknown>;
      void (async () => {
        try {
          const result = await this.serverRequestHandler(method, params);
          if (result !== undefined) {
            this.writeLine({ id: requestId, result });
            return;
          }
          if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
            this.writeLine({ id: requestId, result: { decision: "decline" } });
            return;
          }
          if (method === "mcpServer/elicitation/request") {
            this.writeLine({
              id: requestId,
              result: { action: "cancel", content: null },
            });
            return;
          }
          this.writeLine({
            id: requestId,
            error: {
              code: -32601,
              message: `unsupported server request: ${method}`,
            },
          });
        } catch (error) {
          this.writeLine({
            id: requestId,
            error: {
              code: -32603,
              message: error instanceof Error ? error.message : String(error),
            },
          });
        }
      })();
      return;
    }
    if (hasMethod) {
      const method = String(message.method);
      const params = (message.params ?? {}) as Record<string, unknown>;
      try {
        this.notificationHandler(method, params);
      } catch (error) {
        console.error("[agent] codex notification handler failed", error);
      }
    }
  }

  private writeLine(value: unknown) {
    if (this.closed) return;
    this.child.stdin.write(`${JSON.stringify(value)}\n`);
  }

  notify(method: string, params?: Record<string, unknown>) {
    this.writeLine(params === undefined ? { method } : { method, params });
  }

  request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 30_000,
  ): Promise<Record<string, unknown>> {
    if (this.closed) {
      return Promise.reject(
        new Error(
          `Codex app-server connection closed (exitCode=${this.lastExitCode})${this.stderrBuffer.trim() ? `: ${this.stderrBuffer.trim().slice(-800)}` : ""}`,
        ),
      );
    }
    const requestId = this.nextId++;
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(requestId)) return;
        this.pending.delete(requestId);
        rejectPromise(new Error(`Codex app-server ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(requestId, {
        resolve: resolvePromise,
        reject: rejectPromise,
        method,
        timer,
      });
      this.writeLine({ id: requestId, method, params });
    });
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.child.stdin.end();
    } catch {
      // ignore
    }
    try {
      this.child.kill("SIGTERM");
    } catch {
      // ignore
    }
    try {
      this.lineReader.close();
    } catch {
      // ignore
    }
    // Give the process a moment to exit, then force kill.
    await new Promise<void>((resolvePromise) => {
      const timer = setTimeout(() => {
        try {
          this.child.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolvePromise();
      }, 1200);
      timer.unref?.();
      this.child.once("exit", () => {
        clearTimeout(timer);
        resolvePromise();
      });
    });
    this.failPending(new Error("Codex app-server closed"));
  }
}

async function stripCodexSystemSkills(codexHome: string): Promise<void> {
  const systemDir = join(codexHome, "skills", ".system");
  let entries: Array<{ name: string }> = [];
  try {
    entries = await readdir(systemDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === ".codex-system-skills.marker") continue;
    await rm(join(systemDir, entry.name), { recursive: true, force: true }).catch(
      () => undefined,
    );
  }
}

export async function createCodexRuntimeSession(
  input: CreateRuntimeInput,
): Promise<RuntimeSession> {
  const modelName = input.definition.model?.trim() || env.llmModel;
  const baseUrl = (process.env.LLM_BASE_URL ?? "").replace(/\/+$/, "");
  const apiKey = process.env.LLM_API_KEY ?? env.llmApiKey;
  if (!baseUrl || !apiKey) {
    throw new Error("LLM_BASE_URL / LLM_API_KEY are required for Codex runtime");
  }

  const layout = input.sessionId
    ? await ensureAgentWorkspace(input.sessionId)
    : null;
  const workspaceDir = layout?.workspaceDir ?? process.cwd();
  const sessionKey = input.sessionId || "ephemeral";
  const runKey = input.agentRunId ?? "main";
  const codexHome = layout
    ? input.inMemory
      ? join(layout.sessionDir, "subruns", runKey, "codex-home")
      : layout.codexHome
    : input.inMemory
      ? resolve(env.sessionDir, "codex", sessionKey, "runs", runKey)
      : resolve(env.sessionDir, "codex", sessionKey);
  await mkdir(codexHome, { recursive: true });
  if (layout) {
    await syncProjectAgentAssets(
      layout,
      input.agents?.length ? input.agents : [input.definition],
    );
  }

  const systemPrompt = [
    buildSystemPrompt({
      definition: input.definition,
      systemPromptSuffix: input.systemPromptSuffix,
    }),
    buildSkillCatalog(input.definition.key, { projectSkills: Boolean(layout) }),
    "\n\n## Tool naming\nAll Reintest platform and workspace tools are exposed through the MCP server `reintest`. Use those MCP tools for every action; do not use shell commands or modify files outside the provided workspace tools. The short tool names used in these instructions (for example `read`, `browser`, `create_test_cases`) are the MCP tool names.",
  ].join("");
  const toolSet: RuntimeToolSet = buildRuntimeToolSet(input, workspaceDir, systemPrompt);

  const listeners = new Set<RuntimeListener>();
  const emit = (event: RuntimeEvent) => {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch (error) {
        console.error("[agent] codex runtime listener failed", error);
      }
    }
  };

  let app: CodexAppServerProcess | null = null;
  let mcpServer: RuntimeMcpServer | null = null;
  let llmProxy: LlmOutputProxy | null = null;
  let threadId: string | null = input.runtimeSessionId ?? null;
  let threadPath: string | null = null;
  let lastAssistantText = "";
  let latestUsage: Record<string, unknown> | undefined;
  let disposed = false;
  let aborted = false;
  let mcpStartupError: string | null = null;
  let initializing: Promise<void> | null = null;

  interface ActiveTurn {
    threadId: string;
    turnId: string | null;
    resolve: () => void;
    reject: (error: Error) => void;
    assistantText: string;
    emittedMessage: boolean;
    lastError: string;
  }
  let activeTurn: ActiveTurn | null = null;
  const activeTools = new Map<
    string,
    { toolName: string; startedAt: number; args: unknown }
  >();
  const reasoningItems = new Map<
    string,
    {
      startedAt: number;
      hasSummary: boolean;
      forwarded: boolean;
      summaryText: string;
      rawText: string;
    }
  >();
  let activeReasoningId: string | null = null;
  let reasoningFallbackId = 0;
  let lastHeartbeatAt = 0;
  const subagentThreads = new Set<string>();

  const startReasoning = (itemId: string) => {
    if (reasoningItems.has(itemId)) return;
    reasoningItems.set(itemId, {
      startedAt: Date.now(),
      hasSummary: false,
      forwarded: false,
      summaryText: "",
      rawText: "",
    });
    activeReasoningId = itemId;
    emit({ type: "activity", activity: "thinking", phase: "start", id: itemId });
  };

  const reasoningDelta = (
    itemId: string,
    delta: string,
    kind: "summary" | "raw",
  ) => {
    if (!itemId || !delta) return;
    if (!reasoningItems.has(itemId)) startReasoning(itemId);
    const state = reasoningItems.get(itemId)!;
    if (kind === "summary") {
      state.hasSummary = true;
      state.summaryText += delta;
      state.forwarded = true;
      emit({
        type: "activity",
        activity: "thinking",
        phase: "delta",
        id: itemId,
        delta,
      });
      return;
    }
    // Prefer structured summaries; raw reasoning is a fallback when the
    // provider does not stream summaries.
    if (state.hasSummary) return;
    state.rawText += delta;
    state.forwarded = true;
    emit({
      type: "activity",
      activity: "thinking",
      phase: "delta",
      id: itemId,
      delta,
    });
  };

  const endReasoning = (itemId: string, item?: Record<string, unknown>) => {
    const existing = reasoningItems.get(itemId);
    const finalText = item
      ? reasoningTextFromItem(item)
      : existing
        ? existing.summaryText || existing.rawText
        : "";
    if (!existing) {
      if (!finalText) return;
      emit({ type: "activity", activity: "thinking", phase: "start", id: itemId });
    }
    const state = existing ?? {
      startedAt: Date.now(),
      hasSummary: false,
      forwarded: false,
      summaryText: "",
      rawText: "",
    };
    reasoningItems.delete(itemId);
    if (activeReasoningId === itemId) activeReasoningId = null;
    if (!state.forwarded && finalText) {
      emit({
        type: "activity",
        activity: "thinking",
        phase: "delta",
        id: itemId,
        delta: finalText,
      });
    }
    emit({
      type: "activity",
      activity: "thinking",
      phase: "end",
      id: itemId,
      durationMs: Date.now() - state.startedAt,
    });
  };

  const interruptActiveTurn = () => {
    const turn = activeTurn;
    if (!turn || !app || !turn.turnId) return;
    void app
      .request(
        "turn/interrupt",
        { threadId: turn.threadId, turnId: turn.turnId },
        5000,
      )
      .catch(() => undefined);
  };

  const emitToolStart = (
    toolCallId: string,
    toolName: string,
    args: unknown,
  ) => {
    if (activeTools.has(toolCallId)) return;
    activeTools.set(toolCallId, { toolName, startedAt: Date.now(), args });
    emit({
      type: "tool_execution_start",
      toolCallId,
      toolName,
      args,
    });
  };

  const emitToolEnd = (
    toolCallId: string,
    toolName: string,
    isError: boolean,
    result: unknown,
    durationMs?: number,
  ) => {
    const active = activeTools.get(toolCallId);
    activeTools.delete(toolCallId);
    emit({
      type: "tool_execution_end",
      toolCallId,
      toolName: active?.toolName ?? toolName,
      isError,
      durationMs: durationMs ?? (active ? Date.now() - active.startedAt : undefined),
      result,
    });
  };

  const recordUsage = (params: Record<string, unknown>) => {
    const tokenUsage = params.tokenUsage as Record<string, unknown> | undefined;
    const picked =
      (tokenUsage?.last as Record<string, unknown> | undefined) ??
      (tokenUsage?.total as Record<string, unknown> | undefined);
    if (!picked) return;
    const num = (key: string) => {
      const value = picked[key];
      return typeof value === "number" && Number.isFinite(value) ? value : 0;
    };
    latestUsage = {
      input: num("inputTokens"),
      output: num("outputTokens"),
      cacheRead: num("cachedInputTokens"),
      reasoning: num("reasoningOutputTokens"),
      total: num("totalTokens"),
    };
  };

  const handleNotification = (
    method: string,
    params: Record<string, unknown>,
  ) => {
    const notificationThreadId = params.threadId ? String(params.threadId) : "";
    const primaryThreadId = activeTurn?.threadId ?? threadId ?? "";
    if (notificationThreadId && primaryThreadId && notificationThreadId !== primaryThreadId) {
      subagentThreads.add(notificationThreadId);
    }
    const nowHeartbeat = Date.now();
    if (nowHeartbeat - lastHeartbeatAt >= 5_000) {
      lastHeartbeatAt = nowHeartbeat;
      emit({ type: "heartbeat", ...(notificationThreadId ? { threadId: notificationThreadId } : {}) });
    }
    if (method === "thread/tokenUsage/updated") {
      if (
        notificationThreadId &&
        primaryThreadId &&
        notificationThreadId !== primaryThreadId
      ) {
        return;
      }
      recordUsage(params);
      return;
    }
    if (method === "configWarning") {
      const detail =
        errorTextFromTurnError(params.error) ||
        String(params.message ?? params.warning ?? "configuration warning");
      emit({ type: "notice", code: "config_warning", message: detail });
      return;
    }
    if (
      method === "thread/compacted" ||
      method === "contextCompacted" ||
      method === "thread/status/changed"
    ) {
      if (method !== "thread/status/changed") {
        emit({ type: "notice", code: "context_compacted", message: "Codex compacted thread context" });
      }
      return;
    }
    if (method === "mcpServer/startupStatus/updated") {
      if (String(params.name ?? "") === CODEX_MCP_SERVER) {
        const status = String(params.status ?? "");
        if (status === "failed" || status === "cancelled") {
          const detail = errorTextFromTurnError(params.error) || `status=${status}`;
          mcpStartupError = `Codex MCP server "${CODEX_MCP_SERVER}" failed to start: ${detail}`;
          if (activeTurn) {
            activeTurn.lastError = mcpStartupError;
            interruptActiveTurn();
          }
        } else if (status === "ready") {
          mcpStartupError = null;
        }
      }
      return;
    }
    if (method === "error") {
      const error = errorTextFromTurnError(params.error);
      if (activeTurn && error) activeTurn.lastError = error;
      return;
    }
    if (method === "item/agentMessage/delta") {
      const turn = activeTurn;
      if (!turn) return;
      if (params.threadId && String(params.threadId) !== turn.threadId) return;
      if (params.delta) {
        const delta = String(params.delta);
        turn.assistantText += delta;
        emit({ type: "message_delta", delta });
      }
      return;
    }
    if (
      method === "item/reasoning/summaryTextDelta" ||
      method === "item/reasoning/textDelta"
    ) {
      const turn = activeTurn;
      if (!turn) return;
      if (params.threadId && String(params.threadId) !== turn.threadId) return;
      const itemId =
        String(params.itemId ?? "") || activeReasoningId || "";
      if (!itemId) return;
      reasoningDelta(
        itemId,
        String(params.delta ?? ""),
        method === "item/reasoning/summaryTextDelta" ? "summary" : "raw",
      );
      return;
    }
    if (method === "turn/started") {
      const turn = activeTurn;
      if (
        !turn ||
        (params.threadId && String(params.threadId) !== turn.threadId)
      ) {
        return;
      }
      const startedTurn = (params.turn ?? {}) as Record<string, unknown>;
      if (!turn.turnId && typeof startedTurn.id === "string") {
        turn.turnId = startedTurn.id;
      }
      reasoningItems.clear();
      activeReasoningId = null;
      return;
    }
    if (method === "item/started" || method === "item/completed") {
      const item = (params.item ?? {}) as Record<string, unknown>;
      const turn = activeTurn;
      const itemThreadId = params.threadId ? String(params.threadId) : "";
      const currentPrimaryThread = turn?.threadId ?? threadId ?? "";
      const isPrimaryThread =
        !itemThreadId || !currentPrimaryThread || itemThreadId === currentPrimaryThread;
      const itemId = String(item.id ?? "");
      const itemType = String(item.type ?? "");
      if (method === "item/started") {
        if (!isPrimaryThread) {
          if (itemType === "mcpToolCall" && item.server === CODEX_MCP_SERVER) {
            emitToolStart(itemId, String(item.tool ?? ""), item.arguments);
          }
          return;
        }
        if (itemType === "mcpToolCall" && item.server === CODEX_MCP_SERVER) {
          emitToolStart(itemId, String(item.tool ?? ""), item.arguments);
          return;
        }
        if (itemType === "collabAgentToolCall") {
          emitToolStart(itemId, `native_${String(item.tool ?? "collab")}`, {
            tool: item.tool,
            receiverThreadIds: item.receiverThreadIds,
            prompt: item.prompt,
          });
          return;
        }
        if (itemType === "subAgentActivity") {
          emitToolStart(itemId, `native_subagent_${String(item.kind ?? "activity")}`, {
            agentThreadId: item.agentThreadId,
            agentPath: item.agentPath,
          });
          return;
        }
        if (itemType === "commandExecution") {
          emitToolStart(itemId, "bash", { command: item.command });
          return;
        }
        if (itemType === "fileChange") {
          emitToolStart(itemId, "apply_patch", { changes: item.changes });
          return;
        }
        if (itemType === "dynamicToolCall") {
          emitToolStart(itemId, String(item.tool ?? ""), item.arguments);
          return;
        }
        if (itemType === "webSearch") {
          emitToolStart(itemId, "web_search", item.query ?? item);
          return;
        }
        if (itemType === "reasoning") {
          const reasoningId =
            itemId || `reasoning-${++reasoningFallbackId}`;
          startReasoning(reasoningId);
          return;
        }
        return;
      }
      // item/completed
      if (!isPrimaryThread) {
        if (itemType === "mcpToolCall" && item.server === CODEX_MCP_SERVER) {
          const status = String(item.status ?? "");
          const isError = status === "failed" || Boolean(item.error);
          emitToolEnd(
            itemId,
            String(item.tool ?? ""),
            isError,
            { content: safeToolResultContent(item), isError },
            typeof item.durationMs === "number" ? item.durationMs : undefined,
          );
        }
        return;
      }
      if (itemType === "reasoning") {
        const reasoningId =
          itemId || activeReasoningId || `reasoning-${++reasoningFallbackId}`;
        endReasoning(reasoningId, item);
        return;
      }
      if (itemType === "mcpToolCall" && item.server === CODEX_MCP_SERVER) {
        const status = String(item.status ?? "");
        const isError = status === "failed" || Boolean(item.error);
        emitToolEnd(
          itemId,
          String(item.tool ?? ""),
          isError,
          { content: safeToolResultContent(item), isError },
          typeof item.durationMs === "number" ? item.durationMs : undefined,
        );
        return;
      }
      if (itemType === "collabAgentToolCall") {
        const status = String(item.status ?? "");
        const isError = status === "failed" || status === "interrupted";
        emitToolEnd(
          itemId,
          `native_${String(item.tool ?? "collab")}`,
          isError,
          {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  tool: item.tool,
                  status,
                  receiverThreadIds: item.receiverThreadIds,
                  agentsStates: item.agentsStates,
                }),
              },
            ],
            isError,
          },
          typeof item.durationMs === "number" ? item.durationMs : undefined,
        );
        return;
      }
      if (itemType === "subAgentActivity") {
        emitToolEnd(
          itemId,
          `native_subagent_${String(item.kind ?? "activity")}`,
          false,
          {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  agentThreadId: item.agentThreadId,
                  agentPath: item.agentPath,
                  kind: item.kind,
                }),
              },
            ],
            isError: false,
          },
        );
        return;
      }
      if (
        itemType === "commandExecution" ||
        itemType === "fileChange" ||
        itemType === "dynamicToolCall" ||
        itemType === "webSearch"
      ) {
        const text =
          itemType === "commandExecution"
            ? String(item.aggregatedOutput ?? `exit=${String(item.exitCode ?? "")}`)
            : itemType === "webSearch"
              ? JSON.stringify(item)
              : JSON.stringify(item.changes ?? item.contentItems ?? item);
        emitToolEnd(
          itemId,
          itemType === "commandExecution"
            ? "bash"
            : itemType === "fileChange"
              ? "apply_patch"
              : itemType === "webSearch"
                ? "web_search"
                : String(item.tool ?? ""),
          itemType === "commandExecution" && item.status !== "completed",
          { content: [{ type: "text", text }], isError: false },
          typeof item.durationMs === "number" ? item.durationMs : undefined,
        );
        return;
      }
      if (itemType === "agentMessage") {
        const text = String(item.text ?? "").trim();
        if (!text) return;
        lastAssistantText = text;
        if (turn) {
          turn.assistantText = text;
          turn.emittedMessage = true;
        }
        emit({
          type: "message_end",
          message: {
            role: "assistant",
            content: [{ type: "text", text }],
            ...(latestUsage ? { usage: latestUsage } : {}),
          },
        });
      }
      return;
    }
    if (method === "turn/completed") {
      const turn = activeTurn;
      if (!turn) return;
      if (params.threadId && String(params.threadId) !== turn.threadId) return;
      const completedTurn = (params.turn ?? {}) as Record<string, unknown>;
      const completedTurnId = String(completedTurn.id ?? "");
      if (
        turn.turnId &&
        completedTurnId &&
        completedTurnId !== turn.turnId
      ) {
        return;
      }
      const status = String(completedTurn.status ?? "");
      const errorText =
        errorTextFromTurnError(completedTurn.error) || turn.lastError;
      if (!turn.emittedMessage && turn.assistantText.trim()) {
        const text = turn.assistantText.trim();
        lastAssistantText = text;
        emit({
          type: "message_end",
          message: {
            role: "assistant",
            content: [{ type: "text", text }],
            ...(latestUsage ? { usage: latestUsage } : {}),
          },
        });
      }
      for (const [toolCallId, active] of [...activeTools.entries()]) {
        emitToolEnd(
          toolCallId,
          active.toolName,
          true,
          {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  error: "tool_call_interrupted",
                  reason: "turn completed before tool call returned",
                }),
              },
            ],
            isError: true,
          },
        );
      }
      activeTools.clear();
      for (const reasoningId of [...reasoningItems.keys()]) {
        endReasoning(reasoningId);
      }
      activeReasoningId = null;
      activeTurn = null;
      const interrupted = aborted || status === "interrupted";
      emit({
        type: "agent_settled",
        aborted: interrupted,
      });
      if (mcpStartupError && !aborted) {
        turn.reject(new Error(mcpStartupError));
      } else if (interrupted) {
        turn.resolve();
      } else if (status === "completed") {
        turn.resolve();
      } else {
        turn.reject(
          new Error(errorText || `Codex turn finished with status "${status || "unknown"}"`),
        );
      }
    }
  };

  const ensureStarted = async () => {
    if (initializing) return initializing;
    initializing = (async () => {
      mcpServer = await startRuntimeMcpServer(toolSet, {
        gate: input.toolCallGate,
        onTerminate: () => interruptActiveTurn(),
        getPrimaryThreadId: () => threadId,
        subagentReadOnly: input.nativeMultiAgent === true,
      });
      llmProxy = await startLlmOutputProxy(baseUrl, {
        maxOutputTokens: Number(process.env.CODEX_MAX_OUTPUT_TOKENS) || 32768,
        apiKey,
      });
      const nativeMultiAgent = input.nativeMultiAgent === true;
      // config.toml is shared by every session thread of the project, so it
      // must stay static. Per-session / per-agent values (model, reasoning
      // effort, context limits, features, loopback URLs) are passed through
      // the thread-level config override below.
      const staticConfig = [
        `approval_policy = "never"`,
        `sandbox_mode = "read-only"`,
        `web_search = "disabled"`,
        `project_doc_max_bytes = ${Number(process.env.CODEX_PROJECT_DOC_MAX_BYTES) || 0}`,
        `[analytics]`,
        `enabled = false`,
        `[features]`,
        ...CODEX_FEATURE_DISABLES.map((feature) => `${feature} = false`),
      ].join("\n") + "\n";
      const configPath = join(codexHome, "config.toml");
      const existingConfig = await readFile(configPath, "utf8").catch(() => null);
      if (existingConfig !== staticConfig) {
        await writeFile(configPath, staticConfig, "utf8");
      }
      const childEnv: Record<string, string> = {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        HOME: process.env.HOME ?? "",
        USER: process.env.USER ?? "",
        SHELL: process.env.SHELL ?? "/bin/sh",
        LANG: process.env.LANG ?? "en_US.UTF-8",
        TMPDIR: process.env.TMPDIR ?? "/tmp",
        CODEX_HOME: codexHome,
        LLM_API_KEY: apiKey,
        NO_COLOR: "1",
      };
      app = new CodexAppServerProcess(resolveCodexBinary(), childEnv);
      app.notificationHandler = handleNotification;
      app.serverRequestHandler = async (method) => {
        if (method === "item/tool/requestUserInput") {
          // Codex's native request_user_input tool expects a map of question
          // ids to answers. Reintest asks users through its own A2UI-backed
          // AskUserQuestion MCP tool, so return a valid empty answer map here.
          return { answers: {} };
        }
        return undefined;
      };
      await app.request(
        "initialize",
        {
          clientInfo: {
            name: "reintest_agent",
            title: "Reintest Agent",
            version: "1.0.0",
          },
          capabilities: { experimentalApi: true },
        },
        20_000,
      );
      app.notify("initialized");
      // Codex bundles default skills under `skills/.system` and reinstalls them
      // whenever the marker is missing. Reintest uses its own project skills
      // under `skills/<key>`; strip the bundled skill folders but keep Codex's
      // marker so it does not reinstall them on thread/turn start.
      await stripCodexSystemSkills(codexHome).catch(() => undefined);
      // Per-run loopback proxy / MCP ports differ between sessions, so they are
      // passed as per-thread config overrides instead of being written into the
      // project-shared config.toml (which multiple sessions share concurrently).
      const threadConfig = {
        model_reasoning_effort:
          process.env.CODEX_REASONING_EFFORT?.trim() || "low",
        model_context_window: 1_000_000,
        model_auto_compact_token_limit:
          Number(process.env.CODEX_AUTO_COMPACT_TOKENS) || 200_000,
        features: Object.fromEntries([
          ...CODEX_FEATURE_DISABLES.map((feature) => [feature, false]),
          ["multi_agent", nativeMultiAgent],
        ]),
        model_providers: {
          reintest: {
            name: "reintest",
            base_url: llmProxy.url,
            wire_api: "responses",
            env_key: "LLM_API_KEY",
            requires_openai_auth: false,
          },
        },
        mcp_servers: {
          [CODEX_MCP_SERVER]: {
            url: mcpServer.url,
            startup_timeout_sec: 30,
            tool_timeout_sec: 600,
            default_tools_approval_mode: "approve",
          },
        },
      };
      const threadParams = {
        model: modelName,
        modelProvider: "reintest",
        cwd: workspaceDir,
        approvalPolicy: "never",
        sandbox: "read-only",
        baseInstructions: systemPrompt,
        config: threadConfig,
      };
      if (threadId) {
        try {
          const resumed = await app.request(
            "thread/resume",
            { ...threadParams, threadId, excludeTurns: true },
            30_000,
          );
          const thread = resumed.thread as Record<string, unknown> | undefined;
          threadPath = typeof thread?.path === "string" ? thread.path : threadPath;
          return;
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          console.warn(
            "[agent] codex thread resume failed, starting new thread",
            detail,
          );
          emit({
            type: "notice",
            code: "thread_resume_failed",
            message: `Codex thread 恢复失败，已新建会话线程：${detail}`,
          });
          threadId = null;
        }
      }
      const started = await app.request(
        "thread/start",
        {
          ...threadParams,
          ephemeral: input.inMemory === true,
        },
        30_000,
      );
      const thread = started.thread as Record<string, unknown> | undefined;
      if (!thread || typeof thread.id !== "string") {
        throw new Error("Codex thread/start did not return a thread id");
      }
      threadId = thread.id;
      threadPath = typeof thread.path === "string" ? thread.path : null;
    })();
    try {
      await initializing;
    } catch (error) {
      initializing = null;
      if (mcpServer) {
        await mcpServer.close().catch(() => undefined);
        mcpServer = null;
      }
      if (llmProxy) {
        await llmProxy.close().catch(() => undefined);
        llmProxy = null;
      }
      if (app) {
        await app.close().catch(() => undefined);
        app = null;
      }
      throw error;
    }
  };

  const session: RuntimeSession = {
    prompt: async (text: string) => {
      if (disposed) throw new Error("Codex runtime session disposed");
      await ensureStarted();
      if (!app || !threadId) throw new Error("Codex app-server is not ready");
      if (activeTurn) {
        throw new Error("Codex turn already in progress");
      }
      return new Promise<void>((resolvePromise, rejectPromise) => {
        const turn: ActiveTurn = {
          threadId: threadId!,
          turnId: null,
          resolve: resolvePromise,
          reject: rejectPromise,
          assistantText: "",
          emittedMessage: false,
          lastError: "",
        };
        activeTurn = turn;
        void (async () => {
          try {
            const started = await app!.request(
              "turn/start",
              {
                threadId: threadId!,
                input: [{ type: "text", text, text_elements: [] }],
              },
              30_000,
            );
            const startedTurn = started.turn as { id?: unknown } | undefined;
            if (!turn.turnId && typeof startedTurn?.id === "string") {
              turn.turnId = startedTurn.id;
            }
          } catch (error) {
            if (activeTurn === turn) activeTurn = null;
            activeTools.clear();
            rejectPromise(
              error instanceof Error ? error : new Error(String(error)),
            );
          }
        })();
      });
    },
    subscribe: (listener: RuntimeListener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    abort: async () => {
      aborted = true;
      const turn = activeTurn;
      if (!turn) return;
      if (!app || !turn.turnId) {
        activeTurn = null;
        turn.resolve();
        return;
      }
      await app
        .request(
          "turn/interrupt",
          { threadId: turn.threadId, turnId: turn.turnId },
          3000,
        )
        .catch(() => undefined);
      await new Promise<void>((resolveAbort) => {
        if (activeTurn !== turn) {
          resolveAbort();
          return;
        }
        const originalResolve = turn.resolve;
        const timer = setTimeout(() => {
          if (activeTurn === turn) activeTurn = null;
          originalResolve();
          resolveAbort();
        }, 5000);
        timer.unref?.();
        turn.resolve = () => {
          clearTimeout(timer);
          originalResolve();
          resolveAbort();
        };
      });
      if (activeTurn === turn) {
        activeTurn = null;
        turn.resolve();
      }
    },
    steer: (text: string) => {
      const turn = activeTurn;
      if (!turn || !turn.turnId || !app) return;
      void app
        .request(
          "turn/steer",
          {
            threadId: turn.threadId,
            expectedTurnId: turn.turnId,
            input: [{ type: "text", text, text_elements: [] }],
          },
          10_000,
        )
        .catch(() => undefined);
    },
    getLastAssistantText: () => lastAssistantText,
    getRuntimeSessionId: () => threadId,
    getSessionFile: () => threadPath,
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      if (input.sessionId && subagentThreads.size > 0) {
        const browserKey = input.agentRunId
          ? `${input.sessionId}:${input.agentRunId}`
          : input.sessionId;
        for (const subThreadId of subagentThreads) {
          await closeBrowser(input.sessionId, `${browserKey}:${subThreadId}`).catch(
            () => undefined,
          );
        }
        subagentThreads.clear();
      }
      if (app) {
        await app.close().catch(() => undefined);
        app = null;
      }
      if (mcpServer) {
        await mcpServer.close().catch(() => undefined);
        mcpServer = null;
      }
      if (llmProxy) {
        await llmProxy.close().catch(() => undefined);
        llmProxy = null;
      }
    },
  };
  return session;
}
