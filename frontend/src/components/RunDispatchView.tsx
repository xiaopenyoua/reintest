import { useEffect, useMemo, useState } from "react";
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
import {
  Activity,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Loader2,
  Play,
  XCircle,
} from "lucide-react";
import type { ExecutionDetail } from "../pages/RunsPage";
import {
  dispatchEdgeTypes,
  dispatchNodeTypes,
  type DispatchEdgeData,
  type DispatchNodeData,
} from "./AgentDispatchPanel";
import "./agent-dispatch.css";

type RunCase = ExecutionDetail["cases"][number];

interface CodegenStage {
  key: string;
  label: string;
  status: string;
  durationMs?: number;
  detail?: string;
}

interface CodegenRecord {
  status?: string;
  reused?: boolean;
  model?: string | null;
  error?: string | null;
  chars?: number;
  stages?: CodegenStage[];
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  chainId?: string;
  groupKey?: string;
  orderIndex?: number;
  chainSize?: number;
}

type CasePhase = {
  label: string;
  short: string;
  tone: "agent" | "runner" | "queued" | "error";
};

interface RunCaseNodeData extends Record<string, unknown> {
  title: string;
  caseKey: string;
  status: string;
  codegen: {
    status: string;
    label: string;
    durationMs?: number;
    detail?: string;
  };
  runner: {
    status: string;
    label: string;
    steps: number;
    durationMs?: number;
    current?: string;
  };
  selected: boolean;
}

function RunCaseNode({ data }: NodeProps<Node<RunCaseNodeData>>) {
  const codegenTone =
    data.codegen.status === "error"
      ? "error"
      : data.codegen.status === "running"
        ? "running"
        : data.codegen.status === "none"
          ? "idle"
          : "done";
  const runnerTone = nodeStatus(data.runner.status);
  return (
    <div
      className={`run-case-node status-${nodeStatus(data.status)} ${
        data.selected ? "selected" : ""
      }`}
    >
      <Handle type="target" position={Position.Top} id="in" className="dd-handle" />
      <Handle type="target" position={Position.Left} id="prev" className="dd-handle" />
      <Handle type="source" position={Position.Right} id="next" className="dd-handle" />
      <div className="run-case-head">
        <span className="run-case-title" title={data.title}>
          {data.title}
        </span>
        <span className={`dd-status ${nodeStatus(data.status)}`}>
          <CaseIcon status={data.status} size={10} />
        </span>
      </div>
      <div className="run-case-key" title={data.caseKey}>
        {data.caseKey}
      </div>
      <div className={`run-case-phase codegen ${codegenTone}`}>
        <span className="run-case-phase-name">
          <Bot size={9} /> 写脚本
        </span>
        <span className="run-case-phase-value">{data.codegen.label}</span>
        {data.codegen.durationMs != null && (
          <em>{formatDuration(data.codegen.durationMs)}</em>
        )}
      </div>
      <div className="run-case-phase-link" aria-hidden="true" />
      <div className={`run-case-phase runner ${runnerTone}`}>
        <span className="run-case-phase-name">
          <Play size={9} /> 跑测试
        </span>
        <span className="run-case-phase-value">{data.runner.label}</span>
        <em>
          {data.runner.steps} 步
          {data.runner.durationMs
            ? ` · ${formatDuration(data.runner.durationMs)}`
            : ""}
        </em>
      </div>
    </div>
  );
}

interface ChainData extends Record<string, unknown> {
  title: string;
  meta: string;
  status: string;
}

function RunChainNode({ data }: NodeProps<Node<ChainData>>) {
  return (
    <div className={`run-chain-node status-${data.status}`}>
      <Handle type="target" position={Position.Top} className="dd-handle" />
      <span className="run-chain-title">{data.title}</span>
      <span className="run-chain-meta">{data.meta}</span>
      <Handle type="source" position={Position.Right} id="next" className="dd-handle" />
    </div>
  );
}

