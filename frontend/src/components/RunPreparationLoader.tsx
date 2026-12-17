import { useMemo, type CSSProperties } from "react";
import "./run-preparation-loader.css";

interface RunLoaderStep {
  stepIndex: number;
  status: string;
  actualAction?: string | null;
  plannedType?: string | null;
  pageUrl?: string | null;
}

interface RunLoaderTouch {
  action?: string | null;
  pageUrl?: string | null;
  pageTitle?: string | null;
  elementMeta?: { label?: string | null } | null;
  createdAt?: string;
}

export interface RunLoaderCase {
  caseKey: string;
  title?: string | null;
  status: string;
  steps?: RunLoaderStep[];
  touches?: RunLoaderTouch[];
}

interface RunPreparationLoaderProps {
  cases: RunLoaderCase[];
  stats?: Record<string, unknown> | null;
  executionStatus?: string;
}

interface CodegenRecord {
  status?: string;
  phase?: string;
  currentStage?: string;
  reused?: boolean;
  orderIndex?: number;
  groupKey?: string;
}

interface ExecutionClassRecord {
  groupKey?: string;
  caseKeys?: string[];
  order?: number;
}

const C = 360;

const PHASE_LABEL: Record<string, string> = {
  queued: "准备中",
  grounding: "页面取证",
  writing: "写代码",
  saving: "保存脚本",
  verifying: "实跑校验",
  repairing: "修复脚本",
  reverifying: "复验脚本",
  ready: "脚本就绪",
  failed: "生成失败",
  generating: "生成中",
};

const CASE_STATUS_LABEL: Record<string, string> = {
  pending: "待执行",
  running: "执行中",
  passed: "通过",
  failed: "失败",
  skipped: "跳过",
  error: "失败",
};

const NODE_SLOTS = [
  { x: 300, y: 142, dx: -18, dy: -46 },
  { x: 500, y: 232, dx: 36, dy: -16 },
  { x: 528, y: 430, dx: 34, dy: 6 },
  { x: 430, y: 574, dx: -24, dy: 40 },
  { x: 222, y: 528, dx: -154, dy: 26 },
  { x: 168, y: 340, dx: -150, dy: -8 },
];

const MICRO_NODES: Array<[number, number]> = [
  [430, 104],
  [598, 322],
  [540, 660],
  [130, 452],
  [98, 224],
  [352, 650],
  [658, 470],
  [246, 86],
  [650, 150],
  [60, 500],
  [260, 648],
  [600, 580],
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ellipsePath(rx: number, ry: number, reverse = false) {
  const sweep = reverse ? 1 : 0;
  return `M ${C - rx} ${C} a ${rx} ${ry} 0 1 ${sweep} ${rx * 2} 0 a ${rx} ${ry} 0 1 ${sweep} ${-rx * 2} 0`;
}

function phaseOf(record: CodegenRecord): string {
  if (record.phase && PHASE_LABEL[record.phase]) return record.phase;
  if (record.status === "reused" || record.status === "done") return "ready";
  if (record.status === "error") return "failed";
  if (record.status === "queued") return "queued";
  return "generating";
}

function shortKey(key: string) {
  return key.length > 10 ? `${key.slice(0, 9)}…` : key;
}

function pathOnly(url?: string | null) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return url;
  }
}

function describeLiveCase(item: RunLoaderCase): { detail: string; stepText: string } {
  const steps = item.steps ?? [];
  const activeStep =
    [...steps].reverse().find((step) => step.status === "running") ??
    steps[steps.length - 1];
  const touches = item.touches ?? [];
  const lastTouch = touches[touches.length - 1];
  const touchAction = lastTouch
    ? lastTouch.elementMeta?.label
      ? `点击「${lastTouch.elementMeta.label}」`
      : (lastTouch.action?.trim() ?? "")
    : "";
  if (activeStep) {
    const index = activeStep.stepIndex + 1;
    const total = Math.max(steps.length, index);
    const stepText = `步骤 ${index}/${total}`;
    const action =
      activeStep.actualAction?.trim() ||
      activeStep.plannedType?.trim() ||
      touchAction;
    return { detail: action ? `${stepText} · ${action}` : stepText, stepText };
  }
  if (lastTouch) {
    const where = pathOnly(lastTouch.pageUrl);
    const detail = touchAction
      ? where
        ? `${where} · ${touchAction}`
        : touchAction
      : where
        ? `读取 ${where}`
        : "";
    return { detail, stepText: detail };
  }
  return { detail: "", stepText: "" };
}

