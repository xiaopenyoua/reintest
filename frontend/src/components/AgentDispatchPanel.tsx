import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Bot,
  CheckCircle2,
  CircleDashed,
  Loader2,
  Network,
  XCircle,
} from "lucide-react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { SessionEvent } from "@reintest/shared";
import {
  parseDispatch,
  type DispatchRun,
  type ParsedDispatch,
  type RunStatus,
} from "../agent-dispatch-data";
import "./agent-dispatch.css";

interface DispatchNodeData extends Record<string, unknown> {
  label: string;
  role: string;
  status: RunStatus;
  tool?: string;
}

function statusIcon(status: RunStatus) {
  if (status === "error") return <XCircle size={11} />;
  if (status === "running") return <Loader2 size={11} className="spin" />;
  if (status === "done") return <CheckCircle2 size={11} />;
  return <CircleDashed size={11} />;
}

function DispatchNode({ data }: NodeProps<Node<DispatchNodeData>>) {
  return (
    <div className={`dispatch-node status-${data.status}`}>
      <Handle type="target" position={Position.Top} className="dispatch-handle" />
      <span className="dispatch-node-icon">
        <Bot size={13} />
      </span>
      <span className="dispatch-node-body">
        <strong>{data.label}</strong>
        <span>{data.role}</span>
        {data.tool && <em>{data.tool}</em>}
      </span>
      <span className={`dispatch-node-state ${data.status}`}>
        {statusIcon(data.status)}
      </span>
      <Handle type="source" position={Position.Bottom} className="dispatch-handle" />
    </div>
  );
}

const nodeTypes = { dispatch: DispatchNode };

function graphFor(parsed: ParsedDispatch, selectedId: string | null) {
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
  const firstRowCount = Math.min(perRow, row.length);
  const span = Math.max(0, (firstRowCount - 1) * 175);
  const childStartX = 30;
  const rootX = childStartX + span / 2;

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
        tool: root.tools.find((tool) => tool.status === "running")?.name,
      },
    });
  }

  row.forEach((run, index) => {
    const rowIndex = Math.floor(index / perRow);
    const inRow = Math.min(perRow, row.length - rowIndex * perRow);
    const rowSpan = Math.max(0, (inRow - 1) * 175);
    const rowStartX = childStartX + (span - rowSpan) / 2;
    nodes.push({
      id: run.runId,
      type: "dispatch",
      position: {
        x: rowStartX + (index % perRow) * 175,
        y: 150 + rowIndex * 95,
      },
      data: {
        label: run.name,
        role: run.role,
        status: run.status,
        tool: run.tools.find((tool) => tool.status === "running")?.name,
      },
    });
  });

  const edges: Edge[] = row.map((run) => {
    const active = run.status === "running";
    return {
      id: `${root?.runId ?? "root"}->${run.runId}`,
      source: root?.runId ?? run.runId,
      target: run.runId,
      animated: active,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      style: {
        stroke: active
          ? "var(--blue)"
          : run.status === "error"
            ? "var(--red)"
            : "var(--border-strong)",
        strokeWidth: active ? 1.8 : 1.2,
      },
    };
  });

  return { nodes, edges, root, row, visible };
}

