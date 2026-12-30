// Shared live-focus selector for the run map canvas.
//
// The auto camera and the bottom activity bar both read the same focus so the
// narration on the bar always describes the page the camera is framing.

export interface RunFocusLive {
  phase?: string | null;
  label?: string | null;
  action?: string | null;
  pageUrl?: string | null;
  stepIndex?: number | null;
  stepTotal?: number | null;
  startedAt?: string | null;
  phaseStartedAt?: string | null;
  updatedAt?: string | null;
}

export interface RunFocusStep {
  stepIndex: number;
  status: string;
  actualAction?: string | null;
  plannedType?: string | null;
  pageUrl?: string | null;
  durationMs?: number | null;
}

export interface RunFocusTouch {
  id?: string;
  seq?: number;
  pageUrl?: string | null;
  pageTitle?: string | null;
  action?: string | null;
  createdAt?: string;
  elementMeta?: {
    label?: string | null;
    name?: string | null;
    role?: string | null;
    tag?: string | null;
    locator?: string | null;
    actionType?: string | null;
    stepIndex?: number | null;
    stepDescription?: string | null;
    stepType?: string | null;
    status?: string | null;
    assertion?: boolean | string | null;
    beforeUrl?: string | null;
    afterUrl?: string | null;
    thought?: string | null;
    box?: { x: number; y: number; width: number; height: number } | null;
    viewport?: { width?: number | null; height?: number | null } | null;
  } | null;
}

export interface RunFocusCase {
  caseKey: string;
  title?: string | null;
  status: string;
  failureSignature?: string | null;
  failureError?: string | null;
  steps?: RunFocusStep[];
  touches?: RunFocusTouch[];
}

export interface RunFocus {
  caseKey: string;
  caseTitle: string;
  caseStatus: string;
  page: string | null;
  pageTitle: string | null;
  token: string;
  stepIndex: number | null;
  stepTotal: number | null;
  stepText: string;
  stepDescription: string | null;
  actionText: string;
  actionType: string | null;
  reading: boolean;
  phase: string | null;
  startedAt: string | null;
  phaseStartedAt: string | null;
  updatedAt: string | null;
  touch: RunFocusTouch | null;
  runningCases: number;
}

const PHASE_FALLBACK: Record<string, string> = {
  preparing: "准备执行环境",
  auth: "注入登录态",
  starting: "启动执行",
  running_script: "执行测试",
  browser: "启动浏览器",
  opening: "打开目标页面",
  step: "执行步骤",
  passed: "用例通过",
  failed: "用例失败",
};

function normalizePageUrl(url?: string | null): string {
  const raw = String(url ?? "").trim();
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

export function pagePathOf(url?: string | null): string {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return raw;
  }
}