function chipTextFor(item: RunLoaderCase, record?: CodegenRecord) {
  const key = shortKey(item.caseKey);
  if (record) {
    if (record.status === "running") return `${key} · ${PHASE_LABEL[phaseOf(record)]}`;
    if (record.status === "queued") return `${key} · 排队`;
    if (record.status === "reused") return `${key} · 复用脚本`;
    if (record.status === "done") return `${key} · 脚本就绪`;
    if (record.status === "error") return `${key} · 生成失败`;
  }
  if (item.status === "running") {
    const live = describeLiveCase(item);
    return `${key} · ${live.stepText || CASE_STATUS_LABEL.running}`;
  }
  return `${key} · ${CASE_STATUS_LABEL[item.status] ?? item.status}`;
}

function chipWidth(text: string) {
  let width = 0;
  for (const ch of text) {
    width += /[⺀-鿿＀-￯]/.test(ch) ? 10.8 : 6.9;
  }
  return Math.ceil(width) + 22;
}

interface LiveActivityRecord {
  caseKey?: string;
  phase?: string;
  label?: string;
  action?: string | null;
  pageUrl?: string | null;
  stepIndex?: number | null;
  stepTotal?: number | null;
  startedAt?: string;
  phaseStartedAt?: string;
  updatedAt?: string;
}

const LIVE_PHASE_FALLBACK: Record<string, string> = {
  preparing: "准备执行环境",
  auth: "注入登录态",
  starting: "启动执行器",
  running_script: "执行测试脚本",
  browser: "启动浏览器",
  opening: "打开目标页面",
  step: "执行步骤",
  passed: "用例通过",
  failed: "用例失败",
};