function formatDuration(ms: number | undefined): string {
  if (ms === undefined) return "";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

export function AgentDispatchPanel({
  events,
  sessionId,
}: {
  events: SessionEvent[];
  sessionId?: string;
}) {
  const parsed = useMemo(() => parseDispatch(events), [events]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const { nodes, edges, root, row, visible } = graphFor(parsed, selectedId);
  const hasRunning = visible.some((run) => run.status === "running");

  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasRunning]);

  const selected =
    visible.find((run) => run.runId === selectedId) ?? root ?? row[0];

  const summary = {
    total: new Set(visible.map((run) => run.key)).size,
    running: visible.filter((run) => run.status === "running").length,
    errors: visible.filter((run) => run.status === "error").length,
    toolCalls: visible.reduce((count, run) => count + run.tools.length, 0),
  };
  const runningCount = summary.running;
  const totalToolCalls = summary.toolCalls;
  const liveDot = hasRunning;

  if (!sessionId) {
    return (
      <div className="panel-body dispatch-panel">
        <div className="dispatch-empty">选择一个会话后查看 Agent 调度。</div>
      </div>
    );
  }

  if (!visible.length) {
    return (
      <div className="panel-body dispatch-panel">
        <div className="dispatch-empty">
          <Network size={20} />
          <strong>还没有 Agent 调度记录</strong>
          <span>在左侧发送一条消息，这里会实时画主 Agent 与子 Agent 的委派关系。</span>
        </div>
      </div>
    );
  }

  return (
    <div className="panel-body dispatch-panel">
      <div className="dispatch-summary">
        <span className={`dispatch-live-dot ${liveDot ? "running" : ""}`} />
        <strong>
          {liveDot ? "正在调度" : "调度已完成"} · {summary.total} 个 Agent
        </strong>
        <span className="dispatch-summary-meta">
          {runningCount} 运行中
          {summary.errors ? ` · ${summary.errors} 出错` : ""} · {totalToolCalls} 次工具调用
        </span>
      </div>

      <div
        className="dispatch-graph"
        role="img"
        aria-label={`Agent 调度图：${visible
          .map((run) => `${run.name}(${run.status})`)
          .join("，")}`}
      >
        <ReactFlow
          key={nodes.map((node) => node.id).join("|")}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.4}
          maxZoom={1.4}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, node) => setSelectedId(node.id)}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
          <Controls showInteractive={false} position="top-left" />
        </ReactFlow>
      </div>

      <div className="dispatch-runs">
        {visible.map((run) => {
          const id = run.runId;
          const elapsed =
            run.durationMs ??
            (run.endedAt
              ? new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime()
              : run.status === "running"
                ? now - new Date(run.startedAt).getTime()
                : undefined);
          return (
            <button
              key={id}
              className={`dispatch-run-row ${selected?.runId === id ? "active" : ""}`}
              onClick={() => setSelectedId(id)}
            >
              <span className={`dispatch-run-state ${run.status}`}>
                {statusIcon(run.status)}
              </span>
              <span className="dispatch-run-body">
                <strong>{run.name}</strong>
                <span>
                  {run.role}
                  {run.depth > 0 ? " · 子 Agent" : " · 主 Agent"}
                </span>
              </span>
              {run.tools.some((tool) => tool.status === "running") && (
                <span className="dispatch-run-tool">
                  <Loader2 size={10} className="spin" />
                  {run.tools.find((tool) => tool.status === "running")?.name}
                </span>
              )}
              <span className="dispatch-run-duration">
                {formatDuration(elapsed)}
              </span>
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="dispatch-detail">
          <div className="dispatch-detail-head">
            <span className={`dispatch-run-state ${selected.status}`}>
              {statusIcon(selected.status)}
            </span>
            <strong>{selected.name}</strong>
            <span className="dispatch-detail-meta">
              {selected.runtime === "pi" ? "Pi Agent SDK" : selected.runtime} ·{" "}
              {selected.depth === 0 ? "主 Agent" : "子 Agent"}
            </span>
          </div>
          {selected.task && (
            <pre className="dispatch-task">{selected.task}</pre>
          )}
          {selected.error && (
            <div className="dispatch-error">{selected.error}</div>
          )}
          <div className="dispatch-tools">
            {selected.tools.length ? (
              selected.tools.map((tool) => (
                <div className="dispatch-tool" key={tool.id}>
                  <span className={`dispatch-run-state ${tool.status}`}>
                    {statusIcon(tool.status)}
                  </span>
                  <code>{tool.name}</code>
                  {tool.detail && <span>{tool.detail}</span>}
                </div>
              ))
            ) : (
              <span className="muted small">还没有工具调用。</span>
            )}
          </div>
        </div>
      )}

      {parsed.orphanTools.length > 0 && (
        <div className="dispatch-orphans">
          {parsed.orphanTools.length} 个旧格式工具事件未关联 Agent
        </div>
      )}

      <div className="dispatch-hint">
        <Activity size={12} /> 数据来自会话事件流（SSE），用于观察调度，不影响 Agent
        执行。
      </div>
    </div>
  );
}
