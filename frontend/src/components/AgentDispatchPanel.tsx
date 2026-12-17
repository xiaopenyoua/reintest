import { createElement, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Code2,
  Compass,
  FileText,
  GitBranch,
  Globe,
  ListTree,
  Loader2,
  MessageCircle,
  Network,
  Save,
  Settings2,
  Terminal,
  Wrench,
  XCircle,
  Zap,
} from "lucide-react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { SessionEvent } from "@reintest/shared";
import {
  parseDispatch,
  type DispatchRun,
  type DispatchTool,
  type ParsedDispatch,
  type RunStatus,
} from "../agent-dispatch-data";
import "./agent-dispatch.css";

type Tone = "cyan" | "violet" | "emerald" | "amber" | "rose" | "blue";

export interface DispatchNodeData extends Record<string, unknown> {
  label: string;
  role: string;
  status: RunStatus;
  model?: string;
  tone: Tone;
  isRoot: boolean;
  toolCount: number;
  runningTool?: string;
  duration?: string;
  /** Overrides the role line (used by the test-run dispatch graph). */
  sub?: string;
  /** Overrides the model suffix (used by the test-run dispatch graph). */
  subExtra?: string;
}

export interface DispatchEdgeData extends Record<string, unknown> {
  active: boolean;
  error: boolean;
  delay: number;
  label?: string;
}

function statusIcon(status: RunStatus, size = 11) {
  if (status === "error") return <XCircle size={size} />;
  if (status === "running") return <Loader2 size={size} className="spin" />;
  if (status === "done") return <CheckCircle2 size={size} />;
  return <CircleDashed size={size} />;
}

function statusLabel(status: RunStatus): string {
  if (status === "error") return "失败";
  if (status === "running") return "运行中";
  if (status === "done") return "完成";
  return "等待";
}

function roleTone(role: string): Tone {
  switch (role) {
    case "orchestrator":
      return "cyan";
    case "discovery":
      return "emerald";
    case "planner":
      return "violet";
    case "generator":
      return "amber";
    case "healer":
      return "rose";
    default:
      return "blue";
  }
}

function shortModel(model: string | undefined): string {
  if (!model) return "inherit";
  const tail = model.includes("/") ? model.split("/").at(-1)! : model;
  return tail.length > 16 ? `${tail.slice(0, 15)}…` : tail;
}