function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 1000) return "";
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m${seconds % 60}s`;
}

function describeLiveRecord(record?: LiveActivityRecord): string {
  if (!record) return "";
  const label =
    record.label?.trim() || LIVE_PHASE_FALLBACK[record.phase ?? ""] || "";
  const action = record.action?.trim() || "";
  const hasStep =
    typeof record.stepIndex === "number" &&
    typeof record.stepTotal === "number" &&
    record.stepTotal > 0;
  const stepText = hasStep
    ? `步骤 ${(record.stepIndex as number) + 1}/${record.stepTotal}`
    : typeof record.stepTotal === "number" && record.stepTotal > 0
      ? `共 ${record.stepTotal} 步`
      : "";
  const path = pathOnly(record.pageUrl);
  const pieces: string[] = [];
  if (label && label !== action) pieces.push(label);
  if (stepText) pieces.push(stepText);
  if (action) pieces.push(action);
  if (path && record.phase !== "auth") pieces.push(path);
  return pieces.join(" · ");
}

interface LoaderView {
  label: string;
  detail: string;
  elapsed: string;
  tone: "running" | "done" | "failed";
  count: string;
  nodes: Array<{ id: string; chip: string; active: boolean }>;
}

export function deriveRunActivityView(
  cases: RunLoaderCase[],
  stats: Record<string, unknown> | null | undefined,
  executionStatus: string | undefined,
  running = true,
  now = Date.now(),
): LoaderView {
  const codegenRaw: Record<string, CodegenRecord> =
    stats && typeof stats.codegen === "object" && stats.codegen
      ? (stats.codegen as Record<string, CodegenRecord>)
      : {};
  const liveRaw: Record<string, LiveActivityRecord> =
    stats && typeof stats.live === "object" && stats.live
      ? (stats.live as Record<string, LiveActivityRecord>)
      : {};
  const classesRaw: ExecutionClassRecord[] = Array.isArray(stats?.classes)
    ? (stats.classes as ExecutionClassRecord[])
    : [];
  const total = cases.length;
  const records = cases
    .map((item) => codegenRaw[item.caseKey])
    .filter((item): item is CodegenRecord => Boolean(item));
  const runningRecords = records.filter((item) => item.status === "running");
  const queuedRecords = records.filter((item) => item.status === "queued");
  const readyRecords = records.filter(
    (item) => item.status === "done" || item.status === "reused",
  );
  const errorRecords = records.filter((item) => item.status === "error");
  const hasCodegen = records.length > 0;

  const runningCases = cases.filter((item) => item.status === "running").length;
  const settledCases = cases.filter((item) =>
    ["passed", "failed", "skipped", "error"].includes(item.status),
  ).length;
  const startedCases = runningCases + settledCases;
  const runningCaseEntries = cases
    .filter((item) => item.status === "running")
    .map((item) => ({ item, live: liveRaw[item.caseKey] }))
    .sort((a, b) =>
      (b.live?.updatedAt ?? "").localeCompare(a.live?.updatedAt ?? ""),
    );
  const runningEntries = cases
    .map((item) => ({ item, record: codegenRaw[item.caseKey] }))
    .filter((entry) => entry.record?.status === "running");

  let label = "正在准备测试运行";
  let detail = "";
  let elapsed = "";
  let count = "";
  const tone: LoaderView["tone"] = "running";

  if (runningCases > 0) {
    label = "正在执行测试用例";
    const primary = runningCaseEntries[0];
    const live = primary?.live;
    const liveText = describeLiveRecord(live);
    const fallback = primary ? describeLiveCase(primary.item).detail : "";
    detail =
      liveText ||
      fallback ||
      (primary ? `等待执行器响应 · ${shortKey(primary.item.caseKey)}` : "");
    const phaseStartedAt = live?.phaseStartedAt ?? live?.startedAt;
    if (phaseStartedAt) {
      elapsed = formatElapsed(now - new Date(phaseStartedAt).getTime());
    }
    count = `${settledCases}/${total}`;
  } else if (runningRecords.length > 0) {
    const phaseCounts = new Map<string, number>();
    for (const record of runningRecords) {
      const phase = phaseOf(record);
      phaseCounts.set(phase, (phaseCounts.get(phase) ?? 0) + 1);
    }
    const topPhase = [...phaseCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const stage = topPhase ? PHASE_LABEL[topPhase] : "生成中";
    const sample = runningEntries[0]?.item.caseKey;
    label = "正在生成测试脚本";
    detail = `${stage}${sample ? ` · ${shortKey(sample)}` : ""}${
      runningEntries.length > 1 ? ` 等 ${runningEntries.length} 条` : ""
    }`;
    count = `${readyRecords.length}/${records.length}`;
  } else if (queuedRecords.length > 0) {
    label = "脚本生成排队中";
    detail = `${queuedRecords.length} 条等待生成`;
    count = `${readyRecords.length}/${records.length}`;
  } else if (settledCases > 0) {
    label = "正在执行测试用例";
    count = `${settledCases}/${total}`;
  } else if (hasCodegen && readyRecords.length + errorRecords.length >= records.length) {
    if (errorRecords.length > 0 && readyRecords.length === 0) {
      label = "脚本生成失败";
      detail = `${errorRecords.length} 条脚本失败`;
      count = `${errorRecords.length}/${records.length}`;
    } else if (executionStatus === "dispatching") {
      label = "正在构建执行链";
      detail = classesRaw.length ? `${total} 条用例` : "";
      count = classesRaw.length ? `${classesRaw.length} 个执行类` : `${total} 条用例`;
    } else {
      label = "正在打开浏览器会话";
      detail = `${readyRecords.length} 条脚本就绪`;
      count = `${startedCases}/${total}`;
    }
  } else if (hasCodegen) {
    label = "正在派发脚本生成任务";
    detail = `${total} 条用例`;
    count = `${readyRecords.length}/${total}`;
  } else if (classesRaw.length > 0) {
    label = "正在派发脚本生成任务";
    detail = `${total} 条用例`;
    count = `${classesRaw.length} 个执行类`;
  } else if (executionStatus === "dispatching") {
    label = "正在构建执行链";
    detail = `${total} 条用例`;
    count = total ? `${total} 条用例` : "";
  } else if (total > 0) {
    label = "正在准备测试运行";
    detail = `${total} 条用例`;
    count = `${total} 条用例`;
  }

  const ranked = cases
    .map((item, index) => {
      const record = codegenRaw[item.caseKey];
      let rank = 5;
      if (record?.status === "running" || item.status === "running") rank = 0;
      else if (record?.status === "queued") rank = 1;
      else if (record?.status === "error" || item.status === "failed") rank = 2;
      else if (
        record?.status === "done" ||
        record?.status === "reused" ||
        item.status === "passed"
      ) {
        rank = 3;
      } else if (item.status === "pending") rank = 4;
      return { item, record, rank, index };
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index);

  const nodes = NODE_SLOTS.map((_, index) => {
    const id = String(index + 1).padStart(2, "0");
    const entry = ranked[index];
    if (!entry) {
      return { id, chip: "IDLE · 等待用例", active: false };
    }
    const { item, record } = entry;
    const active =
      record?.status === "running" || (!record && item.status === "running");
    return { id, chip: chipTextFor(item, record), active };
  });

  if (
    !running &&
    executionStatus &&
    ["completed", "failed", "cancelled"].includes(executionStatus)
  ) {
    const passedCases = cases.filter((item) => item.status === "passed").length;
    const failedCases = cases.filter(
      (item) => item.status === "failed" || item.status === "error",
    ).length;
    const skippedCases = cases.filter((item) => item.status === "skipped").length;
    elapsed = "";
    count = `${passedCases}/${total}`;
    if (executionStatus === "cancelled") {
      label = "运行已取消";
      detail = `通过 ${passedCases}/${total}`;
      return { label, detail, elapsed, tone: "failed", count, nodes };
    }
    if (failedCases > 0 || executionStatus === "failed") {
      label = "运行结束 · 存在失败用例";
      detail = `通过 ${passedCases} · 失败 ${failedCases}${
        skippedCases ? ` · 跳过 ${skippedCases}` : ""
      }`;
      return { label, detail, elapsed, tone: "failed", count, nodes };
    }
    label = "运行完成";
    detail = skippedCases
      ? `通过 ${passedCases} · 跳过 ${skippedCases}`
      : `通过 ${passedCases}/${total}`;
    return { label, detail, elapsed, tone: "done", count, nodes };
  }

  return { label, detail, elapsed, tone, count, nodes };
}

interface FilamentSpec {
  d: string;
  stroke: string;
  width: string;
  delay: string;
  duration: string;
}

function makeFilaments({
  count,
  seed,
  rMin,
  rMax,
  front,
  spread,
}: {
  count: number;
  seed: number;
  rMin: number;
  rMax: number;
  front: boolean;
  spread: number;
}): FilamentSpec[] {
  const rnd = mulberry32(seed);
  const items: FilamentSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    const a1 = rnd() * Math.PI * 2;
    const a2 = a1 + Math.PI * (0.5 + rnd() * 0.95);
    const r1 = rMin + rnd() * (rMax - rMin);
    const r2 = rMin + rnd() * (rMax - rMin);
    const x1 = C + Math.cos(a1) * r1;
    const y1 = C + Math.sin(a1) * r1;
    const x2 = C + Math.cos(a2) * r2;
    const y2 = C + Math.sin(a2) * r2;
    const bend = (rnd() - 0.5) * spread;
    const mid = (a1 + a2) / 2;
    const cpx = (x1 + x2) / 2 - Math.sin(mid) * bend;
    const cpy = (y1 + y2) / 2 + Math.cos(mid) * bend;
    const stroke = front
      ? rnd() < 0.45
        ? "rgba(0,98,170,.8)"
        : "rgba(2,132,199,.66)"
      : rnd() < 0.3
        ? "rgba(0,98,170,.58)"
        : rnd() < 0.55
          ? "rgba(2,132,199,.48)"
          : "rgba(4,120,87,.42)";
    items.push({
      d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cpx.toFixed(1)} ${cpy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
      stroke,
      width: (front ? 1.0 + rnd() * 1.2 : 0.8 + rnd() * 1.1).toFixed(2),
      delay: `${(-rnd() * 8).toFixed(2)}s`,
      duration: `${(3.6 + rnd() * 6).toFixed(2)}s`,
    });
  }
  return items;
}

function buildScene() {
  const bokehRng = mulberry32(11);
  const bokeh = Array.from({ length: 16 }, () => {
    const a = bokehRng() * Math.PI * 2;
    const r = 120 + Math.sqrt(bokehRng()) * 220;
    const red = bokehRng() < 0.12;
    return {
      cx: (C + Math.cos(a) * r).toFixed(1),
      cy: (C + Math.sin(a) * r).toFixed(1),
      r: (7 + bokehRng() * 13).toFixed(1),
      fill: red ? "#fb7185" : bokehRng() < 0.35 ? "#5eead4" : "#38bdf8",
      opacity: (red ? 0.1 : 0.08 + bokehRng() * 0.12).toFixed(2),
    };
  });

  const ticks = Array.from({ length: 84 }, (_, i) => {
    const a = (i / 84) * Math.PI * 2;
    const long = i % 7 === 0;
    const r1 = long ? 336 : 341;
    const r2 = 350;
    return {
      x1: (C + Math.cos(a) * r1).toFixed(1),
      y1: (C + Math.sin(a) * r1).toFixed(1),
      x2: (C + Math.cos(a) * r2).toFixed(1),
      y2: (C + Math.sin(a) * r2).toFixed(1),
      stroke: long ? "rgba(0,98,170,.36)" : "rgba(0,98,170,.16)",
      width: long ? 1.3 : 0.8,
    };
  });

  const arcs = [
    { r: 326, frac: 0.1, cls: "rp-hud-arc", dur: 20, offset: "0" },
    { r: 326, frac: 0.05, cls: "rp-hud-arc rp-reverse", dur: 34, offset: "37%" },
    { r: 296, frac: 0.08, cls: "rp-hud-arc rp-thin", dur: 26, offset: "58%" },
    { r: 244, frac: 0.12, cls: "rp-hud-arc rp-thin rp-reverse", dur: 32, offset: "18%" },
  ].map((arc) => {
    const circ = 2 * Math.PI * arc.r;
    return {
      ...arc,
      dasharray: `${(circ * arc.frac).toFixed(1)} ${(circ * (1 - arc.frac)).toFixed(1)}`,
    };
  });

  const orbits = [
    { rx: 300, ry: 140, rot: -22, dur: 34, sat: true, rev: false, opacity: 0.75, dash: "3 11", sw: 2 },
    { rx: 352, ry: 196, rot: 14, dur: 48, sat: false, rev: false, opacity: 0.5, dash: "4 13", sw: 1.6 },
    { rx: 280, ry: 280, rot: 0, dur: 80, sat: false, rev: false, opacity: 0.42, dash: "1 10", sw: 1.3 },
    { rx: 245, ry: 96, rot: 32, dur: 20, sat: true, rev: false, opacity: 0.95, dash: "10 11", sw: 2.4 },
    { rx: 215, ry: 215, rot: 0, dur: 28, sat: true, rev: true, opacity: 0.62, dash: "14 15", sw: 1.8 },
    { rx: 178, ry: 66, rot: -56, dur: 16, sat: true, rev: false, opacity: 0.9, dash: "5 9", sw: 2 },
  ].map((orbit) => ({
    ...orbit,
    period: orbit.dash
      .split(" ")
      .map(Number)
      .reduce((sum, value) => sum + value, 0),
    motionPath: ellipsePath(orbit.rx, orbit.ry, orbit.rev),
  }));

  const latitudes = [20, 52, 86, 116, 138];
  const longitudes = [30, 62, 90, 114, 134, 146];
  const armillary: Array<[number, number, number]> = [
    [150, 40, 24],
    [150, 74, -38],
    [150, 118, 62],
    [150, 56, 118],
    [150, 100, -70],
  ];
  const wraps: Array<[number, number, number, number]> = [
    [150, 42, 24, 3.4],
    [150, 78, -38, 4.2],
    [150, 118, 62, 3],
    [150, 60, 118, 3.8],
    [150, 100, -70, 3.2],
    [96, 150, 20, 4.4],
    [64, 150, -30, 5],
  ];

  const backFilaments = makeFilaments({
    count: 72,
    seed: 7,
    rMin: 46,
    rMax: 176,
    front: false,
    spread: 230,
  });
  const frontFilaments = makeFilaments({
    count: 36,
    seed: 23,
    rMin: 26,
    rMax: 118,
    front: true,
    spread: 180,
  });

  const dustRng = mulberry32(42);
  const dust = Array.from({ length: 260 }, () => {
    const a = dustRng() * Math.PI * 2;
    const r = Math.sqrt(dustRng()) * 344;
    const red = dustRng() < 0.05;
    return {
      cx: (C + Math.cos(a) * r).toFixed(1),
      cy: (C + Math.sin(a) * r).toFixed(1),
      r: (0.7 + dustRng() * 2.2).toFixed(2),
      fill: red ? "#e11d48" : dustRng() < 0.4 ? "#0284c7" : "#0ea5e9",
      delay: `${(-dustRng() * 6).toFixed(2)}s`,
      duration: `${(2.8 + dustRng() * 5).toFixed(2)}s`,
    };
  });

  const glowRng = mulberry32(77);
  const glowDust = Array.from({ length: 26 }, () => {
    const a = glowRng() * Math.PI * 2;
    const r = 90 + Math.sqrt(glowRng()) * 250;
    const red = glowRng() < 0.07;
    return {
      cx: (C + Math.cos(a) * r).toFixed(1),
      cy: (C + Math.sin(a) * r).toFixed(1),
      r: (1.8 + glowRng() * 1.8).toFixed(2),
      fill: red ? "#e11d48" : glowRng() < 0.5 ? "#0284c7" : "#38bdf8",
      delay: `${(-glowRng() * 6).toFixed(2)}s`,
      duration: `${(2.6 + glowRng() * 4).toFixed(2)}s`,
    };
  });

  const spokeRng = mulberry32(91);
  const spokes = Array.from({ length: 24 }, () => {
    const a = spokeRng() * Math.PI * 2;
    const r0 = 44 + spokeRng() * 12;
    const r1 = 92 + spokeRng() * 82;
    const kink = (spokeRng() - 0.5) * 0.55;
    const x0 = C + Math.cos(a) * r0;
    const y0 = C + Math.sin(a) * r0;
    const xm = C + Math.cos(a + kink) * ((r0 + r1) / 2);
    const ym = C + Math.sin(a + kink) * ((r0 + r1) / 2);
    const x1 = C + Math.cos(a + kink * 0.4) * r1;
    const y1 = C + Math.sin(a + kink * 0.4) * r1;
    return {
      d: `M ${x0.toFixed(1)} ${y0.toFixed(1)} L ${xm.toFixed(1)} ${ym.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)}`,
      stroke: spokeRng() < 0.42 ? "rgba(0,98,170,.52)" : "rgba(2,132,199,.36)",
      width: (0.7 + spokeRng() * 0.8).toFixed(2),
      dotX: x1.toFixed(1),
      dotY: y1.toFixed(1),
      dotR: (1.5 + spokeRng() * 1.6).toFixed(2),
      dotFill: spokeRng() < 0.1 ? "#e11d48" : "#0284c7",
      dotDelay: `${(-spokeRng() * 4).toFixed(2)}s`,
    };
  });

  const sparkRng = mulberry32(133);
  const sparks = Array.from({ length: 64 }, () => {
    const a = sparkRng() * Math.PI * 2;
    const r = 34 + Math.sqrt(sparkRng()) * 130;
    return {
      cx: (C + Math.cos(a) * r).toFixed(1),
      cy: (C + Math.sin(a) * r).toFixed(1),
      r: (0.8 + sparkRng() * 1.8).toFixed(2),
      fill:
        sparkRng() < 0.08 ? "#e11d48" : sparkRng() < 0.5 ? "#0284c7" : "#38bdf8",
      delay: `${(-sparkRng() * 5).toFixed(2)}s`,
      duration: `${(2.2 + sparkRng() * 3).toFixed(2)}s`,
    };
  });

  const feeds = NODE_SLOTS.map((slot, i) => {
    const dx = slot.x - C;
    const dy = slot.y - C;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const sx = C + ux * 162;
    const sy = C + uy * 162;
    const ex = slot.x - ux * 28;
    const ey = slot.y - uy * 28;
    const bend = (i % 2 ? 1 : -1) * 30;
    const cx = (sx + ex) / 2 - uy * bend;
    const cy = (sy + ey) / 2 + ux * bend;
    return {
      d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      delay: `${(-i * 0.7).toFixed(2)}s`,
      duration: `${(3.4 + i * 0.4).toFixed(2)}s`,
    };
  });

  const webs = NODE_SLOTS.map((slot, i) => {
    const next = NODE_SLOTS[(i + 1) % NODE_SLOTS.length]!;
    const mx = (slot.x + next.x) / 2;
    const my = (slot.y + next.y) / 2;
    const bx = (my - C) * 0.14;
    const by = -(mx - C) * 0.14;
    return `M ${slot.x} ${slot.y} Q ${(mx + bx).toFixed(1)} ${(my + by).toFixed(1)} ${next.x} ${next.y}`;
  });

  return {
    bokeh,
    ticks,
    arcs,
    orbits,
    latitudes,
    longitudes,
    armillary,
    wraps,
    backFilaments,
    frontFilaments,
    dust,
    glowDust,
    spokes,
    sparks,
    feeds,
    webs,
  };
}

export default function RunPreparationLoader({
  cases,
  stats,
  executionStatus,
}: RunPreparationLoaderProps) {
  const view = useMemo(
    () => deriveRunActivityView(cases, stats, executionStatus, true, Date.now()),
    [cases, stats, executionStatus],
  );
  const scene = useMemo(() => buildScene(), []);

  return (
    <div className="run-preparation-loader" data-testid="run-preparation-loader">
      <div className="run-preparation-scene">
        <svg viewBox="0 0 720 720" role="img" aria-label="正在准备测试运行">
          <defs>
            <radialGradient id="rp-halo" cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#0ea5e9" stopOpacity=".22" />
              <stop offset=".4" stopColor="#0284c7" stopOpacity=".1" />
              <stop offset=".76" stopColor="#047857" stopOpacity=".04" />
              <stop offset="1" stopColor="#047857" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="rp-sphere-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#38bdf8" stopOpacity=".34" />
              <stop offset=".55" stopColor="#0ea5e9" stopOpacity=".16" />
              <stop offset=".88" stopColor="#0284c7" stopOpacity=".05" />
              <stop offset="1" stopColor="#0284c7" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="rp-core-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#ffffff" stopOpacity="1" />
              <stop offset=".16" stopColor="#bae6fd" stopOpacity=".95" />
              <stop offset=".38" stopColor="#38bdf8" stopOpacity=".64" />
              <stop offset=".66" stopColor="#0284c7" stopOpacity=".28" />
              <stop offset="1" stopColor="#0369a1" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="rp-core-bright" cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#ffffff" />
              <stop offset=".55" stopColor="#e0f2fe" />
              <stop offset="1" stopColor="#7dd3fc" />
            </radialGradient>
            <radialGradient id="rp-node-halo" cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#0ea5e9" stopOpacity=".5" />
              <stop offset=".5" stopColor="#38bdf8" stopOpacity=".18" />
              <stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
            </radialGradient>
            <filter id="rp-soft-glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="rp-bokeh-blur" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation="7" />
            </filter>
          </defs>

          <circle cx={C} cy={C} r={350} fill="url(#rp-halo)" className="rp-halo" />

          <g className="rp-bokeh">
            {scene.bokeh.map((item, i) => (
              <circle
                key={i}
                cx={item.cx}
                cy={item.cy}
                r={item.r}
                fill={item.fill}
                opacity={item.opacity}
              />
            ))}
          </g>

          <g>
            <path
              d="M 0 20 L 0 0 L 20 0"
              transform="translate(30 30) rotate(0)"
              fill="none"
              stroke="rgba(0,98,170,.28)"
              strokeWidth={1.3}
            />
            <path
              d="M 0 20 L 0 0 L 20 0"
              transform="translate(690 30) rotate(90)"
              fill="none"
              stroke="rgba(0,98,170,.28)"
              strokeWidth={1.3}
            />
            <path
              d="M 0 20 L 0 0 L 20 0"
              transform="translate(690 690) rotate(180)"
              fill="none"
              stroke="rgba(0,98,170,.28)"
              strokeWidth={1.3}
            />
            <path
              d="M 0 20 L 0 0 L 20 0"
              transform="translate(30 690) rotate(270)"
              fill="none"
              stroke="rgba(0,98,170,.28)"
              strokeWidth={1.3}
            />
            <text
              x={52}
              y={66}
              fontSize={9.5}
              letterSpacing=".16em"
              fill="rgba(0,98,170,.42)"
            >
              PRE-RUN · EXECUTION PLANE
            </text>
            <circle cx={664} cy={98} r={2.4} fill="#e11d48" opacity={0.8} />
            <circle
              cx={664}
              cy={98}
              r={6}
              fill="none"
              stroke="rgba(225,29,72,.32)"
              strokeWidth={0.8}
            />
          </g>

          <g>
            {scene.ticks.map((tick, i) => (
              <line
                key={i}
                x1={tick.x1}
                y1={tick.y1}
                x2={tick.x2}
                y2={tick.y2}
                stroke={tick.stroke}
                strokeWidth={tick.width}
              />
            ))}
            {scene.arcs.map((arc, i) => (
              <circle
                key={i}
                cx={C}
                cy={C}
                r={arc.r}
                className={arc.cls}
                strokeDasharray={arc.dasharray}
                strokeDashoffset={arc.offset}
                style={{ animationDuration: `${arc.dur}s` }}
              />
            ))}
          </g>

          <g className="rp-orbit-layer">
            {scene.orbits.map((orbit, i) => (
              <g key={i} transform={`rotate(${orbit.rot} ${C} ${C})`}>
                <ellipse
                  cx={C}
                  cy={C}
                  rx={orbit.rx}
                  ry={orbit.ry}
                  className="rp-orbit-line rp-orbit-dash"
                  strokeOpacity={orbit.opacity}
                  strokeWidth={orbit.sw}
                  strokeDasharray={orbit.dash}
                  style={
                    {
                      "--dash-period": orbit.period,
                      animationDuration: `${8 + i * 3}s`,
                      animationDirection: orbit.rev ? "reverse" : "normal",
                    } as CSSProperties
                  }
                />
                {orbit.sat
                  ? [0, 1, 2].map((k) => (
                      <circle
                        key={k}
                        r={(3.4 * (1 - k * 0.26)).toFixed(2)}
                        className={k === 0 ? "rp-sat" : "rp-sat-trail"}
                        opacity={k > 0 ? 0.5 - k * 0.15 : undefined}
                      >
                        <animateMotion
                          dur={`${orbit.dur}s`}
                          repeatCount="indefinite"
                          rotate="auto"
                          path={orbit.motionPath}
                          begin={k > 0 ? `-${(k * 0.18).toFixed(2)}s` : undefined}
                        />
                      </circle>
                    ))
                  : null}
              </g>
            ))}
          </g>

          <g>
            <circle cx={C} cy={C} r={176} fill="url(#rp-sphere-glow)" />
            <circle
              cx={C}
              cy={C}
              r={150}
              fill="rgba(14,165,233,.07)"
              stroke="rgba(2,132,199,.18)"
              strokeWidth={1}
            />
            {scene.latitudes.map((ry) => (
              <ellipse key={`lat-${ry}`} cx={C} cy={C} rx={150} ry={ry} className="rp-globe-line" />
            ))}
            {scene.longitudes.map((rx) => (
              <ellipse key={`lon-${rx}`} cx={C} cy={C} rx={rx} ry={150} className="rp-globe-solid" />
            ))}
            {scene.armillary.map(([rx, ry, rot]) => (
              <ellipse
                key={`arm-${rot}`}
                cx={C}
                cy={C}
                rx={rx}
                ry={ry}
                transform={`rotate(${rot} ${C} ${C})`}
                className="rp-globe-line"
              />
            ))}
            <circle cx={C} cy={C} r={150} className="rp-globe-rim" />
            <circle
              cx={C}
              cy={C}
              r={160}
              className="rp-hud-arc rp-thin"
              strokeDasharray="1 9"
              strokeWidth={2.4}
              style={{ animationDuration: "46s" }}
            />
          </g>

          <g className="rp-wrap-layer">
            {scene.wraps.map(([rx, ry, rot, dur], i) => (
              <ellipse
                key={i}
                cx={C}
                cy={C}
                rx={rx}
                ry={ry}
                transform={`rotate(${rot} ${C} ${C})`}
                className="rp-wrap"
                style={{ animationDuration: `${dur}s`, animationDelay: `${-i * 0.8}s` }}
              />
            ))}
          </g>

          <g>
            {scene.backFilaments.map((f, i) => (
              <path
                key={i}
                d={f.d}
                className="rp-filament-back"
                stroke={f.stroke}
                strokeWidth={f.width}
                style={{ animationDelay: f.delay, animationDuration: f.duration }}
              />
            ))}
          </g>

          <g>
            {scene.dust.map((item, i) => (
              <circle
                key={i}
                cx={item.cx}
                cy={item.cy}
                r={item.r}
                fill={item.fill}
                className="rp-dust"
                style={{ animationDelay: item.delay, animationDuration: item.duration }}
              />
            ))}
            {scene.glowDust.map((item, i) => (
              <circle
                key={`g-${i}`}
                cx={item.cx}
                cy={item.cy}
                r={item.r}
                fill={item.fill}
                className="rp-spark"
                style={{ animationDelay: item.delay, animationDuration: item.duration }}
              />
            ))}
          </g>

          <g>
            <circle cx={C} cy={C} r={224} fill="url(#rp-core-glow)" className="rp-core-glow" />
            <circle cx={C} cy={C} r={58} className="rp-core-ring" />
            <circle cx={C} cy={C} r={42} fill="url(#rp-core-bright)" className="rp-core-bright" />
            <text x={C} y={C + 16} textAnchor="middle" className="rp-core-r">
              R
            </text>
          </g>

          <g className="rp-filaments-front">
            {scene.frontFilaments.map((f, i) => (
              <path
                key={i}
                d={f.d}
                className="rp-filament-front"
                stroke={f.stroke}
                strokeWidth={f.width}
                style={{ animationDelay: f.delay, animationDuration: f.duration }}
              />
            ))}
          </g>

          <g>
            {scene.spokes.map((spoke, i) => (
              <g key={i}>
                <path
                  d={spoke.d}
                  className="rp-spoke"
                  stroke={spoke.stroke}
                  strokeWidth={spoke.width}
                />
                <circle
                  cx={spoke.dotX}
                  cy={spoke.dotY}
                  r={spoke.dotR}
                  fill={spoke.dotFill}
                  className="rp-spark"
                  style={{ animationDelay: spoke.dotDelay }}
                />
              </g>
            ))}
            {scene.sparks.map((spark, i) => (
              <circle
                key={`s-${i}`}
                cx={spark.cx}
                cy={spark.cy}
                r={spark.r}
                fill={spark.fill}
                className="rp-spark"
                style={{ animationDelay: spark.delay, animationDuration: spark.duration }}
              />
            ))}
          </g>

          <g>
            {scene.feeds.map((feed, i) => (
              <path
                key={i}
                d={feed.d}
                className="rp-feed"
                style={{ animationDelay: feed.delay, animationDuration: feed.duration }}
              />
            ))}
            {scene.webs.map((web, i) => (
              <path key={`w-${i}`} d={web} className="rp-web" />
            ))}
          </g>

          <g>
            {MICRO_NODES.map(([x, y], idx) => {
              const filled = idx % 4 === 3;
              const r = 7 + (idx % 3) * 1.5;
              return (
                <g key={idx} transform={`translate(${x} ${y})`}>
                  <circle r={r + 7} fill="url(#rp-node-halo)" opacity={filled ? 0.6 : 0.26} />
                  <circle
                    r={r}
                    fill={filled ? "rgba(2,132,199,.92)" : "rgba(255,255,255,.96)"}
                    stroke={filled ? "#0369a1" : "rgba(2,132,199,.62)"}
                    strokeWidth={1.3}
                    className="rp-micro-ring"
                  />
                  {!filled ? (
                    <text y={2.6} className="rp-micro-num">
                      {String(idx + 7).padStart(2, "0")}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </g>

          <g>
            {NODE_SLOTS.map((slot, index) => {
              const node = view.nodes[index]!;
              const width = chipWidth(node.chip);
              return (
                <g
                  key={node.id}
                  transform={`translate(${slot.x} ${slot.y})`}
                  className={node.active ? "rp-node rp-active" : "rp-node"}
                >
                  <circle r={44} className="rp-node-halo" fill="url(#rp-node-halo)" />
                  <circle r={22} className="rp-node-pulse" />
                  <circle
                    r={22}
                    className="rp-node-ring"
                    fill="#0b2a38"
                    stroke="#0ea5e9"
                    strokeWidth={2}
                  />
                  <circle r={15.5} className="rp-node-inner" />
                  <text y={5} className="rp-node-num">
                    {node.id}
                  </text>
                  <g transform={`translate(${slot.dx} ${slot.dy})`}>
                    <rect
                      x={-9}
                      y={-12}
                      width={width}
                      height={24}
                      rx={7}
                      className="rp-chip-rect"
                    />
                    <text y={3.5} className="rp-chip-text">
                      {node.chip}
                    </text>
                  </g>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}