const runNodeTypes = {
  dispatch: dispatchNodeTypes.dispatch,
  runCase: RunCaseNode,
  chain: RunChainNode,
};

function phaseOfCase(item: RunCase, codegen?: CodegenRecord): CasePhase {
  if (
    codegen?.status === "error" ||
    item.failureClass === "agent_error" ||
    /脚本生成失败/.test(item.failureError ?? "")
  ) {
    return { label: "脚本生成失败（Agent）", short: "生成失败", tone: "error" };
  }
  if (codegen?.status === "running") {
    return { label: "Agent 生成脚本中", short: "生成中", tone: "agent" };
  }
  if (codegen?.status === "reused") {
    return { label: "复用已有脚本 · Runner 执行", short: "复用脚本", tone: "runner" };
  }
  if (item.status === "running") {
    return { label: "Runner 执行中", short: "执行中", tone: "runner" };
  }
  if (item.status === "pending") {
    return { label: "排队中", short: "排队", tone: "queued" };
  }
  return { label: "Runner 已执行", short: "已执行", tone: "runner" };
}

function codegenStatusLabel(record?: CodegenRecord): string {
  if (!record) return "未触发生成";
  if (record.status === "running") return "生成中";
  if (record.status === "done") return "已生成";
  if (record.status === "reused") return "复用已有脚本";
  if (record.status === "error") return "生成失败";
  return "待生成";
}

const CASE_STATUS_LABEL: Record<string, string> = {
  pending: "排队中",
  running: "运行中",
  passed: "通过",
  failed: "失败",
  skipped: "阻塞",
  error: "失败",
};

