import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Filter } from "lucide-react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { authFetch } from "../keycloak";
import RunPreparationLoader from "../components/RunPreparationLoader";
import RunActivityBar from "../components/RunActivityBar";
import RunGroundingMap, {
  getGroundingEntries,
} from "../components/RunGroundingMap";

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
  stats?: Record<string, unknown> | null;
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

export interface ExecutionTouch {
  id: string;
  seq: number;
  pageUrl: string | null;
  pageTitle: string | null;
  action: string | null;
  elementMeta?: {
    label?: string | null;
    tag?: string;
    href?: string;
    index?: number;
    box?: { x: number; y: number; width: number; height: number } | null;
    candidates?: unknown;
    stepIndex?: number | null;
    stepDescription?: string | null;
    stepType?: string | null;
    actionType?: string | null;
    status?: string | null;
    locator?: string | null;
    assertion?: string | null;
    viewport?: { width?: number | null; height?: number | null } | null;
    phase?: string | null;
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
  heals?: Array<{
    id: string;
    caseKey: string;
    status: string;
    classification: string | null;
    reason: string | null;
    round: number;
    sessionId: string | null;
    planVersionId: string | null;
    verifyExecutionId: string | null;
    error: string | null;
    createdAt: string;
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

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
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
          {plural(data.tests, "test")} · {plural(data.touches, "touch")}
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
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const focusTimer = useRef<number | null>(null);
  const overviewTimer = useRef<number | null>(null);
  const wasRunning = useRef(false);
  const hasCamera = useRef(false);
  const key = pages.join("|");
  const overview = (duration: number) => {
    const nodes = flow.getNodes();
    hasCamera.current = true;
    if (!nodes.length) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
      const width = node.measured?.width ?? 240;
      const height = node.measured?.height ?? 200;
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + width);
      maxY = Math.max(maxY, node.position.y + height);
    }
    const width = maxX - minX;
    const height = maxY - minY;
    const container = document.querySelector(".run-map-flow .react-flow") as
      | HTMLElement
      | null;
    const rect = container?.getBoundingClientRect();
    const viewWidth = rect?.width ?? 1200;
    const viewHeight = rect?.height ?? 600;
    const padding = 0.08;
    const zoom = Math.max(
      0.2,
      Math.min(
        1.15,
        Math.min(
          (viewWidth * (1 - 2 * padding)) / Math.max(1, width),
          (viewHeight * (1 - 2 * padding)) / Math.max(1, height),
        ),
      ),
    );
    void flow.setViewport(
      {
        x: (viewWidth - width * zoom) / 2 - minX * zoom,
        y: (viewHeight - height * zoom) / 2 - minY * zoom,
        zoom,
      },
      { duration },
    );
  };

