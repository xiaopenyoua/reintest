import type { SessionEvent } from "@reintest/shared";

export type RunStatus = "queued" | "running" | "done" | "error";

export interface DispatchTool {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  startedAt: string;
  endedAt?: string;
  /** Arguments summarized when the tool was invoked. */
  args?: string;
  /** Result/error summarized when the tool finished. */
  detail?: string;
}

export interface DispatchRun {
  runId: string;
  key: string;
  name: string;
  role: string;
  runtime: string;
  model?: string;
  version?: number;
  toolsConfigured: string[];
  skills: string[];
  parentRunId: string | null;
  depth: number;
  status: RunStatus;
  task?: string;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  tools: DispatchTool[];
  summary?: string;
  error?: string;
}

export interface ParsedDispatch {
  runs: Map<string, DispatchRun>;
  order: string[];
  orphanTools: Array<{ tool: string; agent?: string }>;
}

export function parseDispatch(events: SessionEvent[]): ParsedDispatch {
  const runs = new Map<string, DispatchRun>();
  const order: string[] = [];
  const orphanTools: ParsedDispatch["orphanTools"] = [];
  const ensure = (run: DispatchRun): DispatchRun => {
    const existing = runs.get(run.runId);
    if (existing) return existing;
    runs.set(run.runId, run);
    order.push(run.runId);
    return run;
  };

  // A turn is "modern" when it emits agent_run_started before its next
  // run_started. Older turns in a mixed history are synthesized separately.
  const modernTurns = new Set<number>();
  let turnSeq: number | null = null;
  for (const event of events) {
    if (event.type === "run_started") turnSeq = event.seq;
    else if (event.type === "agent_run_started" && turnSeq !== null) {
      modernTurns.add(turnSeq);
    }
  }

  let legacyMain: DispatchRun | null = null;
  let lastFinish: SessionEvent | null = null;

  for (const event of events) {
    const payload = event.payload as Record<string, unknown>;
    if (event.type === "run_started") {
      legacyMain = null;
      if (!modernTurns.has(event.seq)) {
        legacyMain = ensure({
          runId: `legacy-main-${event.seq}`,
          key: "orchestrator",
          name: "主 Agent",
          role: "orchestrator",
          runtime: "pi",
          model: undefined,
          version: undefined,
          toolsConfigured: [],
          skills: [],
          parentRunId: null,
          depth: 0,
          status: "running",
          task: String(payload.text ?? "").slice(0, 600),
          startedAt: event.createdAt,
          tools: [],
        });
      }
      continue;
    }
    if (event.type === "agent_run_started") {
      ensure({
        runId: String(payload.runId ?? `agent-${event.seq}`),
        key: String(payload.agentKey ?? "agent"),
        name: String(payload.agentName ?? payload.agentKey ?? "Agent"),
        role: String(payload.role ?? payload.agentKey ?? "agent"),
        runtime: String(payload.runtime ?? "pi"),
        model: typeof payload.model === "string" ? payload.model : undefined,
        version:
          typeof payload.version === "number" ? payload.version : undefined,
        toolsConfigured: Array.isArray(payload.tools)
          ? payload.tools.filter((tool): tool is string => typeof tool === "string")
          : [],
        skills: Array.isArray(payload.skills)
          ? payload.skills.filter((skill): skill is string => typeof skill === "string")
          : [],
        parentRunId:
          typeof payload.parentRunId === "string" ? payload.parentRunId : null,
        depth: Number(payload.depth ?? 0),
        status: "running",
        task: typeof payload.task === "string" ? payload.task : undefined,
        startedAt: event.createdAt,
        tools: [],
      });
      continue;
    }
    if (event.type === "agent_run_finished") {
      const run = runs.get(String(payload.runId ?? ""));
      if (run) {
        const status = String(payload.status ?? "completed");
        run.status = status === "completed" ? "done" : "error";
        run.endedAt = event.createdAt;
        run.durationMs =
          typeof payload.durationMs === "number" ? payload.durationMs : undefined;
        if (typeof payload.summary === "string") run.summary = payload.summary;
        if (typeof payload.error === "string") run.error = payload.error;
        else if (status === "aborted") run.error = "运行被中止";
      }
      continue;
    }
    if (event.type === "skill_loaded") {
      const agentRunId =
        typeof payload.agentRunId === "string" ? payload.agentRunId : null;
      const run = agentRunId ? runs.get(agentRunId) : null;
      const skill = typeof payload.skill === "string" ? payload.skill : "";
      if (run && skill) {
        const exists = run.tools.some(
          (item) => item.name === "skill" && item.args === skill,
        );
        if (!exists) {
          run.tools.push({
            id: `skill-${event.seq}`,
            name: "skill",
            status: "done",
            startedAt: event.createdAt,
            endedAt: event.createdAt,
            args: skill,
            detail:
              typeof payload.detail === "string"
                ? payload.detail
                : "已加载并追加到系统提示词",
          });
        }
      }
      continue;
    }
    if (event.type === "tool_start") {
      const toolName = String(payload.toolName ?? "");
      const toolCallId = String(payload.toolCallId ?? `tool-${event.seq}`);
      const agentRunId =
        typeof payload.agentRunId === "string" ? payload.agentRunId : null;
      const agentKey =
        typeof payload.agentKey === "string" ? payload.agentKey : null;
      if (toolName === "run_specialist" && !agentRunId && legacyMain) {
        const args = String(payload.args ?? "");
        const separator = args.indexOf(":");
        const role = separator >= 0 ? args.slice(0, separator).trim() : "specialist";
        const task = separator >= 0 ? args.slice(separator + 1).trim() : args;
        ensure({
          runId: `legacy-${toolCallId}`,
          key: role,
          name: role,
          role,
          runtime: "pi",
          parentRunId: legacyMain.runId,
          depth: 1,
          model: undefined,
          version: undefined,
          toolsConfigured: [],
          skills: [],
          status: "running",
          task,
          startedAt: event.createdAt,
          tools: [],
        });
        continue;
      }
      const run = agentRunId ? runs.get(agentRunId) : legacyMain;
      if (!run) {
        orphanTools.push({ tool: toolName, agent: agentKey ?? undefined });
        continue;
      }
      run.tools.push({
        id: toolCallId,
        name: toolName,
        status: "running",
        startedAt: event.createdAt,
        args: typeof payload.args === "string" ? payload.args : undefined,
      });
      continue;
    }
    if (event.type === "tool_end") {
      const toolCallId = String(payload.toolCallId ?? "");
      const toolName = String(payload.toolName ?? "");
      const agentRunId =
        typeof payload.agentRunId === "string" ? payload.agentRunId : null;
      const run = agentRunId ? runs.get(agentRunId) : legacyMain;
      let tool = run?.tools.find((item) => item.id === toolCallId);
      if (!tool && run) {
        tool = {
          id: toolCallId || `tool-${event.seq}`,
          name: toolName,
          status: "running",
          startedAt: event.createdAt,
        };
        run.tools.push(tool);
      }
      if (tool) {
        tool.status = payload.isError ? "error" : "done";
        tool.endedAt = event.createdAt;
        if (typeof payload.detail === "string" && payload.detail.trim()) {
          tool.detail = payload.detail;
        }
      } else if (toolName === "run_specialist" && legacyMain) {
        const child = runs.get(`legacy-${toolCallId}`);
        if (child) {
          child.status = payload.isError ? "error" : "done";
          child.endedAt = event.createdAt;
          child.durationMs =
            typeof payload.durationMs === "number"
              ? payload.durationMs
              : undefined;
        }
      }
      continue;
    }
    if (event.type === "run_finished") {
      lastFinish = event;
      if (legacyMain) {
        legacyMain.status = payload.stopReason === "error" ? "error" : "done";
        legacyMain.endedAt = event.createdAt;
        if (typeof payload.error === "string") legacyMain.error = payload.error;
      }
    }
  }

  // Older events carried `skills` on agent_run_started but did not emit
  // skill_loaded; synthesize those rows so TOOL TRACE always shows skills.
  for (const run of runs.values()) {
    const missing = run.skills.filter(
      (skill) =>
        !run.tools.some((item) => item.name === "skill" && item.args === skill),
    );
    if (missing.length) {
      const synthetic: DispatchTool[] = missing.map((skill) => ({
        id: `skill-${run.runId}-${skill}`,
        name: "skill",
        status: "done",
        startedAt: run.startedAt,
        endedAt: run.startedAt,
        args: skill,
        detail: "已加载并追加到系统提示词",
      }));
      run.tools.unshift(...synthetic);
    }
  }

  // Crashes/aborts or replay gaps can leave a run without a finish. Once the
  // turn has a run_finished, no Agent in that turn is still running.
  if (lastFinish) {
    const finishPayload = lastFinish.payload as Record<string, unknown>;
    for (const run of runs.values()) {
      if (run.status === "running" && run.startedAt <= lastFinish.createdAt) {
        run.status = finishPayload.stopReason === "error" ? "error" : "done";
        run.endedAt = lastFinish.createdAt;
        if (finishPayload.stopReason === "error" && typeof finishPayload.error === "string") {
          run.error = run.error ?? finishPayload.error;
        }
      }
      if (run.status !== "running") {
        for (const tool of run.tools) {
          if (tool.status === "running") {
            tool.status = "done";
            tool.endedAt = run.endedAt ?? lastFinish.createdAt;
            tool.detail = tool.detail ?? "未收到工具结束事件";
          }
        }
      }
    }
  }

  return { runs, order, orphanTools };
}

export interface DispatchSummary {
  total: number;
  running: number;
  toolCalls: number;
}

export function summarizeDispatch(parsed: ParsedDispatch): DispatchSummary {
  let running = 0;
  let toolCalls = 0;
  for (const run of parsed.runs.values()) {
    if (run.status === "running") running += 1;
    toolCalls += run.tools.length;
  }
  return { total: parsed.runs.size, running, toolCalls };
}
