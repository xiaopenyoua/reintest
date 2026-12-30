import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronLeft, Crosshair, Filter, Search, X } from "lucide-react";
import {
  BaseEdge,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useReactFlow,
  useViewport,
  type Edge,
  type EdgeProps,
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
import {
  selectLiveCursors,
  selectLiveEdges,
  selectRunFocus,
  type RunFocus,
} from "../components/run-live-focus";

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
    beforeUrl?: string | null;
    afterUrl?: string | null;
    beforeScreenshotPath?: string | null;
    afterScreenshotPath?: string | null;
    thought?: string | null;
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

const screenshotUrlCache = new Map<string, string>();
const screenshotRequests = new Map<string, Promise<string | null>>();

function loadCachedScreenshot(cacheKey: string, url: string): Promise<string | null> {
  const cached = screenshotUrlCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);
  const pending = screenshotRequests.get(cacheKey);
  if (pending) return pending;
  const request = (async () => {
    try {
      const response = await authFetch(url);
      if (!response.ok) return null;
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      // Keep fetched page snapshots cached so live detail refreshes never
      // revoke the currently painted image (which caused map thumbnail
      // blank/white flashes while a new touch snapshot was loading).
      if (screenshotUrlCache.size > 400) {
        const oldest = screenshotUrlCache.keys().next().value as string | undefined;
        if (oldest) {
          const oldUrl = screenshotUrlCache.get(oldest);
          screenshotUrlCache.delete(oldest);
          if (oldUrl) window.setTimeout(() => URL.revokeObjectURL(oldUrl), 5000);
        }
      }
      screenshotUrlCache.set(cacheKey, objectUrl);
      return objectUrl;
    } catch {
      return null;
    } finally {
      screenshotRequests.delete(cacheKey);
    }
  })();
  screenshotRequests.set(cacheKey, request);
  return request;
}

function normalizePage(url: string): string {
  const raw = String(url ?? "").trim();
  // Headless Chrome emits chrome-error://... for failed navigations; do not
  // surface it as a run page (its URL.origin stringifies to "null").
  if (!raw || /^chrome-error:/i.test(raw)) return "";
  try {
    const parsed = new URL(raw);
    const path = parsed.pathname.replace(/\/$/, "");
    const origin = parsed.origin === "null" ? "" : parsed.origin;
    return `${origin}${path}${parsed.search}`;
  } catch {
    return raw.replace(/[，。、；;,.]$/, "");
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
      if (normalized && !pages.includes(normalized)) pages.push(normalized);
    }
  }
  return pages;
}

function plural(count: number, word: string): string {
  if (word === "touch") return `${count} ${count === 1 ? "touch" : "touches"}`;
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

type ActivityLabel = { id: string; title: string; seconds: number; fx?: number; fy?: number };

type ElementBox = {
  box: { x: number; y: number; width: number; height: number };
  actionType?: string | null;
  status?: string | null;
  kind?: "interactive" | "action";
  role?: string | null;
  tag?: string | null;
};

type GroundingPage = {
  url?: string;
  screenshotPath?: string;
  elements?: Array<{
    box?: { x: number; y: number; width: number; height: number };
    inViewport?: boolean;
    role?: string | null;
    tag?: string | null;
  }>;
};

function elementRoleClass(role?: string | null, tag?: string | null): string {
  const value = `${role ?? ""} ${tag ?? ""}`.toLowerCase();
  if (/\blink\b|\ba\b/.test(value)) return "role-link";
  if (/textbox|combobox|checkbox|radio|switch|slider|spinbutton|searchbox|textarea|select|input/.test(value)) {
    return "role-input";
  }
  if (/button|menuitem|tab|option/.test(value)) return "role-button";
  return "role-other";
}

function groundingPages(stats: Record<string, unknown> | null | undefined): GroundingPage[] {
  const raw = stats?.grounding;
  if (!raw || typeof raw !== "object") return [];
  const pages: GroundingPage[] = [];
  for (const value of Object.values(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const entry = value as { pages?: GroundingPage[] };
    if (Array.isArray(entry.pages)) pages.push(...entry.pages);
  }
  return pages;
}

function interactiveBoxesForStats(
  stats: Record<string, unknown> | null | undefined,
  page: string,
  screenshotPath?: string | null,
): ElementBox[] {
  const found = groundingPages(stats).filter((entry) => {
    if (!entry.url) return false;
    if (normalizePage(entry.url) !== page) return false;
    return !screenshotPath || !entry.screenshotPath || entry.screenshotPath === screenshotPath;
  });
  const boxes: ElementBox[] = [];
  const seen = new Set<string>();
  for (const entry of found) {
    for (const element of entry.elements ?? []) {
      const box = element?.box;
      if (!box || !(box.width > 0) || !(box.height > 0)) continue;
      if (element.inViewport === false) continue;
      const key = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      boxes.push({
        box,
        kind: "interactive",
        actionType: "interactive",
        role: element.role ?? null,
        tag: element.tag ?? null,
      });
    }
  }
  return boxes;
}

function touchActionPage(touch: ExecutionTouch): string | null {
  const source = touch.elementMeta?.beforeUrl ?? touch.pageUrl;
  const page = source ? normalizePage(source) : "";
  return page || null;
}

function mergePageBoxes(base: ElementBox[], touched: ElementBox[]): ElementBox[] {
  const merged = new Map<string, ElementBox>();
  for (const entry of base) {
    const box = entry.box;
    const key = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`;
    merged.set(key, entry);
  }
  for (const entry of touched) {
    const box = entry.box;
    const key = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`;
    merged.set(key, { ...entry, kind: entry.kind ?? "action" });
  }
  return [...merged.values()];
}

type RunNodeData = {
  page: string;
  runId: string;
  touch?: ExecutionTouch;
  step?: ResultStep;
  tests: number;
  touches: number;
  failed: number;
  active: boolean;
  live?: boolean;
  hovered: boolean;
  dim: boolean;
  running: boolean;
  activities: ActivityLabel[];
  boxes: ElementBox[];
  start?: number;
  box?: { x: number; y: number; width: number; height: number } | null;
  scanToken?: string | null;
  cursor?: { fx: number; fy: number; token: string } | null;
};
type RunFlowNode = Node<RunNodeData, "runPage">;

function RunPageNode({ data }: NodeProps<RunFlowNode>) {
  const { zoom } = useViewport();
  // Keep node chrome readable when the camera zooms into a page card: text
  // and pills are counter-scaled, and pills are hidden in the close-up view
  // (the bottom bar carries the active test title there).
  const textScale = Math.min(1, 1.5 / Math.max(zoom, 1));
  const zoomedIn = zoom > 1.35;
  return (
    <div
      className={`run-flow-card${data.active ? " active" : ""}${data.live ? " live" : ""}${data.hovered ? " hovered" : ""}${data.dim ? " dimmed" : ""}${data.box ? " highlighted" : ""}${data.failed ? " failed" : ""}`}
      data-page={data.page}
      role="button"
      aria-label={`${pathLabel(data.page)}, ${plural(data.tests, "test")} reached it`}
      title={pathLabel(data.page)}
    >
      <Handle type="target" position={Position.Left} className="run-flow-handle" />
      {data.start ? (
        <span className="run-flow-start">
          <i />
          start · {data.start}
        </span>
      ) : null}
      <div
        className="run-flow-path"
        style={{
          fontSize: `${12 * textScale}px`,
          lineHeight: `${15 * textScale}px`,
        }}
      >
        {pathLabel(data.page)}
      </div>
      <div className="run-flow-thumb">
        {data.touch ? (
          <TouchThumb
            runId={data.runId}
            touch={data.touch}
            box={data.box}
            boxes={data.boxes}
            cursor={data.cursor}
            scanToken={data.scanToken}
          />
        ) : data.step ? (
          <StepThumb runId={data.runId} step={data.step} />
        ) : (
          <span className="run-map-thumb-skeleton">
            {data.running && <span className="run-map-node-spinner" />}
          </span>
        )}
      </div>
      {!zoomedIn &&
        (() => {
          const anchor = data.activities[0];
          const left =
            anchor?.fx != null
              ? Math.min(62, Math.max(6, anchor.fx * 100))
              : 59;
          const baseTop =
            anchor?.fy != null ? 16 + anchor.fy * 90 - 10 : 16;
          return data.activities.slice(0, 4).map((activity, index) => (
            <span
              key={activity.id}
              className="run-activity-pill"
              style={{
                left: `${left}%`,
                top: Math.max(4, baseTop) + index * 22,
              }}
              data-testid="activity-pill"
            >
              <i className="run-activity-pill-spin" />
              <span className="run-activity-pill-title">{activity.title}</span>
              <span className="run-activity-pill-age">{activity.seconds}s</span>
            </span>
          ));
        })()}
      <div className="run-flow-text">
        <span style={{ fontSize: `${10.5 * textScale}px` }}>
          {data.failed > 0 && (
            <b className="run-flow-failed">{data.failed} failed here · </b>
          )}
          {plural(data.tests, "test")} · {plural(data.touches, "touch")}
        </span>
      </div>
      <Handle type="source" position={Position.Right} className="run-flow-handle" />
    </div>
  );
}

const runNodeTypes = { runPage: RunPageNode };

function RunCurvedEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  style,
  markerEnd,
  data,
}: EdgeProps) {
  // Gentle upward arc between page cards (matches the reference map's curved
  // connection lines, including pages laid out on the same row).
  const distance = Math.max(120, Math.abs(targetX - sourceX));
  const bend = Math.min(44, Math.max(18, distance * 0.08));
  const middleX = (sourceX + targetX) / 2;
  const path = `M ${sourceX} ${sourceY} C ${middleX} ${sourceY - bend}, ${middleX} ${targetY - bend}, ${targetX} ${targetY}`;
  const edgeData = data as { live?: boolean; token?: string } | undefined;
  const live = Boolean(edgeData?.live);
  const token = edgeData?.token ?? "";
  // A page transition draws the thin line once from source to target (with a
  // small dot at each end) and fades back to the resting line. Edges are never
  // thickened and carry no travelling packet.
  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />
      {live ? (
        <g key={token}>
          <path
            d={path}
            fill="none"
            className="run-edge-draw"
            pathLength={1}
            style={{ stroke: "#2f8f83", strokeWidth: style?.strokeWidth ?? 1.1 }}
          />
          <circle r={2.4} className="run-edge-tip">
            <animateMotion dur="0.3s" path={path} fill="freeze" />
          </circle>
        </g>
      ) : null}
    </>
  );
}