  useEffect(() => {
    if (overviewTimer.current) window.clearTimeout(overviewTimer.current);
    if (focusTimer.current) window.clearTimeout(focusTimer.current);
    overviewTimer.current = null;
    focusTimer.current = null;
    const current = pagesRef.current;
    const previous = new Set(seen.current);
    const fresh = current.filter((page) => !previous.has(page));
    if (running) wasRunning.current = true;
    seen.current = current;
    if (!current.length) {
      onState("idle");
      return;
    }
    if (!running && (!previous.size || !hasCamera.current)) {
      onState("overview");
      overviewTimer.current = window.setTimeout(() => {
        overview(700);
      }, 260);
      return;
    }
    const target = fresh[fresh.length - 1];
    if (target) {
      overviewTimer.current = window.setTimeout(() => {
        const node = flow.getNode(target);
        if (node) {
          const width = 240;
          const height = 200;
          onState("focus");
          void flow.setCenter(
            node.position.x + width / 2,
            node.position.y + height / 2,
            { zoom: 3.4, duration: 900 },
          );
          focusTimer.current = window.setTimeout(() => {
            onState("overview");
            overview(1000);
          }, 2800);
        } else {
          onState("overview");
          overview(1000);
        }
      }, 40);
      return;
    }
    if (!hasCamera.current) {
      onState("overview");
      overviewTimer.current = window.setTimeout(() => {
        overview(700);
      }, 260);
      return;
    }
    if (!running && wasRunning.current && current.length) {
      // Match the recorded run: one last focus on the final page, then settle
      // into the complete overview.
      wasRunning.current = false;
      const last = current[current.length - 1];
      if (!last) return;
      overviewTimer.current = window.setTimeout(() => {
        const node = flow.getNode(last);
        if (!node) {
          onState("overview");
          overview(1000);
          return;
        }
        onState("focus");
        void flow.setCenter(
          node.position.x + 240 / 2,
          node.position.y + 152 / 2,
          { zoom: 3.4, duration: 900 },
        );
        focusTimer.current = window.setTimeout(() => {
          onState("overview");
          overview(1000);
        }, 2200);
      }, 40);
      return;
    }
  }, [flow, key, onState, running]);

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
  stats,
  executionStatus,
}: {
  cases: ExecutionDetail["cases"];
  running: boolean;
  runId: string;
  highlightCaseKey?: string | null;
  highlightElement?: { page: string; action: string } | null;
  focusPage?: string | null;
  onNodeClick?: (page: string) => void;
  now?: number;
  stats?: Record<string, unknown> | null;
  executionStatus?: string;
}) {
  // Positions are assigned once per page and never reshuffled. New pages are
  // appended to the grid so the camera never targets a stale coordinate.
  const layoutRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const layoutRunRef = useRef(runId);
  if (layoutRunRef.current !== runId) {
    layoutRef.current = new Map();
    layoutRunRef.current = runId;
  }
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

  const groundingView = useMemo(() => getGroundingEntries(stats), [stats]);

  if (!graph.order.length) {
    if (running && groundingView) {
      return (
        <div
          className="run-map run-map-flow run-grounding-map"
          data-camera-state="focus"
          data-testid="run-grounding-map"
        >
          <RunGroundingMap runId={runId} stats={stats} />
          <RunActivityBar
            cases={cases}
            stats={stats}
            executionStatus={executionStatus}
            now={now}
          />
        </div>
      );
    }
    // The preparation loader covers the whole pre-evidence phase, including
    // cases that already started but have not produced page evidence yet.
    // As soon as the first evidence arrives (graph.order non-empty) the map
    // and camera take over directly.
    if (running) {
      return (
        <div className="run-map run-map-live" data-camera-state="loading">
          <RunPreparationLoader
            cases={cases}
            stats={stats}
            executionStatus={executionStatus}
          />
          <RunActivityBar
            cases={cases}
            stats={stats}
            executionStatus={executionStatus}
            now={now}
          />
        </div>
      );
    }
    return (
      <div className="run-map-empty">
        这次运行的步骤里没有出现可识别的页面地址，因此无法绘制页面地图。
      </div>
    );
  }

  const nodeWidth = 240;
  const nodeHeight = 200;
  const columns = 5;
  const gapX = 100;
  const gapY = 110;
  const positions = layoutRef.current;
  for (const page of graph.order) {
    if (positions.has(page)) continue;
    const index = positions.size;
    positions.set(page, {
      x: (index % columns) * (nodeWidth + gapX),
      y: Math.floor(index / columns) * (nodeHeight + gapY),
    });
  }

  const nodes: RunFlowNode[] = graph.order.map((page) => {
    const position = positions.get(page);
    const activities = activityByPage.get(page) ?? [];
    return {
      id: page,
      type: "runPage",
      hidden: false,
      position: {
        x: position?.x ?? 0,
        y: position?.y ?? 0,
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

  const flowEdges: Edge[] = [...graph.edges.entries()].map(([key]) => {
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
      style: {
        stroke: color,
        strokeWidth: active ? 2.6 : 1.4,
        opacity: activePages && !active ? 0.18 : 1,
      },
    };
  });

  return (
    <div
      className="run-map run-map-flow"
      data-camera-state={cameraState}
      data-testid="run-map"
    >
      <ReactFlow
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={runNodeTypes}
        defaultViewport={{ x: 80, y: 220, zoom: 1 }}
        minZoom={0.2}
        maxZoom={4}
        nodesConnectable={false}
        nodesDraggable={false}
        onlyRenderVisibleElements={false}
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
        <FlowApiBridge onReady={(flow) => { flowRef.current = flow; }} />
        <AutoCamera
          pages={graph.order}
          running={running}
          onState={setCameraState}
        />
      </ReactFlow>
      {running && (
        <RunActivityBar
          cases={cases}
          stats={stats}
          executionStatus={executionStatus}
          now={now}
        />
      )}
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
              const pages = casePath(item).length;
              const latest = item.touches?.[item.touches.length - 1];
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
                    {pages} pages
                    {latest
                      ? ` · ${touchLabel(latest)}`
                      : item.status === "running"
                        ? " · Running"
                        : ""}
                  </span>
                </span>
                <span className={statusClass(item.status)}>
                  {item.status === "passed"
                    ? "✓"
                    : item.status === "failed"
                      ? "✕"
                      : item.status === "running"
                        ? "●"
                        : STATUS_LABEL[item.status] ?? item.status}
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
  const kind =
    meta?.actionType === "click"
      ? "点击"
      : meta?.actionType === "fill" || meta?.actionType === "type"
        ? "输入"
        : meta?.actionType === "select"
          ? "选择"
          : meta?.actionType === "press"
            ? "按键"
            : meta?.actionType === "check" || meta?.actionType === "uncheck"
              ? "勾选"
              : meta?.actionType === "goto"
                ? "打开"
                : meta?.actionType === "assert"
                  ? "断言"
                  : "操作";
  const target = meta?.label || meta?.locator;
  if (target) {
    return `${kind} '${String(target).slice(0, 80)}'`;
  }
  if (touch.action?.trim()) return touch.action.trim();
  return "读取页面";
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

