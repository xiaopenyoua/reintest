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
  Fullscreen,
  Loader2,
  Maximize,
  Minimize,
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
  phase?: string;
  currentStage?: string;
  attempt?: number;
  maxAttempts?: number;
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

interface AgentDispatchMeta {
  system?: string;
  orchestrator?: {
    key?: string;
    name?: string;
    model?: string | null;
  };
  generator?: {
    key?: string;
    name?: string;
    model?: string | null;
    skills?: string[];
  };
  concurrency?: number;
}

type ProgressTone = "queued" | "running" | "done" | "reused" | "error" | "none";

interface CaseAgentProgress {
  tone: ProgressTone;
  phase: string;
  label: string;
  currentStage?: string;
  detail?: string;
  stages: CodegenStage[];
  attempt: number;
  maxAttempts: number;
  startedAt?: string;
  elapsedMs?: number;
  reused?: boolean;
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
const ROW_TOP = 24;
const NODE_ROW_GAP = 28;
const MIN_SCALE = 0.18;

function estimateGeneratorHeight(caseCount: number): number {
  return 180 + Math.min(caseCount, 40) * 68;
}

function estimateRunnerHeight(caseCount: number): number {
  return 150 + Math.min(caseCount, 40) * 52;
}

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

function inferPhaseFromStages(record?: CodegenRecord): string {
  const stages = record?.stages ?? [];
  const running = [...stages].reverse().find((stage) => stage.status === "running");
  const key = running?.key ?? stages[stages.length - 1]?.key ?? "";
  if (key.startsWith("grounding") || key.startsWith("reground")) return "grounding";
  if (key.startsWith("persist")) return "saving";
  if (key.startsWith("verify")) return "verifying";
  if (key.startsWith("repair")) return "repairing";
  if (key.startsWith("reverify")) return "reverifying";
  if (key.startsWith("reuse")) return "ready";
  return "writing";
}

function phaseLabel(phase: string, record?: CodegenRecord): string {
  switch (phase) {
    case "queued":
      return "排队";
    case "grounding":
      return "取证中";
    case "writing":
      return "写代码中";
    case "saving":
      return "保存中";
    case "verifying":
      return "验证中";
    case "repairing":
      return record?.attempt ? `修复 #${record.attempt}` : "修复中";
    case "reverifying":
      return record?.attempt ? `再次验证 #${record.attempt}` : "再次验证";
    case "ready":
      return record?.reused ? "复用脚本" : "已生成";
    case "failed":
      return "生成失败";
    default:
      return "生成中";
  }
}

function agentProgressOf(
  item: RunCase,
  codegen?: CodegenRecord,
  now = Date.now(),
): CaseAgentProgress {
  const stages = codegen?.stages ?? [];
  const attempt = codegen?.attempt ?? 0;
  const maxAttempts = codegen?.maxAttempts ?? 2;
  const startedAt = codegen?.startedAt;
  const elapsedMs =
    codegen?.durationMs ??
    (codegen?.status === "running" && startedAt
      ? Math.max(0, now - new Date(startedAt).getTime())
      : undefined);
  const failed =
    codegen?.status === "error" ||
    (!codegen && /脚本生成失败/.test(item.failureError ?? "")) ||
    (!codegen && item.failureClass === "agent_error");
  if (failed) {
    return {
      tone: "error",
      phase: "failed",
      label: "生成失败",
      currentStage: codegen?.currentStage ?? "生成失败",
      detail: codegen?.error ?? item.failureError ?? undefined,
      stages,
      attempt,
      maxAttempts,
      startedAt,
      elapsedMs,
    };
  }
  if (codegen?.status === "reused") {
    return {
      tone: "reused",
      phase: "ready",
      label: "复用脚本",
      currentStage: "复用已有脚本",
      stages,
      attempt,
      maxAttempts,
      startedAt,
      elapsedMs,
      reused: true,
    };
  }
  if (codegen?.status === "done") {
    return {
      tone: "done",
      phase: "ready",
      label: "已生成",
      currentStage: "脚本就绪",
      stages,
      attempt,
      maxAttempts,
      startedAt,
      elapsedMs,
    };
  }
  if (codegen?.status === "running") {
    const phase = codegen.phase ?? inferPhaseFromStages(codegen);
    return {
      tone: "running",
      phase,
      label:
        phase === "queued"
          ? codegen.currentStage ?? "准备中"
          : phaseLabel(phase, codegen),
      currentStage: codegen.currentStage,
      detail: codegen.error ?? undefined,
      stages,
      attempt,
      maxAttempts,
      startedAt,
      elapsedMs,
    };
  }
  if (codegen?.status === "queued") {
    return {
      tone: "queued",
      phase: "queued",
      label: "排队",
      currentStage: codegen.currentStage ?? "排队中",
      stages,
      attempt,
      maxAttempts,
      startedAt,
      elapsedMs,
    };
  }
  return {
    tone: "none",
    phase: "none",
    label: "无记录",
    stages,
    attempt,
    maxAttempts,
    startedAt,
    elapsedMs,
  };
}

function shortStageLabel(stage: CodegenStage): string {
  if (stage.key === "reuse") return "复用";
  if (stage.key.startsWith("grounding")) return "取证";
  if (stage.key.startsWith("reground")) return stage.label.replace("页面取证", "取证");
  if (stage.key === "generate") return "写代码";
  if (stage.key === "persist") return "保存";
  if (stage.key === "verify") return "验证";
  if (stage.key.startsWith("repair")) return stage.label.replace("脚本", "");
  if (stage.key.startsWith("reverify")) return stage.label.replace("校验", "验证");
  return stage.label;
}

function codegenStateOf(item: RunCase, codegen?: CodegenRecord): CodegenState {
  const progress = agentProgressOf(item, codegen);
  if (progress.tone === "none") return { tone: "none", label: "无记录" };
  return {
    tone: progress.tone,
    label: progress.label,
    durationMs: codegen?.durationMs,
  };
}

type CaseBucketKey =
  | "queued"
  | "grounding"
  | "writing"
  | "saving"
  | "verifying"
  | "repairing"
  | "reverifying"
  | "ready"
  | "running"
  | "passed"
  | "failed"
  | "skipped";

const BUCKET_LABELS: Record<CaseBucketKey, string> = {
  queued: "排队",
  grounding: "页面取证",
  writing: "写代码",
  saving: "保存脚本",
  verifying: "验证脚本",
  repairing: "修复脚本",
  reverifying: "再次验证",
  ready: "待执行",
  running: "执行中",
  passed: "通过",
  failed: "失败",
  skipped: "阻塞",
};

const BUCKET_ORDER: CaseBucketKey[] = [
  "queued",
  "grounding",
  "writing",
  "saving",
  "verifying",
  "repairing",
  "reverifying",
  "ready",
  "running",
  "passed",
  "failed",
  "skipped",
];

function caseBucketOf(
  item: RunCase,
  codegen?: CodegenRecord,
): { key: CaseBucketKey; label: string } {
  if (item.status === "passed") return { key: "passed", label: BUCKET_LABELS.passed };
  if (item.status === "failed" || item.status === "error") {
    return { key: "failed", label: BUCKET_LABELS.failed };
  }
  if (item.status === "running") return { key: "running", label: BUCKET_LABELS.running };
  if (item.status === "skipped") return { key: "skipped", label: BUCKET_LABELS.skipped };
  const progress = agentProgressOf(item, codegen);
  if (progress.tone === "error") return { key: "failed", label: "生成失败" };
  if (progress.tone === "done" || progress.tone === "reused" || progress.phase === "ready") {
    return { key: "ready", label: BUCKET_LABELS.ready };
  }
  const phaseMap: Record<string, CaseBucketKey> = {
    queued: "queued",
    grounding: "grounding",
    writing: "writing",
    saving: "saving",
    verifying: "verifying",
    repairing: "repairing",
    reverifying: "reverifying",
  };
  const key = phaseMap[progress.phase] ?? "queued";
  return { key, label: BUCKET_LABELS[key] };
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
  return "等待前序用例 · 尚未开始";
}

function chainActivity(cases: RunCase[], finished: number): string {
  const executing = cases.find((item) => item.status === "running");
  if (executing) return `正在跑测试：${executing.title || executing.caseKey}`;
  const failedRun = cases.find(
    (item) => item.status === "failed" || item.status === "error",
  );
  if (failedRun) return `测试失败：${failedRun.title || failedRun.caseKey}`;
  if (finished === cases.length && cases.length) return "调度组已完成";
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
  const [fullscreen, setFullscreen] = useState(false);
  const [cssFullscreen, setCssFullscreen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const fallbackFullscreenRef = useRef(false);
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
    const onChange = () => {
      const native = document.fullscreenElement === rootRef.current;
      setFullscreen(native || fallbackFullscreenRef.current);
    };
    onChange();
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!cssFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      fallbackFullscreenRef.current = false;
      setCssFullscreen(false);
      setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cssFullscreen]);

