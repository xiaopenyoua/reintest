import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Flag,
  MousePointer2,
  Pause,
  Play,
} from "lucide-react";
import { authFetch } from "../keycloak";
import "./run-grounding-trace.css";

interface TraceElement {
  tag?: string;
  role?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  testId?: string;
  dataTest?: string;
  type?: string;
  href?: string;
  disabled?: boolean;
  checked?: boolean | null;
  box?: { x: number; y: number; width: number; height: number } | null;
}

interface TracePage {
  url: string;
  title?: string;
  screenshotPath?: string;
  error?: string;
  elementCount?: number;
  elements?: TraceElement[];
  viewport?: { width: number; height: number } | null;
}

interface TraceAction {
  step?: number;
  stepDescription?: string | null;
  op?: string;
  description?: string;
  ok?: boolean;
  skipped?: boolean;
  error?: string | null;
  note?: string | null;
  beforeUrl?: string | null;
  beforeTitle?: string | null;
  afterUrl?: string | null;
  afterTitle?: string | null;
  beforeScreenshotPath?: string | null;
  afterScreenshotPath?: string | null;
  locator?: string | null;
  box?: { x: number; y: number; width: number; height: number } | null;
}

interface TraceStep {
  index: number;
  type?: string;
  description: string;
}

interface TraceEntry {
  status?: string;
  mode?: string;
  title?: string | null;
  steps?: TraceStep[];
  pages?: TracePage[];
  actions?: TraceAction[];
  activeIndex?: number;
  startedAt?: string;
  finishedAt?: string | null;
  error?: string | null;
  updatedAt?: string;
  effectiveBaseUrl?: string | null;
  entryUrl?: string | null;
}

interface Frame {
  id: string;
  caseKey: string;
  step: number;
  stepDescription: string;
  stepType: string;
  actionIndex: number | null;
  action?: TraceAction;
  beforePageIndex: number | null;
  afterPageIndex: number | null;
  page?: TracePage;
}

const RECON_VIEWPORT = { width: 1440, height: 900 };

function opLabel(op?: string): string {
  switch (op) {
    case "goto":
      return "打开页面";
    case "click":
      return "点击";
    case "fill":
      return "输入";
    case "select":
      return "选择";
    case "press":
      return "按键";
    case "back":
      return "返回";
    case "assert":
      return "断言";
    default:
      return op || "操作";
  }
}

function pathLabel(url?: string | null): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return url;
  }
}

