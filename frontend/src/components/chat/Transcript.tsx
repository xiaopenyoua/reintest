import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  Loader2,
} from "lucide-react";
import type {
  A2UIActionEvent,
  PendingActionSummary,
  SessionEvent,
} from "@reintest/shared";
import { useAppNavigate } from "../../useAppNavigate";
import { MarkdownText } from "../MarkdownText";
import { A2UIView } from "../A2UI";
import { readQuestionsFromArgs, type PendingQuestion } from "../../pending";
import {
  explorationData,
  hostOf,
  pathOf,
  type BrowserStepView,
  type ComposerAttachment,
  type OptimisticSend,
} from "./ExplorationPanel";

export function textFromEvent(event: SessionEvent): string {
  const payload = event.payload as Record<string, unknown>;
  if (event.type === "user_message") return String(payload.text ?? "");
  if (event.type === "message") {
    const message = payload.message as { role?: string; content?: unknown } | undefined;
    if (!message) return "";
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .map((part) => {
          if (part && typeof part === "object" && "text" in part) {
            return String((part as { text: unknown }).text ?? "");
          }
          return "";
        })
        .join("");
    }
  }
  return "";
}

export interface TranscriptNotice {
  id: string;
  text: string;
  href?: string;
  label?: string;
}

interface ToolStepView {
  id: string;
  name: string;
  title: string;
  status: "running" | "done" | "error";
  args?: string;
  detail?: string;
  durationMs?: number;
  /** Child agent label for delegated work (absent for the orchestrator). */
  agent?: string;
}

const TOOL_TITLES: Record<string, string> = {
  browser: "浏览器",
  read_web_page: "读取网页",
  create_project: "创建项目",
  update_environment: "更新测试环境",
  request_secret: "收集测试凭据",
  AskUserQuestion: "询问用户",
  get_project_info: "读取项目信息",
  get_environment_info: "读取环境信息",
  get_repo_info: "读取代码仓信息",
  list_test_cases: "列出项目用例",
  get_test_case: "读取单条用例",
  get_test_case_code: "读取用例脚本",
  create_test_cases: "创建用例",
  update_test_cases: "修改用例",
  list_test_runs: "列出测试运行",
  get_test_run: "读取单次运行",
  get_test_case_result: "读取用例运行结果",
  list_project_memory: "列出项目记忆目录",
  read_project_memory: "读取项目记忆文件",
  write_project_memory: "写入项目记忆文件",
  delete_project_memory: "归档项目记忆文件",
  propose_project_memory: "提交项目记忆提案",
  save_evidence_brief: "保存证据摘要",
  get_evidence_brief: "读取证据摘要",
  record_inventory: "记录应用清单",
  record_behaviors: "记录行为证据",
  record_cleanup: "记录清理验证",
  get_test_design_status: "读取测试设计进度",
  get_coverage_snapshot: "读取已有用例覆盖",
  declare_evidence_gap: "声明证据缺口",
  verify_page_facts: "核验页面事实",
  save_test_code: "保存测试脚本",
  echo: "回声测试",
  run_specialist: "调用子 Agent",
  list_agents: "查看子 Agent 列表",
  control_panel: "切换右侧面板",
  workspace_sync: "同步代码目录",
  read: "读取文件",
  grep: "搜索代码",
  find: "查找文件",
  ls: "列出目录",
  bash: "执行命令",
  get_repo_summary: "读取代码",
  gitea_tree: "读取代码",
  gitea_read_file: "读取代码",
  gitea_search_code: "读取代码",
  read_file: "读取文件",
  write_file: "写入文件",
};

function toolTitle(name: string): string {
  return TOOL_TITLES[name] ?? "运行命令";
}