export function formatRunElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 1000) return "";
  const total = Math.floor(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function touchActionText(touch: RunFocusTouch): string {
  const meta = touch.elementMeta;
  const raw = (touch.action ?? "").trim();
  const type = (meta?.actionType ?? "").toLowerCase();
  if (type === "goto" || type === "open") {
    const path = pagePathOf(touch.pageUrl) || pagePathOf(meta?.afterUrl);
    if (path) return `打开 ${path}`;
  }
  if (raw) return raw;
  if (meta?.stepType === "assertion" || type === "assert") {
    return meta?.status === "failed" ? "断言失败" : "断言通过";
  }
  return (meta?.stepDescription ?? "").trim();
}

function latestTouchOf(item: RunFocusCase): RunFocusTouch | null {
  let latest: RunFocusTouch | null = null;
  for (const touch of item.touches ?? []) {
    if (!latest) {
      latest = touch;
      continue;
    }
    const nextAt = Date.parse(touch.createdAt ?? "") || 0;
    const prevAt = Date.parse(latest.createdAt ?? "") || 0;
    if (nextAt > prevAt || (nextAt === prevAt && (touch.seq ?? 0) >= (latest.seq ?? 0))) {
      latest = touch;
    }
  }
  return latest;
}

export function selectRunFocus(
  cases: RunFocusCase[],
  stats?: Record<string, unknown> | null,
): RunFocus | null {
  const liveRaw: Record<string, RunFocusLive> =
    stats && typeof stats.live === "object" && stats.live
      ? (stats.live as Record<string, RunFocusLive>)
      : {};
  const running = cases.filter((item) => item.status === "running");
  if (!running.length) return null;

  let primary: RunFocusCase | null = null;
  let primaryTouch: RunFocusTouch | null = null;
  let primaryAt = -1;
  for (const item of running) {
    const live = liveRaw[item.caseKey];
    const touch = latestTouchOf(item);
    const stamps = [
      touch?.createdAt,
      live?.updatedAt,
      live?.phaseStartedAt,
      live?.startedAt,
    ].filter((value): value is string => Boolean(value));
    const at = Math.max(0, ...stamps.map((value) => Date.parse(value) || 0));
    if (at >= primaryAt) {
      primary = item;
      primaryAt = at;
      primaryTouch = touch;
    }
  }
  if (!primary) return null;

  const live = liveRaw[primary.caseKey];
  const steps = primary.steps ?? [];
  const runningStep = [...steps].reverse().find((step) => step.status === "running") ?? null;
  const lastTouch = primaryTouch;

  const touchStepIndex =
    typeof lastTouch?.elementMeta?.stepIndex === "number"
      ? lastTouch.elementMeta.stepIndex
      : null;
  const stepIndex =
    typeof live?.stepIndex === "number"
      ? live.stepIndex
      : runningStep
        ? runningStep.stepIndex
        : touchStepIndex;
  const stepTotal =
    typeof live?.stepTotal === "number" && live.stepTotal > 0
      ? live.stepTotal
      : steps.length > 0
        ? steps.length
        : null;
  const stepText =
    stepIndex !== null
      ? stepTotal
        ? `步骤 ${stepIndex + 1}/${stepTotal}`
        : `步骤 ${stepIndex + 1}`
      : "";
  const stepDescription =
    runningStep?.actualAction?.trim() ||
    lastTouch?.elementMeta?.stepDescription?.trim() ||
    live?.action?.trim() ||
    live?.label?.trim() ||
    null;

  const firstTouchPage =
    (primary.touches ?? [])
      .map((touch) => (touch.pageUrl ? normalizePageUrl(touch.pageUrl) : ""))
      .find(Boolean) ?? "";
  const firstStepPage =
    steps.map((step) => (step.pageUrl ? normalizePageUrl(step.pageUrl) : "")).find(Boolean) ?? "";
  const page =
    (lastTouch?.pageUrl ? normalizePageUrl(lastTouch.pageUrl) : "") ||
    (live?.pageUrl ? normalizePageUrl(live.pageUrl) : "") ||
    (runningStep?.pageUrl ? normalizePageUrl(runningStep.pageUrl) : "") ||
    firstTouchPage ||
    firstStepPage ||
    null;

  const touchIsCurrent =
    Boolean(lastTouch) &&
    (touchStepIndex === null || stepIndex === null || touchStepIndex === stepIndex);
  const reading = !lastTouch || !touchIsCurrent;
  const immediate = touchIsCurrent && lastTouch ? touchActionText(lastTouch) : "";
  const actionText =
    immediate ||
    stepDescription ||
    (live?.label ?? "").trim() ||
    PHASE_FALLBACK[live?.phase ?? ""] ||
    "执行中";

  return {
    caseKey: primary.caseKey,
    caseTitle: (primary.title ?? "").trim() || primary.caseKey,
    caseStatus: primary.status,
    page,
    pageTitle: lastTouch?.pageTitle ?? null,
    token: `${primary.caseKey}:${live?.updatedAt ?? ""}:${lastTouch?.id ?? lastTouch?.seq ?? ""}:${stepIndex ?? ""}`,
    stepIndex,
    stepTotal,
    stepText,
    stepDescription,
    actionText,
    actionType: lastTouch?.elementMeta?.actionType ?? null,
    reading,
    phase: live?.phase ?? null,
    startedAt: live?.startedAt ?? null,
    phaseStartedAt: live?.phaseStartedAt ?? null,
    updatedAt: live?.updatedAt ?? lastTouch?.createdAt ?? null,
    touch: lastTouch,
    runningCases: running.length,
  };
}

export type RunNarrationTone = "running" | "preparing" | "passed" | "failed" | "idle";
export type RunNarrationIcon = "spin" | "dot" | "check" | "cross";

export interface RunNarration {
  tone: RunNarrationTone;
  icon: RunNarrationIcon;
  caseTitle?: string;
  action: string;
  detail?: string;
  elapsed?: string;
  count?: string;
  parallel?: string;
}

function countProgress(cases: RunFocusCase[]): {
  total: number;
  settled: number;
  passed: number;
  failed: number;
  skipped: number;
} {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const item of cases) {
    if (item.status === "passed") passed += 1;
    else if (item.status === "failed" || item.status === "error") failed += 1;
    else if (item.status === "skipped") skipped += 1;
  }
  return {
    total: cases.length,
    settled: passed + failed + skipped,
    passed,
    failed,
    skipped,
  };
}

