import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Activity,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Loader2,
  Maximize2,
  Minus,
  Play,
  Plus,
  XCircle,
} from "lucide-react";
import type { ExecutionDetail } from "../pages/RunsPage";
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

interface ChainGroup {
  id: string;
  groupKey?: string;
  cases: RunCase[];
  startedAt: string;
}

interface ChainView {
  chain: ChainGroup;
  index: number;
  color: string;
  tint: string;
  hasGen: boolean;
  hasRunner: boolean;
  showRunner: boolean;
  scriptFinished: number;
  scriptReady: number;
  scriptErrors: number;
  codegenSettled: boolean;
  codegenRunning: boolean;
  codegenQueued: boolean;
  codegenStatus: "none" | "queued" | "running" | "error" | "done";
  codegenActivity: string;
  codegenModel?: string | null;
  codegenChars: number;
  codegenMs: number;
  execFinished: number;
  runnerRunning: boolean;
  runnerFailed: boolean;
  runnerQueued: boolean;
  runnerStatus: "idle" | "queued" | "running" | "error" | "done";
  runnerLog: string;
  runnerActivity: string;
  linkLabel: string;
}

const CHAIN_PALETTE = [
  { color: "#0062aa", tint: "rgba(0, 98, 170, 0.08)" },
  { color: "#7c3aed", tint: "rgba(124, 58, 237, 0.075)" },
  { color: "#0f766e", tint: "rgba(15, 118, 110, 0.075)" },
  { color: "#b45309", tint: "rgba(180, 83, 9, 0.075)" },
  { color: "#be123c", tint: "rgba(190, 18, 60, 0.07)" },
  { color: "#4d7c0f", tint: "rgba(77, 124, 15, 0.075)" },
];

const NODE_W = 500;
const NODE_X = 420;
const NODE_X_RUN = NODE_X + NODE_W + 110;
const ROOT_X = 36;
const ROOT_W = 360;
const ROW_TOP = 24;
const ROW_PITCH = 275;
const MIN_SCALE = 0.18;