function collectToolSteps(events: SessionEvent[]): ToolStepView[] {
  const runInfo = new Map<
    string,
    { name: string; depth: number }
  >();
  for (const event of events) {
    if (event.type !== "agent_run_started") continue;
    const runId = String(event.payload.runId ?? "");
    if (!runId) continue;
    runInfo.set(runId, {
      name: String(
        event.payload.agentName ?? event.payload.agentKey ?? "子 Agent",
      ),
      depth: Number(event.payload.depth ?? 0),
    });
  }
  const map = new Map<string, ToolStepView>();
  for (const event of events) {
    const payload = event.payload;
    if (event.type === "agent_run_started") {
      const depth = Number(payload.depth ?? 0);
      if (depth === 0) continue;
      const runId = String(payload.runId ?? `run-${event.seq}`);
      const info = runInfo.get(runId);
      map.set(`agent-${runId}`, {
        id: `agent-${runId}`,
        name: "agent",
        title: `子 Agent · ${info?.name ?? String(payload.agentKey ?? "子 Agent")}`,
        status: "running",
        args:
          typeof payload.task === "string"
            ? payload.task.slice(0, 240)
            : undefined,
        agent: info?.name ?? String(payload.agentKey ?? "子 Agent"),
      });
      continue;
    }
    if (event.type === "agent_run_finished") {
      const runId = String(payload.runId ?? "");
      const info = runInfo.get(runId);
      if (!info || info.depth === 0) continue;
      const id = `agent-${runId}`;
      const previous = map.get(id);
      const status = String(payload.status ?? "");
      const detail =
        typeof payload.summary === "string" && payload.summary.trim()
          ? payload.summary
          : typeof payload.error === "string" && payload.error.trim()
            ? payload.error
            : previous?.detail;
      map.set(id, {
        id,
        name: "agent",
        title: previous?.title ?? `子 Agent · ${info.name}`,
        status: status === "completed" ? "done" : "error",
        args: previous?.args,
        detail: detail ? detail.slice(0, 1200) : undefined,
        durationMs:
          typeof payload.durationMs === "number"
            ? payload.durationMs
            : previous?.durationMs,
        agent: info.name,
      });
      continue;
    }
    if (event.type === "skill_loaded") {
      const skill = String(payload.skill ?? "skill");
      const toolCallId = String(payload.toolCallId ?? "");
      if (toolCallId && map.has(toolCallId)) {
        const previous = map.get(toolCallId)!;
        map.set(toolCallId, {
          ...previous,
          name: "skill",
          title: `读取 Skill · ${skill}`,
          detail:
            typeof payload.detail === "string"
              ? payload.detail
              : previous.detail,
        });
      } else {
        const skillAgentRunId =
          typeof payload.agentRunId === "string" ? payload.agentRunId : "";
        const skillDepth = Number(
          payload.depth ?? runInfo.get(skillAgentRunId)?.depth ?? 0,
        );
        map.set(`skill-${event.seq}`, {
          id: `skill-${event.seq}`,
          name: "skill",
          title: `读取 Skill · ${skill}`,
          status: "done",
          detail:
            typeof payload.detail === "string" ? payload.detail : undefined,
          agent:
            skillDepth > 0
              ? (runInfo.get(skillAgentRunId)?.name ??
                String(payload.agentKey ?? "子 Agent"))
              : undefined,
        });
      }
      continue;
    }
    if (event.type !== "tool_start" && event.type !== "tool_end") continue;
    const name = String(payload.toolName ?? "");
    if (isBrowserTool(name)) continue;
    const id = String(payload.toolCallId ?? `tool-${event.seq}`);
    const previous = map.get(id);
    const agentRunId =
      typeof payload.agentRunId === "string" ? payload.agentRunId : "";
    const depth = Number(
      payload.depth ?? runInfo.get(agentRunId)?.depth ?? 0,
    );
    const agent =
      depth > 0
        ? (runInfo.get(agentRunId)?.name ??
          String(payload.agentKey ?? "子 Agent"))
        : previous?.agent;
    const isEnd = event.type === "tool_end";
    map.set(id, {
      id,
      name,
      title: toolTitle(name),
      status: isEnd
        ? payload.isError
          ? "error"
          : "done"
        : (previous?.status ?? "running"),
      args:
        typeof payload.args === "string" ? payload.args : previous?.args,
      detail:
        isEnd && typeof payload.detail === "string"
          ? payload.detail
          : previous?.detail,
      durationMs:
        typeof payload.durationMs === "number"
          ? payload.durationMs
          : previous?.durationMs,
      agent,
    });
  }
  return [...map.values()];
}

function StepIcon({ status }: { status: string }) {
  if (status === "error") return <AlertCircle size={13} className="step-error" />;
  if (status === "running") return <Loader2 size={13} className="spin step-running" />;
  return <CheckCircle2 size={13} className="step-done" />;
}

function StepRow({
  status,
  title,
  meta,
  detail,
  note,
  agent,
}: {
  status: string;
  title: string;
  meta?: string;
  detail?: string;
  note?: string;
  agent?: string;
}) {
  const body = detail?.trim();
  if (!body) {
    return (
      <div className="agent-step-row">
        <StepIcon status={status} />
        {agent && <span className="agent-step-agent">{agent}</span>}
        <span className="agent-step-title">{title}</span>
        {meta && <span className="agent-step-url" title={meta}>{meta}</span>}
        {note && <span className="agent-step-note">{note}</span>}
      </div>
    );
  }
  return (
    <details className="agent-step-expandable">
      <summary className="agent-step-row">
        <StepIcon status={status} />
        {agent && <span className="agent-step-agent">{agent}</span>}
        <span className="agent-step-title">{title}</span>
        {meta && <span className="agent-step-url" title={meta}>{meta}</span>}
        <ChevronDown size={12} className="agent-step-chevron" />
      </summary>
      <pre className="agent-step-detail">{body}</pre>
    </details>
  );
}

