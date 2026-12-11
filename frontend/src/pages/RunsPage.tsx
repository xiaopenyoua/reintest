import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ChevronDown, ChevronLeft, Copy, Filter, Maximize2, RefreshCw, Search, X, ZoomIn, ZoomOut } from "lucide-react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";
import { authFetch } from "../keycloak";
import { buildPlaywrightCode } from "../playwright-code";

const SOURCE_LABEL: Record<string, string> = {
  manual: "手动",
  schedule: "排期",
  api: "API",
};

interface ExecutionRow {
  id: string;
  environmentName?: string;
  runSource?: string;
  status: string;
  expectedCount: number;
  completedCount: number;
  passed?: number;
  failed?: number;
  total?: number;
  createdAt: string;
  updatedAt: string;
}

interface ResultStep {
  id: string;
  stepIndex: number;
  plannedType: string | null;
  actualAction: string | null;
  status: string;
  durationMs: number | null;
  pageUrl?: string | null;
  pageTitle?: string | null;
  screenshotPath?: string | null;
  htmlPath?: string | null;
}

interface ExecutionTouch {
  id: string;
  seq: number;
  pageUrl: string | null;
  pageTitle: string | null;
  action: string | null;
  elementMeta?: {
    label?: string;
    tag?: string;
    href?: string;
    index?: number;
    box?: { x: number; y: number; width: number; height: number };
    candidates?: unknown;
  } | null;
  screenshotPath: string | null;
  createdAt: string;
}

export interface ExecutionDetail {
  execution: ExecutionRow & {
    projectId: string;
    environmentName?: string;
    runSource?: string;
  };
  project: { id: string; name: string };
  cases: Array<{
    id: string;
    caseKey: string;
    title?: string | null;
    priority?: string | null;
    categorySlug?: string | null;
    status: string;
    failureClass: string | null;
    failureSignature: string | null;
    failureError?: string | null;
    failureCause?: string | null;
    failureFixPrompt?: string | null;
    steps?: ResultStep[];
    touches?: ExecutionTouch[];
  }>;
  artifacts: Array<{
    id: string;
    kind: string;
    path: string;
    mime: string | null;
    resultId?: string | null;
  }>;
}

const STATUS_LABEL: Record<string, string> = {
  dispatching: "排队中",
  running: "运行中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  pending: "待运行",
  passed: "通过",
  skipped: "跳过",
};

function statusClass(status: string): string {
  if (status === "completed" || status === "passed") return "badge badge-pass";
  if (status === "failed") return "badge badge-fail";
  if (status === "running") return "badge badge-outline";
  return "badge badge-muted";
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN");
}