const CASE_STATUS_LABEL: Record<string, string> = {
  pending: "排队",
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

function CaseIcon({ status, size = 10 }: { status: string; size?: number }) {
  const tone = nodeStatus(status);
  if (tone === "error") return <XCircle size={size} />;
  if (tone === "running") return <Loader2 size={size} className="spin" />;
  if (tone === "done") return <CheckCircle2 size={size} />;
  return <CircleDashed size={size} />;
}

function genToneIcon(
  tone: "none" | "queued" | "running" | "done" | "reused" | "error",
  size = 11,
) {
  if (tone === "running") return <Loader2 size={size} className="spin" />;
  if (tone === "error") return <XCircle size={size} />;
  if (tone === "done" || tone === "reused") return <CheckCircle2 size={size} />;
  return <CircleDashed size={size} />;
}

function stepsOf(item: RunCase) {
  return item.steps ?? [];
}

type CodegenState = {
  tone: "queued" | "running" | "done" | "reused" | "error" | "none";
  label: string;
  durationMs?: number;
};

function codegenStateOf(item: RunCase, codegen?: CodegenRecord): CodegenState {
  if (
    codegen?.status === "error" ||
    (!codegen && /脚本生成失败/.test(item.failureError ?? "")) ||
    (!codegen && item.failureClass === "agent_error")
  ) {
    return { tone: "error", label: "生成失败" };
  }
  if (codegen?.status === "running") return { tone: "running", label: "生成中" };
  if (codegen?.status === "queued") return { tone: "queued", label: "排队" };
  if (codegen?.status === "reused") return { tone: "reused", label: "复用" };
  if (codegen?.status === "done") {
    return { tone: "done", label: "已生成", durationMs: codegen.durationMs };
  }
  return { tone: "none", label: "无记录" };
}

function codegenStatusLabel(record?: CodegenRecord): string {
  if (!record) return "未触发生成";
  if (record.status === "running") return "生成中";
  if (record.status === "queued") return "排队中";
  if (record.status === "done") return "已生成";
  if (record.status === "reused") return "复用已有脚本";
  if (record.status === "error") return "生成失败";
  return "待生成";
}

function genStatusLabel(status: ChainView["codegenStatus"]): string {
  if (status === "running") return "生成中";
  if (status === "queued") return "排队";
  if (status === "error") return "有失败";
  if (status === "done") return "已就绪";
  return "无记录";
}

function runnerStatusLabel(status: ChainView["runnerStatus"]): string {
  if (status === "running") return "执行中";
  if (status === "queued") return "排队";
  if (status === "error") return "有失败";
  if (status === "done") return "完成";
  return "等待";
}

function curvePath(x1: number, y1: number, x2: number, y2: number, bend = 0.35) {
  const dx = Math.max(34, Math.abs(x2 - x1) * bend);
  return `M${x1} ${y1} C${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function runnerLogOf(cases: RunCase[], finished: number): string {
  const runningCase = cases.find((item) => item.status === "running");
  if (runningCase) {
    const steps = stepsOf(runningCase);
    const active =
      steps.find((step) => step.status === "running") ??
      steps[steps.length - 1];
    const shots = steps.filter((step) => step.screenshotPath).length;
    if (active) {
      return `step ${active.stepIndex + 1}/${steps.length} · ${
        active.actualAction ?? active.plannedType ?? "执行中"
      } · 截图 ${shots} 张`;
    }
    return `执行中 · 截图 ${shots} 张`;
  }
  const failedCase = cases.find(
    (item) => item.status === "failed" || item.status === "error",
  );
  if (failedCase) {
    const steps = stepsOf(failedCase);
    const failed =
      steps.find((step) => step.status === "failed") ?? steps[steps.length - 1];
    const shots = steps.filter((step) => step.screenshotPath).length;
    if (failed) {
      return `最后一步：${
        failed.actualAction ?? failed.plannedType ?? "失败"
      } · 截图 ${shots} 张`;
    }
    return (failedCase.failureError ?? "执行失败").slice(0, 90);
  }
  if (finished === cases.length && cases.length) {
    return "所有步骤已结束 · 截图与结果已保存";
  }
  return "等待前序链 · 尚未开始";
}

function chainActivity(cases: RunCase[], finished: number): string {
  const executing = cases.find((item) => item.status === "running");
  if (executing) return `正在跑测试：${executing.title || executing.caseKey}`;
  const failedRun = cases.find(
    (item) => item.status === "failed" || item.status === "error",
  );
  if (failedRun) return `测试失败：${failedRun.title || failedRun.caseKey}`;
  if (finished === cases.length && cases.length) return "链已完成";
  return "等待调度";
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
  const [sideTouched, setSideTouched] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [zoomPct, setZoomPct] = useState(85);
  const [nodeSizes, setNodeSizes] = useState<
    Record<string, { w: number; h: number }>
  >({});
  const [freshRunners, setFreshRunners] = useState<Set<string>>(
    () => new Set(),
  );

  const wrapRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const nodeEls = useRef<Map<string, HTMLDivElement>>(new Map());
  const sizesRef = useRef(nodeSizes);
  const viewRef = useRef({ x: 16, y: 10, scale: 0.85 });
  const cameraOnRef = useRef(cameraOn);
  const flyTimer = useRef<number | null>(null);
  const introTimer = useRef<number | null>(null);
  const runnerKeyRef = useRef("");
  const cameraInitializedRef = useRef(false);
  const lastFocusAt = useRef(0);

  useEffect(() => {
    setSelectedId(null);
  }, [execution.id]);

  useEffect(() => {
    const target = wrapRef.current;
    if (!target) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (sideTouched || !entry) return;
      setSideCollapsed(entry.contentRect.width < 900);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [sideTouched]);

  useEffect(() => {
    cameraOnRef.current = cameraOn;
    if (!cameraOn) cancelFlight();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraOn]);

  const toggleSide = (collapsed: boolean) => {
    setSideTouched(true);
    setSideCollapsed(collapsed);
  };

  const selectCase = (id: string) => {
    setSelectedId(id);
    if (sideCollapsed) toggleSide(false);
  };

  const running =
    execution.status === "dispatching" || execution.status === "running";
  const passed = cases.filter((item) => item.status === "passed").length;
  const failed = cases.filter(
    (item) => item.status === "failed" || item.status === "error",
  ).length;
  const active = cases.filter((item) => item.status === "running").length;
  const pending = cases.filter((item) => item.status === "pending").length;
  const finishedTotal = cases.filter((item) =>
    ["passed", "failed", "skipped", "error"].includes(item.status),
  ).length;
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
    const stats = execution.stats as
      | { codegen?: Record<string, CodegenRecord> }
      | null
      | undefined;
    return stats?.codegen ?? {};
  }, [execution.stats]);

  const hasChainData = cases.some(
    (item) => Boolean(codegenByCase[item.caseKey]?.chainId),
  );

  const chains = useMemo<ChainGroup[]>(() => {
    if (!hasChainData) {
      return [
        {
          id: `ungrouped:${execution.id}`,
          groupKey: undefined,
          cases,
          startedAt: "",
        },
      ];
    }
    const map = new Map<string, ChainGroup>();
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
      if (
        codegen.startedAt &&
        (!entry.startedAt || codegen.startedAt < entry.startedAt)
      ) {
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
      .sort(
        (a, b) =>
          a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id),
      );
    return grouped;
  }, [cases, codegenByCase, execution.id, hasChainData]);

  const chainViews = chains.map((chain, index): ChainView => {
    const palette = CHAIN_PALETTE[index % CHAIN_PALETTE.length]!;
    const records = chain.cases.map((item) => codegenByCase[item.caseKey]);
    const scriptFinished = chain.cases.filter((item) => {
      const tone = codegenStateOf(item, codegenByCase[item.caseKey]).tone;
      return tone === "done" || tone === "reused" || tone === "error";
    }).length;
    const scriptReady = chain.cases.filter((item) => {
      const tone = codegenStateOf(item, codegenByCase[item.caseKey]).tone;
      return tone === "done" || tone === "reused";
    }).length;
    const scriptErrors = chain.cases.filter(
      (item) =>
        codegenStateOf(item, codegenByCase[item.caseKey]).tone === "error",
    ).length;
    const codegenRunning = chain.cases.some(
      (item) => codegenByCase[item.caseKey]?.status === "running",
    );
    const codegenQueued = chain.cases.some(
      (item) => codegenByCase[item.caseKey]?.status === "queued",
    );
    const codegenSettled = !codegenRunning && !codegenQueued;
    const codegenStatus: ChainView["codegenStatus"] = !hasChainData
      ? "none"
      : codegenRunning
        ? "running"
        : codegenQueued
          ? "queued"
          : scriptErrors
            ? "error"
            : "done";

    const execFinished = chain.cases.filter((item) =>
      ["passed", "failed", "skipped", "error"].includes(item.status),
    ).length;
    const runnerRunning = chain.cases.some(
      (item) => item.status === "running",
    );
    const runnerQueued = chain.cases.some((item) => item.status === "pending");
    const runnerFailed = chain.cases.some(
      (item) => item.status === "failed" || item.status === "error",
    );
    const runnerStatus: ChainView["runnerStatus"] = runnerRunning
      ? "running"
      : runnerFailed
        ? "error"
        : execFinished === chain.cases.length
          ? "done"
          : runnerQueued
            ? "queued"
            : "idle";

    const showRunner = hasChainData
      ? codegenSettled && (scriptReady > 0 || scriptErrors === 0)
      : true;

    const runningGen = chain.cases.find(
      (item) => codegenByCase[item.caseKey]?.status === "running",
    );
    const queuedGen = chain.cases.find(
      (item) => codegenByCase[item.caseKey]?.status === "queued",
    );
    const codegenActivity = runningGen
      ? `正在写脚本：${runningGen.title || runningGen.caseKey}`
      : queuedGen
        ? `等待生成：${queuedGen.title || queuedGen.caseKey}`
        : scriptErrors
          ? `${scriptErrors} 条脚本生成失败`
          : "";

    const codegenMs = records.reduce((sum, record) => {
      if (!record) return sum;
      if (record.durationMs != null) return sum + record.durationMs;
      if (record.startedAt && record.status !== "queued") {
        return sum + Math.max(0, now - new Date(record.startedAt).getTime());
      }
      return sum;
    }, 0);
    const codegenChars = records.reduce(
      (sum, record) => sum + (record?.chars ?? 0),
      0,
    );
    const codegenModel =
      records.find((record) => Boolean(record?.model))?.model ?? null;
    const runnerMs = chain.cases.reduce(
      (sum, item) =>
        sum +
        stepsOf(item).reduce(
          (stepSum, step) => stepSum + (step.durationMs ?? 0),
          0,
        ),
      0,
    );
    void runnerMs;

    const linkLabel = !hasChainData
      ? ""
      : !codegenSettled
        ? `等待就绪 ${scriptFinished}/${chain.cases.length}`
        : scriptErrors
          ? `就绪 ${scriptReady}/${chain.cases.length} · 失败 ${scriptErrors}`
          : runnerRunning
            ? "就绪 → 执行中"
            : runnerStatus === "done"
              ? "就绪 → 完成"
              : runnerFailed
                ? "就绪 → 有失败"
                : "就绪 → 开始执行";

    return {
      chain,
      index,
      color: palette.color,
      tint: palette.tint,
      hasGen: hasChainData,
      hasRunner: true,
      showRunner,
      scriptFinished,
      scriptReady,
      scriptErrors,
      codegenSettled,
      codegenRunning,
      codegenQueued,
      codegenStatus,
      codegenActivity,
      codegenModel,
      codegenChars,
      codegenMs,
      execFinished,
      runnerRunning,
      runnerFailed,
      runnerQueued,
      runnerStatus,
      runnerLog: runnerLogOf(chain.cases, execFinished),
      runnerActivity: chainActivity(chain.cases, execFinished),
      linkLabel,
    };
  });

  const positions = useMemo(() => {
    const map: Record<string, { x: number; y: number }> = {};
    const n = Math.max(chainViews.length, 1);
    const rootY =
      hasChainData && n > 1
        ? Math.max(24, ROW_TOP + ((n - 1) * ROW_PITCH) / 2 - 14)
        : 24;
    map.root = { x: ROOT_X, y: rootY };
    if (hasChainData) {
      chainViews.forEach((view) => {
        map[`gen-${view.chain.id}`] = {
          x: NODE_X,
          y: ROW_TOP + view.index * ROW_PITCH,
        };
        if (view.showRunner) {
          map[`run-${view.chain.id}`] = {
            x: NODE_X_RUN,
            y: ROW_TOP + view.index * ROW_PITCH,
          };
        }
      });
    } else {
      map.legacy = { x: NODE_X, y: ROW_TOP };
    }
    return map;
  }, [chainViews, hasChainData]);

  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  sizesRef.current = nodeSizes;

  const runnerKey = chainViews
    .filter((view) => view.hasGen && view.showRunner)
    .map((view) => view.chain.id)
    .join("|");

  useEffect(() => {
    cameraInitializedRef.current = false;
    runnerKeyRef.current = "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [execution.id]);

  useEffect(() => {
    const prev = new Set(
      runnerKeyRef.current ? runnerKeyRef.current.split("|") : [],
    );
    const fresh = runnerKey
      .split("|")
      .filter(Boolean)
      .filter((id) => !prev.has(id));
    runnerKeyRef.current = runnerKey;
    if (!cameraInitializedRef.current) {
      cameraInitializedRef.current = true;
      return;
    }
    if (!fresh.length) return;
    setFreshRunners(new Set(fresh));
    const timer = window.setTimeout(() => setFreshRunners(new Set()), 750);
    if (cameraOnRef.current) {
      const first = chainViews.find(
        (view) => view.chain.id === fresh[0] && view.showRunner,
      );
      if (first) focusChain(first);
    }
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runnerKey]);

  useLayoutEffect(() => {
    const next: Record<string, { w: number; h: number }> = {};
    let changed = false;
    nodeEls.current.forEach((el, id) => {
      const size = { w: el.offsetWidth, h: el.offsetHeight };
      next[id] = size;
      const before = sizesRef.current[id];
      if (!before || before.w !== size.w || before.h !== size.h) {
        changed = true;
      }
    });
    if (Object.keys(next).length !== Object.keys(sizesRef.current).length) {
      changed = true;
    }
    if (changed) setNodeSizes(next);
  });

  const getRect = (id: string) => {
    const position = positionsRef.current[id];
    const size = sizesRef.current[id];
    if (!position || !size) return null;
    return { x: position.x, y: position.y, w: size.w, h: size.h };
  };

  function applyView() {
    const view = viewRef.current;
    const world = worldRef.current;
    const viewport = viewportRef.current;
    if (world) {
      world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    }
    if (viewport) {
      viewport.style.backgroundSize = `${18 * view.scale}px ${18 * view.scale}px`;
      viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
    }
    setZoomPct(Math.round(view.scale * 100));
  }

  function cancelFlight() {
    if (flyTimer.current != null) window.clearTimeout(flyTimer.current);
    worldRef.current?.classList.remove("flying");
    viewportRef.current?.classList.remove("flying");
  }

  function animateCamera(target: { x: number; y: number; scale: number }, duration = 750) {
    const world = worldRef.current;
    const viewport = viewportRef.current;
    if (!world || !viewport) return;
    cancelFlight();
    world.classList.remove("zooming");
    viewRef.current = { ...target };
    world.classList.add("flying");
    viewport.classList.add("flying");
    world.style.setProperty("--fly-duration", `${duration}ms`);
    viewport.style.setProperty("--fly-duration", `${duration}ms`);
    void world.offsetWidth;
    applyView();
    flyTimer.current = window.setTimeout(() => {
      world.classList.remove("flying");
      viewport.classList.remove("flying");
    }, duration + 40);
  }

  function allRects() {
    return Object.keys(positionsRef.current)
      .map((id) => getRect(id))
      .filter((rect): rect is NonNullable<typeof rect> => Boolean(rect));
  }

  function targetForRects(
    rects: Array<{ x: number; y: number; w: number; h: number } | null>,
    pad = 60,
    minScale = 0.35,
    maxScale = 1.05,
    rightInset = 0,
  ) {
    const valid = rects.filter(
      (rect): rect is { x: number; y: number; w: number; h: number } =>
        Boolean(rect),
    );
    if (!valid.length) return null;
    const viewport = viewportRef.current;
    if (!viewport) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    valid.forEach((rect) => {
      minX = Math.min(minX, rect.x);
      minY = Math.min(minY, rect.y);
      maxX = Math.max(maxX, rect.x + rect.w);
      maxY = Math.max(maxY, rect.y + rect.h);
    });
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    const availW = Math.max(220, vw - rightInset);
    const scale = Math.min(
      maxScale,
      Math.max(
        minScale,
        Math.min(
          (availW - pad * 2) / Math.max(1, maxX - minX),
          (vh - pad * 2) / Math.max(1, maxY - minY),
        ),
      ),
    );
    return {
      x: (availW - (maxX - minX) * scale) / 2 - minX * scale,
      y: (vh - (maxY - minY) * scale) / 2 - minY * scale,
      scale,
    };
  }

  function focusChain(view: ChainView) {
    if (!cameraOnRef.current) return;
    const nowMs = Date.now();
    if (nowMs - lastFocusAt.current < 1100) return;
    const narrow = (viewportRef.current?.clientWidth ?? 0) < 700;
    const genId = `gen-${view.chain.id}`;
    const runId = `run-${view.chain.id}`;
    const target = narrow
      ? targetForRects(
          [getRect(runId) ?? getRect(genId)],
          18,
          0.5,
          0.72,
        )
      : targetForRects(
          [getRect(genId), getRect(runId)],
          74,
          0.45,
          1.0,
        );
    if (!target) return;
    lastFocusAt.current = nowMs;
    animateCamera(target, 760);
    const el = nodeEls.current.get(narrow ? runId : genId);
    if (el) {
      el.classList.remove("camera-focus");
      void el.offsetWidth;
      el.classList.add("camera-focus");
      window.setTimeout(() => el.classList.remove("camera-focus"), 1250);
    }
  }

  function setScale(next: number, cx: number, cy: number, smooth: boolean) {
    cancelFlight();
    const view = viewRef.current;
    const clamped = Math.min(1.8, Math.max(MIN_SCALE, next));
    const wx = (cx - view.x) / view.scale;
    const wy = (cy - view.y) / view.scale;
    view.scale = clamped;
    view.x = cx - wx * clamped;
    view.y = cy - wy * clamped;
    const world = worldRef.current;
    if (smooth && world) {
      world.classList.add("zooming");
      window.setTimeout(() => world.classList.remove("zooming"), 220);
    }
    applyView();
  }

  const zoomBy = (factor: number) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    setScale(
      viewRef.current.scale * factor,
      viewport.clientWidth / 2,
      viewport.clientHeight / 2,
      true,
    );
  };

  const fit = () => {
    const vw = viewportRef.current?.clientWidth ?? 0;
    const inset =
      !sideCollapsed && vw >= 700
        ? Math.min(380, vw * 0.45)
        : 0;
    const target = targetForRects(allRects(), 46, MIN_SCALE, 1.05, inset);
    if (target) animateCamera(target, 420);
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let pan: { sx: number; sy: number; ox: number; oy: number } | null = null;

    const paint = () => {
      const view = viewRef.current;
      const world = worldRef.current;
      if (world) {
        world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
      }
      viewport.style.backgroundSize = `${18 * view.scale}px ${18 * view.scale}px`;
      viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const targetEl = event.target as HTMLElement;
      if (
        targetEl.closest(
          ".run-zoom-controls, .chain-chip, button, select, input, a",
        )
      ) {
        return;
      }
      pan = {
        sx: event.clientX,
        sy: event.clientY,
        ox: viewRef.current.x,
        oy: viewRef.current.y,
      };
      cancelFlight();
      worldRef.current?.classList.remove("zooming");
      viewport.classList.add("grabbing");
      viewport.setPointerCapture(event.pointerId);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!pan) return;
      viewRef.current.x = pan.ox + (event.clientX - pan.sx);
      viewRef.current.y = pan.oy + (event.clientY - pan.sy);
      paint();
    };

    const onPointerUp = () => {
      pan = null;
      viewport.classList.remove("grabbing");
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      cancelFlight();
      if (event.ctrlKey || event.metaKey) {
        const rect = viewport.getBoundingClientRect();
        const view = viewRef.current;
        const clamped = Math.min(
          1.8,
          Math.max(MIN_SCALE, view.scale * Math.exp(-event.deltaY * 0.0016)),
        );
        const wx = (event.clientX - rect.left - view.x) / view.scale;
        const wy = (event.clientY - rect.top - view.y) / view.scale;
        view.scale = clamped;
        view.x = event.clientX - rect.left - wx * clamped;
        view.y = event.clientY - rect.top - wy * clamped;
        paint();
        setZoomPct(Math.round(clamped * 100));
      } else {
        viewRef.current.x -= event.deltaX;
        viewRef.current.y -= event.deltaY;
        paint();
      }
    };

    viewport.addEventListener("pointerdown", onPointerDown);
    viewport.addEventListener("pointermove", onPointerMove);
    viewport.addEventListener("pointerup", onPointerUp);
    viewport.addEventListener("pointercancel", onPointerUp);
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("pointermove", onPointerMove);
      viewport.removeEventListener("pointerup", onPointerUp);
      viewport.removeEventListener("pointercancel", onPointerUp);
      viewport.removeEventListener("wheel", onWheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!cameraOnRef.current) return;
      const narrow = (viewportRef.current?.clientWidth ?? 0) < 700;
      if (narrow) {
        const first = chainViews[0];
        const id = first?.hasGen ? `gen-${first.chain.id}` : "legacy";
        const target = targetForRects([getRect(id)], 16, 0.5, 0.72);
        if (target) animateCamera(target, 850);
        return;
      }
      const overview = targetForRects(allRects(), 50, 0.3, 0.95);
      if (overview) {
        viewRef.current = overview;
        applyView();
      }
      introTimer.current = window.setTimeout(() => {
        if (!cameraOnRef.current) return;
        const first = chainViews[0];
        const ids = first?.hasGen
          ? ["root", `gen-${first.chain.id}`, `run-${first.chain.id}`]
          : ["root", "legacy"];
        const target = targetForRects(
          ids.map((id) => getRect(id)),
          72,
          0.45,
          0.95,
        );
        if (target) animateCamera(target, 900);
      }, 550);
    }, 120);
    return () => {
      window.clearTimeout(timer);
      if (introTimer.current != null) window.clearTimeout(introTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.execution.id]);

  const selectedCodegen = selected ? codegenByCase[selected.caseKey] : undefined;
  const selectedCodegenError =
    selectedCodegen?.error ??
    (selected && codegenStateOf(selected, selectedCodegen).tone === "error"
      ? (selected.failureError ?? null)
      : null);
  const selectedCodegenStatus = selectedCodegen
    ? codegenStatusLabel(selectedCodegen)
    : selected && codegenStateOf(selected, selectedCodegen).tone === "error"
      ? "生成失败"
      : "未触发生成";
  const selectedCodegenStatusClass =
    selectedCodegen?.status ??
    (selected && codegenStateOf(selected, selectedCodegen).tone === "error"
      ? "error"
      : "none");

  const setNodeRef = (id: string) => (el: HTMLDivElement | null) => {
    if (el) nodeEls.current.set(id, el);
    else nodeEls.current.delete(id);
  };

  const renderCodegenChips = (view: ChainView) =>
    view.chain.cases.map((item, index) => {
      const state = codegenStateOf(item, codegenByCase[item.caseKey]);
      return (
        <button
          key={`codegen:${item.id}`}
          type="button"
          className={`chain-chip codegen tone-${state.tone} ${
            selected?.id === item.id ? "selected" : ""
          }`}
          title={`${item.title || item.caseKey} · ${state.label}${
            state.durationMs ? ` · ${formatDuration(state.durationMs)}` : ""
          }`}
          onClick={() => selectCase(item.id)}
        >
          <span className="chain-chip-icon">{genToneIcon(state.tone)}</span>
          <span className="chain-chip-index">#{index + 1}</span>
          <span className="chain-chip-text">{state.label}</span>
        </button>
      );
    });

  const renderRunnerChips = (view: ChainView, arrows: boolean) =>
    view.chain.cases.map((item, index) => (
      <span className="chain-serial-item" key={`run:${item.id}`}>
        <button
          type="button"
          className={`chain-chip runner tone-${nodeStatus(item.status)} ${
            item.status === "running" ? "is-running" : ""
          } ${selected?.id === item.id ? "selected" : ""}`}
          title={`${item.title || item.caseKey} · ${
            CASE_STATUS_LABEL[item.status] ?? item.status
          }`}
          onClick={() => selectCase(item.id)}
        >
          <span className="chain-chip-icon">
            {genToneIcon(nodeStatus(item.status) as CodegenState["tone"])}
          </span>
          <span className="chain-chip-index">#{index + 1}</span>
          <span className="chain-chip-text">
            {CASE_STATUS_LABEL[item.status] ?? item.status}
          </span>
        </button>
        {arrows && index < view.chain.cases.length - 1 && (
          <span className="chain-serial-arrow" aria-hidden="true">
            →
          </span>
        )}
      </span>
    ));

  const rootRect = getRect("root");
  const edgeNodes: React.ReactNode[] = [];
  const pulseNodes: React.ReactNode[] = [];
  const edgeLabels: React.ReactNode[] = [];

  const addEdge = (
    key: string,
    d: string,
    color: string,
    marker: string,
    draw: boolean,
  ) => {
    edgeNodes.push(
      <path
        key={key}
        className={`run-edge-path ${draw ? "draw" : ""}`}
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={1.8}
        opacity={0.7}
        markerEnd={`url(#${marker})`}
      />,
    );
  };

  if (hasChainData) {
    chainViews.forEach((view) => {
      const gen = getRect(`gen-${view.chain.id}`);
      const run = getRect(`run-${view.chain.id}`);
      if (rootRect && gen) {
        addEdge(
          `root-${view.index}`,
          curvePath(
            rootRect.x + rootRect.w,
            rootRect.y + rootRect.h / 2,
            gen.x,
            gen.y + gen.h / 2,
          ),
          "#9aa6b6",
          "run-arrow-root",
          false,
        );
        if (view.codegenRunning) {
          pulseNodes.push(
            <circle key={`root-pulse-${view.index}`} r={3} fill="#0062aa">
              <animateMotion
                dur="1.8s"
                repeatCount="indefinite"
                path={curvePath(
                  rootRect.x + rootRect.w,
                  rootRect.y + rootRect.h / 2,
                  gen.x,
                  gen.y + gen.h / 2,
                )}
              />
            </circle>,
          );
        }
      }
      if (gen && run) {
        const d = curvePath(
          gen.x + gen.w,
          gen.y + gen.h / 2,
          run.x,
          run.y + run.h / 2,
        );
        addEdge(
          `chain-${view.index}`,
          d,
          view.color,
          `run-arrow-${view.index}`,
          freshRunners.has(view.chain.id),
        );
        if (view.runnerRunning) {
          edgeNodes.push(
            <path
              key={`flow-${view.index}`}
              className="run-edge-flow"
              d={d}
              fill="none"
              stroke={view.color}
              strokeWidth={2.4}
            />,
          );
          pulseNodes.push(
            <circle
              key={`chain-pulse-${view.index}`}
              r={3}
              fill={view.color}
              opacity={0.8}
            >
              <animateMotion dur="1.6s" repeatCount="indefinite" path={d} />
            </circle>,
          );
        }
        edgeLabels.push(
          <div
            key={`label-${view.index}`}
            className={`run-edge-label connected ${
              !view.codegenSettled ? "waiting" : ""
            }`}
            style={{
              left: (gen.x + gen.w + run.x) / 2,
              top: (gen.y + gen.h / 2 + run.y + run.h / 2) / 2,
              color: view.codegenSettled ? view.color : undefined,
            }}
          >
            {view.linkLabel}
          </div>,
        );
      } else if (gen) {
        const stubEnd = gen.x + gen.w + 72;
        edgeNodes.push(
          <path
            key={`wait-${view.index}`}
            className="run-edge-wait"
            d={`M${gen.x + gen.w} ${gen.y + gen.h / 2} L${stubEnd} ${
              gen.y + gen.h / 2
            }`}
            fill="none"
            stroke="#c3cad4"
            strokeWidth={1.6}
            strokeDasharray="4 4"
          />,
        );
        pulseNodes.push(
          <circle
            key={`wait-dot-${view.index}`}
            cx={stubEnd}
            cy={gen.y + gen.h / 2}
            r={3}
            fill="#c3cad4"
          />,
        );
        edgeLabels.push(
          <div
            key={`label-${view.index}`}
            className="run-edge-label waiting"
            style={{
              left: gen.x + gen.w + 38,
              top: gen.y + gen.h / 2 - 13,
            }}
          >
            {view.linkLabel}
          </div>,
        );
      }
    });
  } else {
    const legacy = getRect("legacy");
    if (rootRect && legacy) {
      addEdge(
        "root-legacy",
        curvePath(
          rootRect.x + rootRect.w,
          rootRect.y + rootRect.h / 2,
          legacy.x,
          legacy.y + legacy.h / 2,
        ),
        "#9aa6b6",
        "run-arrow-root",
        false,
      );
    }
  }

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
          <div className="run-dispatch-head-actions">
            <button
              type="button"
              className={`run-camera-toggle ${cameraOn ? "on" : ""}`}
              aria-pressed={cameraOn}
              onClick={() => setCameraOn((value) => !value)}
            >
              运镜 {cameraOn ? "开" : "关"}
            </button>
            <span className={`dd-live-pill ${running ? "on" : ""}`}>
              <i />
              {running ? "LIVE" : "FINISHED"}
            </span>
          </div>
        </header>

        <div className="run-canvas-wrap" ref={wrapRef}>
          <div className="run-canvas" ref={viewportRef}>
            <div className="run-world" ref={worldRef}>
              <svg className="run-edge-layer" aria-hidden="true">
                <defs>
                  <marker
                    id="run-arrow-root"
                    markerWidth="7"
                    markerHeight="7"
                    refX="6"
                    refY="3.5"
                    orient="auto"
                  >
                    <path d="M0,0 L7,3.5 L0,7 z" fill="#9aa6b6" />
                  </marker>
                  {chainViews.map((view) => (
                    <marker
                      key={`marker-${view.index}`}
                      id={`run-arrow-${view.index}`}
                      markerWidth="7"
                      markerHeight="7"
                      refX="6"
                      refY="3.5"
                      orient="auto"
                    >
                      <path d="M0,0 L7,3.5 L0,7 z" fill={view.color} />
                    </marker>
                  ))}
                </defs>
                {edgeNodes}
                {pulseNodes}
              </svg>
              <div className="run-label-layer">{edgeLabels}</div>
              <div className="run-node-layer">
                <div
                  className="run-node root-node enter"
                  ref={setNodeRef("root")}
                  style={{
                    left: positions.root?.x ?? ROOT_X,
                    top: positions.root?.y ?? 24,
                  }}
                >
                  <div className="root-head">
                    <span className="root-icon">
                      <Activity size={13} />
                    </span>
                    <div className="root-body">
                      <div className="root-title">
                        <strong>测试运行</strong>
                        <span
                          className={`dd-live-pill ${running ? "on" : ""}`}
                        >
                          <i />
                          {running ? "LIVE" : "FINISHED"}
                        </span>
                      </div>
                      <div className="root-meta">
                        {cases.length} 用例 ·{" "}
                        {hasChainData
                          ? `${chains.length} 条并行链`
                          : "未记录链分组"}{" "}
                        · {passed} 通过 · {failed} 失败 · {active + pending}{" "}
                        进行中
                        {elapsed > 0 ? ` · ${formatDuration(elapsed)}` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="root-progress" aria-hidden="true">
                    <span
                      style={{
                        width: `${(finishedTotal / Math.max(cases.length, 1)) * 100}%`,
                      }}
                    />
                  </div>
                </div>

                {hasChainData
                  ? chainViews.map((view) => {
                      const nodeStyle = {
                        left: positions[`gen-${view.chain.id}`]?.x ?? NODE_X,
                        top: positions[`gen-${view.chain.id}`]?.y ?? ROW_TOP,
                        "--chain-color": view.color,
                        "--chain-tint": view.tint,
                        animationDelay: `${60 + view.index * 40}ms`,
                      } as React.CSSProperties;
                      const runnerStyle = {
                        left: positions[`run-${view.chain.id}`]?.x ?? NODE_X_RUN,
                        top: positions[`run-${view.chain.id}`]?.y ?? ROW_TOP,
                        "--chain-color": view.color,
                        "--chain-tint": view.tint,
                        animationDelay: `${80 + view.index * 40}ms`,
                      } as React.CSSProperties;
                      return (
                        <div key={view.chain.id}>
                          <div
                            className={`run-node codegen enter ${
                              view.codegenStatus === "running"
                                ? "is-running"
                                : ""
                            }`}
                            ref={setNodeRef(`gen-${view.chain.id}`)}
                            style={nodeStyle}
                          >
                            <header className="run-node-head">
                              <span className="run-node-stage">
                                <Bot size={12} /> 写脚本
                              </span>
                              <strong>链 {view.index + 1}</strong>
                              <span
                                className={`run-pill ${view.codegenStatus === "none" ? "queued" : view.codegenStatus}`}
                              >
                                {genStatusLabel(view.codegenStatus)}
                              </span>
                            </header>
                            <div className="run-node-sub">
                              <span
                                className="run-node-group"
                                title={view.chain.groupKey ?? undefined}
                              >
                                {view.chain.groupKey ?? "—"}
                              </span>
                              <span className="run-node-count">
                                {view.scriptReady}/{view.chain.cases.length}{" "}
                                已生成
                                {view.scriptErrors
                                  ? ` · ${view.scriptErrors} 失败`
                                  : ""}
                              </span>
                            </div>
                            <div className="run-bar" aria-hidden="true">
                              <span
                                style={{
                                  width: `${(view.scriptFinished / Math.max(view.chain.cases.length, 1)) * 100}%`,
                                }}
                              />
                            </div>
                            <div className="run-node-metrics">
                              <span>
                                MODEL <b>{view.codegenModel ?? "—"}</b>
                              </span>
                              <span>
                                CODE <b>{view.codegenChars || "—"}</b>
                              </span>
                              <span>
                                TIME <b>{formatDuration(view.codegenMs) || "—"}</b>
                              </span>
                              <span>
                                并发 <b>3</b>
                              </span>
                            </div>
                            <div className="chain-chips">
                              {renderCodegenChips(view)}
                            </div>
                            {view.codegenActivity && (
                              <div className="run-chain-activity">
                                {view.codegenActivity}
                              </div>
                            )}
                          </div>

                          {view.showRunner && (
                            <div
                              className={`run-node runner enter spawn ${
                                view.runnerStatus === "running"
                                  ? "is-running"
                                  : ""
                              }`}
                              ref={setNodeRef(`run-${view.chain.id}`)}
                              style={runnerStyle}
                            >
                              <header className="run-node-head">
                                <span className="run-node-stage">
                                  <Play size={11} /> 跑测试
                                </span>
                                <strong>链 {view.index + 1}</strong>
                                <span
                                  className={`run-pill ${view.runnerStatus}`}
                                >
                                  {runnerStatusLabel(view.runnerStatus)}
                                </span>
                              </header>
                              <div className="run-node-sub">
                                <span className="run-node-group">
                                  {view.execFinished}/
                                  {view.chain.cases.length} 已执行
                                </span>
                                <span className="run-node-count">
                                  {view.execFinished}/
                                  {view.chain.cases.length}
                                </span>
                              </div>
                              <div className="run-bar exec" aria-hidden="true">
                                <span
                                  style={{
                                    width: `${(view.execFinished / Math.max(view.chain.cases.length, 1)) * 100}%`,
                                  }}
                                />
                              </div>
                              <div className="run-node-metrics">
                                <span>
                                  RUN <b>{view.execFinished}/{view.chain.cases.length}</b>
                                </span>
                                <span>
                                  PASS{" "}
                                  <b className="ok">
                                    {
                                      view.chain.cases.filter(
                                        (item) => item.status === "passed",
                                      ).length
                                    }
                                  </b>
                                </span>
                                <span>
                                  FAIL{" "}
                                  <b className="bad">
                                    {
                                      view.chain.cases.filter(
                                        (item) =>
                                          item.status === "failed" ||
                                          item.status === "error",
                                      ).length
                                    }
                                  </b>
                                </span>
                                <span>
                                  TIME{" "}
                                  <b>
                                    {formatDuration(
                                      view.chain.cases.reduce(
                                        (sum, item) =>
                                          sum +
                                          stepsOf(item).reduce(
                                            (stepSum, step) =>
                                              stepSum + (step.durationMs ?? 0),
                                            0,
                                          ),
                                        0,
                                      ),
                                    ) || "—"}
                                  </b>
                                </span>
                              </div>
                              <div className="run-node-log">
                                {view.runnerLog}
                              </div>
                              <div className="chain-chips serial">
                                {renderRunnerChips(view, true)}
                              </div>
                              <div className="run-chain-activity">
                                {view.runnerActivity}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  : (() => {
                      const view = chainViews[0];
                      if (!view) return null;
                      const style = {
                        left: positions.legacy?.x ?? NODE_X,
                        top: positions.legacy?.y ?? ROW_TOP,
                        "--chain-color": "#0062aa",
                        "--chain-tint": "rgba(0, 98, 170, 0.08)",
                      } as React.CSSProperties;
                      return (
                        <div
                          className="run-node runner legacy enter"
                          ref={setNodeRef("legacy")}
                          style={style}
                        >
                          <header className="run-node-head">
                            <span className="run-node-stage">
                              <Play size={11} /> 执行结果
                            </span>
                            <strong>本次运行</strong>
                            <span className={`run-pill ${view.runnerStatus}`}>
                              {runnerStatusLabel(view.runnerStatus)}
                            </span>
                          </header>
                          <div className="run-node-sub">
                            <span className="run-node-group">
                              {running
                                ? "等待链分组数据"
                                : "旧运行未记录链分组与生成过程"}
                            </span>
                            {!running && (
                              <span className="run-node-count">
                                {view.execFinished}/{view.chain.cases.length}
                              </span>
                            )}
                          </div>
                          {!running && (
                            <>
                              <div
                                className="run-bar exec"
                                aria-hidden="true"
                              >
                                <span
                                  style={{
                                    width: `${(view.execFinished / Math.max(view.chain.cases.length, 1)) * 100}%`,
                                  }}
                                />
                              </div>
                              <div className="run-chain-legacy">
                                旧运行没有记录脚本生成过程与链分组，下面按用例展示执行结果。
                              </div>
                              <div className="chain-chips serial">
                                {renderRunnerChips(view, false)}
                              </div>
                              <div className="run-chain-activity">
                                {view.runnerActivity}
                              </div>
                            </>
                          )}
                          {running && (
                            <div className="run-chain-legacy">
                              正在等待调度：链分组与写脚本进度会在生成任务启动后出现。
                            </div>
                          )}
                        </div>
                      );
                    })()}
              </div>
            </div>

            <div className="run-zoom-controls" role="group" aria-label="画布缩放">
              <button
                type="button"
                title="放大"
                aria-label="放大"
                onClick={() => zoomBy(1.18)}
              >
                <Plus size={16} />
              </button>
              <button
                type="button"
                title="缩小"
                aria-label="缩小"
                onClick={() => zoomBy(1 / 1.18)}
              >
                <Minus size={16} />
              </button>
              <button
                type="button"
                title="适应画布"
                aria-label="适应画布"
                onClick={fit}
              >
                <Maximize2 size={15} />
              </button>
            </div>
            <span className="run-zoom-badge">{zoomPct}%</span>
            <span className="run-canvas-hint">
              拖拽任意位置平移整张图 · Ctrl/⌘ + 滚轮缩放
            </span>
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
                  onClick={() => toggleSide(true)}
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              <select
                className="run-dispatch-case-select"
                value={selected?.id ?? ""}
                onChange={(event) => {
                  if (event.target.value) selectCase(event.target.value);
                  else setSelectedId(null);
                }}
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
                    <span
                      className={`dd-detail-avatar tone-${
                        nodeStatus(selected.status) === "error"
                          ? "rose"
                          : nodeStatus(selected.status) === "done"
                            ? "emerald"
                            : "cyan"
                      }`}
                    >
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

                  <span
                    className={`run-dispatch-phase-badge tone-${
                      codegenStateOf(selected, selectedCodegen).tone === "error"
                        ? "error"
                        : nodeStatus(selected.status) === "running"
                          ? "agent"
                          : "runner"
                    }`}
                  >
                    {codegenStateOf(selected, selectedCodegen).tone === "error"
                      ? "脚本生成失败（Agent）"
                      : codegenStateOf(selected, selectedCodegen).tone ===
                            "running" ||
                          codegenStateOf(selected, selectedCodegen).tone ===
                            "queued"
                        ? "Agent 生成脚本中"
                        : nodeStatus(selected.status) === "running"
                          ? "Runner 执行中"
                          : "Runner 已执行"}
                  </span>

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
                          <span>
                            TIME {formatDuration(selectedCodegen.durationMs)}
                          </span>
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
                          : codegenStateOf(selected, selectedCodegen).tone ===
                              "error"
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

                    {codegenStateOf(selected, selectedCodegen).tone !== "error" &&
                      selected.failureError && (
                        <p className="dd-run-failure">{selected.failureError}</p>
                      )}

                    <div className="dd-run-steps">
                      {stepsOf(selected).length ? (
                        stepsOf(selected).map((step, index) => (
                          <div className="dd-run-step" key={step.id}>
                            <span className="dd-run-step-index">#{index + 1}</span>
                            <span
                              className={`dd-status ${nodeStatus(step.status)}`}
                            >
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
                        <span className="dd-run-step-empty">
                          还没有执行步骤。
                        </span>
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
              onClick={() => toggleSide(false)}
            >
              <ChevronLeft size={14} />
              详情
            </button>
          )}
        </div>

        <footer className="dd-foot">
          <Activity size={11} />
          <span>
            同一链：脚本全部就绪后按顺序执行 · 多链并行 · 拖拽画布平移，Ctrl/⌘ + 滚轮缩放
          </span>
        </footer>
      </div>
    </div>
  );
}