function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m${seconds.toString().padStart(2, "0")}s`;
}

function nodeStatus(status: string): "queued" | "running" | "done" | "error" {
  if (status === "passed") return "done";
  if (status === "failed" || status === "error") return "error";
  if (status === "running") return "running";
  return "queued";
}

function toneFor(status: string) {
  if (status === "passed") return "emerald" as const;
  if (status === "failed" || status === "error") return "rose" as const;
  if (status === "running") return "cyan" as const;
  if (status === "skipped") return "amber" as const;
  return "blue" as const;
}

function CaseIcon({ status, size = 11 }: { status: string; size?: number }) {
  const tone = nodeStatus(status);
  if (tone === "error") return <XCircle size={size} />;
  if (tone === "running") return <Loader2 size={size} className="spin" />;
  if (tone === "done") return <CheckCircle2 size={size} />;
  return <CircleDashed size={size} />;
}

function stepsOf(item: RunCase) {
  return item.steps ?? [];
}

export function RunDispatchView({
  detail,
  now,
}: {
  detail: ExecutionDetail;
  now: number;
}) {
  const { execution, cases } = detail;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sideCollapsed, setSideCollapsed] = useState(false);

  useEffect(() => {
    setSelectedId(null);
  }, [execution.id]);

  const running =
    execution.status === "dispatching" || execution.status === "running";
  const passed = cases.filter((item) => item.status === "passed").length;
  const failed = cases.filter(
    (item) => item.status === "failed" || item.status === "error",
  ).length;
  const active = cases.filter((item) => item.status === "running").length;
  const pending = cases.filter((item) => item.status === "pending").length;

  const selected =
    cases.find((item) => item.id === selectedId) ??
    cases.find((item) => item.status === "running") ??
    cases.find((item) => item.status === "failed") ??
    cases[0] ??
    null;

  const elapsed =
    (running ? now : new Date(execution.updatedAt).getTime()) -
    new Date(execution.createdAt).getTime();

  const codegenByCase = useMemo(() => {
    const stats = detail.execution.stats as
      | { codegen?: Record<string, CodegenRecord> }
      | null
      | undefined;
    return stats?.codegen ?? {};
  }, [detail.execution.stats]);

  const codegenValues = Object.values(codegenByCase);
  const codegenDone = codegenValues.filter((item) => item.status === "done").length;
  const codegenReused = codegenValues.filter((item) => item.status === "reused").length;
  const codegenRunning = codegenValues.filter((item) => item.status === "running").length;
  const codegenFailedCases = cases.filter(
    (item) => phaseOfCase(item, codegenByCase[item.caseKey]).tone === "error",
  ).length;
  const codegenSeen = codegenValues.length > 0 || codegenFailedCases > 0;
  const selectedCodegen = selected ? codegenByCase[selected.caseKey] : undefined;
  const selectedPhase = selected ? phaseOfCase(selected, selectedCodegen) : null;
  const selectedCodegenError =
    selectedCodegen?.error ??
    (selectedPhase?.tone === "error" ? (selected?.failureError ?? null) : null);
  const selectedCodegenStatus = selectedCodegen
    ? codegenStatusLabel(selectedCodegen)
    : selectedPhase?.tone === "error"
      ? "生成失败"
      : "未触发生成";
  const selectedCodegenStatusClass =
    selectedCodegen?.status ??
    (selectedPhase?.tone === "error" ? "error" : "none");

  const hasChainData = cases.some(
    (item) => Boolean(codegenByCase[item.caseKey]?.chainId),
  );
  const chains = useMemo(() => {
    if (!hasChainData) return [];
    const map = new Map<
      string,
      { id: string; groupKey?: string; cases: RunCase[]; startedAt: string }
    >();
    for (const item of cases) {
      const codegen = codegenByCase[item.caseKey];
      if (!codegen?.chainId) continue;
      const entry = map.get(codegen.chainId) ?? {
        id: codegen.chainId,
        groupKey: codegen.groupKey,
        cases: [],
        startedAt: codegen.startedAt ?? "",
      };
      entry.cases.push(item);
      if (codegen.startedAt && (!entry.startedAt || codegen.startedAt < entry.startedAt)) {
        entry.startedAt = codegen.startedAt;
      }
      map.set(codegen.chainId, entry);
    }
    const grouped = [...map.values()]
      .map((entry) => ({
        ...entry,
        cases: [...entry.cases].sort(
          (a, b) =>
            (codegenByCase[a.caseKey]?.orderIndex ?? 0) -
            (codegenByCase[b.caseKey]?.orderIndex ?? 0),
        ),
      }))
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
    const covered = new Set(grouped.flatMap((entry) => entry.cases.map((item) => item.id)));
    const solos = cases
      .filter((item) => !covered.has(item.id))
      .map((item) => ({
        id: `solo:${item.id}`,
        groupKey: "独立用例",
        cases: [item],
        startedAt: "",
      }));
    return [...grouped, ...solos];
  }, [cases, codegenByCase, hasChainData]);

  const { nodes, edges } = useMemo(() => {
    const rootId = `run:${execution.id}`;
    const rootStatus = nodeStatus(
      running ? "running" : failed ? "failed" : "passed",
    );
    const rootNode: Node<DispatchNodeData> = {
      id: rootId,
      type: "dispatch",
      position: { x: 0, y: 0 },
      data: {
        label: "测试运行",
        role: "runner",
        sub: "RUNNER",
        subExtra: execution.id.slice(0, 8),
        status: rootStatus,
        tone: "cyan",
        isRoot: true,
        toolCount: cases.length,
        runningTool:
          cases.find((item) => item.status === "running")?.title ?? undefined,
        duration: formatDuration(elapsed),
      },
    };

    const caseData = (item: RunCase): RunCaseNodeData => {
      const codegen = codegenByCase[item.caseKey];
      const phase = phaseOfCase(item, codegen);
      const codegenStatus =
        codegen?.status ?? (phase.tone === "error" ? "error" : "none");
      const codegenLabel =
        codegenStatus === "done"
          ? "已生成"
          : codegenStatus === "reused"
            ? "复用"
            : codegenStatus === "running"
              ? "生成中"
              : codegenStatus === "error"
                ? "生成失败"
                : "无记录";
      const codegenDuration =
        codegen?.durationMs ??
        (codegen?.stages?.length
          ? codegen.stages.reduce(
              (sum, stage) => sum + (stage.durationMs ?? 0),
              0,
            )
          : undefined);
      const runnerDuration = stepsOf(item).reduce(
        (sum, entry) => sum + (entry.durationMs ?? 0),
        0,
      );
      return {
        title: item.title || item.caseKey,
        caseKey: item.caseKey,
        status: item.status,
        codegen: {
          status: codegenStatus,
          label: codegenLabel,
          durationMs: codegenDuration,
          detail: codegen?.error ?? undefined,
        },
        runner: {
          status: item.status,
          label: CASE_STATUS_LABEL[item.status] ?? item.status,
          steps: stepsOf(item).length,
          durationMs: runnerDuration || undefined,
          current:
            stepsOf(item).find((entry) => entry.status === "running")
              ?.actualAction ?? undefined,
        },
        selected: selected?.id === item.id,
      };
    };

    const caseNode = (item: RunCase, x: number, y: number): Node<RunCaseNodeData> => ({
      id: item.id,
      type: "runCase",
      position: { x, y },
      data: caseData(item),
    });

    const edgeColor = (item: RunCase) =>
      item.status === "failed" || item.status === "error" || phaseOfCase(item, codegenByCase[item.caseKey]).tone === "error"
        ? "#fb7185"
        : item.status === "running"
          ? "#22d3ee"
          : "#3b4d6b";

    const nodes: Node<DispatchNodeData | RunCaseNodeData | ChainData>[] = [];
    const graphEdges: Edge<DispatchEdgeData>[] = [];

    if (hasChainData && chains.length) {
      const headerW = 190;
      const nodeW = 220;
      const colGap = 250;
      const blockGap = 60;
      const rowY = 170;
      const maxCases = Math.max(1, ...chains.map((chain) => chain.cases.length));
      const totalWidth = headerW + (maxCases - 1) * colGap + nodeW;
      const rootX = totalWidth / 2 - 90;
      rootNode.position = { x: rootX, y: 0 };
      nodes.push(rootNode);

      chains.forEach((chain, chainIndex) => {
        const y = rowY + chainIndex * (130 + blockGap);
        const chainId = `chain:${chain.id}`;
        const chainRunning = chain.cases.some(
          (item) =>
            item.status === "running" ||
            codegenByCase[item.caseKey]?.status === "running",
        );
        const chainFailed = chain.cases.some(
          (item) =>
            item.status === "failed" ||
            item.status === "error" ||
            phaseOfCase(item, codegenByCase[item.caseKey]).tone === "error",
        );
        nodes.push({
          id: chainId,
          type: "chain",
          position: { x: 0, y },
          data: {
            title: `链 ${chainIndex + 1}`,
            meta: `${chain.groupKey ?? "—"} · ${chain.cases.length} 条 · 执行串行`,
            status: chainRunning ? "running" : chainFailed ? "error" : "done",
          },
        });
        graphEdges.push({
          id: `${rootId}->${chainId}`,
          source: rootId,
          target: chainId,
          type: "dispatch",
          data: { active: chainRunning, error: false, delay: chainIndex * 0.1, label: "并行链" },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 12,
            height: 12,
            color: chainFailed ? "#fb7185" : chainRunning ? "#22d3ee" : "#3b4d6b",
          },
        });

        chain.cases.forEach((item, index) => {
          const x = headerW + index * colGap;
          nodes.push(caseNode(item, x, y + 20));
          const sourceId = index === 0 ? chainId : chain.cases[index - 1]!.id;
          graphEdges.push({
            id: `${sourceId}->${item.id}`,
            source: sourceId,
            target: item.id,
            sourceHandle: "next",
            targetHandle: "prev",
            type: "dispatch",
            data: {
              active: item.status === "running",
              error:
                item.status === "failed" ||
                item.status === "error" ||
                phaseOfCase(item, codegenByCase[item.caseKey]).tone === "error",
              delay: index * 0.2,
              label: "串行",
            },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              width: 12,
              height: 12,
              color: edgeColor(item),
            },
          });
        });
      });

      return { nodes, edges: graphEdges };
    }

    // Fallback: no persisted chain metadata (older runs or direct single-case
    // runs). Keep the compact per-case grid.
    const perRow = 4;
    const colGap = 240;
    const rowGap = 170;
    const firstRowCount = Math.max(1, Math.min(perRow, cases.length));
    rootNode.position = { x: ((firstRowCount - 1) * colGap) / 2 - 90, y: 0 };
    nodes.push(rootNode);
    cases.forEach((item, index) => {
      const rowIndex = Math.floor(index / perRow);
      nodes.push(
        caseNode(item, (index % perRow) * colGap, 150 + rowIndex * rowGap),
      );
      graphEdges.push({
        id: `${rootId}->${item.id}`,
        source: rootId,
        target: item.id,
        targetHandle: "in",
        type: "dispatch",
        data: {
          active: item.status === "running",
          error:
            item.status === "failed" ||
            item.status === "error" ||
            phaseOfCase(item, codegenByCase[item.caseKey]).tone === "error",
          delay: index * 0.2,
          label: "独立",
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 12,
          height: 12,
          color: edgeColor(item),
        },
      });
    });
    return { nodes, edges: graphEdges };
  }, [
    cases,
    chains,
    codegenByCase,
    elapsed,
    execution.id,
    failed,
    hasChainData,
    running,
    selected?.id,
  ]);

  return (
    <div className="run-dispatch-view">
      <div className="dd-deck run-dispatch-deck">
        <header className="dd-head">
          <div className="dd-head-left">
            <span className="dd-head-mark">
              <Activity size={15} />
            </span>
            <span className="dd-head-text">
              <span className="dd-kicker">RUN EXECUTION</span>
              <strong>{running ? "LIVE RUN TRACE" : "RUN TRACE"}</strong>
            </span>
          </div>
          <span className={`dd-live-pill ${running ? "on" : ""}`}>
            <i />
            {running ? "LIVE" : "FINISHED"}
          </span>
        </header>

        <div className="dd-stats">
          <span>
            <em>CASES</em>
            <strong>{cases.length}</strong>
          </span>
          <span>
            <em>PASSED</em>
            <strong>{passed}</strong>
          </span>
          <span className={failed ? "warn" : ""}>
            <em>FAILED</em>
            <strong>{failed}</strong>
          </span>
          <span>
            <em>ACTIVE</em>
            <strong>{active + pending}</strong>
          </span>
          <span>
            <em>TIME</em>
            <strong>{formatDuration(elapsed) || "—"}</strong>
          </span>
        </div>

        <div className="run-dispatch-phases">
          <div className="run-dispatch-phase">
            <span className="run-dispatch-phase-icon agent">
              <Bot size={13} />
            </span>
            <span className="run-dispatch-phase-text">
              <strong>① 生成脚本</strong>
              <span>Generator 模型 · 组内并发生成（≤3）· 组间并行（≤6）</span>
            </span>
            <span className="run-dispatch-phase-meta">
              {codegenSeen
                ? `${codegenDone} 完成 · ${codegenReused} 复用 · ${codegenFailedCases} 失败${
                    codegenRunning ? ` · ${codegenRunning} 进行中` : ""
                  }${codegenValues.length === 0 ? "（旧运行无阶段明细）" : ""}`
                : "本次运行没有记录脚本生成"}
            </span>
          </div>
          <span className="run-dispatch-phase-arrow">→</span>
          <div className="run-dispatch-phase">
            <span className="run-dispatch-phase-icon runner">
              <Play size={12} />
            </span>
            <span className="run-dispatch-phase-text">
              <strong>② 执行测试</strong>
              <span>Runner · 链内串行 · 链间并行（≤3）</span>
            </span>
            <span className="run-dispatch-phase-meta">
              {cases.length} 用例 · {active + pending} 进行中
            </span>
          </div>
        </div>

        <div
          className={`dd-graph run-dispatch-graph ${sideCollapsed ? "side-collapsed" : ""}`}
          role="img"
          aria-label={`测试运行调度图：${execution.id}，${cases
            .map((item) => `${item.caseKey}(${CASE_STATUS_LABEL[item.status] ?? item.status})`)
            .join("，")}`}
        >
          <div className="dd-graph-chrome" aria-hidden="true">
            <span>RUN TOPOLOGY</span>
            <span>
              {hasChainData
                ? `CHAINS ${chains.length} · CASES ${cases.length}`
                : `CASES ${cases.length} · EDGES ${edges.length}`}
            </span>
          </div>
          <div className="run-dispatch-flow">
          <ReactFlow
            key={`${execution.id}:${cases.map((item) => item.id).join("|")}`}
            nodes={nodes}
            edges={edges}
            nodeTypes={runNodeTypes}
            edgeTypes={dispatchEdgeTypes}
            fitView={cases.length <= 16}
            defaultViewport={{ x: 24, y: 12, zoom: 0.8 }}
            fitViewOptions={{ padding: 0.2 }}
            minZoom={0.25}
            maxZoom={1.2}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            proOptions={{ hideAttribution: true }}
            onNodeClick={(_, node) => {
              if (cases.some((item) => item.id === node.id)) {
                setSelectedId(node.id);
              }
            }}
            onPaneClick={() => setSelectedId(null)}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#cad8e8" />
            <Controls showInteractive={false} position="bottom-left" />
          </ReactFlow>
          <span className="dd-graph-scan" aria-hidden="true" />
          </div>

          {!sideCollapsed && (
            <aside className="run-dispatch-side">
              <div className="run-dispatch-side-head">
                <span className="run-dispatch-side-title">用例详情</span>
                <button
                  type="button"
                  className="run-dispatch-side-toggle"
                  title="收起详情"
                  aria-label="收起详情"
                  onClick={() => setSideCollapsed(true)}
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              <select
                className="run-dispatch-case-select"
                value={selected?.id ?? ""}
                onChange={(event) => setSelectedId(event.target.value || null)}
                aria-label="选择用例查看详情"
                title={selected ? selected.title || selected.caseKey : undefined}
              >
                {cases.map((item) => (
                  <option value={item.id} key={item.id}>
                    {CASE_STATUS_LABEL[item.status] ?? item.status} ·{" "}
                    {item.title || item.caseKey}
                  </option>
                ))}
              </select>

              {selected ? (
                <div className="run-dispatch-side-body">
                  <div className="dd-detail-head">
                    <span className={`dd-detail-avatar tone-${toneFor(selected.status)}`}>
                      <CaseIcon status={selected.status} size={13} />
                    </span>
                    <span className="dd-detail-title">
                      <strong title={selected.title || selected.caseKey}>
                        {selected.title || selected.caseKey}
                      </strong>
                      <span title={selected.caseKey}>{selected.caseKey}</span>
                    </span>
                    <span className={`dd-status ${nodeStatus(selected.status)}`}>
                      <CaseIcon status={selected.status} />
                      {CASE_STATUS_LABEL[selected.status] ?? selected.status}
                    </span>
                  </div>

                  {selectedPhase && (
                    <span className={`run-dispatch-phase-badge tone-${selectedPhase.tone}`}>
                      {selectedPhase.label}
                    </span>
                  )}

                  <div className="run-dispatch-codegen">
                    <div className="run-dispatch-codegen-head">
                      <Bot size={12} />
                      <strong>脚本生成</strong>
                      <span
                        className={`run-dispatch-codegen-status ${selectedCodegenStatusClass}`}
                      >
                        {selectedCodegenStatus}
                      </span>
                    </div>
                    {(selectedCodegen?.model ||
                      selectedCodegen?.durationMs != null ||
                      selectedCodegen?.chars) && (
                      <div className="run-dispatch-codegen-meta">
                        {selectedCodegen?.model && (
                          <span>MODEL {selectedCodegen.model}</span>
                        )}
                        {selectedCodegen?.durationMs != null && (
                          <span>TIME {formatDuration(selectedCodegen.durationMs)}</span>
                        )}
                        {selectedCodegen?.chars ? (
                          <span>CODE {selectedCodegen.chars} 字符</span>
                        ) : null}
                      </div>
                    )}
                    {selectedCodegen?.stages?.length ? (
                      <ol className="run-dispatch-stages">
                        {selectedCodegen.stages.map((stage) => (
                          <li className={stage.status} key={stage.key}>
                            <span className="run-dispatch-stage-icon">
                              {stage.status === "ok" ? (
                                <CheckCircle2 size={10} />
                              ) : stage.status === "error" ? (
                                <XCircle size={10} />
                              ) : stage.status === "running" ? (
                                <Loader2 className="spin" size={10} />
                              ) : (
                                <CircleDashed size={10} />
                              )}
                            </span>
                            <span className="run-dispatch-stage-label">
                              {stage.label}
                            </span>
                            {stage.durationMs != null && (
                              <em>{formatDuration(stage.durationMs)}</em>
                            )}
                            {stage.detail && (
                              <span
                                className="run-dispatch-stage-detail"
                                title={stage.detail}
                              >
                                {stage.detail}
                              </span>
                            )}
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <span className="dd-run-step-empty">
                        {selectedCodegen
                          ? "还没有阶段记录。"
                          : selectedPhase?.tone === "error"
                            ? "本次生成失败，但没有阶段明细。"
                            : "本次运行没有记录脚本生成。"}
                      </span>
                    )}
                    {selectedCodegenError && (
                      <p className="dd-run-failure">{selectedCodegenError}</p>
                    )}
                  </div>

                  <div className="run-dispatch-runner">
                    <div className="run-dispatch-codegen-head">
                      <Play size={11} />
                      <strong>执行测试</strong>
                      <span
                        className={`run-dispatch-codegen-status ${nodeStatus(
                          selected.status,
                        )}`}
                      >
                        {CASE_STATUS_LABEL[selected.status] ?? selected.status}
                      </span>
                    </div>

                    <div className="dd-detail-chips">
                      <span>PRIORITY {selected.priority ?? "—"}</span>
                      <span>STEPS {stepsOf(selected).length}</span>
                    </div>

                    {selectedPhase?.tone !== "error" && selected.failureError && (
                      <p className="dd-run-failure">{selected.failureError}</p>
                    )}

                    <div className="dd-run-steps">
                      {stepsOf(selected).length ? (
                        stepsOf(selected).map((step, index) => (
                          <div className="dd-run-step" key={step.id}>
                            <span className="dd-run-step-index">#{index + 1}</span>
                            <span className={`dd-status ${nodeStatus(step.status)}`}>
                              <CaseIcon status={step.status} size={10} />
                            </span>
                            <span className="dd-run-step-text">
                              {step.actualAction ?? "（没有记录实际动作）"}
                            </span>
                            {step.durationMs != null && (
                              <span className="dd-run-step-time">
                                {formatDuration(step.durationMs ?? undefined)}
                              </span>
                            )}
                          </div>
                        ))
                      ) : (
                        <span className="dd-run-step-empty">还没有执行步骤。</span>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <span className="dd-run-step-empty">选择一个用例查看详情。</span>
              )}
            </aside>
          )}

          {sideCollapsed && (
            <button
              type="button"
              className="run-dispatch-side-open"
              title="展开详情"
              aria-label="展开详情"
              onClick={() => setSideCollapsed(false)}
            >
              <ChevronLeft size={14} />
              详情
            </button>
          )}
        </div>

        <footer className="dd-foot">
          <Activity size={11} />
          <span>
            同一链：脚本全部就绪后按顺序执行 · 多链并行 · 节点内 ①写脚本 → ②跑测试 · 测试运行不经过聊天 Agent
          </span>
        </footer>
      </div>
    </div>
  );
}