function boxStyle(
  box?: { x: number; y: number; width: number; height: number } | null,
  viewport?: { width?: number; height?: number } | null,
) {
  if (!box) return null;
  const vw = Number(viewport?.width) > 0 ? Number(viewport?.width) : RECON_VIEWPORT.width;
  const vh = Number(viewport?.height) > 0 ? Number(viewport?.height) : RECON_VIEWPORT.height;
  const left = Math.max(0, Math.min(100, (box.x / vw) * 100));
  const top = Math.max(0, Math.min(100, (box.y / vh) * 100));
  const width = Math.max(0, Math.min(100 - left, (box.width / vw) * 100));
  const height = Math.max(0, Math.min(100 - top, (box.height / vh) * 100));
  return { left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` };
}

function elementKey(element: TraceElement, index: number): string {
  return `${element.role || element.tag || "el"}|${element.name || element.label || element.placeholder || element.testId || ""}|${element.box?.x ?? ""},${element.box?.y ?? ""}|${index}`;
}

function elementLabel(element: TraceElement): string {
  return (
    element.name ||
    element.label ||
    element.placeholder ||
    element.testId ||
    element.dataTest ||
    element.href ||
    element.tag ||
    "element"
  );
}

function elementRole(element: TraceElement): string {
  return element.role || element.tag || "element";
}

export default function RunGroundingTrace({
  runId,
  stats,
  running,
}: {
  runId: string;
  stats?: Record<string, unknown> | null;
  running?: boolean;
}) {
  const entries = useMemo(() => {
    const raw = stats?.grounding;
    if (!raw || typeof raw !== "object") return [] as Array<[string, TraceEntry]>;
    return Object.entries(raw as Record<string, TraceEntry>)
      .filter(([, entry]) => entry && (entry.pages?.length || entry.actions?.length || entry.steps?.length))
      .sort((a, b) =>
        String(a[1].startedAt ?? a[1].updatedAt ?? "").localeCompare(
          String(b[1].startedAt ?? b[1].updatedAt ?? ""),
        ),
      );
  }, [stats]);
  const [caseKey, setCaseKey] = useState<string | null>(null);
  const entryPair =
    entries.find(([key]) => key === caseKey) ?? entries[entries.length - 1] ?? null;
  const activeKey = entryPair?.[0] ?? null;
  const entry = entryPair?.[1] ?? null;
  const frames = useMemo<Frame[]>(() => {
    if (!entry || !activeKey) return [];
    const pages = entry.pages ?? [];
    const actions = entry.actions ?? [];
    const steps = entry.steps ?? [];
    const findPage = (path?: string | null): number | null => {
      if (!path) return null;
      const index = pages.findIndex((page) => page.screenshotPath === path);
      return index >= 0 ? index : null;
    };
    if (!actions.length) {
      return pages.map((page, index) => {
        const step = steps.find((item) => item.index === index) ?? steps[0];
        return {
          id: `page-${index}`,
          caseKey: activeKey,
          step: step?.index ?? index,
          stepDescription: step?.description ?? `访问页面 ${pathLabel(page.url)}`,
          stepType: step?.type ?? "action",
          actionIndex: null,
          beforePageIndex: index,
          afterPageIndex: index,
          page,
        };
      });
    }
    return actions.map((action, index) => {
      const stepIndex = Number.isInteger(action.step) ? action.step ?? 0 : 0;
      const step = steps.find((item) => item.index === stepIndex);
      const beforePageIndex = findPage(action.beforeScreenshotPath);
      const afterPageIndex = findPage(action.afterScreenshotPath);
      return {
        id: `action-${index}`,
        caseKey: activeKey,
        step: stepIndex,
        stepDescription:
          action.stepDescription ??
          step?.description ??
          steps[0]?.description ??
          "",
        stepType: step?.type ?? "action",
        actionIndex: index,
        action,
        beforePageIndex,
        afterPageIndex,
        page:
          beforePageIndex !== null
            ? pages[beforePageIndex]
            : afterPageIndex !== null
              ? pages[afterPageIndex]
              : undefined,
      };
    });
  }, [entry, activeKey]);
  const [frameIndex, setFrameIndex] = useState(0);
  const [phase, setPhase] = useState<"before" | "after">("before");
  const [playing, setPlaying] = useState(false);
  const [showElements, setShowElements] = useState(true);
  const [selectedElementKey, setSelectedElementKey] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const cacheRef = useRef(new Map<string, string>());
  const current = frames[Math.min(frameIndex, Math.max(frames.length - 1, 0))] ?? null;

  useEffect(() => {
    setFrameIndex(0);
    setPhase("before");
    setPlaying(false);
  }, [activeKey]);

  useEffect(() => {
    setPhase("before");
  }, [frameIndex]);

  useEffect(() => {
    if (!current) return;
    if (current.action?.afterScreenshotPath && phase === "after") {
      // fine
    } else if (!current.beforePageIndex && current.afterPageIndex !== null) {
      setPhase("after");
    }
  }, [current]);

  useEffect(() => {
    if (!playing || frames.length < 2) return;
    const timer = window.setInterval(() => {
      setPhase("before");
      setFrameIndex((value) => (value + 1) % frames.length);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [playing, frames.length]);

  useEffect(() => {
    if (playing && frameIndex >= frames.length - 1) {
      // loop once; keep playing through the recorded exploration
    }
  }, [playing, frameIndex, frames.length]);

  const pageIndex =
    current && phase === "after" && current.afterPageIndex !== null
      ? current.afterPageIndex
      : current?.beforePageIndex ?? current?.afterPageIndex ?? null;
  const page =
    pageIndex !== null && entry?.pages ? entry.pages[pageIndex] : current?.page ?? null;

  useEffect(() => {
    setSelectedElementKey(null);
  }, [activeKey, pageIndex]);

  useEffect(() => {
    if (!activeKey || pageIndex === null) {
      setImageUrl(null);
      return;
    }
    const key = `${runId}:${activeKey}:${pageIndex}`;
    const cached = cacheRef.current.get(key);
    if (cached) {
      setImageUrl(cached);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await authFetch(
          `/api/v1/executions/${runId}/grounding/${encodeURIComponent(activeKey)}/${pageIndex}/asset`,
        );
        if (!response.ok || cancelled) return;
        const url = URL.createObjectURL(await response.blob());
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        cacheRef.current.set(key, url);
        setImageUrl(url);
      } catch {
        if (!cancelled) setImageUrl(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [runId, activeKey, pageIndex]);

  useEffect(() => {
    const cache = cacheRef.current;
    return () => {
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, [runId]);

  if (!entries.length || !entry || !current) {
    return (
      <div className="rg-trace-empty">
        这次运行还没有记录页面摸排与探索过程。
      </div>
    );
  }

  const runtimeMode = entry.mode === "runtime";

  const grouped = new Map<number, Frame[]>();
  for (const frame of frames) {
    const list = grouped.get(frame.step) ?? [];
    list.push(frame);
    grouped.set(frame.step, list);
  }
  const steps = entry.steps?.length
    ? entry.steps
    : [...grouped.keys()].sort((a, b) => a - b).map((index) => ({
        index,
        type: "action",
        description: grouped.get(index)?.[0]?.stepDescription ?? `步骤 ${index + 1}`,
      }));
  const action = current.action;
  const hasAfter =
    Boolean(action?.afterScreenshotPath) && current.afterPageIndex !== null;
  const hasBefore = Boolean(action?.beforeScreenshotPath) && current.beforePageIndex !== null;
  const pageViewport = page?.viewport ?? RECON_VIEWPORT;
  const pageElements = (page?.elements ?? []).filter(
    (element) =>
      element &&
      element.box &&
      Number(element.box.width) > 0 &&
      Number(element.box.height) > 0,
  );
  const box = phase === "before" ? boxStyle(action?.box, pageViewport) : null;
  const actionStatus = action
    ? action.skipped
      ? "skipped"
      : action.ok
        ? "ok"
        : "failed"
    : "ok";
  const uniquePages = new Set((entry.pages ?? []).map((item) => item.url));
  const uniqueElements = new Set<string>();
  for (const item of entry.pages ?? []) {
    for (const element of item.elements ?? []) {
      uniqueElements.add(
        [
          element.role || element.tag || "",
          element.name || "",
          element.label || "",
          element.placeholder || "",
          element.testId || element.dataTest || "",
          element.href || "",
        ].join("|"),
      );
    }
  }
  const exploredPageCount = uniquePages.size || (entry.pages?.length ?? 0);
  const interactiveCount = uniqueElements.size || pageElements.length;
  const redirectNote =
    entry.effectiveBaseUrl &&
    entry.entryUrl &&
    entry.effectiveBaseUrl !== entry.entryUrl
      ? `入口 ${entry.entryUrl} 重定向为应用根 ${entry.effectiveBaseUrl}`
      : null;

  return (
    <div className="rg-trace" data-testid="run-grounding-trace">
      <div className="rg-trace-head">
        <div>
          <span className="rg-trace-kicker">
            {runtimeMode ? "RUNTIME EXPLORATION · 运行摸排与元素框选" : "PRE-SCRIPT EXPLORATION · 写前页面摸排"}
          </span>
          <strong>
            {runtimeMode
              ? "运行时 Agent 在真实浏览器中逐步观察页面并操作元素，完整记录页面元素清单与操作框选"
              : "Agent 按自然语言用例在真实浏览器中逐步探索待测页面，找到每一步要操作的元素"}
          </strong>
          <div className="rg-trace-stats">
            <span className="rg-trace-stat">
              <b>{exploredPageCount}</b> 个页面已探索
            </span>
            <span className="rg-trace-stat els">
              <b>{interactiveCount}</b> 个可交互元素
            </span>
            <span className="rg-trace-stat">
              <b>{frames.length}</b> 个摸排动作
            </span>
            <span className="rg-trace-stat">
              当前页 <b>{pageElements.length}</b> 个元素
            </span>
            {entry.status === "running" || running ? (
              <span className="rg-trace-stat live">
                <i className="rg-trace-live" /> 正在摸排
              </span>
            ) : null}
            {redirectNote ? (
              <span className="rg-trace-stat redirect" title={redirectNote}>
                {redirectNote}
              </span>
            ) : null}
          </div>
        </div>
        <div className="rg-trace-casebar">
          {entries.map(([key, item]) => (
            <button
              key={key}
              type="button"
              className={`rg-trace-case ${key === activeKey ? "active" : ""}`}
              onClick={() => setCaseKey(key)}
              title={item.title ?? key}
            >
              {key}
              {item.status === "running" ? <i className="rg-trace-live" /> : null}
            </button>
          ))}
        </div>
      </div>

      <div className="rg-trace-body">
        <aside className="rg-trace-steps">
          <div className="rg-trace-steps-head">
            <strong>{entry.title ?? activeKey}</strong>
            <span className="muted">
              {steps.length} 个自然语言步骤 · {frames.length} 个摸排动作
              {entry.status === "running" || running ? " · 进行中" : ""}
            </span>
            {entry.error ? <span className="rg-trace-blocked">{entry.error}</span> : null}
          </div>
          {steps.map((step) => {
            const list = grouped.get(step.index) ?? [];
            const active = current.step === step.index;
            return (
              <section
                key={step.index}
                className={`rg-trace-step ${active ? "active" : ""}`}
              >
                <div className="rg-trace-step-title">
                  <span className="rg-trace-step-index">#{step.index + 1}</span>
                  <span className="rg-trace-step-icon">
                    {step.type === "assertion" ? <Flag size={11} /> : <MousePointer2 size={11} />}
                  </span>
                  <span>{step.description}</span>
                </div>
                <div className="rg-trace-step-actions">
                  {list.length ? (
                    list.map((frame) => {
                      const a = frame.action;
                      const selected =
                        current.actionIndex === frame.actionIndex;
                      const status = a?.skipped ? "skipped" : a?.ok ? "ok" : "failed";
                      return (
                        <button
                          key={frame.id}
                          type="button"
                          className={`rg-trace-action ${selected ? "active" : ""} ${status}`}
                          onClick={() => {
                            setPlaying(false);
                            setPhase("before");
                            const index = frames.findIndex((item) => item.id === frame.id);
                            if (index >= 0) setFrameIndex(index);
                          }}
                        >
                          <span className="rg-trace-op">{opLabel(a?.op)}</span>
                          <span className="rg-trace-action-text">
                            {a?.note || a?.description || a?.locator || "页面快照"}
                          </span>
                          {status === "skipped" ? <em>安全跳过</em> : null}
                          {status === "failed" ? <em>未能执行</em> : null}
                        </button>
                      );
                    })
                  ) : (
                    <span className="rg-trace-noaction">该步骤无需交互动作，展示当前页面证据</span>
                  )}
                </div>
              </section>
            );
          })}
        </aside>

        <section className="rg-trace-stage">
          <div className="rg-trace-stage-head">
            <div className="rg-trace-step-copy">
              <span className="rg-trace-step-label">
                步骤 #{current.step + 1}
                {current.stepType === "assertion" ? " · 断言" : " · 操作"}
              </span>
              <strong>{current.stepDescription || "页面摸排"}</strong>
              {action ? (
                <span className={`rg-trace-action-copy ${actionStatus}`}>
                  {opLabel(action.op)} · {action.description}
                  {action.note ? ` · 依据：${action.note}` : ""}
                  {action.error ? ` · ${action.error}` : ""}
                </span>
              ) : (
                <span className="rg-trace-action-copy">页面快照</span>
              )}
            </div>
            <div className="rg-trace-controls">
              {hasBefore && hasAfter ? (
                <div className="rg-trace-phase">
                  <button
                    type="button"
                    className={phase === "before" ? "active" : ""}
                    onClick={() => setPhase("before")}
                  >
                    操作前
                  </button>
                  <button
                    type="button"
                    className={phase === "after" ? "active" : ""}
                    onClick={() => setPhase("after")}
                  >
                    操作后
                  </button>
                </div>
              ) : null}
              <button
                type="button"
                className={`rg-trace-el-toggle ${showElements ? "active" : ""}`}
                aria-pressed={showElements}
                onClick={() => setShowElements((value) => !value)}
                title="在截图上框选本页所有已摸排的可交互元素"
              >
                元素框选 {showElements ? "开" : "关"}
              </button>
              <button
                type="button"
                className="rg-trace-play"
                onClick={() => {
                  setFrameIndex(0);
                  setPlaying((value) => !value);
                }}
              >
                {playing ? <Pause size={13} /> : <Play size={13} />}
                {playing ? "暂停" : "运镜播放"}
              </button>
              <button
                type="button"
                className="rg-trace-nav"
                disabled={frameIndex <= 0}
                onClick={() => {
                  setPlaying(false);
                  setFrameIndex((value) => Math.max(0, value - 1));
                }}
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                className="rg-trace-nav"
                disabled={frameIndex >= frames.length - 1}
                onClick={() => {
                  setPlaying(false);
                  setFrameIndex((value) => Math.min(frames.length - 1, value + 1));
                }}
              >
                <ChevronRight size={14} />
              </button>
              <span className="rg-trace-count">
                {frameIndex + 1} / {frames.length}
              </span>
            </div>
          </div>

          <div className="rg-trace-viewer">
            {imageUrl ? (
              <div className="rg-trace-media">
                <img
                  src={imageUrl}
                  alt={page?.title ?? "页面摸排截图"}
                  draggable={false}
                />
                {showElements
                  ? pageElements.map((element, index) => {
                      const style = boxStyle(element.box, pageViewport);
                      if (!style) return null;
                      const key = elementKey(element, index);
                      const selected = selectedElementKey === key;
                      return (
                        <span
                          key={key}
                          className={`rg-trace-el-box ${selected ? "selected" : ""}`}
                          style={style}
                          title={`${elementRole(element)} · ${elementLabel(element)}`}
                          onClick={() => setSelectedElementKey(key)}
                        >
                          <i>{index + 1}</i>
                        </span>
                      );
                    })
                  : null}
                {box ? (
                  <>
                    <span className="rg-trace-box" style={box}>
                      <i />
                    </span>
                    {action ? (
                      <span
                        className="rg-trace-box-label"
                        style={{ left: box.left, top: box.top }}
                      >
                        {opLabel(action.op)}
                        {action.locator ? ` · ${action.locator.slice(0, 80)}` : ""}
                      </span>
                    ) : null}
                  </>
                ) : null}
                {playing ? <span className="rg-trace-scanline" /> : null}
              </div>
            ) : (
              <div className="rg-trace-placeholder">
                {entry.status === "running" || running
                  ? "正在打开页面并摸排元素…"
                  : "该步骤没有页面截图证据"}
              </div>
            )}
            <div className="rg-trace-page-meta">
              <span>{phase === "after" ? "操作后页面" : "操作前页面"}</span>
              <strong>{page?.title || pathLabel(page?.url) || "—"}</strong>
              <code>{page?.url ?? "—"}</code>
              {action?.locator ? (
                <span className="rg-trace-locator">定位器：{action.locator}</span>
              ) : null}
              {action?.box ? (
                <span className="rg-trace-coords">
                  框选区域 x={Math.round(action.box.x)} y={Math.round(action.box.y)} ·
                  {Math.round(action.box.width)}×{Math.round(action.box.height)}
                </span>
              ) : null}
              <span className="rg-trace-page-elements">
                本页可交互元素：{pageElements.length}
                {typeof page?.elementCount === "number" && page.elementCount > pageElements.length
                  ? `（记录 ${page.elementCount}）`
                  : ""}
              </span>
            </div>

            <section className="rg-trace-element-panel">
              <div className="rg-trace-element-head">
                <strong>本页可交互元素摸排结果</strong>
                <span className="muted">
                  {pageElements.length
                    ? `共 ${pageElements.length} 个可见可交互元素 · 点击列表项可在截图上定位`
                    : "当前页面未记录到可交互元素"}
                </span>
              </div>
              {pageElements.length ? (
                <div className="rg-trace-element-list">
                  {pageElements.slice(0, 80).map((element, index) => {
                    const key = elementKey(element, index);
                    const selected = selectedElementKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`rg-trace-element-item ${selected ? "active" : ""}`}
                        onClick={() => {
                          setShowElements(true);
                          setSelectedElementKey(key);
                        }}
                        title={elementRole(element)}
                      >
                        <span className="rg-trace-element-index">{index + 1}</span>
                        <span className="rg-trace-element-role">
                          {elementRole(element)}
                        </span>
                        <span className="rg-trace-element-name">
                          {elementLabel(element)}
                        </span>
                        {element.type ? (
                          <em>{element.type}</em>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </section>
          </div>
        </section>
      </div>
    </div>
  );
}