function AgentStepsCard({
  browserSteps,
  steps,
  waiting,
  onViewBrowser,
}: {
  browserSteps: BrowserStepView[];
  steps: ToolStepView[];
  waiting: boolean;
  onViewBrowser: () => void;
}) {
  const [open, setOpen] = useState(false);
  const running =
    waiting ||
    browserSteps.some((step) => step.status === "running") ||
    steps.some((step) => step.status === "running");
  const total = browserSteps.length + steps.length;
  const lastFailed = [...steps, ...browserSteps].at(-1)?.status === "error";
  const activeStep =
    [...steps, ...browserSteps].find((step) => step.status === "running") ?? undefined;

  const [now, setNow] = useState(() => Date.now());
  const startedRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  if (activeStep && !startedRef.current.has(activeStep.id)) {
    startedRef.current.set(activeStep.id, Date.now());
  }
  const activeStarted = activeStep ? startedRef.current.get(activeStep.id) : undefined;
  const elapsed =
    activeStarted !== undefined ? Math.max(0, Math.round((now - activeStarted) / 1000)) : 0;

  const filesRead = steps.filter(
    (step) =>
      /^(gitea_|get_repo_summary|read_file|read|grep|find|ls)$/.test(step.name) &&
      step.status === "done",
  ).length;
  const filesWritten = steps.filter(
    (step) =>
      /^(write|write_file|edit|write_exploration_notes)$/.test(step.name) &&
      step.status === "done",
  ).length;
  const planUpdates = steps.filter(
    (step) =>
      (step.name === "create_test_cases" || step.name === "update_test_cases") &&
      step.status === "done",
  ).length;
  const pagesRead =
    new Set(browserSteps.map((step) => step.pageUrl).filter(Boolean)).size +
    steps.filter((step) => step.name === "read_web_page" && step.status === "done").length;
  const progress = [
    filesRead ? `读取 ${filesRead} 文件` : "",
    planUpdates ? `生成 ${planUpdates} 次计划` : "",
    pagesRead ? `读取 ${pagesRead} 页面` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const headText = lastFailed
    ? `已完成（最后一步未成功） ${total} 步`
    : `已完成 ${total} 步`;

  return (
    <div className="agent-steps">
      <div className="agent-steps-head">
        <button
          type="button"
          className="agent-steps-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <span>{headText}</span>
          <ChevronDown size={13} className={open ? "chevron-open" : undefined} />
        </button>
        <span className="agent-steps-tools">
          {running && <Loader2 size={13} className="spin" />}
          {browserSteps.length > 0 && (
            <button type="button" className="text-button" onClick={onViewBrowser}>
              查看浏览器
            </button>
          )}
        </span>
      </div>

      {open && (
        <div className="agent-steps-body">
          <div className="agent-steps-summary">
            {browserSteps.length > 0 && <span>{browserSteps.length} 个浏览器步骤</span>}
            {filesRead > 0 && <span>{filesRead} 个文件读取</span>}
            {filesWritten > 0 && <span>{filesWritten} 个文件写入</span>}
            {planUpdates > 0 && <span>{planUpdates} 次计划生成</span>}
            {pagesRead > 0 && <span>{pagesRead} 个页面读取</span>}
          </div>
          {browserSteps.length > 0 && (
            <details className="agent-group" open>
              <summary>
                <span className="agent-group-label">
                  使用浏览器 · {browserSteps.length} 个浏览器步骤
                </span>
                <ChevronDown size={13} />
              </summary>
              <div className="agent-step-list">
                {browserSteps.map((step) => {
                  const path = step.pageUrl ? pathOf(step.pageUrl) : undefined;
                  // "打开 http://host/path" already shows the path in its title.
                  const meta = path && !step.title.includes(path) ? path : undefined;
                  return (
                    <StepRow
                      key={step.id}
                      status={step.status}
                      title={step.title}
                      meta={meta}
                      detail={step.detail ?? step.error}
                      note={step.status === "error" ? "未成功，Agent 继续执行" : undefined}
                    />
                  );
                })}
              </div>
            </details>
          )}

          {steps.length > 0 && (
            <details className="agent-group" open={browserSteps.length === 0}>
              <summary>
                <span className="agent-group-label">{steps.length} 个其他步骤</span>
                <ChevronDown size={13} />
              </summary>
              <div className="agent-step-list">
                {steps.map((step) => (
                  <StepRow
                    key={step.id}
                    status={step.status}
                    title={step.title}
                    meta={step.args}
                    detail={step.detail}
                    note={step.status === "error" ? "未成功，Agent 继续执行" : undefined}
                    agent={step.agent}
                  />
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function isBrowserTool(name: string): boolean {
  return (
    name === "browser" ||
    name === "browser_open" ||
    name === "browser_click" ||
    name === "browser_read"
  );
}

function eventTimeMs(event: SessionEvent | undefined): number {
  if (!event) return 0;
  const parsed = Date.parse(event.createdAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return `${minutes}m${seconds.toString().padStart(2, "0")}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h${(minutes % 60).toString().padStart(2, "0")}m`;
}

interface LiveProcessItem {
  id: string;
  at: number;
  kind: "tool" | "browser" | "assistant" | "thinking" | "result";
  text: string;
}

interface LiveActivityView {
  label: string;
  detail?: string;
  thinking?: string;
  streamText?: string;
  lastCompleted?: string;
  phaseStartedAt: number;
  runStartedAt: number;
  lastEventAt: number;
  waitingForModel: boolean;
  process: LiveProcessItem[];
}

function deriveLiveActivity(events: SessionEvent[]): LiveActivityView | null {
  let runIndex = -1;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.type === "run_started") {
      runIndex = index;
      break;
    }
  }
  if (runIndex < 0) return null;
  const runStart = events[runIndex]!;
  const runStartedAt = eventTimeMs(runStart);
  const runEvents = events.slice(runIndex + 1);
  let lastEventAt = runStartedAt;
  for (const event of runEvents) {
    const at = eventTimeMs(event);
    if (at > lastEventAt) lastEventAt = at;
  }

  const agentNames = new Map<string, string>();
  for (const event of events) {
    if (event.type !== "agent_run_started") continue;
    const runId = String(event.payload.runId ?? "");
    if (!runId) continue;
    agentNames.set(
      runId,
      String(event.payload.agentName ?? event.payload.agentKey ?? "子 Agent"),
    );
  }
  const activeTools = new Map<
    string,
    { name: string; startedAt: number; args?: string; agent?: string }
  >();
  const runningBrowserSteps = new Map<
    string,
    { title: string; startedAt: number }
  >();
  let lastBrowserDone: { title: string; at: number } | null = null;
  let lastToolDone: { title: string; at: number } | null = null;
  let boundarySeq = runStart.seq;
  let lastAssistantMessageSeq = -1;

  const process: LiveProcessItem[] = [];
  const clip = (value: string, max = 120) => {
    const flat = value.replace(/\s+/g, " ").trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  };
  for (const event of runEvents) {
    const payload = event.payload;
    if (event.type === "tool_start") {
      const id = String(payload.toolCallId ?? `tool-${event.seq}`);
      const agentRunId =
        typeof payload.agentRunId === "string" ? payload.agentRunId : "";
      const depth = Number(payload.depth ?? 0);
      const args = typeof payload.args === "string" ? payload.args : "";
      activeTools.set(id, {
        name: String(payload.toolName ?? ""),
        startedAt: eventTimeMs(event),
        args: typeof payload.args === "string" ? payload.args : undefined,
        agent:
          depth > 0
            ? (agentNames.get(agentRunId) ??
              String(payload.agentKey ?? "子 Agent"))
            : undefined,
      });
      const toolName = String(payload.toolName ?? "");
      process.push({
        id: `tool-start-${event.seq}`,
        at: eventTimeMs(event),
        kind: isBrowserTool(toolName) ? "browser" : "tool",
        text: `${depth > 0 ? `${agentNames.get(agentRunId) ?? String(payload.agentKey ?? "子 Agent")} · ` : ""}调用 ${toolTitle(toolName)}${args ? `：${clip(args)}` : ""}`,
      });
      boundarySeq = event.seq;
    } else if (event.type === "tool_end") {
      const id = String(payload.toolCallId ?? `tool-${event.seq}`);
      const started = activeTools.get(id);
      activeTools.delete(id);
      lastToolDone = {
        title: toolTitle(String(payload.toolName ?? started?.name ?? "")),
        at: eventTimeMs(event),
      };
      const toolName = String(payload.toolName ?? started?.name ?? "");
      if (!isBrowserTool(toolName)) {
        const detail = String(payload.detail ?? "");
        const firstLine = detail.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
        process.push({
          id: `tool-end-${event.seq}`,
          at: eventTimeMs(event),
          kind: detail ? "result" : "tool",
          text: `${toolTitle(toolName)} 返回${firstLine ? `：${clip(firstLine)}` : "（完成）"}`,
        });
      }
      boundarySeq = event.seq;
    } else if (event.type === "browser_step") {
      const id = String(payload.id ?? `step-${event.seq}`);
      const status = String(payload.status ?? "");
      if (status === "running") {
        runningBrowserSteps.set(id, {
          title: String(payload.title ?? "浏览器步骤"),
          startedAt: eventTimeMs(event),
        });
      } else {
        const step = runningBrowserSteps.get(id);
        runningBrowserSteps.delete(id);
        lastBrowserDone = {
          title: String(payload.title ?? step?.title ?? "浏览器步骤"),
          at: eventTimeMs(event),
        };
        const title = String(payload.title ?? step?.title ?? "浏览器步骤");
        process.push({
          id: `browser-step-${event.seq}`,
          at: eventTimeMs(event),
          kind: "browser",
          text:
            status === "error"
              ? `浏览器：${title}（失败）`
              : `浏览器：${title}`,
        });
      }
      boundarySeq = event.seq;
    } else if (
      event.type === "message" &&
      assistantMessageRole(event) === "assistant"
    ) {
      const text = textFromEvent(event);
      if (text) {
        lastAssistantMessageSeq = event.seq;
        process.push({
          id: `assistant-${event.seq}`,
          at: eventTimeMs(event),
          kind: "assistant",
          text: `模型回复：${clip(text, 160)}`,
        });
      }
      boundarySeq = event.seq;
    } else if (
      event.type === "agent_activity" &&
      String(event.payload.activity ?? "") === "thinking"
    ) {
      const phase = String(event.payload.phase ?? "");
      const id = String(event.payload.id ?? `thinking-${event.seq}`);
      if (phase === "start") {
        process.push({
          id: `thinking-start-${id}`,
          at: eventTimeMs(event),
          kind: "thinking",
          text: "模型开始思考…",
        });
      } else if (phase === "end") {
        const durationMs = Number(event.payload.durationMs ?? 0);
        process.push({
          id: `thinking-end-${event.seq}`,
          at: eventTimeMs(event),
          kind: "thinking",
          text: durationMs > 0 ? `模型思考完成（${formatElapsed(durationMs)}）` : "模型思考完成",
        });
      }
      boundarySeq = event.seq;
    } else if (
      event.type === "user_message" ||
      event.type === "pending_result" ||
      event.type === "message_delta"
    ) {
      boundarySeq = event.seq;
    }
  }

  let activeTool: {
    name: string;
    startedAt: number;
    args?: string;
    agent?: string;
  } | null = null;
  for (const tool of activeTools.values()) {
    if (!activeTool || tool.startedAt >= activeTool.startedAt) {
      activeTool = tool;
    }
  }
  const browserToolActive = Boolean(
    activeTool && isBrowserTool(activeTool.name),
  );
  let activeBrowserStep: { title: string; startedAt: number } | null = null;
  if (browserToolActive) {
    for (const step of runningBrowserSteps.values()) {
      if (!activeBrowserStep || step.startedAt >= activeBrowserStep.startedAt) {
        activeBrowserStep = step;
      }
    }
  }

  let thinkingText = "";
  let thinkingStartedAt = 0;
  for (const event of runEvents) {
    if (event.seq <= boundarySeq) continue;
    if (event.type !== "agent_activity") continue;
    const payload = event.payload;
    if (String(payload.activity ?? "") !== "thinking") continue;
    const phase = String(payload.phase ?? "");
    if (phase === "start") {
      thinkingText = "";
      thinkingStartedAt = eventTimeMs(event);
    } else if (phase === "delta") {
      if (typeof payload.delta === "string") {
        if (!thinkingStartedAt) thinkingStartedAt = eventTimeMs(event);
        thinkingText += payload.delta;
      }
    } else if (
      phase === "end" &&
      !thinkingText &&
      typeof payload.text === "string"
    ) {
      thinkingText = payload.text;
    }
  }

  let streamText = "";
  let firstDeltaAt = 0;
  let lastEventType = "";
  for (const event of runEvents) {
    lastEventType = event.type;
    if (event.seq <= lastAssistantMessageSeq) continue;
    if (
      event.type === "message_delta" &&
      typeof event.payload.delta === "string"
    ) {
      if (!firstDeltaAt) firstDeltaAt = eventTimeMs(event);
      streamText += event.payload.delta;
    }
  }

  const lastCompleted =
    lastBrowserDone &&
    (!lastToolDone || lastBrowserDone.at >= lastToolDone.at)
      ? lastBrowserDone.title
      : lastToolDone?.title;

  let label = "正在思考";
  let detail: string | undefined;
  let phaseStartedAt = thinkingStartedAt || lastEventAt || runStartedAt;

  if (activeTool && browserToolActive) {
    label = activeBrowserStep
      ? `正在${activeBrowserStep.title}`
      : "正在操作浏览器";
    phaseStartedAt =
      activeBrowserStep?.startedAt || activeTool.startedAt || phaseStartedAt;
  } else if (activeTool) {
    phaseStartedAt = activeTool.startedAt || phaseStartedAt;
    label = `正在${activeTool.agent ? `${activeTool.agent} · ` : ""}${toolTitle(activeTool.name)}`;
    detail = activeTool.args;
  } else if (streamText && lastEventType === "message_delta") {
    label = "正在生成回复";
    phaseStartedAt = firstDeltaAt || lastEventAt || runStartedAt;
  }

  const activeStreamText =
    streamText && !activeTool && lastEventType === "message_delta"
      ? streamText
      : undefined;

  return {
    label,
    detail,
    thinking: thinkingText.trim() ? thinkingText : undefined,
    streamText: activeStreamText,
    lastCompleted,
    phaseStartedAt,
    runStartedAt,
    lastEventAt,
    waitingForModel:
      !activeTool && !(streamText && lastEventType === "message_delta"),
    process,
  };
}

function LiveAgentStatus({
  activity,
  events,
}: {
  activity: LiveActivityView;
  events: SessionEvent[];
}) {
  const lastEvent = events[events.length - 1];
  const skewRef = useRef(0);
  useEffect(() => {
    const server = eventTimeMs(lastEvent);
    if (server) skewRef.current = Date.now() - server;
  }, [lastEvent]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const thinkingRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = thinkingRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [activity.thinking]);

  const localNow = now - skewRef.current;
  const phaseElapsed = Math.max(0, localNow - activity.phaseStartedAt);
  const runElapsed = Math.max(0, localNow - activity.runStartedAt);
  const sinceLastEvent = Math.max(0, localNow - activity.lastEventAt);
  const waitingModel = activity.waitingForModel && sinceLastEvent >= 3000;
  const liveLabel = waitingModel ? "正在等待模型响应" : activity.label;
  const liveDetail = waitingModel
    ? `模型仍在推理或压缩上下文，已等待 ${formatElapsed(sinceLastEvent)}`
    : activity.detail;

  return (
    <div className="msg msg-assistant msg-live">
      <div className="msg-role">
        <span>Reintest</span>
        <span className="msg-time">
          当前步骤 {formatElapsed(phaseElapsed)} · 本次运行{" "}
          {formatElapsed(runElapsed)}
        </span>
      </div>
      <div className="live-status-head">
        <Loader2 size={13} className="spin step-running" />
        <span className="typing-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="live-status-label">{liveLabel}…</span>
      </div>
      {liveDetail && (
        <div className="live-status-detail" title={liveDetail}>
          {liveDetail}
        </div>
      )}
      {activity.process.length > 0 && (
        <details className="live-process">
          <summary className="live-process-label">实时处理过程</summary>
          <ol className="live-process-list">
            {activity.process.slice(-12).map((item) => (
              <li
                key={item.id}
                className={`live-process-item live-process-${item.kind}`}
              >
                <span className="live-process-time">
                  +{formatElapsed(Math.max(0, item.at - activity.runStartedAt))}
                </span>
                <span className="live-process-text">{item.text}</span>
              </li>
            ))}
            {waitingModel && (
              <li className="live-process-item live-process-wait">
                <span className="live-process-time">
                  +{formatElapsed(runElapsed)}
                </span>
                <span className="live-process-text">
                  等待模型响应…（已 {formatElapsed(sinceLastEvent)}
                  ，可能正在推理或压缩上下文）
                </span>
              </li>
            )}
          </ol>
        </details>
      )}
      {activity.thinking && (
        <details className="live-thinking">
          <summary className="live-thinking-label">思考过程</summary>
          <div className="live-thinking-body" ref={thinkingRef}>
            {activity.thinking}
          </div>
        </details>
      )}
      {activity.lastCompleted && (
        <div className="live-last-step">上一步 · {activity.lastCompleted}</div>
      )}
    </div>
  );
}

function AnsweredCard({
  questions,
  answers,
  freeText,
}: {
  questions: PendingQuestion[];
  answers: Record<string, string | string[]>;
  freeText: Record<string, string>;
}) {
  return (
    <div className="answer-card">
      {questions.map((question) => {
        const raw =
          freeText[question.id]?.trim() || answers[question.id];
        const value = Array.isArray(raw) ? raw.join("、") : raw;
        return (
          <div className="answer-row" key={question.id}>
            <div className="answer-question">{question.question}</div>
            <div className="answer-value">{value || "（未回答）"}</div>
          </div>
        );
      })}
    </div>
  );
}

function CreatedProjectCard({ name, baseUrl }: { name: string; baseUrl?: string }) {
  return (
    <div className="created-card">
      <span className="created-icon">◈</span>
      <div className="created-body">
        <strong>已创建 {name}</strong>
        {baseUrl && <span>{`${hostOf(baseUrl)}${pathOf(baseUrl)}`}</span>}
      </div>
    </div>
  );
}

function formatEventTime(createdAt: string | undefined): string | null {
  if (!createdAt) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function assistantMessageRole(event: SessionEvent): string | undefined {
  return (event.payload.message as { role?: string } | undefined)?.role;
}

// Hide an optimistic bubble once a matching user_message event has arrived.
// Match by occurrence (after the send's baseline seq) instead of by text alone,
// so sending the same text twice does not hide the second bubble early.
export function visibleOptimisticMessages(
  optimistic: OptimisticSend[],
  events: SessionEvent[],
): OptimisticSend[] {
  const userMessages = events.filter((event) => event.type === "user_message");
  const matchedSeqs = new Set<number>();
  const visible: OptimisticSend[] = [];
  for (const item of optimistic) {
    if (item.status === "failed") {
      visible.push(item);
      continue;
    }
    const match = userMessages.find(
      (event) =>
        event.seq > item.baseSeq &&
        !matchedSeqs.has(event.seq) &&
        textFromEvent(event) === item.fullText,
    );
    if (match) matchedSeqs.add(match.seq);
    else visible.push(item);
  }
  return visible;
}

export function RealTranscript({
  events,
  pending,
  running,
  notices,
  optimistic,
  onRetry,
  onViewBrowser,
  onA2UIAction,
}: {
  events: SessionEvent[];
  pending: PendingActionSummary | null;
  running: boolean;
  notices: TranscriptNotice[];
  optimistic: OptimisticSend[];
  onRetry: (item: OptimisticSend) => void;
  onViewBrowser: () => void;
  onA2UIAction?: (action: A2UIActionEvent) => void;
}) {
  const navigate = useAppNavigate();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const a2uiMessages = useMemo(
    () =>
      events.flatMap((event) =>
        event.type === "a2ui" &&
        event.payload &&
        Array.isArray((event.payload as Record<string, unknown>).messages)
          ? ((event.payload as Record<string, unknown>).messages as unknown[])
          : [],
      ),
    [events],
  );

  const scrollToBottom = (smooth = true) => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    setAtBottom(true);
  };

  useEffect(() => {
    if (atBottom) {
      const node = scrollRef.current;
      if (node) node.scrollTop = node.scrollHeight;
    }
  }, [events.length, notices.length, optimistic.length, atBottom]);

  const visibleOptimistic = visibleOptimisticMessages(optimistic, events);
  const liveActivity = running ? deriveLiveActivity(events) : null;

  if (!events.length && !pending && notices.length === 0 && visibleOptimistic.length === 0) {
    return (
      <div className="transcript real" role="log" aria-live="polite" aria-label="会话消息">
        <div className="empty-panel">会话已开始，等待 Agent……</div>
      </div>
    );
  }
  // Split tool/browser traffic into blocks between visible assistant messages
  // so each steps card sits next to the message it actually belongs to.
  const stepsCards = new Map<
    number,
    { browserSteps: BrowserStepView[]; steps: ToolStepView[] }
  >();
  let stepsBlock: SessionEvent[] = [];
  let stepsBlockStart: number | null = null;
  const flushStepsBlock = () => {
    if (stepsBlockStart !== null && stepsBlock.length) {
      const data = {
        browserSteps: explorationData(stepsBlock).steps,
        steps: collectToolSteps(stepsBlock),
      };
      if (data.browserSteps.length || data.steps.length) {
        stepsCards.set(stepsBlockStart, data);
      }
    }
    stepsBlock = [];
    stepsBlockStart = null;
  };
  for (const event of events) {
    if (
      event.type === "browser_step" ||
      event.type === "tool_start" ||
      event.type === "tool_end" ||
      event.type === "agent_run_started" ||
      event.type === "agent_run_finished" ||
      event.type === "skill_loaded"
    ) {
      if (stepsBlockStart === null) stepsBlockStart = event.seq;
      stepsBlock.push(event);
      continue;
    }
    if (
      event.type === "user_message" ||
      event.type === "pending_result" ||
      event.type === "run_started" ||
      event.type === "run_finished" ||
      (event.type === "message" &&
        assistantMessageRole(event) === "assistant" &&
        Boolean(textFromEvent(event)))
    ) {
      flushStepsBlock();
    }
  }
  flushStepsBlock();
  const lastStepsCardSeq = [...stepsCards.keys()].at(-1);
  // Keep every assistant message as its own bubble so each one keeps its real
  // timestamp; only mark the later ones in a run as continuations so the role
  // label is not repeated.
  const assistantContinuationSeqs = new Set<number>();
  let previousAssistantSeq: number | null = null;
  for (const event of events) {
    if (event.type === "message" && assistantMessageRole(event) === "assistant") {
      if (textFromEvent(event)) {
        if (previousAssistantSeq !== null) assistantContinuationSeqs.add(event.seq);
        previousAssistantSeq = event.seq;
        continue;
      }
    }
    if (
      event.type === "user_message" ||
      event.type === "pending_result" ||
      event.type === "run_started" ||
      event.type === "run_finished"
    ) {
      previousAssistantSeq = null;
    }
  }
  return (
    <div
      className="transcript real"
      role="log"
      aria-live="polite"
      aria-relevant="additions"
      aria-label="会话消息"
      ref={scrollRef}
      onScroll={(event) => {
        const node = event.currentTarget;
        const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
        setAtBottom(distance < 48);
      }}
    >
      {events.map((event) => {
        if (
          event.type === "browser_step" ||
          event.type === "tool_start" ||
          event.type === "tool_end" ||
          event.type === "agent_run_started" ||
          event.type === "agent_run_finished" ||
          event.type === "skill_loaded"
        ) {
          const data = stepsCards.get(event.seq);
          if (!data) return null;
          return (
            <AgentStepsCard
              key={`agent-steps-${event.seq}`}
              browserSteps={data.browserSteps}
              steps={data.steps}
              waiting={Boolean(pending) && event.seq === lastStepsCardSeq}
              onViewBrowser={onViewBrowser}
            />
          );
        }
        if (event.type === "user_message") {
          const time = formatEventTime(event.createdAt);
          return (
            <div key={event.seq} className="msg msg-user">
              <div className="msg-role">
                <span>你</span>
                {time && <span className="msg-time">{time}</span>}
              </div>
              <div className="msg-body">{textFromEvent(event)}</div>
            </div>
          );
        }
        if (event.type === "message") {
          const text = textFromEvent(event);
          const role = assistantMessageRole(event);
          if (!text || role !== "assistant") return null;
          const time = formatEventTime(event.createdAt);
          const continuation = assistantContinuationSeqs.has(event.seq);
          return (
            <div
              key={event.seq}
              className={`msg msg-assistant${continuation ? " msg-continuation" : ""}`}
            >
              <div className="msg-role">
                {!continuation && <span>Reintest</span>}
                {time && <span className="msg-time">{time}</span>}
              </div>
              <div className="msg-body">
                <MarkdownText text={text} />
              </div>
            </div>
          );
        }
        if (event.type === "pending_result") {
          const decision = String(event.payload.decision ?? "");
          const time = formatEventTime(event.createdAt);
          const result = event.payload.result as
            | {
                answers?: Record<string, string | string[]>;
                freeText?: Record<string, string>;
                appliedArgs?: Record<string, unknown>;
                username?: string;
                passwordLast4?: string;
              }
            | undefined;
          if (decision === "answered") {
            const questions = readQuestionsFromArgs(event.payload.questions);
            if (!questions.length) return null;
            return (
              <div key={event.seq} className="transcript-result">
                <div className="msg-role">
                  <span>你的回答</span>
                  {time && <span className="msg-time">{time}</span>}
                </div>
                <AnsweredCard
                  questions={questions}
                  answers={result?.answers ?? {}}
                  freeText={result?.freeText ?? {}}
                />
              </div>
            );
          }
          if (decision === "confirmed") {
            if (event.payload.toolName === "request_secret") {
              return (
                <div key={event.seq} className="transcript-result">
                  <div className="msg-role">
                    <span>你的确认</span>
                    {time && <span className="msg-time">{time}</span>}
                  </div>
                  <div className="created-card">
                    <span className="created-icon">✦</span>
                    <div className="created-body">
                      <strong>凭据已加密保存</strong>
                      {result?.username && (
                        <span>
                          {result.username}
                          {result.passwordLast4 ? ` · ••••${result.passwordLast4}` : ""}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            }
            const applied = result?.appliedArgs ?? {};
            const name = typeof applied.name === "string" ? applied.name : "";
            if (!name) return null;
            return (
              <div key={event.seq} className="transcript-result">
                <div className="msg-role">
                  <span>你的确认</span>
                  {time && <span className="msg-time">{time}</span>}
                </div>
                <CreatedProjectCard
                  name={name}
                  baseUrl={typeof applied.baseUrl === "string" ? applied.baseUrl : undefined}
                />
              </div>
            );
          }
          if (decision === "rejected") {
            const reason =
              typeof event.payload.reason === "string" ? event.payload.reason.trim() : "";
            return (
              <div key={event.seq} className="transcript-result">
                <div className="msg-role">
                  <span>你的决定</span>
                  {time && <span className="msg-time">{time}</span>}
                </div>
                <div className="run-stopped-card">
                  {reason ? `已拒绝该操作：${reason}` : "已拒绝该操作"}
                </div>
              </div>
            );
          }
          return null;
        }
        if (event.type === "run_started") return null;
        if (event.type === "run_finished") {
          if (event.payload.stopReason === "error") {
            return (
              <div key={event.seq} className="run-error-card">
                <strong>Agent 运行出错</strong>
                <span>{String(event.payload.error ?? "未知错误")}</span>
              </div>
            );
          }
          if (event.payload.stopReason === "aborted") {
            return (
              <div key={event.seq} className="run-stopped-card">
                已停止本次运行
              </div>
            );
          }
          return null;
        }
        return null;
      })}
      {a2uiMessages.length > 0 && (
        <div className="a2ui-chat-card">
          <A2UIView
            messages={a2uiMessages}
            interactive={Boolean(onA2UIAction)}
            onAction={(action) => onA2UIAction?.(action)}
          />
        </div>
      )}
      {visibleOptimistic.map((item) => (
        <div key={item.id} className="msg msg-user">
          <div className="msg-role">
            你
            {item.status === "sending"
              ? " · 发送中…"
              : item.status === "failed"
                ? " · 发送失败"
                : ""}
          </div>
          <div className="msg-body">{item.raw}</div>
          {item.status === "failed" && (
            <button type="button" className="text-button" onClick={() => onRetry(item)}>
              重试
            </button>
          )}
        </div>
      ))}
      {notices.map((notice) => (
        <div key={notice.id} className="tool-card transcript-notice">
          <div className="tool-card-title">
            <span className="tiny-glyph">✓</span> {notice.text}
          </div>
          {notice.href && (
            <button
              type="button"
              className="text-button"
              onClick={() => navigate(notice.href!)}
            >
              {notice.label ?? "查看"}
            </button>
          )}
        </div>
      ))}
      {running && !pending && liveActivity?.streamText && (
        <div className="msg msg-assistant msg-streaming">
          <div className="msg-role">
            <span>Reintest</span>
            <span className="msg-time">正在回复…</span>
          </div>
          <div className="msg-body">
            <MarkdownText text={liveActivity.streamText} />
          </div>
        </div>
      )}
      {running && !pending && liveActivity && (
        <LiveAgentStatus activity={liveActivity} events={events} />
      )}
      {running && !pending && !liveActivity && (
        <div className="msg msg-assistant msg-typing">
          <div className="msg-role">
            <span>Reintest</span>
          </div>
          <div className="msg-body">
            <span className="typing-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>正在处理…</span>
          </div>
        </div>
      )}
      {!atBottom && (
        <button
          type="button"
          className="jump-latest"
          onClick={() => scrollToBottom()}
        >
          跳到最新 ↓
        </button>
      )}
    </div>
  );
}