const runEdgeTypes = { runCurved: RunCurvedEdge };

function FlowApiBridge({ onReady }: { onReady: (flow: any) => void }) {
  const flow = useReactFlow();
  useEffect(() => {
    onReady(flow);
  }, [flow, onReady]);
  return null;
}

type CameraViewport = { x: number; y: number; zoom: number };
type CameraPoint = { cx: number; cy: number; zoom: number };
type CameraAnimation = {
  raf: number;
  startedAt: number;
  duration: number;
  from: CameraPoint;
  to: CameraPoint;
  done?: () => void;
};

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// Manual rAF viewport fly for click-driven focus (ReactFlow's own
// setViewport(..., { duration }) does not animate in this version).
function flyViewportTo(
  flow: any,
  target: { x: number; y: number; zoom: number },
  duration: number,
) {
  const container = document.querySelector(".run-map-flow .react-flow") as
    | HTMLElement
    | null;
  const rect = container?.getBoundingClientRect();
  if (!rect || rect.width < 80 || rect.height < 80 || duration <= 0) {
    void flow.setViewport(target, { duration: 0 });
    return;
  }
  const reduceMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const current = flow.getViewport();
  const from = {
    cx: (rect.width / 2 - current.x) / Math.max(current.zoom, 0.0001),
    cy: (rect.height / 2 - current.y) / Math.max(current.zoom, 0.0001),
    zoom: current.zoom,
  };
  const to = {
    cx: (rect.width / 2 - target.x) / Math.max(target.zoom, 0.0001),
    cy: (rect.height / 2 - target.y) / Math.max(target.zoom, 0.0001),
    zoom: target.zoom,
  };
  if (reduceMotion) {
    void flow.setViewport(target, { duration: 0 });
    return;
  }
  const started =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  const tick = (now: number) => {
    const raw = Math.min(1, Math.max(0, (now - started) / duration));
    const eased = easeInOutCubic(raw);
    const zoom = from.zoom * Math.pow(to.zoom / Math.max(from.zoom, 0.0001), eased);
    const cx = from.cx + (to.cx - from.cx) * eased;
    const cy = from.cy + (to.cy - from.cy) * eased;
    void flow.setViewport(
      {
        x: rect.width / 2 - cx * zoom,
        y: rect.height / 2 - cy * zoom,
        zoom,
      },
      { duration: 0 },
    );
    if (raw < 1) window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
}

const FOCUS_FLY_MS = 540;
const FOCUS_HOLD_MS = 3000;
const OVERVIEW_FLY_MS = 640;
const OVERVIEW_DWELL_MS = 900;
const FOCUS_MIN_DELAY_MS = 420;

function AutoCamera({
  pages,
  running,
  focus,
  paused,
  followKick,
  onState,
}: {
  pages: string[];
  running: boolean;
  focus: RunFocus | null;
  paused: boolean;
  followKick: number;
  onState: (state: "idle" | "focus" | "overview") => void;
}) {
  const flow = useReactFlow();
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const runningRef = useRef(running);
  runningRef.current = running;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const timerRef = useRef<number | null>(null);
  const animationRef = useRef<CameraAnimation | null>(null);
  const modeRef = useRef<"idle" | "overview" | "focus">("idle");
  const focusedPageRef = useRef<string | null>(null);
  const focusedTokenRef = useRef<string | null>(null);
  const overviewDwellUntilRef = useRef(0);
  const hasCamera = useRef(false);
  const wasRunning = useRef(false);
  const lastKick = useRef(followKick);
  const lastPagesKeyRef = useRef("");
  const holdReturnRef = useRef<() => void>(() => {});
  const decideRef = useRef<() => void>(() => {});
  const key = pages.join("|");

  const clearTimer = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const stopAnimation = () => {
    const animation = animationRef.current;
    if (!animation) return;
    window.cancelAnimationFrame(animation.raf);
    animationRef.current = null;
  };

  const stageRect = () => {
    const container = document.querySelector(".run-map-flow .react-flow") as
      | HTMLElement
      | null;
    const rect = container?.getBoundingClientRect();
    if (
      !rect ||
      rect.width < 80 ||
      rect.height < 80 ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height)
    ) {
      return null;
    }
    return rect;
  };

  const toCameraPoint = (
    viewport: CameraViewport,
    width: number,
    height: number,
  ): CameraPoint => ({
    cx: (width / 2 - viewport.x) / Math.max(viewport.zoom, 0.0001),
    cy: (height / 2 - viewport.y) / Math.max(viewport.zoom, 0.0001),
    zoom: viewport.zoom,
  });

  const toViewport = (
    camera: CameraPoint,
    width: number,
    height: number,
  ): CameraViewport => ({
    x: width / 2 - camera.cx * camera.zoom,
    y: height / 2 - camera.cy * camera.zoom,
    zoom: camera.zoom,
  });

  const flyTo = (
    target: CameraViewport,
    duration: number,
    done?: () => void,
  ) => {
    if (pausedRef.current) return;
    stopAnimation();
    const rect = stageRect();
    if (!rect) {
      void flow.setViewport(target, { duration: 0 });
      done?.();
      return;
    }
    const reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (duration <= 0 || reduceMotion) {
      void flow.setViewport(target, { duration: 0 });
      done?.();
      return;
    }
    const current = flow.getViewport() as CameraViewport;
    const now =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const animation: CameraAnimation = {
      raf: 0,
      startedAt: now,
      duration,
      from: toCameraPoint(current, rect.width, rect.height),
      to: toCameraPoint(target, rect.width, rect.height),
      done,
    };
    animationRef.current = animation;
    const tick = (frameTime: number) => {
      if (animationRef.current !== animation) return;
      if (pausedRef.current) {
        animationRef.current = null;
        return;
      }
      const frameRect = stageRect() ?? rect;
      const raw = Math.min(
        1,
        Math.max(0, (frameTime - animation.startedAt) / animation.duration),
      );
      const eased = easeInOutCubic(raw);
      const zoom =
        animation.from.zoom *
        Math.pow(
          animation.to.zoom / Math.max(animation.from.zoom, 0.0001),
          eased,
        );
      const cx = animation.from.cx + (animation.to.cx - animation.from.cx) * eased;
      const cy = animation.from.cy + (animation.to.cy - animation.from.cy) * eased;
      void flow.setViewport(toViewport({ cx, cy, zoom }, frameRect.width, frameRect.height), {
        duration: 0,
      });
      if (raw < 1) {
        animation.raf = window.requestAnimationFrame(tick);
      } else {
        animationRef.current = null;
        const finish = animation.done;
        finish?.();
      }
    };
    animation.raf = window.requestAnimationFrame(tick);
  };

  const overview = (duration: number, done?: () => void, attempt = 0) => {
    if (pausedRef.current) return;
    const nodes = flow.getNodes();
    const rect = stageRect();
    if (!nodes.length || !rect) {
      if (attempt < 12) {
        timerRef.current = window.setTimeout(
          () => overview(duration, done, attempt + 1),
          160,
        );
      }
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
      const width = node.measured?.width ?? 160;
      const height = node.measured?.height ?? 140;
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + width);
      maxY = Math.max(maxY, node.position.y + height);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
      hasCamera.current = false;
      return;
    }
    const startMargin = 64;
    minX -= startMargin;
    maxX += 20;
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const viewWidth = rect.width;
    const viewHeight = rect.height;
    const padding = 0.055;
    const zoom = Math.max(
      0.2,
      Math.min(
        1.0,
        Math.min(
          (viewWidth * (1 - 2 * padding)) / width,
          (viewHeight * (1 - 2 * padding)) / height,
        ),
      ),
    );
    hasCamera.current = true;
    modeRef.current = "overview";
    overviewDwellUntilRef.current = performance.now() + OVERVIEW_DWELL_MS;
    onState("overview");
    const target = {
      x: (viewWidth - width * zoom) / 2 - minX * zoom,
      y: (viewHeight - height * zoom) / 2 - minY * zoom,
      zoom,
    };
    flyTo(target, duration, done);
  };

  const focusNode = (
    page: string,
    duration: number,
    done?: () => void,
  ): boolean => {
    if (pausedRef.current) return false;
    const node = flow.getNode(page);
    const rect = stageRect();
    if (!node || !rect) return false;
    const width = node.measured?.width ?? 160;
    const height = node.measured?.height ?? 140;
    // Frame the page card so its screenshot is readable (about 44% of the
    // canvas width) while sibling nodes stay partially visible for context.
    const readable = Math.min(
      (rect.width * 0.44) / width,
      ((rect.height - 96) * 0.66) / height,
    );
    const zoom = Math.max(1.6, Math.min(3.2, readable));
    modeRef.current = "focus";
    const target = {
      x: rect.width / 2 - (node.position.x + width / 2) * zoom,
      y: (rect.height - 44) / 2 - (node.position.y + height / 2) * zoom,
      zoom,
    };
    // Report focus once the fly-in has landed so page-read scan animations
    // start while the card is already framed and readable.
    flyTo(target, duration, () => {
      onState("focus");
      done?.();
    });
    return true;
  };

  const focusPage = (): string | null => {
    const target = focusRef.current;
    if (!target?.page) return null;
    return pagesRef.current.includes(target.page) ? target.page : null;
  };

  const startFocus = (page: string, token: string, attempt = 0) => {
    if (pausedRef.current || !runningRef.current) return;
    clearTimer();
    const ok = focusNode(page, FOCUS_FLY_MS, () => holdReturnRef.current());
    if (!ok) {
      if (attempt < 10) {
        timerRef.current = window.setTimeout(
          () => startFocus(page, token, attempt + 1),
          160,
        );
      } else {
        overview(OVERVIEW_FLY_MS);
      }
      return;
    }
    focusedPageRef.current = page;
    focusedTokenRef.current = token;
  };

  holdReturnRef.current = () => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (pausedRef.current || !runningRef.current) return;
      overview(OVERVIEW_FLY_MS, () => decideRef.current());
    }, FOCUS_HOLD_MS);
  };

  decideRef.current = () => {
    if (pausedRef.current || !runningRef.current) return;
    if (!pagesRef.current.length) {
      onState("idle");
      return;
    }
    if (!hasCamera.current) {
      hasCamera.current = true;
      overview(700, () => {
        const wait = Math.max(0, overviewDwellUntilRef.current - performance.now());
        clearTimer();
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          decideRef.current();
        }, wait);
      });
      return;
    }
    const page = focusPage();
    if (!page) {
      if (modeRef.current !== "overview") overview(OVERVIEW_FLY_MS);
      return;
    }
    const token = focusRef.current?.token ?? page;
    if (modeRef.current === "overview") {
      if (page === focusedPageRef.current && token === focusedTokenRef.current) return;
      const wait = Math.max(
        FOCUS_MIN_DELAY_MS,
        overviewDwellUntilRef.current - performance.now(),
      );
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (pausedRef.current || !runningRef.current) return;
        const nextPage = focusPage();
        if (!nextPage) return;
        startFocus(nextPage, focusRef.current?.token ?? nextPage);
      }, wait);
      return;
    }
    if (modeRef.current === "focus") {
      if (page !== focusedPageRef.current) {
        startFocus(page, token);
        return;
      }
      if (token !== focusedTokenRef.current) {
        focusedTokenRef.current = token;
        holdReturnRef.current();
      }
    }
  };

  useEffect(() => {
    const kick = followKick !== lastKick.current;
    const pagesChanged = key !== lastPagesKeyRef.current;
    lastKick.current = followKick;
    lastPagesKeyRef.current = key;
    clearTimer();
    if (paused) {
      stopAnimation();
      return;
    }
    if (kick) {
      stopAnimation();
      hasCamera.current = false;
      modeRef.current = "idle";
      focusedPageRef.current = null;
      focusedTokenRef.current = null;
    }
    if (!running) {
      if (wasRunning.current) {
        wasRunning.current = false;
        modeRef.current = "idle";
        hasCamera.current = false;
      }
      if (!hasCamera.current) {
        hasCamera.current = true;
        modeRef.current = "overview";
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          if (pausedRef.current) return;
          overview(1000);
        }, 140);
      }
      return;
    }
    wasRunning.current = true;
    if (
      pagesChanged &&
      !kick &&
      hasCamera.current &&
      modeRef.current === "overview" &&
      !animationRef.current
    ) {
      // New page node appeared while we were showing the overview: re-fit so
      // the graph growth stays in view.
      overview(600, () => decideRef.current());
      return;
    }
    decideRef.current();
  }, [flow, key, running, focus?.token, focus?.page, onState, paused, followKick]);

  useEffect(
    () => () => {
      clearTimer();
      stopAnimation();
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
  onPaneClick,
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
  onPaneClick?: () => void;
  now?: number;
  stats?: Record<string, unknown> | null;
  executionStatus?: string;
}) {
  const [hoverPage, setHoverPage] = useState<string | null>(null);
  const hoverPageRef = useRef<string | null>(null);
  const [followPaused, setFollowPaused] = useState(false);
  const [followKick, setFollowKick] = useState(0);
  const groundingInfo = useMemo(() => {
    const entryByCase = new Map<string, string>();
    const interactiveByUrl = new Map<string, ElementBox[]>();
    const interactiveByShot = new Map<string, ElementBox[]>();
    const raw = stats?.grounding;
    if (!raw || typeof raw !== "object") {
      return { entryByCase, interactiveByUrl, interactiveByShot };
    }
    for (const [caseKey, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const entry = value as {
        entryUrl?: string;
        pages?: Array<{
          url?: string;
          screenshotPath?: string;
          elements?: Array<{
            box?: { x: number; y: number; width: number; height: number };
            inViewport?: boolean;
            role?: string | null;
            tag?: string | null;
          }>;
        }>;
      };
      if (entry.entryUrl) {
        const entryPage = normalizePage(entry.entryUrl);
        if (entryPage) entryByCase.set(caseKey, entryPage);
      }
      for (const page of entry.pages ?? []) {
        if (!page.url || !Array.isArray(page.elements)) continue;
        const url = normalizePage(page.url);
        if (!url) continue;
        const boxes: ElementBox[] = [];
        const seen = new Set<string>();
        for (const element of page.elements) {
          const box = element?.box;
          if (!box || !(box.width > 0) || !(box.height > 0)) continue;
          if (element.inViewport === false) continue;
          const key = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          boxes.push({
        box,
        kind: "interactive",
        actionType: "interactive",
        role: element.role ?? null,
        tag: element.tag ?? null,
      });
        }
        if (boxes.length) {
          interactiveByUrl.set(url, boxes);
          if (page.screenshotPath) {
            interactiveByShot.set(`${url}|${page.screenshotPath}`, boxes);
          }
        }
      }
    }
    return { entryByCase, interactiveByUrl, interactiveByShot };
  }, [stats]);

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
    const boxesByPage = new Map<string, ElementBox[]>();
    for (const item of cases) {
      for (const touch of item.touches ?? []) {
        if (!touch.pageUrl) continue;
        const page = normalizePage(touch.pageUrl);
        if (!page) continue;
        const metaBox = touch.elementMeta?.box;
        const boxPage = touchActionPage(touch);
        if (metaBox && boxPage && metaBox.width > 0 && metaBox.height > 0) {
          const bucket = boxesByPage.get(boxPage) ?? [];
          const geometryKey = `${Math.round(metaBox.x)},${Math.round(metaBox.y)},${Math.round(metaBox.width)},${Math.round(metaBox.height)}`;
          const nextEntry: ElementBox = {
            box: metaBox,
            actionType: touch.elementMeta?.actionType ?? "",
            status: touch.elementMeta?.status ?? null,
          };
          const existingIndex = bucket.findIndex(
            (entry) =>
              `${Math.round(entry.box.x)},${Math.round(entry.box.y)},${Math.round(entry.box.width)},${Math.round(entry.box.height)}` === geometryKey,
          );
          if (existingIndex >= 0) bucket[existingIndex] = nextEntry;
          else bucket.push(nextEntry);
          boxesByPage.set(boxPage, bucket);
        }
        if (!touch.screenshotPath) continue;
        const prevTouch = thumbByPage.get(page);
        if (
          !prevTouch ||
          (Date.parse(touch.createdAt) || 0) >=
            (Date.parse(prevTouch.createdAt) || 0)
        ) {
          thumbByPage.set(page, touch);
        }
      }
      for (const step of item.steps ?? []) {
        if (!step.pageUrl || !step.screenshotPath) continue;
        const stepPage = normalizePage(step.pageUrl);
        const prevStep = stepByPage.get(stepPage);
        if (stepPage && (!prevStep || step.stepIndex >= prevStep.stepIndex)) {
          stepByPage.set(stepPage, step);
        }
      }
      const touchPages = (item.touches ?? [])
        .map((touch) => (touch.pageUrl ? normalizePage(touch.pageUrl) : ""))
        .filter((page): page is string => Boolean(page));
      const pages = pagesOfCase(item.steps);
      const rawPath = touchPages.length ? touchPages : pages;
      const path: string[] = [];
      for (const page of rawPath) {
        if (path[path.length - 1] !== page) path.push(page);
      }
      const entryPage = groundingInfo.entryByCase.get(item.caseKey);
      if (entryPage && path[0] !== entryPage) path.unshift(entryPage);
      casePaths.set(item.caseKey, path);
      if (entryPage && !order.includes(entryPage)) order.push(entryPage);
      const touchPagesForCount = touchPages.length ? touchPages : pages;
      for (const page of touchPagesForCount) {
        if (!order.includes(page)) order.push(page);
        touches.set(page, (touches.get(page) ?? 0) + 1);
      }
      for (const page of path) {
        if (!order.includes(page)) order.push(page);
        const bucket = tests.get(page) ?? new Set<string>();
        bucket.add(item.caseKey);
        tests.set(page, bucket);
      }
      for (let index = 0; index < path.length - 1; index += 1) {
        if (path[index] === path[index + 1]) continue;
        const key = `${path[index]}→${path[index + 1]}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
        const bucket = edgeCases.get(key) ?? new Set<string>();
        bucket.add(item.caseKey);
        edgeCases.set(key, bucket);
      }
      if (item.status === "failed") {
        const failedStep = (item.steps ?? []).find(
          (step) => step.status === "failed" && step.pageUrl,
        );
        const failedPage = failedStep?.pageUrl
          ? normalizePage(failedStep.pageUrl)
          : path[path.length - 1];
        if (failedPage) {
          failedByPage.set(failedPage, (failedByPage.get(failedPage) ?? 0) + 1);
        }
      }
    }
    return { order, touches, tests, edges, thumbByPage, stepByPage, casePaths, edgeCases, statusByCase, failedByPage, boxesByPage };
  }, [cases, groundingInfo]);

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
      const box = latest.elementMeta?.box;
      const viewport = latest.elementMeta?.viewport;
      let fx: number | undefined;
      let fy: number | undefined;
      if (box && touchActionPage(latest) === page) {
        fx = Math.max(0, Math.min(1, (box.x + box.width / 2) / (viewport?.width || 1920)));
        fy = Math.max(0, Math.min(1, (box.y + box.height / 2) / (viewport?.height || 1080)));
      }
      bucket.push({
        id: item.caseKey,
        title: item.title ?? item.caseKey,
        seconds,
        fx,
        fy,
      });
      map.set(page, bucket);
    }
    return map;
  }, [cases, now]);


  const activePages = highlightCaseKey
    ? new Set(graph.casePaths.get(highlightCaseKey) ?? [])
    : null;
  const hoverTests = hoverPage ? graph.tests.get(hoverPage) ?? null : null;
  const hoverPages = hoverPage ? new Set<string>([hoverPage]) : null;
  if (hoverPage && hoverPages) {
    if (hoverTests && hoverTests.size) {
      for (const page of graph.order) {
        const pageTests = graph.tests.get(page);
        if (!pageTests) continue;
        for (const key of pageTests) {
          if (hoverTests.has(key)) {
            hoverPages.add(page);
            break;
          }
        }
      }
    }
  }
  const highlightTouch = useMemo(() => {
    if (!highlightElement) return null;
    for (const item of cases) {
      for (const touch of item.touches ?? []) {
        if (
          touchActionPage(touch) === highlightElement.page &&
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
        const width = node.measured?.width ?? 160;
        const height = node.measured?.height ?? 140;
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
    if (!highlightCaseKey || !flowRef.current || !activePages || !activePages.size) return;
    const flow = flowRef.current;
    const timer = window.setTimeout(() => {
      const nodes = flow
        .getNodes()
        .filter((node: any) => activePages.has(node.id));
      if (!nodes.length) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const node of nodes) {
        const width = node.measured?.width ?? 160;
        const height = node.measured?.height ?? 140;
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
      const padding = 0.32;
      const zoom = Math.max(
        0.25,
        Math.min(
          1.25,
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
        { duration: 450 },
      );
    }, 40);
    return () => window.clearTimeout(timer);
  }, [highlightCaseKey, activePages]);

  // Bring a clicked/selected card into the middle AND zoom it to a readable
  // size (scale up or down as needed so page details are legible).
  const centerNode = (node: any) => {
    const flow = flowRef.current;
    if (!flow) return;
    const width = node.measured?.width ?? 160;
    const height = node.measured?.height ?? 140;
    const container = document.querySelector(".run-map-flow .react-flow") as
      | HTMLElement
      | null;
    const rect = container?.getBoundingClientRect();
    const viewWidth = rect?.width ?? 1200;
    const viewHeight = rect?.height ?? 640;
    const readable = Math.min(
      (viewWidth * 0.44) / width,
      ((viewHeight - 96) * 0.66) / height,
    );
    const zoom = Math.max(1.6, Math.min(3.2, readable));
    flyViewportTo(
      flow,
      {
        x: viewWidth / 2 - (node.position.x + width / 2) * zoom,
        y: (viewHeight - 44) / 2 - (node.position.y + height / 2) * zoom,
        zoom,
      },
      520,
    );
  };

  useEffect(() => {
    if (!focusPage || !flowRef.current) return;
    const timer = window.setTimeout(() => {
      const node = flowRef.current.getNode(focusPage);
      if (node) centerNode(node);
    }, 40);
    return () => window.clearTimeout(timer);
  }, [focusPage]);

  const groundingView = useMemo(() => getGroundingEntries(stats), [stats]);
  const focus = useMemo(() => selectRunFocus(cases, stats), [cases, stats]);
  const liveEdges = useMemo(
    () => selectLiveEdges(cases, now),
    [cases, now],
  );
  const liveCursors = useMemo(() => selectLiveCursors(cases), [cases]);
  const activePage = useMemo(() => {
    if (!running) return null;
    return focus?.page ?? null;
  }, [focus, running]);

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

  const nodeWidth = 160;
  const nodeHeight = 140;
  const gapX = 96;
  const gapY = 42;
  // Layered left-to-right layout (BFS depth columns), matching the reference
  // run map: every depth level is one column and columns continue horizontally
  // instead of wrapping into separate blocks. Within a column, nodes are
  // ordered by predecessor barycenter to reduce edge crossings and centered
  // vertically around the shared axis.
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const page of graph.order) incoming.set(page, 0);
  for (const key of graph.edges.keys()) {
    const [from, to] = key.split("→");
    if (!from || !to || from === to) continue;
    incoming.set(to, (incoming.get(to) ?? 0) + 1);
    const bucket = outgoing.get(from) ?? [];
    bucket.push(to);
    outgoing.set(from, bucket);
  }
  const depth = new Map<string, number>();
  const queue: string[] = [];
  for (const page of graph.order) {
    if ((incoming.get(page) ?? 0) === 0) {
      depth.set(page, 0);
      queue.push(page);
    }
  }
  if (!queue.length && graph.order.length) {
    depth.set(graph.order[0]!, 0);
    queue.push(graph.order[0]!);
  }
  while (queue.length) {
    const page = queue.shift()!;
    const current = depth.get(page) ?? 0;
    for (const next of outgoing.get(page) ?? []) {
      if (depth.has(next)) continue;
      depth.set(next, current + 1);
      queue.push(next);
    }
  }
  for (const page of graph.order) {
    if (!depth.has(page)) depth.set(page, 0);
  }
  const columns = new Map<number, string[]>();
  for (const page of graph.order) {
    const col = depth.get(page) ?? 0;
    const bucket = columns.get(col) ?? [];
    bucket.push(page);
    columns.set(col, bucket);
  }
  const maxDepth = Math.max(0, ...depth.values());
  const positions = new Map<string, { x: number; y: number }>();
  const placedY = new Map<string, number>();
  const predecessors = new Map<string, string[]>();
  for (const key of graph.edges.keys()) {
    const [from, to] = key.split("→");
    if (!from || !to || from === to) continue;
    const bucket = predecessors.get(to) ?? [];
    bucket.push(from);
    predecessors.set(to, bucket);
  }
  const maxRowsPerColumn = 7;
  let layoutColumn = 0;
  for (let col = 0; col <= maxDepth; col += 1) {
    const pages = [...(columns.get(col) ?? [])];
    if (!pages.length) continue;
    if (col > 0 && pages.length > 1) {
      const orderIndex = new Map(graph.order.map((page, index) => [page, index]));
      pages.sort((a, b) => {
        const avg = (page: string) => {
          const preds = (predecessors.get(page) ?? []).filter((p) => placedY.has(p));
          if (!preds.length) return Number.POSITIVE_INFINITY;
          return preds.reduce((sum, p) => sum + (placedY.get(p) ?? 0), 0) / preds.length;
        };
        const ay = avg(a);
        const by = avg(b);
        if (ay !== by) return ay - by;
        return (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0);
      });
    }
    // Split overly dense depth levels into adjacent sub-columns so a single
    // long chain of detail pages does not shrink the whole overview to dots.
    for (let offset = 0; offset < pages.length; offset += maxRowsPerColumn) {
      const chunk = pages.slice(offset, offset + maxRowsPerColumn);
      const xIndex = layoutColumn;
      layoutColumn += 1;
      const total = chunk.length;
      chunk.forEach((page, row) => {
        const y = (row - (total - 1) / 2) * (nodeHeight + gapY);
        placedY.set(page, y);
        positions.set(page, {
          x: xIndex * (nodeWidth + gapX),
          y,
        });
      });
    }
  }

  const entryPages = new Set(groundingInfo.entryByCase.values());
  const focusTouch = focus?.touch ?? null;
  const focusBox = focusTouch?.elementMeta?.box ?? null;
  const focusBoxSource = focusTouch?.elementMeta?.beforeUrl ?? focusTouch?.pageUrl ?? "";
  const focusBoxPage = focusBoxSource ? normalizePage(focusBoxSource) : "";
  // One glowing cursor per running test, on the page where its latest
  // touched element lives (only pages that have actually been touched show a
  // dot, matching the reference map).
  const cursorByPage = new Map<string, { fx: number; fy: number; token: string }>();
  for (const cursor of liveCursors) {
    if (!cursorByPage.has(cursor.page)) {
      cursorByPage.set(cursor.page, {
        fx: cursor.fx,
        fy: cursor.fy,
        token: cursor.token,
      });
    }
  }
  const fallbackTouch = cases
    .flatMap((item) => item.touches ?? [])
    .find((touch) => touch.screenshotPath && touch.pageUrl);
  const nodes: RunFlowNode[] = graph.order.map((page) => {
    const position = positions.get(page);
    const activities = activityByPage.get(page) ?? [];
    const preferredTouch =
      highlightElement?.page === page && highlightTouch
        ? highlightTouch
        : graph.thumbByPage.get(page);
    const nodeTouch =
      preferredTouch ?? (entryPages.has(page) ? fallbackTouch : undefined);
    const lookupPage = entryPages.has(page) && nodeTouch?.pageUrl
      ? normalizePage(nodeTouch.pageUrl)
      : page;
    const shotPath = nodeTouch?.screenshotPath;
    const interactive = mergePageBoxes(
      shotPath && groundingInfo.interactiveByShot.get(`${lookupPage}|${shotPath}`)
        ? groundingInfo.interactiveByShot.get(`${lookupPage}|${shotPath}`)!
        : groundingInfo.interactiveByUrl.get(lookupPage) ??
            groundingInfo.interactiveByUrl.get(page) ??
            [],
      [],
    );
    const touchedBoxes = graph.boxesByPage.get(page) ?? [];
    const boxes = mergePageBoxes(interactive, touchedBoxes).slice(-180);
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
        touch: nodeTouch,
        step: graph.stepByPage.get(page),
        tests: graph.tests.get(page)?.size ?? 0,
        touches: graph.touches.get(page) ?? 0,
        failed: graph.failedByPage.get(page) ?? 0,
        start:
          (incoming.get(page) ?? 0) === 0
            ? graph.tests.get(page)?.size ?? 0
            : undefined,
        active:
          Boolean(activePages?.has(page)) ||
          highlightElement?.page === page ||
          focusPage === page ||
          hoverPage === page ||
          (running && activePage === page),
        live: running && Boolean(focus?.page) && focus?.page === page,
        hovered: hoverPage === page,
        dim: Boolean(
          hoverPages && !hoverPages.has(page)
            ? true
            : (activePages && !activePages.has(page)) ||
                (focusPage && focusPage !== page),
        ),
        running: activities.length > 0,
        activities,
        boxes,
        box:
          highlightElement?.page === page
            ? highlightTouch?.elementMeta?.box ?? null
            : running && focus?.page === page && focusBoxPage === page
              ? focusBox
              : null,
        scanToken:
          running &&
          cameraState === "focus" &&
          focus?.reading &&
          focus?.page === page
            ? `${focus.caseKey}:${focus.stepIndex ?? ""}:read`
            : null,
        cursor: running ? cursorByPage.get(page) ?? null : null,
      },
      width: nodeWidth,
      height: nodeHeight,
      measured: { width: nodeWidth, height: nodeHeight },
      style: { width: nodeWidth },
      draggable: false,
    };
  });

  const flowEdges: Edge[] = [...graph.edges.entries()].map(([key]) => {
    const [from, to] = key.split("→");
    const incident =
      Boolean(focusPage) && (from === focusPage || to === focusPage);
    const active =
      Boolean(activePages && activePages.has(from!) && activePages.has(to!)) ||
      incident;
    const edgeStatuses = [...(graph.edgeCases.get(key) ?? [])].map(
      (caseKey) => graph.statusByCase.get(caseKey),
    );
    const edgeHovered = Boolean(
      hoverPage &&
        (from === hoverPage ||
          to === hoverPage ||
          (hoverTests &&
            edgeStatuses.length > 0 &&
            [...(graph.edgeCases.get(key) ?? [])].some((caseKey) =>
              hoverTests.has(caseKey),
            ))),
    );
    const highlighted = active || edgeHovered;
    const liveToken = liveEdges.get(key);
    const color = highlighted ? "#4b8bb8" : "rgba(96, 150, 188, 0.66)";
    const dimmedByFocus = Boolean(focusPage) && !incident;
    const dimmedByHover = Boolean(hoverPages) && !edgeHovered;
    return {
      id: key,
      source: from!,
      target: to!,
      type: "runCurved",
      className: `${highlighted ? "edge-active" : ""}`.trim(),
      data: { live: Boolean(liveToken), token: liveToken ?? "" },
      style: {
        stroke: color,
        strokeWidth: highlighted ? 1.8 : 1.1,
        opacity:
          dimmedByHover || dimmedByFocus || (activePages && !active) ? 0.18 : 1,
      },
    };
  });

  return (
    <div
      className="run-map run-map-flow"
      data-camera-state={cameraState}
      data-follow-paused={followPaused ? "true" : "false"}
      data-testid="run-map"
      onWheelCapture={() => {
        if (!followPaused) setFollowPaused(true);
      }}
      onPointerDownCapture={(event) => {
        const target = event.target as HTMLElement | null;
        if (!target) return;
        if (target.closest(".run-flow-card")) return;
        if (target.closest(".react-flow__pane")) {
          setFollowPaused(true);
        }
      }}
      onMouseOver={(event) => {
        const target = event.target as HTMLElement | null;
        const card = target?.closest?.(".run-flow-card") as HTMLElement | null;
        const page = card?.dataset.page ?? null;
        if (page !== hoverPageRef.current) {
          hoverPageRef.current = page;
          setHoverPage(page);
        }
      }}
      onMouseLeave={() => {
        if (hoverPageRef.current !== null) {
          hoverPageRef.current = null;
          setHoverPage(null);
        }
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={runNodeTypes}
        edgeTypes={runEdgeTypes}
        defaultViewport={{ x: 80, y: 220, zoom: 1 }}
        minZoom={0.2}
        maxZoom={4}
        nodesConnectable={false}
        nodesDraggable={false}
        onlyRenderVisibleElements={false}
        elementsSelectable
        onNodeClick={(_, node) => {
          // Manual card inspection takes over: center + zoom to a readable
          // size and pause auto-follow so the camera doesn't steal it back.
          if (running) setFollowPaused(true);
          centerNode(node);
          onNodeClick?.(node.id);
        }}
        onPaneClick={() => onPaneClick?.()}
        panOnScroll={false}
        zoomOnScroll
        zoomOnPinch
        panOnDrag
        selectionOnDrag={false}
        proOptions={{ hideAttribution: true }}
      >
        <Controls showInteractive={false} position="top-left" />
        <FlowApiBridge onReady={(flow) => { flowRef.current = flow; }} />
        <AutoCamera
          pages={graph.order}
          running={running}
          focus={focus}
          paused={followPaused}
          followKick={followKick}
          onState={setCameraState}
        />
      </ReactFlow>
      {followPaused && (
        <button
          type="button"
          className="run-follow-button"
          onClick={() => {
            setFollowPaused(false);
            setFollowKick((value) => value + 1);
          }}
        >
          <Crosshair size={13} /> 跟随运行
        </button>
      )}
      <RunActivityBar
        cases={cases}
        stats={stats}
        executionStatus={executionStatus}
        now={now}
        focus={focus}
        followPaused={followPaused && running}
      />
    </div>
  );
}

function TouchThumb({
  runId,
  touch,
  box,
  boxes,
  cursor,
  scanToken,
}: {
  runId: string;
  touch: ExecutionTouch;
  box?: { x: number; y: number; width: number; height: number } | null;
  boxes?: ElementBox[];
  cursor?: { fx: number; fy: number; token: string } | null;
  scanToken?: string | null;
}) {
  const [url, setUrl] = useState<string | null>(
    () => screenshotUrlCache.get(`touch:${touch.id}`) ?? null,
  );
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const hasShot = Boolean(touch.screenshotPath);
  useEffect(() => {
    if (!hasShot) return;
    let cancelled = false;
    const cached = screenshotUrlCache.get(`touch:${touch.id}`);
    if (cached) {
      setUrl(cached);
      return;
    }
    void loadCachedScreenshot(
      `touch:${touch.id}`,
      `/api/v1/executions/${runId}/touches/${touch.id}/asset`,
    ).then((objectUrl) => {
      if (!cancelled && objectUrl) setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
    };
  }, [runId, touch.id, hasShot]);
  if (!url) return <span className="run-case-thumb placeholder" />;
  const overlayBoxes = boxes ?? [];
  const hasOverlays =
    overlayBoxes.length > 0 ||
    Boolean(box) ||
    Boolean(cursor) ||
    Boolean(scanToken);
  if (!hasOverlays) {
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
      {size ? (
        <svg
          className="run-thumb-boxes"
          viewBox={`0 0 ${size.width} ${size.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {overlayBoxes.map((entry, index) => {
            const elementBox = entry.box;
            const action =
              entry.kind === "interactive"
                ? elementRoleClass(entry.role, entry.tag)
                : ["fill", "type", "select", "press"].includes(
                      entry.actionType || "",
                    )
                  ? "role-input"
                  : entry.actionType === "click"
                    ? "role-button"
                    : `action-${entry.actionType || "click"}`;
            return (
              <rect
                key={`${index}-${elementBox.x}-${elementBox.y}`}
                x={elementBox.x}
                y={elementBox.y}
                width={elementBox.width}
                height={elementBox.height}
                rx={2.5}
                className={`run-box ${action}${
                  entry.status === "failed" ? " failed" : ""
                }`}
              />
            );
          })}
          {box ? (
            <rect
              x={box.x}
              y={box.y}
              width={box.width}
              height={box.height}
              rx={3}
              className="run-box selected"
            />
          ) : null}
        </svg>
      ) : null}
      {cursor && size ? <CursorOverlay size={size} cursor={cursor} /> : null}
      {scanToken ? (
        <span key={scanToken} className="run-scan-overlay" aria-hidden="true">
          <i />
        </span>
      ) : null}
    </span>
  );
}

// Glowing agent cursor on the focused page screenshot: a persistent dot with
// halo that slides to the current action target and leaves a comet tail.
function CursorOverlay({
  size,
  cursor,
}: {
  size: { width: number; height: number };
  cursor: { fx: number; fy: number; token: string };
}) {
  const tx = cursor.fx * size.width;
  const ty = cursor.fy * size.height;
  const [pos, setPos] = useState({ x: tx, y: ty });
  const lastRef = useRef<{ x: number; y: number } | null>(null);
  const [trail, setTrail] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    key: string;
  } | null>(null);

  useEffect(() => {
    const target = { x: tx, y: ty };
    const previous = lastRef.current;
    lastRef.current = target;
    if (
      !previous ||
      (Math.abs(previous.x - target.x) < 0.5 &&
        Math.abs(previous.y - target.y) < 0.5)
    ) {
      setPos(target);
      return;
    }
    setTrail({
      x1: previous.x,
      y1: previous.y,
      x2: target.x,
      y2: target.y,
      key: cursor.token,
    });
    let raf = 0;
    const started =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const tick = (frame: number) => {
      const raw = Math.min(1, (frame - started) / 300);
      const eased = 1 - Math.pow(1 - raw, 3);
      setPos({
        x: previous.x + (target.x - previous.x) * eased,
        y: previous.y + (target.y - previous.y) * eased,
      });
      if (raw < 1) raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    const clear = window.setTimeout(() => setTrail(null), 620);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(clear);
    };
  }, [tx, ty, cursor.token]);

  const r = Math.max(6, size.width / 95);
  return (
    <svg
      className="run-cursor-layer"
      viewBox={`0 0 ${size.width} ${size.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {trail ? (
        <line
          key={trail.key}
          x1={trail.x1}
          y1={trail.y1}
          x2={trail.x2}
          y2={trail.y2}
          className="run-cursor-trail"
          strokeWidth={r * 1.8}
          strokeLinecap="round"
        />
      ) : null}
      <circle cx={pos.x} cy={pos.y} r={r * 2.4} className="run-cursor-halo" />
      <circle key={cursor.token} cx={pos.x} cy={pos.y} r={r} className="run-cursor-dot" />
    </svg>
  );
}

function StepThumb({ runId, step }: { runId: string; step: ResultStep }) {
  const cacheKey = `step:${runId}:${step.id}`;
  const [url, setUrl] = useState<string | null>(
    () => screenshotUrlCache.get(cacheKey) ?? null,
  );
  useEffect(() => {
    if (!step.screenshotPath) return;
    let cancelled = false;
    const cached = screenshotUrlCache.get(cacheKey);
    if (cached) {
      setUrl(cached);
      return;
    }
    void loadCachedScreenshot(
      cacheKey,
      `/api/v1/executions/${runId}/steps/${step.id}/asset?kind=screenshot`,
    ).then((objectUrl) => {
      if (!cancelled && objectUrl) setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, runId, step.id, step.screenshotPath]);
  if (!url) return <span className="run-map-thumb-skeleton" />;
  return (
    <img
      className="run-case-thumb"
      src={url}
      alt={`${step.pageTitle ?? "页面"} 步骤截图`}
    />
  );
}

export function RunListView({
  cases,
  onOpenCase,
}: {
  cases: ExecutionDetail["cases"];
  onOpenCase: (caseId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const visible = cases.filter((item) => {
    if (statusFilter === "passed" && item.status !== "passed") return false;
    if (statusFilter === "failed" && item.status !== "failed") return false;
    if (statusFilter === "running" && item.status !== "running") return false;
    const text = query.trim().toLowerCase();
    if (!text) return true;
    return `${item.title ?? ""} ${item.caseKey}`.toLowerCase().includes(text);
  });
  const groups = new Map<string, ExecutionDetail["cases"]>();
  for (const item of visible) {
    const key = item.categorySlug ?? "测试";
    const bucket = groups.get(key) ?? [];
    bucket.push(item);
    groups.set(key, bucket);
  }
  const statusText = (status: string) =>
    status === "passed"
      ? "通过"
      : status === "failed"
        ? "失败"
        : status === "running"
          ? "运行中"
          : status === "skipped"
            ? "阻塞"
            : status === "pending"
              ? "待运行"
              : STATUS_LABEL[status] ?? status;
  return (
    <div className="run-list-view">
      <div className="run-list-toolbar">
        <label className="run-list-search">
          <Search size={14} />
          <input
            placeholder="搜索测试"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="panel-page-menu">
          <button
            type="button"
            className="run-list-filter"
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
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                >
                  <option value="all">全部状态</option>
                  <option value="passed">通过</option>
                  <option value="failed">失败</option>
                  <option value="running">运行中</option>
                </select>
              </label>
            </div>
          )}
        </div>
      </div>
      <div className="run-list-head">
        <span>运行状态</span>
        <span>测试</span>
        <span>优先级</span>
      </div>
      {[...groups.entries()].map(([group, items]) => {
        const passedCount = items.filter((item) => item.status === "passed").length;
        const allPassed = passedCount === items.length && items.length > 0;
        return (
          <section className="run-list-group" key={group}>
            <button
              type="button"
              className={`run-list-group-head ${allPassed ? "all-passed" : "has-failed"}`}
              aria-expanded={!collapsed.has(group)}
              onClick={() =>
                setCollapsed((previous) => {
                  const next = new Set(previous);
                  if (next.has(group)) next.delete(group);
                  else next.add(group);
                  return next;
                })
              }
            >
              <ChevronDown
                size={13}
                className={collapsed.has(group) ? "collapsed" : ""}
              />
              <strong>{group}</strong>
              <span className="run-list-group-count">
                {items.length} 条测试 ·{" "}
                {allPassed ? "全部通过" : `${passedCount} 条通过`}
              </span>
              <span className="run-list-progress">
                <i
                  style={{
                    width: `${items.length ? Math.round((passedCount / items.length) * 100) : 0}%`,
                  }}
                />
              </span>
            </button>
            {!collapsed.has(group) &&
              items.map((item) => (
                <button
                  type="button"
                  className="run-list-row"
                  key={item.id}
                  onClick={() => onOpenCase(item.id)}
                >
                  <span className={`run-list-status ${item.status}`}>
                    {item.status === "passed" ? (
                      <CheckCircle2 size={12} />
                    ) : item.status === "failed" ? (
                      <X size={12} />
                    ) : null}
                    {statusText(item.status)}
                  </span>
                  <span className="run-list-title">{item.title ?? item.caseKey}</span>
                  <span className="run-list-priority">
                    <i
                      className={`priority ${
                        String(item.priority ?? "Medium").toLowerCase() === "high"
                          ? "priority-high"
                          : String(item.priority ?? "Medium").toLowerCase() === "low"
                            ? "priority-low"
                            : "priority-medium"
                      }`}
                    />
                    {item.priority ?? "Medium"}
                  </span>
                </button>
              ))}
          </section>
        );
      })}
      {!visible.length && <div className="explore-empty">还没有用例结果。</div>}
      <div className="run-list-foot">
        <span>{visible.length} 行</span>
        <span className="run-list-pages">上一页 · 1 · 下一页</span>
      </div>
    </div>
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
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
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
  return (
    <aside className="run-tests-panel">
      <div className="run-tests-head">
        <strong>测试</strong>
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
            <button
              type="button"
              className="run-tests-group"
              aria-expanded={!collapsed.has(group)}
              onClick={() =>
                setCollapsed((previous) => {
                  const next = new Set(previous);
                  if (next.has(group)) next.delete(group);
                  else next.add(group);
                  return next;
                })
              }
            >
              <span className="run-tests-group-chevron">
                {collapsed.has(group) ? "▸" : "▾"}
              </span>
              {group}
            </button>
            {!collapsed.has(group) && items.map((item) => {
              const thumbTouch = latestShotTouch(item);
              const pages = casePageCount(item);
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
                  <span className="muted run-test-sub">
                    {pages} pages
                    {item.status === "failed"
                      ? ` · ${
                          item.failureError ??
                          item.failureCause ??
                          item.failureSignature ??
                          "失败"
                        }`
                      : item.status === "running" && latest
                        ? ` · ${touchLabel(latest)}`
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
      <div className="run-tests-foot">悬停测试以追踪路径，点击打开结果。</div>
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
  const raw = touchPages.length ? touchPages : pages;
  const path: string[] = [];
  for (const page of raw) {
    if (path[path.length - 1] !== page) path.push(page);
  }
  return path;
}

function casePageCount(cases: ExecutionDetail["cases"][number]): number {
  return new Set(casePath(cases)).size;
}


function boxesFromTouches(touches: ExecutionTouch[]): ElementBox[] {
  const byGeometry = new Map<string, ElementBox>();
  for (const touch of touches) {
    const metaBox = touch.elementMeta?.box;
    if (!metaBox || metaBox.width <= 0 || metaBox.height <= 0) continue;
    const key = `${Math.round(metaBox.x)},${Math.round(metaBox.y)},${Math.round(metaBox.width)},${Math.round(metaBox.height)}`;
    byGeometry.set(key, {
      box: metaBox,
      actionType: touch.elementMeta?.actionType ?? "",
      status: touch.elementMeta?.status ?? null,
    });
  }
  return [...byGeometry.values()];
}

export function RunPageInspector({
  runId,
  page,
  cases,
  stats,
  onBack,
  onOpenCase,
  onSelectElement,
  onSelectPage,
}: {
  runId: string;
  page: string;
  cases: ExecutionDetail["cases"];
  stats?: Record<string, unknown> | null;
  onBack: () => void;
  onOpenCase?: (caseId: string) => void;
  onSelectElement?: (action: string) => void;
  onSelectPage?: (page: string) => void;
}) {
  const [showAllActions, setShowAllActions] = useState(false);
  const relevant = cases.filter((item) => casePath(item).includes(page));
  const pageTouches = cases.flatMap((item) =>
    (item.touches ?? []).filter(
      (touch) => touch.pageUrl && normalizePage(touch.pageUrl) === page,
    ),
  );
  const touchedHere = cases.flatMap((item) =>
    (item.touches ?? []).filter((touch) => touchActionPage(touch) === page),
  );
  const actions = new Map<string, number>();
  for (const touch of touchedHere) {
    const action = touchLabel(touch);
    actions.set(action, (actions.get(action) ?? 0) + 1);
  }
  const arrivedFrom = new Map<string, { count: number; action: string }>();
  const leadsTo = new Map<string, number>();
  for (const item of cases) {
    const path = casePath(item);
    const itemTouches = item.touches ?? [];
    for (const [index, entry] of path.entries()) {
      if (entry !== page) continue;
      const previous = path[index - 1];
      const next = path[index + 1];
      if (previous) {
        const entryTouch = itemTouches.find(
          (touch) => touch.pageUrl && normalizePage(touch.pageUrl) === entry,
        );
        const entryAction = entryTouch ? touchLabel(entryTouch) : "";
        const current = arrivedFrom.get(previous) ?? { count: 0, action: entryAction };
        current.count += 1;
        if (!current.action && entryAction) current.action = entryAction;
        arrivedFrom.set(previous, current);
      }
      if (next) leadsTo.set(next, (leadsTo.get(next) ?? 0) + 1);
    }
  }
  const shot =
    pageTouches.find(
      (touch) =>
        touch.screenshotPath &&
        (!touch.elementMeta?.afterUrl || normalizePage(touch.elementMeta.afterUrl) === page),
    ) ??
    pageTouches.find((touch) => touch.screenshotPath) ??
    null;
  const stepShot =
    cases
      .flatMap((item) => item.steps ?? [])
      .find(
        (step) =>
          step.pageUrl &&
          step.screenshotPath &&
          normalizePage(step.pageUrl) === page,
      ) ?? null;
  const pageBoxes = mergePageBoxes(
    interactiveBoxesForStats(stats, page, shot?.screenshotPath),
    boxesFromTouches(touchedHere),
  );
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
            <TouchThumb runId={runId} touch={shot} boxes={pageBoxes} />
          ) : stepShot ? (
            <StepThumb runId={runId} step={stepShot} />
          ) : (
            <span className="run-map-thumb-skeleton" />
          )}
        </div>
        <section>
          <h4>Touched here</h4>
          {actions.size ? (
            <>
              {[...actions.entries()]
                .slice(0, showAllActions ? undefined : 5)
                .map(([action, count], index) => (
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
                ))}
              {actions.size > 5 && (
                <button
                  type="button"
                  className="run-page-line run-page-link run-page-viewall"
                  onClick={() => setShowAllActions((value) => !value)}
                >
                  <span>
                    {showAllActions ? "收起" : `查看全部 ${actions.size}`}
                  </span>
                  <span className="muted">{showAllActions ? "▴" : "▾"}</span>
                </button>
              )}
            </>
          ) : (
            <p className="muted">这个页面没有记录到元素操作。</p>
          )}
        </section>
        <section>
          <h4>Arrived from</h4>
          {arrivedFrom.size ? (
            [...arrivedFrom.entries()].map(([from, info]) => (
              <button
                type="button"
                className="run-page-line run-page-link"
                key={from}
                onClick={() => onSelectPage?.(from)}
              >
                <span>← {pathLabel(from)}</span>
                <span className="muted">
                  {info.action ? `${info.action} · ` : ""}×{info.count}
                </span>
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
        touchActionPage(touch) === page &&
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