function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m${seconds.toString().padStart(2, "0")}s`;
}

function runElapsed(run: DispatchRun, now: number): number | undefined {
  if (run.durationMs !== undefined) return run.durationMs;
  const start = new Date(run.startedAt).getTime();
  if (run.endedAt) return new Date(run.endedAt).getTime() - start;
  return run.status === "running" ? now - start : undefined;
}

function toolElapsed(tool: DispatchTool, now: number): number | undefined {
  const start = new Date(tool.startedAt).getTime();
  if (tool.endedAt) return new Date(tool.endedAt).getTime() - start;
  return tool.status === "running" ? now - start : undefined;
}

function oneLine(text: string, max = 240): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

function toolIcon(name: string) {
  if (name === "skill") return <BookOpen size={11} />;
  if (name === "browser" || name.startsWith("browser_")) return <Globe size={11} />;
  if (name.startsWith("gitea_") || name.includes("repo")) return <Code2 size={11} />;
  if (name === "read" || name === "grep" || name === "find" || name === "ls")
    return <FileText size={11} />;
  if (name === "bash") return <Terminal size={11} />;
  if (name === "workspace_sync") return <GitBranch size={11} />;
  if (name === "read_web_page") return <Compass size={11} />;
  if (name === "create_test_cases" || name === "update_test_cases")
    return <ListTree size={11} />;
  if (name === "save_test_code") return <Save size={11} />;
  if (name === "AskUserQuestion") return <MessageCircle size={11} />;
  if (name === "run_specialist" || name === "list_agents") return <GitBranch size={11} />;
  if (
    name.startsWith("get_") ||
    name.startsWith("list_") ||
    name.includes("project_memory")
  )
    return <FileText size={11} />;
  if (name === "create_project" || name === "update_environment")
    return <Settings2 size={11} />;
  if (name === "control_panel") return <Settings2 size={11} />;
  if (name === "echo") return <Zap size={11} />;
  return <Wrench size={11} />;
}

function DispatchNode({ data }: NodeProps<Node<DispatchNodeData>>) {
  return (
    <div
      className={`dd-node ${data.isRoot ? "root" : ""} tone-${data.tone} status-${data.status}`}
    >
      {!data.isRoot && (
        <Handle type="target" position={Position.Top} className="dd-handle" />
      )}
      <span className="dd-node-halo" aria-hidden="true" />
      <span className="dd-node-avatar">
        <Bot size={data.isRoot ? 16 : 13} />
      </span>
      <span className="dd-node-main">
        <span className="dd-node-top">
          <strong title={data.label}>{data.label}</strong>
          <span className={`dd-status ${data.status}`}>
            {statusIcon(data.status, 10)}
          </span>
        </span>
        <span
          className="dd-node-sub"
          title={`${data.sub ?? (data.isRoot ? "orchestrator" : data.role)} · ${
            data.subExtra ?? data.model ?? "inherit"
          }`}
        >
          {data.sub ?? (data.isRoot ? "ORCHESTRATOR" : data.role.toUpperCase())}
          <em>{data.subExtra ?? shortModel(data.model)}</em>
        </span>
        <span className="dd-node-meta">
          <span className="dd-chip">
            <Wrench size={8} />
            {data.toolCount}
          </span>
          {data.runningTool ? (
            <span className="dd-live">{data.runningTool}</span>
          ) : (
            <span className="dd-idle">{data.duration || "READY"}</span>
          )}
        </span>
      </span>
      {data.isRoot && (
        <Handle type="source" position={Position.Bottom} className="dd-handle" />
      )}
    </div>
  );
}

function DispatchEdge(props: EdgeProps) {
  const data = (props.data ?? {}) as DispatchEdgeData;
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    sourcePosition: props.sourcePosition,
    targetX: props.targetX,
    targetY: props.targetY,
    targetPosition: props.targetPosition,
    borderRadius: 18,
    offset: 24,
  });

  return (
    <>
      <path
        className={`dd-edge-base ${data.error ? "error" : ""} ${data.active ? "active" : ""}`}
        d={path}
        markerEnd={props.markerEnd}
      />
      <path
        className={`dd-edge-flow ${data.active ? "active" : ""}`}
        d={path}
        aria-hidden="true"
      />
      {data.active && (
        <circle r={2.4} className="dd-edge-packet" aria-hidden="true">
          {createElement("animateMotion", {
            dur: "1.8s",
            begin: `${data.delay ?? 0}s`,
            repeatCount: "indefinite",
            path,
          })}
        </circle>
      )}
      <text
        className={`dd-edge-label ${data.error ? "error" : ""}`}
        x={labelX}
        y={labelY - 4}
        textAnchor="middle"
      >
        {data.label ?? "RUN_SPECIALIST"}
      </text>
    </>
  );
}

const nodeTypes = { dispatch: DispatchNode };
const edgeTypes = { dispatch: DispatchEdge };


function graphFor(parsed: ParsedDispatch, now: number) {
  const runs = parsed.order
    .map((id) => parsed.runs.get(id))
    .filter((run): run is DispatchRun => Boolean(run));
  // The panel shows the most recent run turn, not every historical delegation.
  const roots = runs.filter(
    (run) => !run.parentRunId || !parsed.runs.has(run.parentRunId),
  );
  const root = roots.at(-1) ?? runs.at(-1);
  const row = root
    ? runs.filter((run) => run !== root && run.parentRunId === root.runId)
    : [];
  const visible = root ? [root, ...row] : [];

  const perRow = 4;
  const gapX = 210;
  const gapY = 172;
  const firstRowCount = Math.max(1, Math.min(perRow, row.length));
  const rootX = ((firstRowCount - 1) * gapX) / 2;

  const nodes: Node<DispatchNodeData>[] = [];
  if (root) {
    nodes.push({
      id: root.runId,
      type: "dispatch",
      position: { x: rootX, y: 0 },
      data: {
        label: root.name,
        role: root.role,
        status: root.status,
        model: root.model,
        tone: roleTone(root.role),
        isRoot: true,
        toolCount: root.tools.length,
        runningTool: root.tools.find((tool) => tool.status === "running")?.name,
        duration: formatDuration(runElapsed(root, now)),
      },
    });
  }

  row.forEach((run, index) => {
    const rowIndex = Math.floor(index / perRow);
    const inRow = Math.min(perRow, row.length - rowIndex * perRow);
    const rowSpan = Math.max(0, (inRow - 1) * gapX);
    const rowStartX = rootX - rowSpan / 2;
    nodes.push({
      id: run.runId,
      type: "dispatch",
      position: {
        x: rowStartX + (index % perRow) * gapX,
        y: 196 + rowIndex * gapY,
      },
      data: {
        label: run.name,
        role: run.role,
        status: run.status,
        model: run.model,
        tone: roleTone(run.role),
        isRoot: false,
        toolCount: run.tools.length,
        runningTool: run.tools.find((tool) => tool.status === "running")?.name,
        duration: formatDuration(runElapsed(run, now)),
      },
    });
  });

  const edges: Edge<DispatchEdgeData>[] = row.map((run, index) => {
    const active = run.status === "running";
    const error = run.status === "error";
    return {
      id: `${root?.runId ?? "root"}->${run.runId}`,
      source: root?.runId ?? run.runId,
      target: run.runId,
      type: "dispatch",
      data: { active, error, delay: index * 0.28 },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 12,
        height: 12,
        color: error ? "#fb7185" : active ? "#22d3ee" : "#3b4d6b",
      },
    };
  });

  return { nodes, edges, root, row, visible };
}

export function AgentDispatchPanel({
  events,
  sessionId,
}: {
  events: SessionEvent[];
  sessionId?: string;
}) {
  const parsed = useMemo(() => parseDispatch(events), [events]);
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("agent");
  const setSelectedId = (runId: string | null) => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (runId) next.set("agent", runId);
        else next.delete("agent");
        return next;
      },
      { replace: true },
    );
  };
  const [openTools, setOpenTools] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(() => Date.now());
  const graph = useMemo(() => graphFor(parsed, now), [parsed, now]);
  const { nodes, edges, root, row, visible } = graph;
  const hasRunning = visible.some(
    (run) =>
      run.status === "running" ||
      run.tools.some((tool) => tool.status === "running"),
  );

  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasRunning]);

  const selected =
    visible.find((run) => run.runId === selectedId) ?? root ?? row[0];

  const totalToolCalls = visible.reduce(
    (count, run) => count + run.tools.length,
    0,
  );
  const runningCount = visible.filter((run) => run.status === "running").length;
  const errorCount = visible.filter((run) => run.status === "error").length;
  const turnStart = root ? new Date(root.startedAt).getTime() : undefined;
  const turnEnd = root?.endedAt ? new Date(root.endedAt).getTime() : undefined;
  const turnElapsed =
    turnStart !== undefined ? (turnEnd ?? now) - turnStart : undefined;
  const live = hasRunning;

  if (!sessionId) {
    return (
      <div className="panel-body dispatch-panel">
        <div className="dd-empty">
          <Network size={20} />
          <strong>选择一个会话后查看 Agent 调度。</strong>
        </div>
      </div>
    );
  }

  if (!visible.length) {
    return (
      <div className="panel-body dispatch-panel">
        <div className="dd-empty">
          <span className="dd-empty-radar" aria-hidden="true">
            <Network size={22} />
          </span>
          <strong>等待调度信号</strong>
          <span>
            发送一条消息，主 Agent 与子 Agent 的委派关系、工具调用会在这里实时展开。
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="panel-body dispatch-panel">
      <div className="dd-deck">
        <header className="dd-head">
          <div className="dd-head-left">
            <span className="dd-head-mark">
              <Network size={15} />
            </span>
            <span className="dd-head-text">
              <span className="dd-kicker">AGENT ORCHESTRATION</span>
              <strong>{live ? "LIVE DISPATCH TRACE" : "DISPATCH TRACE"}</strong>
            </span>
          </div>
          <span className={`dd-live-pill ${live ? "on" : ""}`}>
            <i />
            {live ? "LIVE" : "IDLE"}
          </span>
        </header>

        <div className="dd-stats">
          <span>
            <em>AGENTS</em>
            <strong>{visible.length}</strong>
          </span>
          <span>
            <em>ACTIVE</em>
            <strong>{runningCount}</strong>
          </span>
          <span>
            <em>TOOLS</em>
            <strong>{totalToolCalls}</strong>
          </span>
          <span>
            <em>TIME</em>
            <strong>{formatDuration(turnElapsed) || "—"}</strong>
          </span>
          {errorCount > 0 && (
            <span className="warn">
              <em>ERRORS</em>
              <strong>{errorCount}</strong>
            </span>
          )}
        </div>

        <div
          className="dd-graph"
          role="img"
          aria-label={`Agent 调度图：${visible
            .map((run) => `${run.name}(${statusLabel(run.status)})`)
            .join("，")}`}
        >
          <div className="dd-graph-chrome" aria-hidden="true">
            <span>TOPOLOGY</span>
            <span>
              NODES {visible.length} · EDGES {row.length}
            </span>
          </div>
          <ReactFlow
            key={nodes.map((node) => node.id).join("|")}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={{ padding: 0.22 }}
            minZoom={0.38}
            maxZoom={1.25}
            zoomOnScroll={false}
            panOnScroll={false}
            preventScrolling={false}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            proOptions={{ hideAttribution: true }}
            onNodeClick={(_, node) => setSelectedId(node.id)}
            onPaneClick={() => setSelectedId(null)}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={18}
              size={1}
              color="#cad8e8"
            />
            <Controls showInteractive={false} position="bottom-right" />
          </ReactFlow>
          <span className="dd-graph-scan" aria-hidden="true" />
        </div>

        <div className="dd-agents">
          {visible.map((run) => {
            const activeTool = run.tools.find(
              (tool) => tool.status === "running",
            );
            return (
              <button
                key={run.runId}
                type="button"
                className={`dd-agent-card tone-${roleTone(run.role)} ${
                  selected?.runId === run.runId ? "active" : ""
                } status-${run.status}`}
                onClick={() => setSelectedId(run.runId)}
              >
                <span className="dd-agent-glyph">
                  {statusIcon(run.status, 11)}
                </span>
                <span className="dd-agent-body">
                  <strong>{run.name}</strong>
                  <span>
                    {run.depth === 0 ? "主 Agent" : "子 Agent"} · {run.role}
                  </span>
                  <em
                    title={[
                      activeTool?.name ?? `${run.tools.length} 次工具`,
                      ...(run.skills.length
                        ? [`Skills: ${run.skills.join(", ")}`]
                        : []),
                    ].join(" · ")}
                  >
                    {activeTool
                      ? activeTool.name
                      : `${run.tools.length} 次工具 · ${formatDuration(runElapsed(run, now)) || "—"}`}
                    {run.skills.length ? ` · ${run.skills.length} Skill` : ""}
                  </em>
                </span>
              </button>
            );
          })}
        </div>

        {selected && (
          <section className="dd-detail" key={selected.runId}>
            <div className="dd-detail-head">
              <span className={`dd-detail-avatar tone-${roleTone(selected.role)}`}>
                <Bot size={13} />
              </span>
              <span className="dd-detail-title">
                <strong>{selected.name}</strong>
                <span>
                  {selected.depth === 0 ? "主 Agent" : "子 Agent"} ·{" "}
                  {selected.role}
                </span>
              </span>
              <span className={`dd-status ${selected.status}`}>
                {statusIcon(selected.status, 11)}
                {statusLabel(selected.status)}
              </span>
            </div>

            <div className="dd-detail-chips">
              <span>RUNTIME {selected.runtime}</span>
              <span title={selected.model ?? "inherit"}>
                MODEL {selected.model ?? "inherit"}
              </span>
              <span>VERSION v{selected.version ?? "—"}</span>
              <span>
                TOOLS {selected.tools.length}
                {selected.toolsConfigured.length
                  ? `/${selected.toolsConfigured.length}`
                  : ""}
              </span>
              <span title={selected.skills.join("、") || "未绑定 Skill"}>
                SKILLS {selected.skills.length}
              </span>
              <span>
                TIME {formatDuration(runElapsed(selected, now)) || "—"}
              </span>
            </div>

            {selected.skills.length > 0 && (
              <div className="dd-skills">
                <span className="dd-block-label">SKILLS</span>
                <div className="dd-skill-list">
                  {selected.skills.map((skill) => (
                    <span className="dd-skill-chip" key={skill}>
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {selected.task && (
              <div className="dd-block">
                <span className="dd-block-label">TASK</span>
                <pre className="dd-task">{selected.task}</pre>
              </div>
            )}

            {selected.summary && (
              <div className="dd-block">
                <span className="dd-block-label">RESULT</span>
                <pre className="dd-result">{selected.summary}</pre>
              </div>
            )}

            {selected.error && <div className="dd-error">{selected.error}</div>}

            <div className="dd-tool-head">
              <span>TOOL TRACE</span>
              <span>{selected.tools.length} calls · 点击展开</span>
            </div>
            <ol className="dd-tool-list">
              {selected.tools.length ? (
                selected.tools.map((tool, index) => {
                  const expanded = Boolean(openTools[tool.id]);
                  const toggle = () =>
                    setOpenTools((previous) => ({
                      ...previous,
                      [tool.id]: !previous[tool.id],
                    }));
                  const collapsedPreview = tool.args || tool.detail || "";
                  return (
                    <li
                      className={`dd-tool ${tool.status} ${expanded ? "open" : ""}`}
                      key={tool.id}
                      role="button"
                      tabIndex={0}
                      aria-expanded={expanded}
                      onClick={toggle}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          toggle();
                        }
                      }}
                    >
                      <span className="dd-tool-index">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span className="dd-tool-icon">{toolIcon(tool.name)}</span>
                      <span className="dd-tool-body">
                        <span className="dd-tool-top">
                          <code title={tool.name}>{tool.name}</code>
                          <span className="dd-tool-duration">
                            {formatDuration(toolElapsed(tool, now)) || "—"}
                          </span>
                          <span className={`dd-dot ${tool.status}`} />
                          <span className="dd-tool-chevron">
                            <ChevronDown size={10} />
                          </span>
                        </span>
                        {!expanded && collapsedPreview && (
                          <span className="dd-tool-line" title={collapsedPreview}>
                            <b>›</b>
                            {oneLine(collapsedPreview, 120)}
                          </span>
                        )}
                        {expanded && (
                          <span
                            className="dd-tool-expand"
                            onClick={(event) => event.stopPropagation()}
                          >
                            {tool.args && (
                              <>
                                <span className="dd-tool-field">参数</span>
                                <pre className="dd-tool-full">{tool.args}</pre>
                              </>
                            )}
                            {tool.detail && (
                              <>
                                <span className="dd-tool-field">结果</span>
                                <pre className="dd-tool-full result">
                                  {tool.detail}
                                </pre>
                              </>
                            )}
                            {!tool.args && !tool.detail && (
                              <span className="dd-tool-line">没有更多详情。</span>
                            )}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })
              ) : (
                <li className="dd-tool-empty">还没有工具调用。</li>
              )}
              {selected.tools.length > 0 && (
                <li className="dd-tool-tail" aria-hidden="true">
                  <span />
                  TRACE END
                  <span />
                </li>
              )}
            </ol>
          </section>
        )}

        <footer className="dd-foot">
          <Activity size={11} />
          <span>SSE session_events · 只读调度投影</span>
          {parsed.orphanTools.length > 0 && (
            <span className="dd-orphans">
              {parsed.orphanTools.length} 个旧工具事件未关联
            </span>
          )}
        </footer>
      </div>
    </div>
  );
}