  const toggleFullscreen = async () => {
    const element = rootRef.current;
    if (!element) return;
    if (document.fullscreenElement === element) {
      await document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (fallbackFullscreenRef.current) {
      fallbackFullscreenRef.current = false;
      setCssFullscreen(false);
      setFullscreen(false);
      return;
    }
    try {
      if (typeof element.requestFullscreen !== "function") {
        throw new Error("fullscreen unsupported");
      }
      await element.requestFullscreen();
      setFullscreen(true);
    } catch {
      // Headless/embedded environments can deny the Fullscreen API; keep the
      // same controls with a fixed full-viewport fallback instead.
      fallbackFullscreenRef.current = true;
      setCssFullscreen(true);
      setFullscreen(true);
    }
  };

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

  const stats = execution.stats as
    | { codegen?: Record<string, CodegenRecord>; agentDispatch?: AgentDispatchMeta }
    | null
    | undefined;
  const codegenByCase = useMemo(() => stats?.codegen ?? {}, [stats]);
  const agentMeta =
    stats?.agentDispatch && typeof stats.agentDispatch === "object"
      ? stats.agentDispatch
      : null;

  const hasChainData = cases.some(
    (item) => Boolean(codegenByCase[item.caseKey]?.chainId),
  );
  const runningScriptCases = cases.filter(
    (item) => codegenByCase[item.caseKey]?.status === "running",
  );
  const queuedScriptCount = cases.filter(
    (item) => codegenByCase[item.caseKey]?.status === "queued",
  ).length;
  const scriptReadyCount = cases.filter((item) => {
    const status = codegenByCase[item.caseKey]?.status;
    return status === "done" || status === "reused";
  }).length;
  const scriptErrorCount = cases.filter(
    (item) =>
      codegenStateOf(item, codegenByCase[item.caseKey]).tone === "error",
  ).length;
  const verifyingCount = cases.filter((item) => {
    const record = codegenByCase[item.caseKey];
    return record?.status === "running" &&
      (record.phase === "verifying" || record.phase === "reverifying");
  }).length;
  const repairingCount = cases.filter(
    (item) => codegenByCase[item.caseKey]?.phase === "repairing",
  ).length;
  const generatorSkills = agentMeta?.generator?.skills ?? [];
  const concurrency = agentMeta?.concurrency ?? 3;
  const bucketCounts = cases.reduce<Record<CaseBucketKey, number>>(
    (acc, item) => {
      const bucket = caseBucketOf(item, codegenByCase[item.caseKey]);
      acc[bucket.key] = (acc[bucket.key] ?? 0) + 1;
      return acc;
    },
    {
      queued: 0,
      grounding: 0,
      writing: 0,
      saving: 0,
      verifying: 0,
      repairing: 0,
      reverifying: 0,
      ready: 0,
      running: 0,
      passed: 0,
      failed: 0,
      skipped: 0,
    },
  );
  const bucketTotal = Math.max(cases.length, 1);
  const executorStatus = !running
    ? failed > 0
      ? "有失败"
      : "已完成"
    : hasChainData
      ? "调度中"
      : "运行中";
  const generatorStatus = runningScriptCases.length
    ? "生成中"
    : queuedScriptCount
      ? "排队中"
      : scriptErrorCount
        ? "有失败"
        : hasChainData
          ? "已完成"
          : "空闲";
  const runnerStatusLabelText = active
    ? "执行中"
    : failed
      ? "有失败"
      : pending
        ? "等待中"
        : "已完成";
  const activeScriptItems = runningScriptCases;
  const activeRunnerItems = cases.filter((item) => item.status === "running");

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
    const runningGenProgress = runningGen
      ? agentProgressOf(runningGen, codegenByCase[runningGen.caseKey], now)
      : null;
    const codegenActivity = runningGen
      ? `${runningGenProgress?.label ?? "生成中"}：${runningGen.title || runningGen.caseKey}`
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

  const generatorModel =
    agentMeta?.generator?.model ??
    chainViews.find((view) => view.codegenModel)?.codegenModel ??
    null;
  const executorModel = agentMeta?.orchestrator?.model ?? generatorModel;
  const positions = useMemo(() => {
    const map: Record<string, { x: number; y: number }> = {};
    if (hasChainData) {
      let cursorY = ROW_TOP;
      const rowSpans: Array<{ top: number; height: number }> = [];
      chainViews.forEach((view) => {
        const generatorId = `gen-${view.chain.id}`;
        const runnerId = `run-${view.chain.id}`;
        const generatorHeight =
          nodeSizes[generatorId]?.h ??
          estimateGeneratorHeight(view.chain.cases.length);
        const runnerHeight = view.showRunner
          ? nodeSizes[runnerId]?.h ??
            estimateRunnerHeight(view.chain.cases.length)
          : 0;
        const rowHeight = Math.max(generatorHeight, runnerHeight);
        map[generatorId] = { x: NODE_X, y: cursorY };
        if (view.showRunner) {
          map[runnerId] = { x: NODE_X_RUN, y: cursorY };
        }
        rowSpans.push({ top: cursorY, height: rowHeight });
        cursorY += rowHeight + NODE_ROW_GAP;
      });
      const first = rowSpans[0];
      const last = rowSpans[rowSpans.length - 1];
      const centerY =
        first && last
          ? Math.max(24, (first.top + last.top + last.height) / 2 - 14)
          : 24;
      map.root = { x: ROOT_X, y: centerY };
    } else {
      map.root = { x: ROOT_X, y: 24 };
      map.legacy = { x: NODE_X, y: ROW_TOP };
    }
    return map;
  }, [chainViews, hasChainData, nodeSizes]);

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
  const selectedProgress = selected
    ? agentProgressOf(selected, selectedCodegen, now)
    : null;
  const selectedCodegenError =
    selectedCodegen?.error ??
    (selected && selectedProgress?.tone === "error"
      ? (selected.failureError ?? null)
      : null);
  const selectedCodegenStatus = selectedProgress
    ? selectedProgress.tone === "none"
      ? "未触发生成"
      : selectedProgress.label
    : "未触发生成";
  const selectedCodegenStatusClass =
    selectedCodegen?.status ??
    (selectedProgress?.tone === "error" ? "error" : "none");
  const selectedPhaseBadge = !selected
    ? ""
    : selectedProgress?.tone === "error"
      ? `Generator · ${selectedProgress.label}`
      : selectedProgress &&
          (selectedProgress.tone === "running" ||
            selectedProgress.tone === "queued")
        ? `Generator · ${selectedProgress.label}`
        : nodeStatus(selected.status) === "running"
          ? "Runner · 执行中"
          : selected.status === "pending"
            ? selectedProgress?.phase === "ready"
              ? "Runner · 待执行"
              : "Generator · 排队"
            : "Runner · 已执行";

  const setNodeRef = (id: string) => (el: HTMLDivElement | null) => {
    if (el) nodeEls.current.set(id, el);
    else nodeEls.current.delete(id);
  };

  const renderStageTrail = (stages: CodegenStage[]) => (
    <span className="run-stage-trail">
      {stages.map((stage, index) => (
        <span
          key={`${stage.key}:${index}`}
          className={`run-stage-trail-item status-${stage.status}`}
          title={`${stage.label}${
            stage.durationMs != null ? ` · ${formatDuration(stage.durationMs)}` : ""
          }${stage.detail ? ` · ${stage.detail}` : ""}`}
        >
          <span className="run-stage-trail-icon">
            {stage.status === "ok" ? (
              <CheckCircle2 size={9} />
            ) : stage.status === "error" ? (
              <XCircle size={9} />
            ) : stage.status === "running" ? (
              <Loader2 size={9} className="spin" />
            ) : (
              <CircleDashed size={9} />
            )}
          </span>
          <span>{shortStageLabel(stage)}</span>
        </span>
      ))}
    </span>
  );

  const renderGeneratorCases = (view: ChainView) => (
    <div className="run-agent-cases">
      {view.chain.cases.map((item) => {
        const progress = agentProgressOf(
          item,
          codegenByCase[item.caseKey],
          now,
        );
        return (
          <button
            key={`codegen:${item.id}`}
            type="button"
            className={`run-agent-case tone-${progress.tone} ${
              selected?.id === item.id ? "selected" : ""
            }`}
            title={`${item.title || item.caseKey} · ${progress.label}${
              progress.currentStage ? ` · ${progress.currentStage}` : ""
            }`}
            onClick={() => selectCase(item.id)}
          >
            <span className="run-agent-case-icon">
              {genToneIcon(progress.tone as CodegenState["tone"])}
            </span>
            <span className="run-agent-case-body">
              <span className="run-agent-case-top">
                <span className="run-agent-case-index" title={item.caseKey}>{item.caseKey}</span>
                <span className="run-agent-case-title">
                  {item.title || item.caseKey}
                </span>
                <span className={`run-agent-case-phase tone-${progress.tone}`}>
                  {progress.label}
                </span>
                {progress.attempt > 0 && (
                  <span className="run-agent-case-attempt">
                    修复 {progress.attempt}/{progress.maxAttempts}
                  </span>
                )}
                {progress.elapsedMs != null && (
                  <span className="run-agent-case-time">
                    {formatDuration(progress.elapsedMs)}
                  </span>
                )}
              </span>
              <span className="run-agent-case-sub">
                {progress.stages.length ? (
                  renderStageTrail(progress.stages)
                ) : (
                  <span className="run-agent-case-hint">
                    {progress.currentStage ?? "等待处理"}
                  </span>
                )}
                {progress.detail && progress.tone === "error" && (
                  <span
                    className="run-agent-case-error"
                    title={progress.detail}
                  >
                    {progress.detail}
                  </span>
                )}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );

  const renderRunnerCases = (view: ChainView) => (
    <div className="run-agent-cases runner">
      {view.chain.cases.map((item) => {
        const steps = stepsOf(item);
        const activeStep =
          steps.find((step) => step.status === "running") ??
          steps[steps.length - 1];
        const doneSteps = steps.filter((step) =>
          ["passed", "failed", "skipped", "error"].includes(step.status),
        ).length;
        const status = nodeStatus(item.status);
        const progress = agentProgressOf(
          item,
          codegenByCase[item.caseKey],
          now,
        );
        const scriptReady =
          progress.tone === "done" ||
          progress.tone === "reused" ||
          progress.phase === "ready";
        const label =
          item.status === "pending"
            ? scriptReady
              ? "待执行"
              : "等待脚本"
            : CASE_STATUS_LABEL[item.status] ?? item.status;
        const detail =
          item.status === "running"
            ? activeStep
              ? `步骤 ${activeStep.stepIndex + 1}/${steps.length} · ${
                  activeStep.actualAction ??
                  activeStep.plannedType ??
                  "执行中"
                }`
              : "执行中"
            : item.status === "failed" || item.status === "error"
              ? item.failureError ?? "执行失败"
              : steps.length
                ? `步骤 ${doneSteps}/${steps.length}`
                : "";
        return (
          <button
            key={`run:${item.id}`}
            type="button"
            className={`run-agent-case runner tone-${status} ${
              item.status === "running" ? "is-running" : ""
            } ${selected?.id === item.id ? "selected" : ""}`}
            title={`${item.title || item.caseKey} · ${label}${
              detail ? ` · ${detail}` : ""
            }`}
            onClick={() => selectCase(item.id)}
          >
            <span className="run-agent-case-icon">
              <CaseIcon status={item.status} size={11} />
            </span>
            <span className="run-agent-case-body">
              <span className="run-agent-case-top">
                <span className="run-agent-case-index" title={item.caseKey}>{item.caseKey}</span>
                <span className="run-agent-case-title">
                  {item.title || item.caseKey}
                </span>
                <span className={`run-agent-case-phase tone-${status}`}>
                  {label}
                </span>
                {steps.length > 0 && item.status === "running" && (
                  <span className="run-agent-case-time">
                    {doneSteps}/{steps.length}
                  </span>
                )}
              </span>
              {detail && (
                <span className="run-agent-case-sub">
                  <span
                    className={`run-agent-case-hint ${
                      item.status === "failed" || item.status === "error"
                        ? "is-error"
                        : ""
                    }`}
                    title={detail}
                  >
                    {detail}
                  </span>
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );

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
    <div
      className={`run-dispatch-view ${
        fullscreen ? "is-fullscreen" : ""
      } ${cssFullscreen ? "is-css-fullscreen" : ""}`}
      ref={rootRef}
    >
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

        <div className="run-agent-overview" aria-label="Agent 调度总览">
          <div className="run-agent-overview-head">
            <span className="run-agent-overview-kicker">AGENT 调度</span>
            <span className="run-agent-overview-note">
              {hasChainData
                ? "Execution Agent 先由 Page Scout 真实摸排页面，再调度 Generator 生成脚本并交给 Runner 执行"
                : "按用例查看本次运行的处理进度"}
            </span>
          </div>
          <div className="run-agent-cards">
            <div className="run-agent-card">
              <div className="run-agent-card-head">
                <span className="run-agent-card-title">
                  <Bot size={12} />
                  <strong>Execution Agent</strong>
                  <code>executor</code>
                </span>
                <span
                  className={`run-agent-status ${
                    executorStatus === "调度中" || executorStatus === "运行中"
                      ? "running"
                      : executorStatus === "有失败"
                        ? "error"
                        : "done"
                  }`}
                >
                  {executorStatus}
                </span>
              </div>
              <div className="run-agent-card-meta">
                MODEL <b>{executorModel ?? "继承默认"}</b> · 调度{" "}
                <b>{hasChainData ? chains.length : 0}</b> 组 ·{" "}
                <b>{cases.length}</b> 用例 · 每组生成并发上限{" "}
                <b>{concurrency}</b>
              </div>
              <div className="run-agent-card-line">
                脚本就绪 <b>{scriptReadyCount}/{cases.length}</b> · 执行完成{" "}
                <b>{finishedTotal}/{cases.length}</b> · 通过{" "}
                <b className="ok">{passed}</b> · 失败{" "}
                <b className="bad">{failed}</b>
              </div>
            </div>
            <div className="run-agent-card generator">
              <div className="run-agent-card-head">
                <span className="run-agent-card-title">
                  <Bot size={12} />
                  <strong>Generator</strong>
                  <code>generator</code>
                </span>
                <span
                  className={`run-agent-status ${
                    generatorStatus === "生成中" || generatorStatus === "排队中"
                      ? "running"
                      : generatorStatus === "有失败"
                        ? "error"
                        : "done"
                  }`}
                >
                  {generatorStatus}
                </span>
              </div>
              <div className="run-agent-card-meta">
                MODEL <b>{generatorModel ?? "继承默认"}</b> · SKILL{" "}
                {generatorSkills.length ? (
                  <span className="run-agent-skill">
                    {generatorSkills.join(" · ")}
                  </span>
                ) : (
                  <b>—</b>
                )}
              </div>
              <div className="run-agent-card-line">
                处理中 <b>{runningScriptCases.length}</b> · 验证{" "}
                <b>{verifyingCount}</b> · 修复 <b>{repairingCount}</b> · 排队{" "}
                <b>{queuedScriptCount}</b> · 就绪 <b>{scriptReadyCount}</b> ·
                失败 <b className="bad">{scriptErrorCount}</b>
              </div>
              <div className="run-agent-worklist">
                {activeScriptItems.length ? (
                  activeScriptItems.slice(0, 3).map((item) => {
                    const progress = agentProgressOf(
                      item,
                      codegenByCase[item.caseKey],
                      now,
                    );
                    return (
                      <span
                        className="run-agent-workitem"
                        key={`active-gen:${item.id}`}
                      >
                        <b>{item.title || item.caseKey}</b>
                        <em>{progress.label}</em>
                      </span>
                    );
                  })
                ) : (
                  <span className="run-agent-idle">
                    {hasChainData
                      ? "当前没有正在生成的用例"
                      : "等待生成任务"}
                  </span>
                )}
                {activeScriptItems.length > 3 && (
                  <span className="run-agent-more">
                    +{activeScriptItems.length - 3} 条
                  </span>
                )}
              </div>
            </div>
            <div className="run-agent-card runner">
              <div className="run-agent-card-head">
                <span className="run-agent-card-title">
                  <Play size={11} />
                  <strong>Runner</strong>
                  <code>execution.chain</code>
                </span>
                <span
                  className={`run-agent-status ${
                    active
                      ? "running"
                      : failed
                        ? "error"
                        : pending
                          ? "queued"
                          : "done"
                  }`}
                >
                  {runnerStatusLabelText}
                </span>
              </div>
              <div className="run-agent-card-meta">
                执行中 <b>{active}</b> · 待执行 <b>{pending}</b> · 通过{" "}
                <b className="ok">{passed}</b> · 失败{" "}
                <b className="bad">{failed}</b>
              </div>
              <div className="run-agent-card-line">
                已完成 <b>{finishedTotal}/{cases.length}</b> 用例
                {activeRunnerItems.length ? (
                  <>
                    {" "}
                    · 当前：
                    <span className="run-agent-skill">
                      {activeRunnerItems
                        .slice(0, 2)
                        .map((item) => item.title || item.caseKey)
                        .join("、")}
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          </div>
          <div className="run-progress">
            <div className="run-progress-head">
              <span>用例处理进度</span>
              <strong>
                {finishedTotal}/{cases.length} 执行完成
              </strong>
            </div>
            <div className="run-progress-bar segmented" aria-hidden="true">
              {BUCKET_ORDER.map((key) => {
                const count = bucketCounts[key];
                if (!count) return null;
                return (
                  <span
                    key={key}
                    className={`run-progress-seg bucket-${key}`}
                    style={{ width: `${(count / bucketTotal) * 100}%` }}
                    title={`${BUCKET_LABELS[key]} ${count}`}
                  />
                );
              })}
            </div>
            <div className="run-progress-legend">
              {BUCKET_ORDER.filter((key) => bucketCounts[key] > 0).map(
                (key) => (
                  <span key={key} className={`bucket-${key}`}>
                    <i />
                    {BUCKET_LABELS[key]} <b>{bucketCounts[key]}</b>
                  </span>
                ),
              )}
            </div>
          </div>
        </div>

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
                        <strong>
                          {hasChainData ? "Execution Agent" : "测试运行"}
                        </strong>
                        {hasChainData && (
                          <code className="root-agent-code">executor</code>
                        )}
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
                          ? `调度 ${chains.length} 个并行组`
                          : "未记录调度分组"}{" "}
                        · {passed} 通过 · {failed} 失败 · {active + pending}{" "}
                        进行中
                        {elapsed > 0 ? ` · ${formatDuration(elapsed)}` : ""}
                      </div>
                      {hasChainData && executorModel && (
                        <div className="root-model">
                          MODEL {executorModel}
                          {generatorSkills.length
                            ? ` · SKILL ${generatorSkills.join(" · ")}`
                            : ""}
                        </div>
                      )}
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
                                <Bot size={12} /> Generator · 生成脚本
                              </span>
                              <strong title={view.chain.groupKey ?? undefined}>
                                {view.chain.groupKey ?? "生成任务"}
                              </strong>
                              <span
                                className={`run-pill ${view.codegenStatus === "none" ? "queued" : view.codegenStatus}`}
                              >
                                {genStatusLabel(view.codegenStatus)}
                              </span>
                            </header>
                            <div className="run-node-sub">
                              <span className="run-node-group">
                                由 executor 调度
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
                                SKILL{" "}
                                <b>
                                  {generatorSkills[0] ?? "—"}
                                </b>
                              </span>
                              <span>
                                CODE <b>{view.codegenChars || "—"}</b>
                              </span>
                              <span>
                                TIME <b>{formatDuration(view.codegenMs) || "—"}</b>
                              </span>
                            </div>
                            {renderGeneratorCases(view)}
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
                                  <Play size={11} /> Runner · 执行测试
                                </span>
                                <strong title={view.chain.groupKey ?? undefined}>
                                  {view.chain.groupKey ?? "执行任务"}
                                </strong>
                                <span
                                  className={`run-pill ${view.runnerStatus}`}
                                >
                                  {runnerStatusLabel(view.runnerStatus)}
                                </span>
                              </header>
                              <div className="run-node-sub">
                                <span className="run-node-group">
                                  执行调度 · {view.execFinished}/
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
                              {renderRunnerCases(view)}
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
                                ? "等待调度数据"
                                : "旧运行未记录调度分组与生成过程"}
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
                                旧运行没有记录脚本生成过程与调度分组，下面按用例展示执行结果。
                              </div>
                              {renderRunnerCases(view)}
                              <div className="run-chain-activity">
                                {view.runnerActivity}
                              </div>
                            </>
                          )}
                          {running && (
                            <div className="run-chain-legacy">
                              正在等待调度：调度分组与生成进度会在生成任务启动后出现。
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
                <Maximize size={15} />
              </button>
              <button
                type="button"
                title={fullscreen ? "退出全屏" : "全屏查看"}
                aria-label={fullscreen ? "退出全屏" : "全屏查看"}
                aria-pressed={fullscreen}
                onClick={() => void toggleFullscreen()}
              >
                {fullscreen ? <Minimize size={15} /> : <Fullscreen size={15} />}
              </button>
            </div>
            <span className="run-zoom-badge">缩放 {zoomPct}%</span>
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
                {cases.map((item) => {
                  const bucket = caseBucketOf(item, codegenByCase[item.caseKey]);
                  return (
                    <option value={item.id} key={item.id}>
                      {bucket.label} · {item.title || item.caseKey}
                    </option>
                  );
                })}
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
                      selectedProgress?.tone === "error"
                        ? "error"
                        : selectedProgress &&
                            (selectedProgress.tone === "running" ||
                              selectedProgress.tone === "queued")
                          ? "agent"
                          : "runner"
                    }`}
                  >
                    {selectedPhaseBadge}
                  </span>

                  <div className="run-dispatch-codegen">
                    <div className="run-dispatch-codegen-head">
                      <Bot size={12} />
                      <strong>Generator · 脚本生成</strong>
                      <span
                        className={`run-dispatch-codegen-status ${selectedCodegenStatusClass}`}
                      >
                        {selectedCodegenStatus}
                      </span>
                    </div>
                    {(selectedCodegen?.model ||
                      selectedCodegen?.durationMs != null ||
                      selectedCodegen?.chars ||
                      selectedProgress?.elapsedMs != null) && (
                      <div className="run-dispatch-codegen-meta">
                        {selectedCodegen?.model && (
                          <span>MODEL {selectedCodegen.model}</span>
                        )}
                        {(selectedCodegen?.durationMs != null ||
                          selectedProgress?.elapsedMs != null) && (
                          <span>
                            TIME{" "}
                            {formatDuration(
                              selectedCodegen?.durationMs ??
                                selectedProgress?.elapsedMs,
                            )}
                          </span>
                        )}
                        {selectedCodegen?.chars ? (
                          <span>CODE {selectedCodegen.chars} 字符</span>
                        ) : null}
                        {selectedProgress && selectedProgress.attempt > 0 && (
                          <span>
                            修复 {selectedProgress.attempt}/
                            {selectedProgress.maxAttempts}
                          </span>
                        )}
                      </div>
                    )}
                    {selectedProgress?.currentStage && (
                      <div className="run-dispatch-current-stage">
                        当前阶段：{selectedProgress.currentStage}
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
                          ? selectedProgress?.tone === "running" ||
                            selectedProgress?.tone === "queued"
                            ? "等待 Generator 上报阶段…"
                            : "还没有阶段记录。"
                          : selectedProgress?.tone === "error"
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
                      <strong>Runner · 执行测试</strong>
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

                    {selectedProgress?.tone !== "error" &&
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
            同一调度组：脚本全部就绪后按顺序执行 · 多组并行 · 拖拽画布平移，Ctrl/⌘ + 滚轮缩放
          </span>
        </footer>
      </div>
    </div>
  );
}