function durationText(createdAt?: string, updatedAt?: string): string | null {
  if (!createdAt || !updatedAt) return null;
  const diff = new Date(updatedAt).getTime() - new Date(createdAt).getTime();
  if (!Number.isFinite(diff) || diff < 0) return null;
  const seconds = Math.round(diff / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分 ${seconds % 60} 秒`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

function timeAgo(value: string): string {
  const diff = Date.now() - new Date(value).getTime();
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

export function RunsPage() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const [rows, setRows] = useState<ExecutionRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [menuId, setMenuId] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const rowsRef = useRef<ExecutionRow[]>([]);
  const PAGE_SIZE = 50;

  const load = useCallback(
    async (offset = 0, append = false) => {
      if (!projectId) return;
      const response = await authFetch(
        `/api/v1/projects/${projectId}/executions?limit=${PAGE_SIZE}&offset=${offset}`,
      );
      if (!response.ok) {
        setError(`加载运行失败：${response.status}`);
        return;
      }
      const body = (await response.json()) as ExecutionRow[];
      setHasMore(body.length === PAGE_SIZE);
      setRows((previous) => (append ? [...previous, ...body] : body));
      setError(null);
    },
    [projectId],
  );

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    void load(0, false);
    const timer = window.setInterval(() => {
      if (rowsRef.current.length <= PAGE_SIZE) void load(0, false);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [load]);

  const visible = useMemo(() => {
    const text = query.trim();
    return rows.filter((row) => {
      if (statusFilter === "running" && row.status !== "running" && row.status !== "dispatching") {
        return false;
      }
      if (statusFilter === "completed" && row.status !== "completed") return false;
      if (statusFilter === "failed" && row.status !== "failed") return false;
      if (!text) return true;
      return row.id.includes(text) || formatTime(row.createdAt).includes(text);
    });
  }, [rows, query, statusFilter]);

  const rerun = async (row: ExecutionRow, failedOnly: boolean) => {
    setMenuId(null);
    const response = await authFetch(`/api/v1/executions/${row.id}/rerun`, {
      method: "POST",
      body: JSON.stringify({ failedOnly }),
    });
    if (response.ok) {
      const created = (await response.json()) as { executionId: string };
      await load();
      navigate(`/projects/${projectId}/runs/${created.executionId}`);
    }
  };

  return (
    <div className="projects-main runs-main">
      <div className="breadcrumb">测试运行</div>
      <div className="page-heading">
        <div>
          <h1>测试运行</h1>
          <p>
            {rows.length
              ? `${rows.length} 次运行 · 最近一次 ${timeAgo(rows[0]!.createdAt)}`
              : "还没有测试运行。"}
          </p>
        </div>
        <button className="secondary-button" onClick={() => void load()}>
          <RefreshCw size={14} /> 刷新
        </button>
      </div>
      {error && <div className="global-error">{error}</div>}

      <div className="toolbar">
        <input
          className="setup-input runs-search"
          placeholder="搜索运行"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          className="setup-input run-filter"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
        >
          <option value="all">全部状态</option>
          <option value="running">进行中</option>
          <option value="completed">已完成</option>
          <option value="failed">失败</option>
        </select>
      </div>

      <div className="projects-table-wrap">
        <table className="projects-table runs-table">
          <thead>
            <tr>
              <th>环境</th>
              <th>结果</th>
              <th>时间</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map((row, index) => {
              const passed = row.passed ?? 0;
              const failed = row.failed ?? 0;
              const total = row.total ?? row.expectedCount;
              return (
                <tr key={row.id}>
                  <td>
                    <button
                      className="text-button run-env"
                      onClick={() => navigate(`/projects/${projectId}/runs/${row.id}`)}
                    >
                      {row.environmentName || "default"}
                    </button>
                  </td>
                  <td>
                    <span className={statusClass(row.status)}>
                      {STATUS_LABEL[row.status] ?? row.status}
                    </span>
                    {total > 0 && (
                      <span className="run-result-text">
                        {passed} 通过
                        {failed > 0 ? `, ${failed} 失败` : ""} · {total - failed} / {total} 通过
                      </span>
                    )}
                  </td>
                  <td>
                    <span>{formatTime(row.createdAt)}</span>
                    <span className="muted run-time-meta">
                      {" · "}
                      {timeAgo(row.createdAt)} · {SOURCE_LABEL[row.runSource ?? "manual"] ?? "手动"}
                      {durationText(row.createdAt, row.updatedAt)
                        ? ` · 用时 ${durationText(row.createdAt, row.updatedAt)}`
                        : ""}
                      {index === 0 && <span className="latest-pill">最新</span>}
                    </span>
                  </td>
                  <td className="run-row-actions">
                    <div className="row-menu-wrap">
                      <button
                        className="secondary-button runs-rerun"
                        aria-expanded={menuId === row.id}
                        onClick={() => setMenuId(menuId === row.id ? null : row.id)}
                      >
                        重新运行 <ChevronDown size={13} />
                      </button>
                      {menuId === row.id && (
                        <div className="row-menu" role="menu">
                          <button role="menuitem" onClick={() => void rerun(row, true)}>
                            重跑失败用例
                          </button>
                          <button role="menuitem" onClick={() => void rerun(row, false)}>
                            重跑全部
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!visible.length && (
              <tr>
                <td colSpan={4} className="muted">
                  还没有测试运行。先在计划面板点“应用并运行”。
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {hasMore && (
          <div className="load-more-row">
            <button
              className="secondary-button"
              onClick={() => void load(rows.length, true)}
            >
              加载更多
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const URL_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#@!$&'()*+=%]+/g;

function normalizePage(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/$/, "");
    return `${parsed.origin}${path}${parsed.search}`;
  } catch {
    return url.replace(/[，。、；;,.]$/, "");
  }
}

function pagesOfCase(steps: ResultStep[] | undefined): string[] {
  const pages: string[] = [];
  for (const step of steps ?? []) {
    if (step.pageUrl) {
      const normalized = normalizePage(step.pageUrl);
      if (!pages.includes(normalized)) pages.push(normalized);
      continue;
    }
    const text = `${step.actualAction ?? ""}`;
    const matches = text.match(URL_PATTERN);
    if (!matches) continue;
    for (const match of matches) {
      const cleaned = match.replace(/[，。、；;,.]$/, "");
      const normalized = normalizePage(cleaned);
      if (!pages.includes(normalized)) pages.push(normalized);
    }
  }
  return pages;
}

function pathLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return url;
  }
}

type ActivityLabel = { id: string; title: string; seconds: number };

type RunNodeData = {
  page: string;
  runId: string;
  touch?: ExecutionTouch;
  step?: ResultStep;
  tests: number;
  touches: number;
  failed: number;
  active: boolean;
  dim: boolean;
  running: boolean;
  activities: ActivityLabel[];
  box?: { x: number; y: number; width: number; height: number } | null;
};
type RunFlowNode = Node<RunNodeData, "runPage">;

function RunPageNode({ data }: NodeProps<RunFlowNode>) {
  return (
    <div
      className={`run-flow-card${data.active ? " active" : ""}${data.dim ? " dimmed" : ""}${data.box ? " highlighted" : ""}${data.failed ? " failed" : ""}`}
      data-page={data.page}
    >
      <Handle type="target" position={Position.Left} className="run-flow-handle" />
      <div className="run-flow-thumb">
        {data.touch ? (
          <TouchThumb runId={data.runId} touch={data.touch} box={data.box} />
        ) : data.step ? (
          <StepThumb runId={data.runId} step={data.step} />
        ) : (
          <span className="run-map-thumb-skeleton">
            {data.running && <span className="run-map-node-spinner" />}
          </span>
        )}
        {data.activities.slice(0, 3).map((activity, index) => (
          <span
            key={activity.id}
            className="run-activity-pill"
            style={{ top: 26 + index * 26 }}
            data-testid="activity-pill"
          >
            <i />
            {activity.title} {activity.seconds}s
          </span>
        ))}
      </div>
      <div className="run-flow-text">
        <strong>{pathLabel(data.page)}</strong>
        {data.failed > 0 && (
          <span className="run-flow-failed">{data.failed} failed here</span>
        )}
        <span>
          {data.tests} tests · {data.touches} touches
        </span>
      </div>
      <Handle type="source" position={Position.Right} className="run-flow-handle" />
    </div>
  );
}

const runNodeTypes = { runPage: RunPageNode };

function FlowApiBridge({ onReady }: { onReady: (flow: any) => void }) {
  const flow = useReactFlow();
  useEffect(() => {
    onReady(flow);
  }, [flow, onReady]);
  return null;
}

function InitialFlowViewport({ x, y }: { x: number; y: number }) {
  const flow = useReactFlow();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void flow.setViewport({ x, y, zoom: 1 });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [flow, x, y]);
  return null;
}

function AutoCamera({
  pages,
  running,
  onState,
}: {
  pages: string[];
  running: boolean;
  onState: (state: "idle" | "focus" | "overview") => void;
}) {
  const flow = useReactFlow();
  const seen = useRef<string[]>([]);
  const focusTimer = useRef<number | null>(null);
  const overviewTimer = useRef<number | null>(null);
  const key = pages.join("|");

  useEffect(() => {
    if (overviewTimer.current) window.clearTimeout(overviewTimer.current);
    if (focusTimer.current) window.clearTimeout(focusTimer.current);
    const previous = new Set(seen.current);
    const fresh = pages.filter((page) => !previous.has(page));
    seen.current = pages;
    if (!pages.length) {
      onState("idle");
      return;
    }
    const target = fresh[fresh.length - 1];
    if (target) {
      const timer = window.setTimeout(() => {
        const node = flow.getNode(target);
        if (node) {
          const width = 250;
          const height = 190;
          onState("focus");
          void flow.setCenter(
            node.position.x + width / 2,
            node.position.y + height / 2,
            { zoom: 3.4, duration: 900 },
          );
          focusTimer.current = window.setTimeout(() => {
            onState("overview");
            void flow.fitView({ padding: 0.16, duration: 1000, maxZoom: 1.15 });
          }, 2800);
        }
      }, 40);
      return () => window.clearTimeout(timer);
    }
    if (!running && previous.size && fresh.length === 0) {
      // Leave the final state at an overview rather than a stale close-up.
      onState("overview");
      void flow.fitView({ padding: 0.16, duration: 900, maxZoom: 1.15 });
    }
  }, [flow, key, onState, pages, running]);

  useEffect(
    () => () => {
      if (focusTimer.current) window.clearTimeout(focusTimer.current);
      if (overviewTimer.current) window.clearTimeout(overviewTimer.current);
    },
    [],
  );
  return null;
}

export function RunMap({
  cases,
  running,
  runId,
  highlightCaseKey,
  highlightElement,
  focusPage,
  onNodeClick,
  now = Date.now(),
}: {
  cases: ExecutionDetail["cases"];
  running: boolean;
  runId: string;
  highlightCaseKey?: string | null;
  highlightElement?: { page: string; action: string } | null;
  focusPage?: string | null;
  onNodeClick?: (page: string) => void;
  now?: number;
}) {
  const graph = useMemo(() => {
    const order: string[] = [];
    const touches = new Map<string, number>();
    const tests = new Map<string, Set<string>>();
    const edges = new Map<string, number>();
    const thumbByPage = new Map<string, ExecutionTouch>();
    const stepByPage = new Map<string, ResultStep>();
    const casePaths = new Map<string, string[]>();
    const edgeCases = new Map<string, Set<string>>();
    const statusByCase = new Map(cases.map((item) => [item.caseKey, item.status]));
    const failedByPage = new Map<string, number>();
    for (const item of cases) {
      for (const touch of item.touches ?? []) {
        if (!touch.pageUrl || !touch.screenshotPath) continue;
        thumbByPage.set(normalizePage(touch.pageUrl), touch);
      }
      for (const step of item.steps ?? []) {
        if (!step.pageUrl || !step.screenshotPath) continue;
        stepByPage.set(normalizePage(step.pageUrl), step);
      }
      const touchPages = (item.touches ?? [])
        .map((touch) => (touch.pageUrl ? normalizePage(touch.pageUrl) : null))
        .filter((page): page is string => Boolean(page));
      const pages = pagesOfCase(item.steps);
      const path = touchPages.length ? touchPages : pages;
      casePaths.set(item.caseKey, path);
      for (const page of path) {
        if (!order.includes(page)) order.push(page);
        touches.set(page, (touches.get(page) ?? 0) + 1);
        const bucket = tests.get(page) ?? new Set<string>();
        bucket.add(item.caseKey);
        tests.set(page, bucket);
      }
      for (let index = 0; index < path.length - 1; index += 1) {
        const key = `${path[index]}→${path[index + 1]}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
        const bucket = edgeCases.get(key) ?? new Set<string>();
        bucket.add(item.caseKey);
        edgeCases.set(key, bucket);
      }
      if (item.status === "failed") {
        const failedPage = path[path.length - 1];
        if (failedPage) {
          failedByPage.set(failedPage, (failedByPage.get(failedPage) ?? 0) + 1);
        }
      }
    }
    return { order, touches, tests, edges, thumbByPage, stepByPage, casePaths, edgeCases, statusByCase, failedByPage };
  }, [cases]);

  const activityByPage = useMemo(() => {
    const map = new Map<string, ActivityLabel[]>();
    for (const item of cases) {
      if (item.status !== "running") continue;
      const touches = item.touches ?? [];
      const latest = [...touches]
        .reverse()
        .find((touch) => touch.pageUrl && touch.screenshotPath);
      if (!latest?.pageUrl) continue;
      const page = normalizePage(latest.pageUrl);
      const seconds = Math.max(
        1,
        Math.floor((now - new Date(latest.createdAt).getTime()) / 1000),
      );
      const bucket = map.get(page) ?? [];
      bucket.push({
        id: item.caseKey,
        title: item.title ?? item.caseKey,
        seconds,
      });
      map.set(page, bucket);
    }
    return map;
  }, [cases, now]);

  const activePages = highlightCaseKey
    ? new Set(graph.casePaths.get(highlightCaseKey) ?? [])
    : null;
  const highlightTouch = useMemo(() => {
    if (!highlightElement) return null;
    for (const item of cases) {
      for (const touch of item.touches ?? []) {
        if (
          touch.pageUrl &&
          normalizePage(touch.pageUrl) === highlightElement.page &&
          touchLabel(touch) === highlightElement.action
        ) {
          return touch;
        }
      }
    }
    return null;
  }, [cases, highlightElement]);
  const flowRef = useRef<any>(null);
  const [cameraState, setCameraState] = useState<
    "idle" | "focus" | "overview"
  >("idle");
  useEffect(() => {
    if (!highlightElement || !flowRef.current) return;
    const timer = window.setTimeout(() => {
      const node = flowRef.current.getNode(highlightElement.page);
      if (node) {
        const width = node.measured?.width ?? 240;
        const height = node.measured?.height ?? 152;
        void flowRef.current.setCenter(
          node.position.x + width / 2,
          node.position.y + height / 2,
          { zoom: flowRef.current.getZoom(), duration: 500 },
        );
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [highlightElement]);
  useEffect(() => {
    if (!focusPage || !flowRef.current) return;
    const timer = window.setTimeout(() => {
      const node = flowRef.current.getNode(focusPage);
      if (node) {
        const width = node.measured?.width ?? 240;
        const height = node.measured?.height ?? 152;
        void flowRef.current.setCenter(
          node.position.x + width / 2,
          node.position.y + height / 2,
          { zoom: flowRef.current.getZoom(), duration: 500 },
        );
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [focusPage]);
  const centerNode = (node: any) => {
    const flow = flowRef.current;
    if (!flow) return;
    const width = node.measured?.width ?? 240;
    const height = node.measured?.height ?? 152;
    void flow.setCenter(node.position.x + width / 2, node.position.y + height / 2, {
      zoom: flow.getZoom(),
      duration: 550,
    });
  };

  if (!graph.order.length) {
    if (running) {
      return (
        <div className="run-map run-map-live">
          <div className="run-map-canvas run-map-canvas-skeleton">
            <div className="run-map-skeleton-track">
              <span className="run-map-skeleton-start" />
              {[0, 1, 2].map((index) => (
                <div className="run-map-skeleton-card" key={index}>
                  <span className="run-map-thumb-skeleton" />
                  <span className="run-map-skeleton-line wide" />
                  <span className="run-map-skeleton-line" />
                </div>
              ))}
            </div>
          </div>
          <div className="run-map-hint">正在打开页面并记录步骤…</div>
        </div>
      );
    }
    return (
      <div className="run-map-empty">
        这次运行的步骤里没有出现可识别的页面地址，因此无法绘制页面地图。
      </div>
    );
  }

  const nodeWidth = 250;
  const nodeHeight = 190;
  const layoutGraph = new dagre.graphlib.Graph();
  layoutGraph.setGraph({
    rankdir: "LR",
    nodesep: 70,
    ranksep: 120,
    marginx: 60,
    marginy: 60,
  });
  layoutGraph.setDefaultEdgeLabel(() => ({}));
  for (const page of graph.order) {
    layoutGraph.setNode(page, { width: nodeWidth, height: nodeHeight });
  }
  for (const key of graph.edges.keys()) {
    const [from, to] = key.split("→");
    if (from && to) layoutGraph.setEdge(from, to);
  }
  dagre.layout(layoutGraph);

  const nodes: RunFlowNode[] = graph.order.map((page) => {
    const position = layoutGraph.node(page) as
      | { x: number; y: number }
      | undefined;
    const activities = activityByPage.get(page) ?? [];
    return {
      id: page,
      type: "runPage",
      position: {
        x: (position?.x ?? 0) - nodeWidth / 2,
        y: (position?.y ?? 0) - nodeHeight / 2,
      },
      data: {
        page,
        runId,
        touch:
          highlightElement?.page === page && highlightTouch
            ? highlightTouch
            : graph.thumbByPage.get(page),
        step: graph.stepByPage.get(page),
        tests: graph.tests.get(page)?.size ?? 0,
        touches: graph.touches.get(page) ?? 0,
        failed: graph.failedByPage.get(page) ?? 0,
        active:
          Boolean(activePages?.has(page)) || highlightElement?.page === page,
        dim: Boolean(activePages && !activePages.has(page)),
        running: activities.length > 0,
        activities,
        box:
          highlightElement?.page === page
            ? highlightTouch?.elementMeta?.box ?? null
            : null,
      },
      style: { width: nodeWidth },
      draggable: false,
    };
  });

  const flowEdges: Edge[] = [...graph.edges.entries()].map(([key, count]) => {
    const [from, to] = key.split("→");
    const active = Boolean(activePages && activePages.has(from!) && activePages.has(to!));
    const edgeStatuses = [...(graph.edgeCases.get(key) ?? [])].map(
      (caseKey) => graph.statusByCase.get(caseKey),
    );
    const anyFailed = edgeStatuses.some((status) => status === "failed");
    const allPassed =
      edgeStatuses.length > 0 && edgeStatuses.every((status) => status === "passed");
    const color = active
      ? "var(--blue)"
      : anyFailed
        ? "var(--red)"
        : allPassed
          ? "var(--green)"
          : "var(--border-strong)";
    return {
      id: key,
      source: from!,
      target: to!,
      type: "default",
      className: active ? "edge-active" : anyFailed ? "edge-failed" : "",
      label: String(count),
      labelStyle: { fontSize: 10, fill: "var(--text-faint)" },
      labelBgStyle: { fill: "var(--card)", fillOpacity: 0.9 },
      style: {
        stroke: color,
        strokeWidth: active ? 2.4 : 1.8,
        opacity: activePages && !active ? 0.18 : 1,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color },
    };
  });

  return (
    <div className="run-map run-map-flow">
      <ReactFlow
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={runNodeTypes}
        defaultViewport={{ x: 80, y: 220, zoom: 1 }}
        minZoom={0.2}
        maxZoom={2}
        nodesConnectable={false}
        nodesDraggable={false}
        elementsSelectable
        onNodeClick={(_, node) => {
          centerNode(node);
          onNodeClick?.(node.id);
        }}
        panOnScroll
        zoomOnScroll
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={18}
          size={1.5}
          color="var(--border-strong)"
        />
        <Controls showInteractive={false} position="top-left" />
        <InitialFlowViewport x={80} y={220} />
        <FlowApiBridge onReady={(flow) => { flowRef.current = flow; }} />
      </ReactFlow>
      <div className="run-map-hint">拖动画布平移，悬停测试查看路径，点击缩略图打开用例结果。</div>
    </div>
  );
}

function TouchThumb({
  runId,
  touch,
  box,
}: {
  runId: string;
  touch: ExecutionTouch;
  box?: { x: number; y: number; width: number; height: number } | null;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const hasShot = Boolean(touch.screenshotPath);
  useEffect(() => {
    let revoked: string | null = null;
    if (!hasShot) return;
    void (async () => {
      const response = await authFetch(
        `/api/v1/executions/${runId}/touches/${touch.id}/asset`,
      );
      if (!response.ok) return;
      const blob = await response.blob();
      revoked = URL.createObjectURL(blob);
      setUrl(revoked);
    })();
    return () => {
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [runId, touch.id, hasShot]);
  if (!hasShot || !url) return <span className="run-case-thumb placeholder" />;
  if (!box || !size) {
    return (
      <img
        className="run-case-thumb"
        src={url}
        alt={`${touch.pageTitle ?? "页面"} 截图`}
        onLoad={(event) =>
          setSize({
            width: event.currentTarget.naturalWidth,
            height: event.currentTarget.naturalHeight,
          })
        }
      />
    );
  }
  return (
    <span className="run-thumb-box">
      <img
        className="run-case-thumb"
        src={url}
        alt={`${touch.pageTitle ?? "页面"} 截图`}
        onLoad={(event) =>
          setSize({
            width: event.currentTarget.naturalWidth,
            height: event.currentTarget.naturalHeight,
          })
        }
      />
      <span
        className="run-thumb-box-outline"
        style={{
          left: `${(box.x / size.width) * 100}%`,
          top: `${(box.y / size.height) * 100}%`,
          width: `${(box.width / size.width) * 100}%`,
          height: `${(box.height / size.height) * 100}%`,
        }}
      />
    </span>
  );
}

function StepThumb({ runId, step }: { runId: string; step: ResultStep }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoked: string | null = null;
    if (!step.screenshotPath) return;
    void (async () => {
      const response = await authFetch(
        `/api/v1/executions/${runId}/steps/${step.id}/asset?kind=screenshot`,
      );
      if (!response.ok) return;
      const blob = await response.blob();
      revoked = URL.createObjectURL(blob);
      setUrl(revoked);
    })();
    return () => {
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [runId, step.id, step.screenshotPath]);
  if (!url) return <span className="run-map-thumb-skeleton" />;
  return (
    <img
      className="run-case-thumb"
      src={url}
      alt={`${step.pageTitle ?? "页面"} 步骤截图`}
    />
  );
}

export function RunTestsPanel({
  runId,
  cases,
  onOpenCase,
  onHoverCase,
}: {
  runId: string;
  cases: ExecutionDetail["cases"];
  onOpenCase: (caseId: string) => void;
  onHoverCase?: (caseKey: string | null) => void;
}) {
  const [filter, setFilter] = useState("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const visible = cases.filter((item) => {
    if (filter === "passed") return item.status === "passed";
    if (filter === "failed") return item.status === "failed";
    if (filter === "blocked") return item.status === "skipped";
    return true;
  });
  const groups = new Map<string, ExecutionDetail["cases"]>();
  for (const item of visible) {
    const key = item.categorySlug ?? "测试";
    const bucket = groups.get(key) ?? [];
    bucket.push(item);
    groups.set(key, bucket);
  }
  const passed = cases.filter((item) => item.status === "passed").length;
  return (
    <aside className="run-tests-panel">
      <div className="run-tests-head">
        <strong>测试</strong>
        <span className="muted">
          {passed}/{cases.length} 通过
        </span>
        <div className="panel-page-menu" style={{ marginLeft: "auto" }}>
          <button
            type="button"
            className="icon-button ghost"
            title="筛选测试"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((value) => !value)}
          >
            <Filter size={14} />
          </button>
          {filterOpen && (
            <div className="page-menu page-menu-right" style={{ width: 180 }}>
              <label className="settings-field">
                <span>运行状态</span>
                <select
                  className="setup-input"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                >
                  <option value="all">全部状态</option>
                  <option value="passed">通过</option>
                  <option value="failed">失败</option>
                  <option value="blocked">阻塞</option>
                </select>
              </label>
            </div>
          )}
        </div>
      </div>
      <div className="run-tests-body">
        {[...groups.entries()].map(([group, items]) => (
          <section key={group}>
            <div className="run-tests-group">{group}</div>
            {items.map((item) => {
              const thumbTouch = latestShotTouch(item);
              return (
              <button
                key={item.id}
                className="run-test-row"
                onClick={() => onOpenCase(item.id)}
                onMouseEnter={() => onHoverCase?.(item.caseKey)}
                onMouseLeave={() => onHoverCase?.(null)}
              >
                {thumbTouch ? (
                  <TouchThumb runId={runId} touch={thumbTouch} />
                ) : (
                  <span className="run-test-thumb run-case-thumb placeholder" />
                )}
                <span className="run-test-meta">
                  <strong>{item.title ?? item.caseKey}</strong>
                  <span className="muted">
                    {item.status === "running"
                      ? "运行中…"
                      : item.status === "pending"
                        ? "排队中"
                        : item.steps?.length
                          ? `${item.steps.length} 步 · ${item.touches?.length ?? 0} 次操作`
                          : STATUS_LABEL[item.status] ?? item.status}
                  </span>
                </span>
                <span className={statusClass(item.status)}>
                  {STATUS_LABEL[item.status] ?? item.status}
                </span>
              </button>
              );
            })}
          </section>
        ))}
        {!visible.length && <div className="explore-empty">还没有用例结果。</div>}
      </div>
    </aside>
  );
}

function latestShotTouch(item: ExecutionDetail["cases"][number]): ExecutionTouch | null {
  for (let index = (item.touches?.length ?? 0) - 1; index >= 0; index -= 1) {
    const touch = item.touches![index]!;
    if (touch.screenshotPath) return touch;
  }
  return null;
}

function candidateCount(touch: ExecutionTouch | undefined): number {
  const candidates = touch?.elementMeta?.candidates;
  return Array.isArray(candidates) ? candidates.length : 0;
}

function candidateTooltip(touch: ExecutionTouch | undefined): string | undefined {
  const candidates = touch?.elementMeta?.candidates;
  if (!Array.isArray(candidates)) return undefined;
  const labels = candidates
    .map((entry) => {
      if (!entry || typeof entry !== "object") return "";
      const candidate = entry as {
        name?: unknown;
        label?: unknown;
        role?: unknown;
        placeholder?: unknown;
      };
      return String(
        candidate.name ??
          candidate.label ??
          candidate.placeholder ??
          candidate.role ??
          "",
      );
    })
    .filter(Boolean);
  return labels.length ? labels.join(" / ") : undefined;
}

function touchLabel(touch: ExecutionTouch): string {
  const meta = touch.elementMeta;
  if (meta?.label) {
    return `“${meta.label}”${meta.tag ? ` ${meta.tag}` : ""}`;
  }
  return touch.action?.trim() || "页面访问";
}

function casePath(cases: ExecutionDetail["cases"][number]): string[] {
  const touchPages = (cases.touches ?? [])
    .map((touch) => (touch.pageUrl ? normalizePage(touch.pageUrl) : null))
    .filter((page): page is string => Boolean(page));
  const pages = pagesOfCase(cases.steps);
  return touchPages.length ? touchPages : pages;
}

export function RunPageInspector({
  runId,
  page,
  cases,
  onBack,
  onOpenCase,
  onSelectElement,
  onSelectPage,
}: {
  runId: string;
  page: string;
  cases: ExecutionDetail["cases"];
  onBack: () => void;
  onOpenCase?: (caseId: string) => void;
  onSelectElement?: (action: string) => void;
  onSelectPage?: (page: string) => void;
}) {
  const relevant = cases.filter((item) => casePath(item).includes(page));
  const pageTouches = cases.flatMap((item) =>
    (item.touches ?? []).filter(
      (touch) => touch.pageUrl && normalizePage(touch.pageUrl) === page,
    ),
  );
  const actions = new Map<string, number>();
  for (const touch of pageTouches) {
    const action = touchLabel(touch);
    actions.set(action, (actions.get(action) ?? 0) + 1);
  }
  const arrivedFrom = new Map<string, number>();
  const leadsTo = new Map<string, number>();
  for (const item of cases) {
    const path = casePath(item);
    for (const [index, entry] of path.entries()) {
      if (entry !== page) continue;
      const previous = path[index - 1];
      const next = path[index + 1];
      if (previous) arrivedFrom.set(previous, (arrivedFrom.get(previous) ?? 0) + 1);
      if (next) leadsTo.set(next, (leadsTo.get(next) ?? 0) + 1);
    }
  }
  const shot = pageTouches.find((touch) => touch.screenshotPath) ?? null;
  const stepShot =
    cases
      .flatMap((item) => item.steps ?? [])
      .find(
        (step) =>
          step.pageUrl &&
          step.screenshotPath &&
          normalizePage(step.pageUrl) === page,
      ) ?? null;
  return (
    <aside className="run-tests-panel run-page-panel">
      <div className="run-tests-head">
        <button type="button" className="text-button run-page-back" onClick={onBack}>
          <ChevronLeft size={13} /> 测试
        </button>
        <span className="muted">Page</span>
      </div>
      <div className="run-page-body">
        <strong className="run-page-path">{pathLabel(page)}</strong>
        <span className="muted">
          {relevant.length} 条测试到达 · {pageTouches.length} 次元素操作
        </span>
        <div className="run-page-shot">
          {shot ? (
            <TouchThumb runId={runId} touch={shot} />
          ) : stepShot ? (
            <StepThumb runId={runId} step={stepShot} />
          ) : (
            <span className="run-map-thumb-skeleton" />
          )}
        </div>
        <section>
          <h4>Touched here</h4>
          {actions.size ? (
            [...actions.entries()].map(([action, count], index) => (
              <button
                type="button"
                className="run-page-line run-page-link"
                key={action}
                onClick={() => onSelectElement?.(action)}
              >
                <span>
                  {index + 1} {action}
                </span>
                <span className="muted">×{count}</span>
              </button>
            ))
          ) : (
            <p className="muted">这个页面没有记录到元素操作。</p>
          )}
        </section>
        <section>
          <h4>Arrived from</h4>
          {arrivedFrom.size ? (
            [...arrivedFrom.entries()].map(([from, count]) => (
              <button
                type="button"
                className="run-page-line run-page-link"
                key={from}
                onClick={() => onSelectPage?.(from)}
              >
                <span>← {pathLabel(from)}</span>
                <span className="muted">×{count}</span>
              </button>
            ))
          ) : (
            <p className="muted">这是起点页面。</p>
          )}
        </section>
        <section>
          <h4>Leads to</h4>
          {leadsTo.size ? (
            [...leadsTo.entries()].map(([to, count]) => (
              <button
                type="button"
                className="run-page-line run-page-link"
                key={to}
                onClick={() => onSelectPage?.(to)}
              >
                <span>→ {pathLabel(to)}</span>
                <span className="muted">×{count}</span>
              </button>
            ))
          ) : (
            <p className="muted">这次运行没有从该页面继续跳转。</p>
          )}
        </section>
        <section>
          <h4>Tests that reached it</h4>
          {relevant.map((item) => (
            <button
              type="button"
              className="run-page-test"
              key={item.id}
              onClick={() => onOpenCase?.(item.id)}
            >
              <span className={statusClass(item.status)}>
                {STATUS_LABEL[item.status] ?? item.status}
              </span>
              <span>{item.title ?? item.caseKey}</span>
            </button>
          ))}
        </section>
      </div>
    </aside>
  );
}

export function RunElementInspector({
  runId,
  page,
  action,
  cases,
  onBack,
  onSelectPage,
  onOpenCase,
}: {
  runId: string;
  page: string;
  action: string;
  cases: ExecutionDetail["cases"];
  onBack: () => void;
  onSelectPage?: (page: string) => void;
  onOpenCase?: (caseId: string) => void;
}) {
  const matched = cases.flatMap((item) => {
    const touches = (item.touches ?? []).filter(
      (touch) =>
        touch.pageUrl &&
        normalizePage(touch.pageUrl) === page &&
        touchLabel(touch) === action,
    );
    return touches.map((touch) => ({ item, touch }));
  });
  const tests = [...new Map(matched.map(({ item }) => [item.caseKey, item])).values()];
  const shot = matched.find(({ touch }) => touch.screenshotPath)?.touch ?? null;
  const candidateTouch = matched.find(({ touch }) => candidateCount(touch) > 0)?.touch;
  const candidates = candidateCount(candidateTouch);
  const leadsTo = new Map<string, number>();
  for (const { item } of matched) {
    const path = casePath(item);
    for (const [index, entry] of path.entries()) {
      if (entry !== page) continue;
      const next = path[index + 1];
      if (next) leadsTo.set(next, (leadsTo.get(next) ?? 0) + 1);
    }
  }
  return (
    <aside className="run-tests-panel run-page-panel">
      <div className="run-tests-head">
        <button type="button" className="text-button run-page-back" onClick={onBack}>
          <ChevronLeft size={13} /> {pathLabel(page)}
        </button>
        <span className="muted">Element</span>
      </div>
      <div className="run-page-body">
        <span className="muted">Element on {pathLabel(page)}</span>
        <strong className="run-page-path">{action}</strong>
        <span className="muted">
          {tests.length} 条测试操作过它 · {matched.length} 次操作
        </span>
        {candidates > 0 && (
          <span className="muted" title={candidateTooltip(candidateTouch)}>
            {candidates} 个候选元素
          </span>
        )}
        <div className="run-page-shot">
          {shot ? (
            <TouchThumb runId={runId} touch={shot} />
          ) : (
            <span className="run-map-thumb-skeleton" />
          )}
        </div>
        <section>
          <h4>Leads to</h4>
          {leadsTo.size ? (
            [...leadsTo.entries()].map(([to, count]) => (
              <button
                type="button"
                className="run-page-line run-page-link"
                key={to}
                onClick={() => onSelectPage?.(to)}
              >
                <span>→ {pathLabel(to)}</span>
                <span className="muted">{count} 条测试</span>
              </button>
            ))
          ) : (
            <p className="muted">这个元素没有继续导航。</p>
          )}
        </section>
        <section>
          <h4>Touches</h4>
          {tests.map((item) => (
            <button
              type="button"
              className="run-page-test"
              key={item.id}
              onClick={() => onOpenCase?.(item.id)}
            >
              <span className={statusClass(item.status)}>
                {STATUS_LABEL[item.status] ?? item.status}
              </span>
              <span>{item.title ?? item.caseKey}</span>
            </button>
          ))}
        </section>
      </div>
    </aside>
  );
}

function CaseReportModal({
  runId,
  item,
  artifacts,
  onClose,
}: {
  runId: string;
  item: ExecutionDetail["cases"][number];
  artifacts: ExecutionDetail["artifacts"];
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"steps" | "video" | "code">("steps");
  const [selectedIndex, setSelectedIndex] = useState(() => {
    const failedIndex = (item.steps ?? []).findIndex((step) => step.status === "failed");
    return failedIndex >= 0 ? failedIndex : 0;
  });
  const [htmlDoc, setHtmlDoc] = useState<string | null>(null);
  const [shotUrl, setShotUrl] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const step = item.steps?.[selectedIndex];
  const stepId = step?.id;
  const stepHtmlPath = step?.htmlPath;
  const stepScreenshotPath = step?.screenshotPath;
  const videoArtifact = artifacts.find(
    (artifact) => artifact.kind === "video" && artifact.resultId === item.id,
  );
  const videoArtifactId = videoArtifact?.id;

  useEffect(() => {
    let revoked: string | null = null;
    setHtmlDoc(null);
    setShotUrl(null);
    if (!stepId) return;
    void (async () => {
      if (stepHtmlPath) {
        const response = await authFetch(
          `/api/v1/executions/${runId}/steps/${stepId}/asset?kind=html`,
        );
        if (response.ok) setHtmlDoc(await response.text());
      }
      if (stepScreenshotPath) {
        const response = await authFetch(
          `/api/v1/executions/${runId}/steps/${stepId}/asset?kind=screenshot`,
        );
        if (response.ok) {
          const blob = await response.blob();
          revoked = URL.createObjectURL(blob);
          setShotUrl(revoked);
        }
      }
    })();
    return () => {
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [runId, stepId, stepHtmlPath, stepScreenshotPath]);

  useEffect(() => {
    let revoked: string | null = null;
    if (tab !== "video" || !videoArtifactId) return;
    void (async () => {
      const response = await authFetch(
        `/api/v1/executions/${runId}/artifacts/${videoArtifactId}`,
      );
      if (!response.ok) return;
      const blob = await response.blob();
      revoked = URL.createObjectURL(blob);
      setVideoUrl(revoked);
    })();
    return () => {
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [tab, runId, videoArtifact]);

  const fixText = [item.failureError, item.failureCause, item.failureFixPrompt]
    .filter(Boolean)
    .join("\n\n");

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="repo-modal case-report-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <strong>{item.title ?? item.caseKey}</strong>
          <div className="run-view-tabs" role="tablist">
            {[
              { key: "steps", label: "步骤" },
              { key: "video", label: "视频" },
              { key: "code", label: "代码" },
            ].map((entry) => (
              <button
                key={entry.key}
                role="tab"
                aria-selected={tab === entry.key}
                className={`run-view-tab ${tab === entry.key ? "active" : ""}`}
                onClick={() => setTab(entry.key as typeof tab)}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <button className="icon-button ghost" aria-label="关闭" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {tab === "steps" && (
          <div className="case-report-body">
            <div className="case-report-steps">
              {(item.steps ?? []).map((entry, index) => (
                <button
                  key={entry.id}
                  className={`case-report-step ${index === selectedIndex ? "active" : ""}`}
                  onClick={() => setSelectedIndex(index)}
                >
                  <span className={statusClass(entry.status)}>
                    {STATUS_LABEL[entry.status] ?? entry.status}
                  </span>
                  <span className="case-report-step-body">
                    <strong>
                      #{entry.stepIndex + 1} · {entry.plannedType === "assertion" ? "断言" : "操作"}
                    </strong>
                    <span>{entry.actualAction ?? "—"}</span>
                    {entry.pageUrl && <em>{pathLabel(entry.pageUrl)}</em>}
                  </span>
                  {entry.durationMs != null && (
                    <span className="muted">{entry.durationMs} ms</span>
                  )}
                </button>
              ))}
              {!(item.steps ?? []).length && (
                <div className="explore-empty">这次运行还没有步骤记录。</div>
              )}
            </div>
            <div className="case-report-preview">
              {step ? (
                <>
                  <div className="case-report-preview-head">
                    <span className="muted">{step.pageUrl ?? "页面快照"}</span>
                    {shotUrl && (
                      <button
                        className="text-button"
                        onClick={() => window.open(shotUrl, "_blank")}
                      >
                        打开截图
                      </button>
                    )}
                  </div>
                  {htmlDoc ? (
                    <iframe
                      title={`step-${step.stepIndex}-snapshot`}
                      sandbox="allow-same-origin"
                      srcDoc={htmlDoc}
                      className="case-report-iframe"
                    />
                  ) : shotUrl ? (
                    <img src={shotUrl} alt="步骤截图" className="case-report-shot" />
                  ) : (
                    <div className="explore-empty">该步骤没有可用的页面快照。</div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        )}

        {tab === "video" && (
          <div className="case-report-video">
            {videoUrl ? (
              <video src={videoUrl} controls className="case-report-video-player" />
            ) : (
              <div className="explore-empty">
                {videoArtifact ? "正在加载视频…" : "该用例没有录制视频。"}
              </div>
            )}
          </div>
        )}

        {tab === "code" && (
          <>
            <p className="muted test-case-code-note">
              根据本次运行的实际步骤生成 Playwright / Python 代码；定位器与等待策略需按实际页面调整。
            </p>
            <pre className="test-case-code">
              {buildPlaywrightCode(
                item.title ?? item.caseKey,
                item.caseKey,
                "",
                (item.steps ?? []).map((entry) => ({
                  type: entry.plannedType === "assertion" ? "assertion" : "action",
                  description: entry.actualAction ?? entry.plannedType ?? "",
                })),
                "",
              )}
            </pre>
          </>
        )}

        {item.status === "failed" && (
          <div className="case-report-errors">
            {item.failureError && (
              <section>
                <h4>Error</h4>
                <p>{item.failureError}</p>
              </section>
            )}
            {item.failureCause && (
              <section>
                <h4>Cause</h4>
                <p>{item.failureCause}</p>
              </section>
            )}
            {item.failureFixPrompt && (
              <section>
                <h4>Fix</h4>
                <p>{item.failureFixPrompt}</p>
              </section>
            )}
            {fixText && (
              <button
                className="secondary-button"
                onClick={() => {
                  void navigator.clipboard?.writeText(fixText).catch(() => undefined);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2000);
                }}
              >
                <Copy size={13} /> {copied ? "已复制" : "复制修复提示词"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function RunReportModal({
  detail,
  onClose,
}: {
  detail: ExecutionDetail;
  onClose: () => void;
}) {
  const passed = detail.cases.filter((item) => item.status === "passed").length;
  const failedCases = detail.cases.filter((item) => item.status === "failed");
  const total = detail.cases.length;
  const prompts = failedCases
    .map((item) =>
      [
        item.title ?? item.caseKey,
        item.failureError ? `Error: ${item.failureError}` : "",
        item.failureCause ? `Cause: ${item.failureCause}` : "",
        item.failureFixPrompt ? `Fix: ${item.failureFixPrompt}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .filter(Boolean)
    .join("\n\n---\n\n");

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="repo-modal run-report-modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <strong>运行报告</strong>
          <button className="icon-button ghost" aria-label="关闭" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="run-report-body">
          <div className="run-stat-row">
            <div className="run-stat">
              <strong>{total ? Math.round((passed / total) * 100) : 0}%</strong>
              <span>通过率</span>
            </div>
            <div className="run-stat">
              <strong>{passed}</strong>
              <span>通过</span>
            </div>
            <div className="run-stat">
              <strong>{failedCases.length}</strong>
              <span>失败</span>
            </div>
            <div className="run-stat">
              <strong>{total}</strong>
              <span>总数</span>
            </div>
          </div>

          <h3>问题</h3>
          {failedCases.length ? (
            failedCases.map((item) => (
              <div className="run-report-issue" key={item.id}>
                <strong>{item.title ?? item.caseKey}</strong>
                <p>{item.failureError ?? item.failureSignature ?? "未提供失败原因"}</p>
                {item.failureCause && <p className="muted">原因：{item.failureCause}</p>}
                {item.failureFixPrompt && (
                  <p className="muted">建议：{item.failureFixPrompt}</p>
                )}
              </div>
            ))
          ) : (
            <p className="muted">这次运行没有失败用例。</p>
          )}

          {prompts && (
            <button
              className="secondary-button"
              onClick={() =>
                void navigator.clipboard?.writeText(prompts).catch(() => undefined)
              }
            >
              <Copy size={13} /> 复制修复提示词
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function RunDetailPage() {
  const { projectId, runId } = useParams();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<ExecutionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "map">("map");
  const [hoverCaseKey, setHoverCaseKey] = useState<string | null>(null);
  const [selectedPage, setSelectedPage] = useState<string | null>(null);
  const [selectedElement, setSelectedElement] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [caseQuery, setCaseQuery] = useState("");
  const [caseFilter, setCaseFilter] = useState("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [rerunMenu, setRerunMenu] = useState(false);
  const [now, setNow] = useState(Date.now());
  const wasRunning = useRef(false);

  const load = useCallback(async () => {
    if (!runId) return;
    const response = await authFetch(`/api/v1/executions/${runId}`);
    if (!response.ok) {
      setError(`加载运行详情失败：${response.status}`);
      return;
    }
    setDetail((await response.json()) as ExecutionDetail);
    setError(null);
  }, [runId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 2500);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!detail) return;
    const running = detail.execution.status === "dispatching" || detail.execution.status === "running";
    if (running) {
      wasRunning.current = true;
      return;
    }
    if (wasRunning.current) {
      wasRunning.current = false;
      const passed = detail.cases.filter((item) => item.status === "passed").length;
      const failed = detail.cases.filter((item) => item.status === "failed").length;
      setNotice(`运行完成 · ${passed} 通过${failed ? `，${failed} 失败` : ""}`);
      window.setTimeout(() => setNotice(null), 6000);
    }
  }, [detail]);

  const isRunning =
    detail?.execution.status === "dispatching" ||
    detail?.execution.status === "running";
  const selectedCase = detail?.cases.find((item) => item.id === selectedCaseId) ?? null;

  const caseGroups = useMemo(() => {
    if (!detail) return [];
    const text = caseQuery.trim().toLowerCase();
    const filtered = detail.cases.filter((item) => {
      if (caseFilter === "passed" && item.status !== "passed") return false;
      if (caseFilter === "failed" && item.status !== "failed") return false;
      if (caseFilter === "blocked" && item.status !== "skipped") return false;
      if (!text) return true;
      return (
        (item.title ?? "").toLowerCase().includes(text) ||
        item.caseKey.toLowerCase().includes(text)
      );
    });
    const groups = new Map<string, ExecutionDetail["cases"]>();
    for (const item of filtered) {
      const key = item.categorySlug ?? "默认用例集";
      const bucket = groups.get(key) ?? [];
      bucket.push(item);
      groups.set(key, bucket);
    }
    return [...groups.entries()];
  }, [detail, caseQuery, caseFilter]);

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const passed = detail?.cases.filter((item) => item.status === "passed").length ?? 0;
  const failed = detail?.cases.filter((item) => item.status === "failed").length ?? 0;
  const blocked = detail?.cases.filter((item) => item.status === "skipped").length ?? 0;
  const total = detail?.cases.length ?? 0;
  const passRate = total > 0 ? Math.round((passed / total) * 100) : 0;
  const firstFailure = detail?.cases.find((item) => item.status === "failed");
  const report = detail?.artifacts.find((artifact) => artifact.kind === "report");

  const rerun = async (failedOnly: boolean) => {
    if (!runId || busy) return;
    setBusy(true);
    try {
      const response = await authFetch(`/api/v1/executions/${runId}/rerun`, {
        method: "POST",
        body: JSON.stringify({ failedOnly }),
      });
      if (response.ok) {
        const created = (await response.json()) as { executionId: string };
        navigate(`/projects/${projectId}/runs/${created.executionId}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const haveAgentLook = async () => {
    if (!projectId || !firstFailure) return;
    const created = await authFetch(`/api/v1/projects/${projectId}/sessions`, {
      method: "POST",
      body: JSON.stringify({ title: "让 Agent 看看失败的用例" }),
    });
    if (!created.ok) return;
    const session = (await created.json()) as { id: string };
    const summary = (firstFailure.title ?? firstFailure.caseKey) as string;
    await authFetch(`/api/v1/sessions/${session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({
        text: `这次运行有一条用例失败：${summary}。原因：${firstFailure.failureSignature ?? firstFailure.failureClass ?? "未提供"}。请帮我判断是产品缺陷还是用例问题，并给出下一步建议。`,
      }),
    });
    navigate(`/projects/${projectId}/sessions/${session.id}`);
  };

  const openArtifact = async (artifactId: string) => {
    if (!runId) return;
    const response = await authFetch(`/api/v1/executions/${runId}/artifacts/${artifactId}`);
    if (!response.ok) return;
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank");
  };

  const openReport = async () => {
    if (!report) return;
    await openArtifact(report.id);
  };

  return (
    <div className="projects-main runs-main">
      <button className="text-button run-back" onClick={() => navigate(`/projects/${projectId}/runs`)}>
        <ChevronLeft size={14} /> 返回运行列表
      </button>
      <div className="page-heading">
        <div>
          <h1>运行详情</h1>
          <p>
            {detail
              ? `${SOURCE_LABEL[detail.execution.runSource ?? "manual"] ?? "手动"} · 环境 ${detail.execution.environmentName || "default"} · ${formatTime(detail.execution.createdAt)}`
              : <code>{runId}</code>}
          </p>
        </div>
        <div className="run-detail-actions">
          {detail && (
            <div className="row-menu-wrap">
              <button
                className="secondary-button"
                aria-expanded={rerunMenu}
                disabled={busy || isRunning}
                onClick={() => setRerunMenu((open) => !open)}
              >
                重新运行 <ChevronDown size={13} />
              </button>
              {rerunMenu && (
                <div className="row-menu" role="menu">
                  <button
                    role="menuitem"
                    onClick={() => {
                      setRerunMenu(false);
                      void rerun(true);
                    }}
                  >
                    仅重跑失败用例
                  </button>
                  <button
                    role="menuitem"
                    onClick={() => {
                      setRerunMenu(false);
                      void rerun(false);
                    }}
                  >
                    重跑全部
                  </button>
                </div>
              )}
            </div>
          )}
          {firstFailure && (
            <button className="secondary-button" onClick={() => void haveAgentLook()}>
              让 Agent 看看
            </button>
          )}
          {detail && (
            <button
              className="secondary-button"
              onClick={() => navigate(`/projects/${projectId}?page=testCases`)}
            >
              查看测试用例
            </button>
          )}
          {detail && (
            <button className="secondary-button" onClick={() => setReportOpen(true)}>
              查看报告
            </button>
          )}
          <button
            className="secondary-button"
            onClick={() => void navigator.clipboard?.writeText(window.location.href).catch(() => undefined)}
          >
            复制此页链接
          </button>
        </div>
      </div>
      {error && <div className="global-error">{error}</div>}
      {notice && (
        <div className="app-toast" role="status">
          <span className="app-toast-text">{notice}</span>
        </div>
      )}
      {detail && (
        <>
          {isRunning && (
            <div className="run-live-bar">
              <span className="run-live-dot" />
              <strong>运行中</strong>
              <span className="muted">
                {detail.execution.completedCount}/{detail.execution.expectedCount}
              </span>
              <div className="run-live-progress">
                <span
                  style={{
                    width: `${
                      detail.execution.expectedCount
                        ? Math.min(
                            100,
                            Math.round(
                              (detail.execution.completedCount /
                                detail.execution.expectedCount) *
                                100,
                            ),
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
              <span className="muted">
                {Math.max(
                  0,
                  Math.round(
                    (now - new Date(detail.execution.createdAt).getTime()) / 1000,
                  ),
                )}{" "}
                秒
              </span>
            </div>
          )}
          <section className="run-summary-card">
          <p className="run-intro">
            Reintest 在 {formatTime(detail.execution.createdAt)} 运行了 {total} 条测试，
            <strong>{passed} 条通过</strong>
            {failed > 0 ? (
              <>
                ，<strong className="run-intro-fail">{failed} 条需要你处理</strong>。
              </>
            ) : (
              "。"
            )}
          </p>

          <div className="run-metrics-inline">
            <span className="run-metric-rate">
              <strong>{passRate}%</strong> 通过率
            </span>
            <span className="run-metric-chip metric-pass">{passed} 通过</span>
            <span className="run-metric-chip metric-fail">{failed} 失败</span>
            <span className="run-metric-chip metric-blocked">{blocked} 阻塞</span>
            <span className="run-metric-chip metric-total">{total} 总数</span>
          </div>

          {firstFailure && (
            <div className="run-failure-card">
              <strong>{failed} 条测试失败</strong>
              <p>
                {firstFailure.failureError ??
                  firstFailure.failureSignature ??
                  firstFailure.failureClass ??
                  "这条用例未通过，详情见下方步骤。"}
              </p>
              <div className="run-failure-actions">
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void rerun(true)}
                >
                  重跑失败用例
                </button>
                <button className="secondary-button" onClick={() => void haveAgentLook()}>
                  让 Agent 看看
                </button>
                {report && (
                  <button className="secondary-button" onClick={() => void openReport()}>
                    查看报告
                  </button>
                )}
              </div>
            </div>
          )}
          </section>

          <div className="run-view-bar">
            <span className="run-note">下面的列表是这次运行的结果，不是每条用例的最新结果。</span>
            <button
              className="text-button"
              onClick={() => navigate(`/projects/${projectId}?page=testCases`)}
            >
              编辑测试
            </button>
            <div className="run-view-tabs" role="tablist">
              <button
                role="tab"
                aria-selected={view === "list"}
                className={`run-view-tab ${view === "list" ? "active" : ""}`}
                onClick={() => setView("list")}
              >
                列表视图
              </button>
              <button
                role="tab"
                aria-selected={view === "map"}
                className={`run-view-tab ${view === "map" ? "active" : ""}`}
                onClick={() => setView("map")}
              >
                地图视图
              </button>
            </div>
          </div>

          {view === "map" ? (
            <div className="run-live-layout">
              <RunMap
                runId={runId!}
                cases={detail.cases}
                running={isRunning}
                highlightCaseKey={hoverCaseKey}
                highlightElement={
                  selectedPage && selectedElement
                    ? { page: selectedPage, action: selectedElement }
                    : null
                }
                focusPage={selectedPage}
                onNodeClick={(page) => {
                  setSelectedElement(null);
                  setSelectedPage(page);
                }}
              />
              {selectedPage ? (
                selectedElement ? (
                  <RunElementInspector
                    runId={runId!}
                    page={selectedPage}
                    action={selectedElement}
                    cases={detail.cases}
                    onBack={() => setSelectedElement(null)}
                    onSelectPage={(page) => {
                      setSelectedElement(null);
                      setSelectedPage(page);
                    }}
                    onOpenCase={(caseId) => setSelectedCaseId(caseId)}
                  />
                ) : (
                  <RunPageInspector
                    runId={runId!}
                    page={selectedPage}
                    cases={detail.cases}
                    onBack={() => setSelectedPage(null)}
                    onSelectElement={setSelectedElement}
                    onSelectPage={(page) => {
                      setSelectedElement(null);
                      setSelectedPage(page);
                    }}
                    onOpenCase={(caseId) => setSelectedCaseId(caseId)}
                  />
                )
              ) : (
                <RunTestsPanel
                  runId={runId!}
                  cases={detail.cases}
                  onOpenCase={(caseId) => setSelectedCaseId(caseId)}
                  onHoverCase={setHoverCaseKey}
                />
              )}
            </div>
          ) : (
            <div className="run-case-list-view">
              <div className="run-case-toolbar">
                <label className="runs-search-box">
                  <Search size={15} />
                  <input
                    placeholder="搜索测试"
                    value={caseQuery}
                    onChange={(event) => setCaseQuery(event.target.value)}
                  />
                </label>
                <div className="panel-page-menu" style={{ flex: "0 0 auto" }}>
                  <button
                    type="button"
                    className="filter-button"
                    aria-expanded={filterOpen}
                    onClick={() => setFilterOpen((value) => !value)}
                  >
                    <Filter size={15} />
                    {caseFilter === "all" ? "筛选" : "已筛选"}
                  </button>
                  {filterOpen && (
                    <div className="page-menu page-menu-right" style={{ width: 210 }}>
                      <label className="settings-field">
                        <span>运行状态</span>
                        <select
                          className="setup-input"
                          value={caseFilter}
                          onChange={(event) => setCaseFilter(event.target.value)}
                        >
                          <option value="all">全部状态</option>
                          <option value="passed">通过</option>
                          <option value="failed">失败</option>
                          <option value="blocked">阻塞</option>
                        </select>
                      </label>
                    </div>
                  )}
                </div>
              </div>

              <div className="run-case-table-head">
                <span>运行状态</span>
                <span>测试</span>
                <span>优先级</span>
              </div>

              {caseGroups.map(([category, items]) => {
                const groupPassed = items.filter((item) => item.status === "passed").length;
                const groupFailed = items.filter((item) => item.status === "failed").length;
                const allPassed = groupFailed === 0 && items.length > 0;
                const collapsed = Boolean(collapsedGroups[category]);
                return (
                  <section
                    className={`run-case-group ${allPassed ? "all-pass" : ""}`}
                    key={category}
                  >
                    <button
                      type="button"
                      className="run-case-group-head"
                      onClick={() =>
                        setCollapsedGroups((previous) => ({
                          ...previous,
                          [category]: !previous[category],
                        }))
                      }
                    >
                      <ChevronDown
                        size={13}
                        className={collapsed ? undefined : "chevron-open"}
                      />
                      <strong>{category}</strong>
                      <span className="muted">
                        {items.length} 条测试 ·{" "}
                        {allPassed ? "全部通过" : `${groupPassed} 通过`}
                      </span>
                      <span className="run-group-progress">
                        <span
                          className="run-group-progress-pass"
                          style={{
                            width: `${items.length ? (groupPassed / items.length) * 100 : 0}%`,
                          }}
                        />
                        <span
                          className="run-group-progress-fail"
                          style={{
                            width: `${items.length ? (groupFailed / items.length) * 100 : 0}%`,
                          }}
                        />
                      </span>
                    </button>
                    {!collapsed &&
                      items.map((item) => (
                        <button
                          type="button"
                          className="run-case-group-row"
                          key={item.id}
                          onClick={() => setSelectedCaseId(item.id)}
                        >
                          <span className={statusClass(item.status)}>
                            {STATUS_LABEL[item.status] ?? item.status}
                          </span>
                          <span className="run-case-group-title">
                            {item.title ?? item.caseKey}
                          </span>
                          <span className="run-case-priority">
                            <span
                              className={`priority priority-${(item.priority ?? "Medium").toLowerCase()}`}
                            />
                            {item.priority ?? "—"}
                          </span>
                        </button>
                      ))}
                  </section>
                );
              })}
              {!caseGroups.length && (
                <div className="muted">
                  {detail.cases.length ? "没有匹配的测试。" : "这次运行还没有用例结果。"}
                </div>
              )}
            </div>
          )}

          <h3>产物</h3>
          <ul className="artifact-list">
            {detail.artifacts.map((artifact) => (
              <li key={artifact.id}>
                <span className="badge badge-muted">{artifact.kind}</span>{" "}
                <code>{artifact.path.split("/").pop()}</code>{" "}
                <button className="text-button" onClick={() => void openArtifact(artifact.id)}>
                  打开
                </button>
              </li>
            ))}
            {!detail.artifacts.length && <li className="muted">还没有产物。</li>}
          </ul>
        </>
      )}

      {detail && selectedCase && (
        <CaseReportModal
          runId={runId!}
          item={selectedCase}
          artifacts={detail.artifacts}
          onClose={() => setSelectedCaseId(null)}
        />
      )}
      {detail && reportOpen && (
        <RunReportModal detail={detail} onClose={() => setReportOpen(false)} />
      )}
    </div>
  );
}