export function deriveRunNarration(
  cases: RunFocusCase[],
  stats: Record<string, unknown> | null | undefined,
  executionStatus: string | undefined,
  now = Date.now(),
): RunNarration | null {
  const progress = countProgress(cases);
  const focus = selectRunFocus(cases, stats);
  if (focus) {
    const startedAt = focus.startedAt ?? focus.phaseStartedAt;
    const elapsed =
      startedAt && now > 0
        ? formatRunElapsed(now - (Date.parse(startedAt) || now))
        : "";
    const pagePath = focus.page ? pagePathOf(focus.page) : "";
    const phase = focus.phase ?? "";
    const preStep =
      phase !== "" && phase !== "step" && phase !== "passed" && phase !== "failed";
    if (preStep) {
      // Preparation phases before any page evidence (mirrors the reference
      // "Opening the browsers…" stage): phase wording instead of a page read.
      return {
        tone: "running",
        icon: "spin",
        action: PHASE_FALLBACK[phase] ?? "准备执行",
        detail: pagePath || undefined,
        elapsed: elapsed || undefined,
        count: progress.total ? `${progress.settled}/${progress.total}` : undefined,
      };
    }
    if (focus.reading) {
      // Page-scoped read state (mirrors competitor "Reading /route"): no test
      // title pill, spinner icon, the route being inspected.
      return {
        tone: "running",
        icon: "spin",
        action: pagePath ? `读取 ${pagePath}` : "读取页面",
        detail: focus.stepText || undefined,
        elapsed: elapsed || undefined,
        count: progress.total ? `${progress.settled}/${progress.total}` : undefined,
        parallel: focus.runningCases > 1 ? `${focus.runningCases} 条并行` : undefined,
      };
    }
    const detail = [focus.stepText, pagePath].filter(Boolean).join(" · ");
    const action = focus.actionText;
    return {
      tone: "running",
      icon: focus.touch ? "dot" : "spin",
      caseTitle: focus.caseTitle,
      action,
      detail: detail || undefined,
      elapsed: elapsed || undefined,
      count: progress.total ? `${progress.settled}/${progress.total}` : undefined,
      parallel: focus.runningCases > 1 ? `${focus.runningCases} 条并行` : undefined,
    };
  }
  if (executionStatus === "dispatching" || executionStatus === "running") return null;
  if (!cases.length || progress.settled === 0) return null;
  const parts = [`运行完成`, `${progress.passed} 条通过`];
  if (progress.failed > 0) parts.push(`${progress.failed} 条失败`);
  if (progress.skipped > 0) parts.push(`${progress.skipped} 条跳过`);
  return {
    tone: progress.failed > 0 ? "failed" : "passed",
    icon: progress.failed > 0 ? "cross" : "check",
    action: parts.join(" · "),
    count: `${progress.settled}/${progress.total}`,
  };
}

// Edges ("from→to") that a running case has just crossed. Used to draw active
// page transitions (animated edge + endpoint glow) for all running cases at
// once, so parallel tests surface as several concurrent live edges.
export function selectLiveEdges(
  cases: RunFocusCase[],
  now: number,
  windowMs = 2600,
): Map<string, string> {
  const edges = new Map<string, string>();
  for (const item of cases) {
    if (item.status !== "running") continue;
    const touch = latestTouchOf(item);
    if (!touch?.pageUrl) continue;
    const from = touch.elementMeta?.beforeUrl
      ? normalizePageUrl(touch.elementMeta.beforeUrl)
      : "";
    const to = normalizePageUrl(touch.pageUrl);
    if (!from || !to || from === to) continue;
    const at = Date.parse(touch.createdAt ?? "") || 0;
    if (now > 0 && at > 0 && now - at > windowMs) continue;
    edges.set(
      `${from}→${to}`,
      String(touch.id ?? `${item.caseKey}:${touch.seq ?? 0}`),
    );
  }
  return edges;
}

export interface RunLiveCursor {
  caseKey: string;
  page: string;
  fx: number;
  fy: number;
  token: string;
}

// One glowing cursor per running test, placed at the element box of its
// latest touch (the box belongs to the page before a navigation).
export function selectLiveCursors(cases: RunFocusCase[]): RunLiveCursor[] {
  const cursors: RunLiveCursor[] = [];
  for (const item of cases) {
    if (item.status !== "running") continue;
    const touch = latestTouchOf(item);
    const box = touch?.elementMeta?.box;
    if (!touch || !box || !(box.width > 0) || !(box.height > 0)) continue;
    const page = normalizePageUrl(
      touch.elementMeta?.beforeUrl ?? touch.pageUrl ?? "",
    );
    if (!page) continue;
    const viewport = touch.elementMeta?.viewport;
    const viewportW = viewport?.width || 1920;
    const viewportH = viewport?.height || 1080;
    cursors.push({
      caseKey: item.caseKey,
      page,
      fx: Math.max(0, Math.min(1, (box.x + box.width / 2) / viewportW)),
      fy: Math.max(0, Math.min(1, (box.y + box.height / 2) / viewportH)),
      token: String(touch.id ?? `${item.caseKey}:${touch.seq ?? 0}`),
    });
  }
  return cursors;
}
