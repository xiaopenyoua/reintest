import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  ChevronRight,
  CircleCheck,
  ExternalLink,
  FolderKanban,
  Gauge,
  Layers,
  PlayCircle,
  RefreshCw,
  X,
} from "lucide-react";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";
import { useAppNavigate } from "../useAppNavigate";
import { ProjectConstellation, type ThemeMode } from "../components/ProjectConstellation";
import type {
  DashboardData,
  DashboardProject,
  DashboardRun,
  DashboardRunCase,
  DashboardRunCasesResponse,
  DashboardSession,
  DashboardTrendPoint,
} from "../dashboard-types";
import "../home-dashboard.css";

const POLL_MS = 2000;
const CACHE_KEY_PREFIX = "reintest.home.dashboard.v3:";
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const BROWSER_TIMEZONE = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
})();

type Selection =
  | { kind: "project"; id: string }
  | { kind: "run"; id: string };

const fmtInt = (value: number) => Math.round(value).toLocaleString("zh-CN");
const fmtPercent = (value: number) => `${Math.round(value)}%`;

function relTime(iso: string | null | undefined, now: number): string {
  if (!iso) return "—";
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return "—";
  const diff = now - time;
  if (diff < 8000) return "刚刚";
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return `${seconds} 秒前`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function fmtDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

function projectStatusLabel(status: string): string {
  return { draft: "草稿", created: "已创建", archived: "已归档" }[status] ?? status;
}

function execStatusLabel(status: string): string {
  return (
    { dispatching: "调度中", running: "运行中", completed: "已完成", failed: "失败", cancelled: "已取消" }[
      status
    ] ?? status
  );
}

function sourceLabel(source: string): string {
  return (
    {
      manual: "手动运行",
      selected: "选中运行",
      heal: "修复验证",
      plan_apply: "计划应用",
      rerun: "重跑",
      schedule: "定时任务",
      list: "测试清单",
      api: "API",
    }[source] ?? (source || "运行")
  );
}

function failureLabel(key: string): string {
  return (
    {
      agent_error: "Agent 异常",
      test_fragility: "用例脆弱",
      environment_issue: "环境问题",
      product_defect: "产品缺陷",
      script_error: "脚本错误",
      generation_error: "生成失败",
      syntax_error: "语法错误",
      likely_flaky: "疑似抖动",
      case_intent: "用例意图",
      script_issue: "脚本问题",
    }[key] ?? key
  );
}

function eventTypeLabel(type: string | null): string {
  if (!type) return "活动";
  return (
    {
      run_started: "对话开始",
      run_finished: "对话结束",
      agent_run_started: "Agent 启动",
      agent_run_finished: "Agent 结束",
      pending_created: "等待确认",
      pending_result: "确认结果",
      plan_proposal: "计划提案",
      message: "消息",
      tool_start: "工具调用",
      tool_end: "工具完成",
      skill_loaded: "加载 Skill",
      browser_step: "页面操作",
      user_message: "用户消息",
    }[type] ?? type
  );
}

function caseStatusLabel(status: string): string {
  return (
    { pending: "等待", running: "运行中", passed: "通过", failed: "失败", skipped: "跳过" }[status] ??
    status
  );
}

function briefError(error: string | null, signature: string | null): string {
  if (!error) return signature ?? "";
  const lines = error
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length <= 2 && error.length <= 240) return error;
  const interesting = [...lines]
    .reverse()
    .find((line) => /(?:Error|Exception|Timeout|Assertion|assert|失败|超时)/i.test(line));
  const picked = interesting ?? lines[lines.length - 1] ?? error;
  return picked.length > 240 ? `${picked.slice(0, 240)}…` : picked;
}

function liveCaseStatus(phase: string): string {
  if (phase === "passed" || phase === "failed" || phase === "skipped" || phase === "running") {
    return phase;
  }
  return "pending";
}

function toolLabel(toolName: string): string {
  return (
    {
      create_project: "创建项目",
      update_environment: "更新环境",
      request_secret: "录入凭据",
      create_test_cases: "提交测试用例",
      update_test_cases: "修改测试用例",
      save_test_code: "保存脚本",
      AskUserQuestion: "向用户提问",
    }[toolName] ?? (toolName || "确认操作")
  );
}

function readDocumentTheme(): ThemeMode {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function useDocumentTheme(): ThemeMode {
  const [theme, setTheme] = useState<ThemeMode>(readDocumentTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readDocumentTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function activatable(handler: () => void) {
  return {
    role: "button" as const,
    tabIndex: 0,
    onClick: handler,
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handler();
      }
    },
  };
}

function findRun(data: DashboardData, runId: string): DashboardRun | null {
  const direct = data.executions.find((item) => item.id === runId);
  if (direct) return direct;
  for (const project of data.projects) {
    if (project.activeExecution?.id === runId) return project.activeExecution;
    if (project.latestRun?.id === runId) return project.latestRun;
  }
  return null;
}

interface DashboardCache {
  savedAt: number;
  data: DashboardData;
}

function readDashboardCache(workspaceId: string): DashboardCache | null {
  try {
    const raw = window.localStorage.getItem(`${CACHE_KEY_PREFIX}${workspaceId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DashboardCache;
    if (!parsed || typeof parsed.savedAt !== "number" || !parsed.data) return null;
    if (!parsed.data.summary || !parsed.data.quality || !Array.isArray(parsed.data.quality.trend)) {
      return null;
    }
    if (Date.now() - parsed.savedAt > CACHE_MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeDashboardCache(workspaceId: string, data: DashboardData): void {
  try {
    window.localStorage.setItem(
      `${CACHE_KEY_PREFIX}${workspaceId}`,
      JSON.stringify({ savedAt: Date.now(), data } satisfies DashboardCache),
    );
  } catch {
    // localStorage may be unavailable (private mode / quota); caching is best-effort.
  }
}

function AnimatedNumber({
  value,
  format,
}: {
  value: number | null;
  format: (value: number) => string;
}) {
  const [display, setDisplay] = useState<number | null>(value);
  const previousRef = useRef<number | null>(value);

  useEffect(() => {
    if (value == null) {
      setDisplay(null);
      previousRef.current = null;
      return;
    }
    const from = previousRef.current;
    previousRef.current = value;
    if (from == null || from === value) {
      setDisplay(value);
      return;
    }
    let raf = 0;
    const started = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - started) / 650);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (value - from) * eased);
      if (progress < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  if (value == null || display == null) return <>—</>;
  return <>{format(display)}</>;
}

function Sparkline({ values }: { values: Array<number | null> }) {
  const points = values
    .map((value, index) => ({ value, index }))
    .filter((point): point is { value: number; index: number } => point.value != null);
  if (points.length < 2) return null;
  const width = 64;
  const height = 22;
  const pad = 2;
  const x = (index: number) => pad + (index / Math.max(1, values.length - 1)) * (width - pad * 2);
  const y = (value: number) => height - pad - (Math.max(0, Math.min(100, value)) / 100) * (height - pad * 2);
  const path = points
    .map((point, i) => `${i === 0 ? "M" : "L"}${x(point.index).toFixed(1)} ${y(point.value).toFixed(1)}`)
    .join(" ");
  const last = points[points.length - 1]!;
  return (
    <svg className="dash-spark" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(last.index)} cy={y(last.value)} r="2.2" fill="currentColor" />
    </svg>
  );
}

function KpiCard({
  label,
  value,
  sub,
  tone,
  icon,
  format = fmtInt,
  hot = false,
  wide = false,
  delta = null,
  spark = null,
}: {
  label: string;
  value: number | null;
  sub: ReactNode;
  tone: "blue" | "cyan" | "violet" | "green" | "amber" | "rose";
  icon: ReactNode;
  format?: (value: number) => string;
  hot?: boolean;
  wide?: boolean;
  delta?: { text: string; tone: "good" | "bad" | "flat" } | null;
  spark?: Array<number | null> | null;
}) {
  return (
    <article className={`dash-kpi ${hot ? "is-hot" : ""} ${wide ? "is-wide" : ""}`} data-tone={tone}>
      <div className="dash-kpi-top">
        <span className="dash-kpi-label">{label}</span>
        <span className="dash-kpi-glyph">{icon}</span>
      </div>
      <div className="dash-kpi-value-row">
        <span className="dash-kpi-value">
          <AnimatedNumber value={value} format={format} />
        </span>
        {spark ? <Sparkline values={spark} /> : null}
      </div>
      <div className="dash-kpi-sub">{sub}</div>
      {delta ? <div className={`dash-kpi-delta is-${delta.tone}`}>{delta.text}</div> : null}
    </article>
  );
}

function ProgressBar({ progress }: { progress: DashboardRun["progress"] }) {
  const total = progress.total || 0;
  if (!total) {
    return (
      <div className="dash-bar">
        <span className="dash-seg-pending" style={{ width: "100%" }} />
      </div>
    );
  }
  const width = (count: number): string =>
    `${Math.max(0, Math.min(100, (count / total) * 100)).toFixed(2)}%`;
  return (
    <div className="dash-bar">
      {progress.passed ? <span className="dash-seg-pass" style={{ width: width(progress.passed) }} /> : null}
      {progress.failed ? <span className="dash-seg-fail" style={{ width: width(progress.failed) }} /> : null}
      {progress.skipped ? <span className="dash-seg-skip" style={{ width: width(progress.skipped) }} /> : null}
      {progress.running ? <span className="dash-seg-run" style={{ width: width(progress.running) }} /> : null}
      {progress.pending ? (
        <span className="dash-seg-pending" style={{ width: width(progress.pending) }} />
      ) : null}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`dash-status-badge is-${status}`}>
      <i />
      {execStatusLabel(status)}
    </span>
  );
}

function activeReasonBadges(project: DashboardProject): ReactNode {
  const badges: ReactNode[] = [];
  if (project.activeReasons.includes("session")) {
    badges.push(
      <span className="dash-badge is-session" key="session">
        对话中
      </span>,
    );
  }
  if (project.activeReasons.includes("execution")) {
    badges.push(
      <span className="dash-badge is-active" key="execution">
        运行测试
      </span>,
    );
  }
  return badges;
}

function TrendChart({ points }: { points: DashboardTrendPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 600;
  const height = 200;
  const padL = 38;
  const padR = 46;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const count = points.length;
  const x = (index: number) => padL + (count <= 1 ? plotW / 2 : (index / (count - 1)) * plotW);
  const y = (value: number) => padT + (1 - value / 100) * plotH;

  const segments: Array<Array<{ index: number; value: number }>> = [];
  let current: Array<{ index: number; value: number }> = [];
  points.forEach((point, index) => {
    if (point.passRate == null) {
      if (current.length) {
        segments.push(current);
        current = [];
      }
      return;
    }
    current.push({ index, value: point.passRate });
  });
  if (current.length) segments.push(current);

  const linePath = (segment: Array<{ index: number; value: number }>) =>
    segment
      .map((p, i) => `${i === 0 ? "M" : "L"} ${x(p.index).toFixed(1)} ${y(p.value).toFixed(1)}`)
      .join(" ");
  const areaPath = (segment: Array<{ index: number; value: number }>) => {
    const last = segment[segment.length - 1]!;
    const first = segment[0]!;
    return `${linePath(segment)} L ${x(last.index).toFixed(1)} ${y(0)} L ${x(first.index).toFixed(1)} ${y(0)} Z`;
  };

  const allPoints = points
    .map((point, index) => ({ index, value: point.passRate }))
    .filter((point): point is { index: number; value: number } => point.value != null);
  const last = allPoints[allPoints.length - 1] ?? null;
  const hovered = hover != null ? points[hover] ?? null : null;
  const hoverLeft = hover != null ? (x(hover) / width) * 100 : 0;

  const handleMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const px = ((event.clientX - rect.left) / rect.width) * width;
    let nearest = 0;
    let best = Infinity;
    for (let i = 0; i < count; i += 1) {
      const distance = Math.abs(x(i) - px);
      if (distance < best) {
        best = distance;
        nearest = i;
      }
    }
    setHover(nearest);
  };

  return (
    <div className="dash-trend">
      <svg
        className="dash-trend-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="近 7 天每日通过率趋势"
        onMouseMove={handleMove}
        onMouseLeave={() => setHover(null)}
      >
        {[0, 50, 100].map((tick) => (
          <g key={tick}>
            <line x1={padL} x2={width - padR} y1={y(tick)} y2={y(tick)} className="dash-trend-grid" />
            <text x={padL - 8} y={y(tick) + 3} textAnchor="end" className="dash-trend-axis">
              {tick}%
            </text>
          </g>
        ))}
        {points.map((point, index) => (
          <text
            key={point.date}
            x={x(index)}
            y={height - 8}
            textAnchor="middle"
            className="dash-trend-axis"
          >
            {point.date.slice(5)}
          </text>
        ))}
        {segments.map((segment, index) => (
          <g key={index}>
            <path d={areaPath(segment)} className="dash-trend-area" />
            <path d={linePath(segment)} className="dash-trend-line" />
          </g>
        ))}
        {allPoints.map((point) => (
          <circle
            key={point.index}
            cx={x(point.index)}
            cy={y(point.value)}
            r={hover === point.index ? 5 : 4}
            className="dash-trend-dot"
          />
        ))}
        {last ? (
          <text x={x(last.index) + 8} y={y(last.value) + 4} className="dash-trend-endlabel">
            {last.value}%
          </text>
        ) : null}
        {hover != null ? (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={padT}
            y2={y(0)}
            className="dash-trend-cross"
          />
        ) : null}
      </svg>
      {hovered && hover != null ? (
        <div
          className="dash-trend-tip"
          style={{ left: `${Math.min(88, Math.max(12, hoverLeft))}%` }}
        >
          <strong>{hovered.date}</strong>
          <span>{hovered.passRate == null ? "无结果" : `通过率 ${hovered.passRate}%`}</span>
          <span>
            通过 {hovered.passed} · 失败 {hovered.failed}
            {hovered.skipped ? ` · 跳过 ${hovered.skipped}` : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function niceCeil(value: number): number {
  if (value <= 4) return Math.max(2, Math.ceil(value / 2) * 2);
  const exponent = Math.pow(10, Math.floor(Math.log10(value)));
  const fraction = value / exponent;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  const scaled = nice * exponent;
  return scaled % 2 === 0 ? scaled : scaled + 1;
}

function topRoundedBarPath(x: number, top: number, width: number, height: number, radius = 4): string {
  const r = Math.min(radius, width / 2, height);
  return [
    `M ${x} ${top + height}`,
    `L ${x} ${top + r}`,
    `Q ${x} ${top} ${x + r} ${top}`,
    `L ${x + width - r} ${top}`,
    `Q ${x + width} ${top} ${x + width} ${top + r}`,
    `L ${x + width} ${top + height}`,
    "Z",
  ].join(" ");
}

function TrendVolumeChart({ points }: { points: DashboardTrendPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 460;
  const height = 200;
  const padL = 34;
  const padR = 8;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const count = points.length;
  const maxTotal = points.reduce(
    (max, point) => Math.max(max, point.passed + point.failed + point.skipped),
    0,
  );
  const scaleMax = niceCeil(Math.max(1, maxTotal));
  const y = (value: number) => padT + (1 - value / scaleMax) * plotH;
  const band = plotW / Math.max(1, count);
  const barW = Math.min(24, band * 0.52);
  const centerX = (index: number) => padL + band * (index + 0.5);
  const ticks = [0, scaleMax / 2, scaleMax];
  const hovered = hover != null ? points[hover] ?? null : null;
  const hoverLeft = hover != null ? (centerX(hover) / width) * 100 : 0;

  return (
    <div className="dash-trend">
      <svg
        className="dash-trend-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="近 7 天每日结果数量（通过 / 失败 / 跳过）"
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={padL} x2={width - padR} y1={y(tick)} y2={y(tick)} className="dash-trend-grid" />
            <text x={padL - 8} y={y(tick) + 3} textAnchor="end" className="dash-trend-axis">
              {Math.round(tick)}
            </text>
          </g>
        ))}
        {points.map((point, index) => (
          <text
            key={point.date}
            x={centerX(index)}
            y={height - 8}
            textAnchor="middle"
            className="dash-trend-axis"
          >
            {point.date.slice(5)}
          </text>
        ))}
        {points.map((point, index) => {
          const segments = [
            { key: "passed", value: point.passed, className: "dash-vol-pass" },
            { key: "failed", value: point.failed, className: "dash-vol-fail" },
            { key: "skipped", value: point.skipped, className: "dash-vol-skip" },
          ].filter((segment) => segment.value > 0);
          let cumulative = 0;
          return (
            <g key={point.date}>
              <rect
                x={padL + band * index}
                y={padT}
                width={band}
                height={plotH}
                className={`dash-vol-hit ${hover === index ? "is-hover" : ""}`}
                onMouseEnter={() => setHover(index)}
              />
              {segments.map((segment, segIndex) => {
                const bottom = y(cumulative) - (segIndex > 0 ? 2 : 0);
                cumulative += segment.value;
                const top = y(cumulative);
                const segmentHeight = Math.max(1, bottom - top);
                const x = centerX(index) - barW / 2;
                const isTop = segIndex === segments.length - 1;
                return isTop && segmentHeight > 4 ? (
                  <path
                    key={segment.key}
                    d={topRoundedBarPath(x, top, barW, segmentHeight)}
                    className={segment.className}
                    pointerEvents="none"
                  />
                ) : (
                  <rect
                    key={segment.key}
                    x={x}
                    y={top}
                    width={barW}
                    height={segmentHeight}
                    className={segment.className}
                    pointerEvents="none"
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
      {hovered && hover != null ? (
        <div
          className="dash-trend-tip"
          style={{ left: `${Math.min(88, Math.max(12, hoverLeft))}%` }}
        >
          <strong>{hovered.date}</strong>
          <span>
            通过 {hovered.passed} · 失败 {hovered.failed}
          </span>
          <span>
            跳过 {hovered.skipped} · 合计{" "}
            {hovered.passed + hovered.failed + hovered.skipped}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function FailureClassChart({ items }: { items: Array<{ key: string; count: number }> }) {
  const top = items.slice(0, 6);
  if (!top.length) return null;
  const max = Math.max(1, ...top.map((item) => item.count));
  const sum = items.reduce((total, item) => total + item.count, 0) || max;
  return (
    <div className="dash-classchart" aria-label="近 7 天失败原因分布">
      {top.map((item) => {
        const share = Math.round((item.count / sum) * 100);
        return (
          <div
            className="dash-classchart-row"
            key={item.key}
            title={`${failureLabel(item.key)}：${item.count} 次，占已分类失败 ${share}%`}
          >
            <span className="dash-classchart-label">{failureLabel(item.key)}</span>
            <span className="dash-classchart-track" aria-hidden="true">
              <span
                className="dash-classchart-bar"
                style={{ width: `${Math.max(2, (item.count / max) * 100)}%` }}
              />
            </span>
            <span className="dash-classchart-value">
              <b>{item.count}</b>
              <em>{share}%</em>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function TrendTable({ points }: { points: DashboardTrendPoint[] }) {
  return (
    <table className="dash-trend-table">
      <thead>
        <tr>
          <th>日期</th>
          <th>通过</th>
          <th>失败</th>
          <th>跳过</th>
          <th>通过率</th>
        </tr>
      </thead>
      <tbody>
        {points.map((point) => (
          <tr key={point.date}>
            <td>{point.date}</td>
            <td>{point.passed}</td>
            <td>{point.failed}</td>
            <td>{point.skipped}</td>
            <td>{point.passRate == null ? "—" : `${point.passRate}%`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ExecutionRow({
  run,
  now,
  onOpen,
  compact = false,
  selected = false,
}: {
  run: DashboardRun;
  now: number;
  onOpen: () => void;
  compact?: boolean;
  selected?: boolean;
}) {
  const progress = run.progress;
  const liveCase = run.liveCases.find((item) => item.phase === "running") ?? run.liveCases[0];
  const failureTags = run.failureClasses.slice(0, 4);
  return (
    <div
      className={`dash-run-row ${run.active ? "is-active" : ""} ${selected ? "is-selected" : ""} ${compact ? "is-compact" : ""}`}
      {...activatable(onOpen)}
      aria-label={`查看运行详情 ${run.projectName ?? ""}`}
      aria-haspopup="dialog"
    >
      <div className="dash-run-main">
        <div className="dash-run-head">
          <StatusBadge status={run.status} />
          <strong className="dash-run-project" title={run.projectName ?? undefined}>
            {run.projectName ?? "—"}
          </strong>
          <span className="dash-chip is-subtle">{sourceLabel(run.runSource)}</span>
          {run.environmentName ? <span className="dash-chip is-subtle">{run.environmentName}</span> : null}
          <ChevronRight size={13} className="dash-row-chevron" />
        </div>
        <div className="dash-run-meta">
          <span className="dash-run-start">开始 {fmtDateTime(run.startedAt ?? run.createdAt)}</span>
          <span>{relTime(run.startedAt ?? run.createdAt, now)}</span>
          <span>{progress.total || run.expectedCount} 条用例</span>
          <span>{fmtDuration(run.durationMs)}</span>
          {run.active && liveCase ? (
            <span className="is-live">
              当前：{liveCase.label || liveCase.phase}
              {liveCase.stepIndex != null && liveCase.stepTotal != null
                ? ` (${liveCase.stepIndex}/${liveCase.stepTotal})`
                : ""}
            </span>
          ) : null}
        </div>
        <ProgressBar progress={progress} />
        <div className="dash-run-counts">
          <span className="is-ok">通过 {progress.passed}</span>
          <span className="is-bad">失败 {progress.failed}</span>
          <span className="is-cyan">运行 {progress.running}</span>
          <span>等待 {progress.pending}</span>
          {failureTags.length ? (
            <span className="dash-fc-wrap">
              {failureTags.map((item) => (
                <span className="dash-fc-tag" key={item.key}>
                  {failureLabel(item.key)} ×{item.count}
                </span>
              ))}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SessionRow({
  session,
  now,
  onOpen,
  compact = false,
}: {
  session: DashboardSession;
  now: number;
  onOpen?: () => void;
  compact?: boolean;
}) {
  const statusText = session.active
    ? "对话进行中"
    : session.pendingAction
      ? "等待确认"
      : session.status === "error"
        ? "异常"
        : session.status === "running" || session.status === "queued"
          ? "任务已结束"
          : "空闲";
  const className = `dash-session-row ${session.active ? "is-active" : ""} ${
    session.pendingAction ? "has-pending" : ""
  } ${onOpen ? "is-clickable" : ""} ${compact ? "is-compact" : ""}`;
  const content = (
    <>
      <span className={`dash-session-dot ${session.active ? "is-running" : ""}`} />
      <span className="dash-session-body">
        <span className="dash-session-title" title={session.title}>
          {session.title}
        </span>
        <span className="dash-session-meta">
          <span title={session.projectName ?? undefined}>{session.projectName ?? "未关联项目"}</span>
          <span>·</span>
          <span>{statusText}</span>
          {session.lastEventType ? (
            <>
              <span>·</span>
              <span>{eventTypeLabel(session.lastEventType)}</span>
            </>
          ) : null}
          <span className="dash-session-time">{relTime(session.lastActivityAt, now)}</span>
        </span>
        {session.pendingAction ? (
          <span className="dash-pending-chip">
            等待确认 · {toolLabel(session.pendingAction.toolName)}
          </span>
        ) : null}
      </span>
      {onOpen ? <ArrowUpRight size={13} className="dash-session-arrow" /> : null}
    </>
  );
  if (!onOpen) return <div className={className}>{content}</div>;
  return (
    <button type="button" className={className} onClick={onOpen} title="打开会话">
      {content}
    </button>
  );
}

function ProjectRow({
  project,
  now,
  onOpen,
}: {
  project: DashboardProject;
  now: number;
  onOpen: () => void;
}) {
  const run = project.activeExecution ?? project.latestRun;
  const progress = run?.progress;
  const stateBadge =
    project.activityState === "active" ? (
      <span className="dash-badge is-active">活跃</span>
    ) : project.activityState === "recent" ? (
      <span className="dash-badge is-recent">24h 活跃</span>
    ) : (
      <span className="dash-badge is-idle">空闲</span>
    );
  return (
    <article
      className={`dash-project-row ${project.active ? "is-active" : ""}`}
      {...activatable(onOpen)}
      aria-label={`查看项目 ${project.name}`}
    >
      <div className="dash-project-head">
        <div className="dash-project-title">
          <span className={`dash-project-dot is-${project.status}`} />
          <span className="dash-project-name" title={project.name}>
            {project.name}
          </span>
        </div>
        <div className="dash-project-badges">
          {activeReasonBadges(project)}
          {stateBadge}
          <ChevronRight size={13} className="dash-row-chevron" />
        </div>
      </div>
      <div className="dash-project-row-meta">
        <span>{fmtInt(project.caseCount)} 条用例</span>
        <span>·</span>
        {run && progress ? (
          <span>
            {execStatusLabel(run.status)} · 通过 {progress.passed} / 失败 {progress.failed}
          </span>
        ) : (
          <span>尚未运行测试</span>
        )}
        <span className="dash-project-row-time">
          {relTime(project.lastActivityAt ?? project.updatedAt, now)}
        </span>
      </div>
      {run && progress ? <ProgressBar progress={run.progress} /> : null}
    </article>
  );
}

function DrawerInfo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function ProjectDrawerContent({
  project,
  sessions,
  executions,
  now,
  onClose,
  onNavigate,
  onOpenRun,
}: {
  project: DashboardProject;
  sessions: DashboardSession[];
  executions: DashboardRun[];
  now: number;
  onClose: () => void;
  onNavigate: (path: string) => void;
  onOpenRun: (runId: string) => void;
}) {
  const execution = project.activeExecution;
  const envLink = project.baseUrl ? (
    <a href={project.baseUrl} target="_blank" rel="noreferrer">
      {project.baseUrl} <ExternalLink size={11} />
    </a>
  ) : (
    "未配置"
  );
  return (
    <>
      <div className="dash-drawer-head">
        <div className="dash-drawer-title">
          <h3 id="dash-drawer-title" title={project.name}>
            {project.name}
          </h3>
          <p>
            {project.workspaceName ?? "—"} · {projectStatusLabel(project.status)} ·{" "}
            {project.active ? "活跃中" : "当前空闲"}
          </p>
        </div>
        <button type="button" className="dash-icon-btn dash-drawer-close" onClick={onClose} aria-label="关闭">
          <X size={16} />
        </button>
      </div>
      <div className="dash-drawer-body">
        <div className="dash-drawer-actions">
          <button
            type="button"
            className="dash-btn is-primary"
            onClick={() => onNavigate(`/projects/${encodeURIComponent(project.id)}`)}
          >
            <FolderKanban size={14} /> 打开项目
          </button>
          <button
            type="button"
            className="dash-btn"
            onClick={() => onNavigate(`/projects/${encodeURIComponent(project.id)}/runs`)}
          >
            <PlayCircle size={14} /> 查看运行
          </button>
        </div>
        <div className="dash-detail-stats">
          <div className="dash-detail-stat">
            <span>用例</span>
            <b>{fmtInt(project.caseCount)}</b>
          </div>
          <div className="dash-detail-stat">
            <span>运行次数</span>
            <b>{fmtInt(project.runCount)}</b>
          </div>
          <div className="dash-detail-stat">
            <span>会话</span>
            <b>{project.sessionCount}</b>
          </div>
          <div className="dash-detail-stat">
            <span>环境</span>
            <b>{project.environmentCount}</b>
          </div>
        </div>
        <section className="dash-detail-section">
          <h4>基本信息</h4>
          <dl className="dash-kv">
            <DrawerInfo label="环境地址">{envLink}</DrawerInfo>
            <DrawerInfo label="创建者">{project.creatorName ?? "—"}</DrawerInfo>
            <DrawerInfo label="创建时间">{fmtDateTime(project.createdAt)}</DrawerInfo>
            <DrawerInfo label="最后活动">
              {fmtDateTime(project.lastActivityAt)} · {relTime(project.lastActivityAt, now)}
            </DrawerInfo>
            <DrawerInfo label="活跃原因">
              {project.activeReasons.length
                ? project.activeReasons
                    .map((reason) => (reason === "session" ? "会话对话中" : "测试运行中"))
                    .join("、")
                : "无"}
            </DrawerInfo>
          </dl>
        </section>
        {execution ? (
          <section className="dash-detail-section">
            <h4>正在运行的测试</h4>
            <ExecutionRow run={execution} now={now} onOpen={() => onOpenRun(execution.id)} compact />
          </section>
        ) : null}
        <section className="dash-detail-section">
          <h4>会话（{sessions.length}）</h4>
          {sessions.length ? (
            <div className="dash-session-list">
              {sessions.slice(0, 8).map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  now={now}
                  compact
                  onOpen={
                    session.projectId
                      ? () =>
                          onNavigate(
                            `/projects/${encodeURIComponent(session.projectId!)}/sessions/${encodeURIComponent(session.id)}`,
                          )
                      : undefined
                  }
                />
              ))}
            </div>
          ) : (
            <div className="dash-empty-state">该项目暂无会话</div>
          )}
        </section>
        <section className="dash-detail-section">
          <h4>最近运行（{executions.length}）</h4>
          {executions.length ? (
            <div className="dash-run-list">
              {executions.slice(0, 8).map((run) => (
                <ExecutionRow
                  key={run.id}
                  run={run}
                  now={now}
                  compact
                  onOpen={() => onOpenRun(run.id)}
                />
              ))}
            </div>
          ) : (
            <div className="dash-empty-state">该项目暂无运行记录</div>
          )}
        </section>
      </div>
    </>
  );
}

function RunDrawerContent({
  run,
  project,
  now,
  onClose,
  onNavigate,
  onOpenProject,
}: {
  run: DashboardRun;
  project: DashboardProject | null;
  now: number;
  onClose: () => void;
  onNavigate: (path: string) => void;
  onOpenProject: (projectId: string) => void;
}) {
  const progress = run.progress;
  const liveCase = run.liveCases.find((item) => item.phase === "running") ?? run.liveCases[0];
  const projectName = run.projectName ?? project?.name ?? "—";
  const [cases, setCases] = useState<DashboardRunCase[] | null>(null);
  const [casesLoading, setCasesLoading] = useState(true);
  const [casesError, setCasesError] = useState<string | null>(null);
  const [casesReloadKey, setCasesReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const response = await authFetch(
          `/api/v1/dashboard/executions/${encodeURIComponent(run.id)}`,
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as DashboardRunCasesResponse;
        if (cancelled) return;
        setCases(payload.cases ?? []);
        setCasesError(null);
        setCasesLoading(false);
      } catch (err) {
        if (cancelled) return;
        setCasesError(err instanceof Error ? err.message : String(err));
        setCasesLoading(false);
      }
      if (!cancelled && run.active) {
        timer = window.setTimeout(() => void load(), POLL_MS);
      }
    };
    setCasesLoading(true);
    setCasesError(null);
    setCases(null);
    void load();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [run.id, run.active, casesReloadKey]);

  const displayCases: DashboardRunCase[] = (() => {
    const list: DashboardRunCase[] = cases ? [...cases] : [];
    const seen = new Set(list.map((item) => item.caseKey));
    for (const live of run.liveCases) {
      if (seen.has(live.caseKey)) continue;
      seen.add(live.caseKey);
      list.push({
        id: `live-${live.caseKey}`,
        caseKey: live.caseKey,
        title: null,
        status: liveCaseStatus(live.phase),
        failureClass: null,
        failureError: null,
        failureSignature: null,
        durationMs: null,
        startedAt: null,
        finishedAt: null,
        retryCount: 0,
      });
    }
    const rank: Record<string, number> = { failed: 0, running: 1, pending: 2, skipped: 3, passed: 4 };
    return list.sort((a, b) => (rank[a.status] ?? 5) - (rank[b.status] ?? 5));
  })();
  return (
    <>
      <div className="dash-drawer-head">
        <div className="dash-drawer-title">
          <h3 id="dash-drawer-title" title={projectName}>
            测试运行 · {projectName}
          </h3>
          <p>
            {sourceLabel(run.runSource)} · {run.environmentName} · 开始于{" "}
            {fmtDateTime(run.startedAt ?? run.createdAt)}（{relTime(run.startedAt ?? run.createdAt, now)}）
          </p>
        </div>
        <button type="button" className="dash-icon-btn dash-drawer-close" onClick={onClose} aria-label="关闭">
          <X size={16} />
        </button>
      </div>
      <div className="dash-drawer-body">
        <div className="dash-drawer-actions">
          <button
            type="button"
            className="dash-btn is-primary"
            onClick={() =>
              onNavigate(
                `/projects/${encodeURIComponent(run.projectId)}/runs/${encodeURIComponent(run.id)}`,
              )
            }
          >
            <PlayCircle size={14} /> 打开运行
          </button>
          <button
            type="button"
            className="dash-btn"
            onClick={() => onOpenProject(run.projectId)}
          >
            <FolderKanban size={14} /> 查看项目
          </button>
        </div>
        <div className="dash-detail-stats">
          <div className="dash-detail-stat">
            <span>用例总数</span>
            <b>{progress.total || run.expectedCount}</b>
          </div>
          <div className="dash-detail-stat">
            <span>通过</span>
            <b className="is-ok">{progress.passed}</b>
          </div>
          <div className="dash-detail-stat">
            <span>失败</span>
            <b className="is-bad">{progress.failed}</b>
          </div>
          <div className="dash-detail-stat">
            <span>耗时</span>
            <b>{fmtDuration(run.durationMs)}</b>
          </div>
        </div>
        <section className="dash-detail-section">
          <h4>执行进度</h4>
          <div className="dash-run-progress-card">
            <div className="dash-run-head">
              <StatusBadge status={run.status} />
              <span className="dash-chip is-subtle">{sourceLabel(run.runSource)}</span>
              <span className="dash-chip is-subtle">{run.environmentName}</span>
            </div>
            <ProgressBar progress={progress} />
            <div className="dash-run-counts">
              <span className="is-ok">通过 {progress.passed}</span>
              <span className="is-bad">失败 {progress.failed}</span>
              <span className="is-cyan">运行 {progress.running}</span>
              <span>等待 {progress.pending}</span>
              {progress.skipped ? <span>跳过 {progress.skipped}</span> : null}
            </div>
            {run.failureClasses.length ? (
              <div className="dash-failure-list">
                {run.failureClasses.map((item) => (
                  <span className="dash-fc-tag" key={item.key}>
                    {failureLabel(item.key)} ×{item.count}
                  </span>
                ))}
              </div>
            ) : null}
            {liveCase ? (
              <div className="dash-live-case">
                <span className="dash-pulse-dot is-cyan" />
                <span>
                  {liveCase.label || liveCase.phase}
                  {liveCase.stepIndex != null && liveCase.stepTotal != null
                    ? ` (${liveCase.stepIndex}/${liveCase.stepTotal})`
                    : ""}
                </span>
              </div>
            ) : null}
          </div>
          {run.active && run.liveCases.length > 1 ? (
            <div className="dash-live-cases">
              {run.liveCases.slice(0, 8).map((item) => (
                <div className="dash-live-case-row" key={item.caseKey}>
                  <span>{item.label || item.phase}</span>
                  <span>
                    {item.stepIndex != null && item.stepTotal != null
                      ? `${item.stepIndex}/${item.stepTotal}`
                      : item.phase}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </section>
        <section className="dash-detail-section">
          <h4>
            用例明细（{displayCases.length}
            {run.expectedCount > displayCases.length ? ` / 预期 ${run.expectedCount}` : ""}）
          </h4>
          {casesLoading && !displayCases.length ? (
            <div className="dash-empty-state">正在读取用例明细…</div>
          ) : casesError && !displayCases.length ? (
            <div className="dash-empty-state">
              加载用例明细失败：{casesError}{" "}
              <button
                type="button"
                className="dash-link-btn"
                onClick={() => setCasesReloadKey((value) => value + 1)}
              >
                重试
              </button>
            </div>
          ) : displayCases.length ? (
            <div className="dash-case-list">
              {displayCases.map((item) => (
                <div className={`dash-case-row is-${item.status}`} key={item.id}>
                  <span className={`dash-case-status is-${item.status}`}>
                    {caseStatusLabel(item.status)}
                  </span>
                  <div className="dash-case-body">
                    <div className="dash-case-title" title={item.title ?? item.caseKey}>
                      {item.title ?? item.caseKey}
                    </div>
                    <div className="dash-case-meta">
                      <span className="dash-case-id">
                        用例 ID：<span className="dash-mono">{item.caseKey}</span>
                      </span>
                      {item.durationMs != null ? <span>{fmtDuration(item.durationMs)}</span> : null}
                      {item.retryCount ? <span>重试 {item.retryCount}</span> : null}
                      {item.failureClass ? (
                        <span className="dash-fc-tag">{failureLabel(item.failureClass)}</span>
                      ) : null}
                    </div>
                    {item.failureError || item.failureSignature ? (
                      <div
                        className="dash-case-error"
                        title={item.failureError ?? item.failureSignature ?? ""}
                      >
                        {briefError(item.failureError, item.failureSignature)}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="dash-empty-state">该运行暂无用例结果</div>
          )}
        </section>
        <section className="dash-detail-section">
          <h4>运行信息</h4>
          <dl className="dash-kv">
            <DrawerInfo label="运行 ID">
              <span className="dash-mono">{run.id}</span>
            </DrawerInfo>
            <DrawerInfo label="项目">
              {project ? (
                <button
                  type="button"
                  className="dash-link-btn"
                  onClick={() => onOpenProject(project.id)}
                >
                  {project.name}
                </button>
              ) : (
                projectName
              )}
            </DrawerInfo>
            <DrawerInfo label="来源">{sourceLabel(run.runSource)}</DrawerInfo>
            <DrawerInfo label="环境">{run.environmentName}</DrawerInfo>
            <DrawerInfo label="开始时间">
              {fmtDateTime(run.startedAt ?? run.createdAt)}
            </DrawerInfo>
            <DrawerInfo label="结束时间">{fmtDateTime(run.finishedAt)}</DrawerInfo>
            <DrawerInfo label="耗时">{fmtDuration(run.durationMs)}</DrawerInfo>
          </dl>
        </section>
      </div>
    </>
  );
}

function DashboardSkeleton() {
  return (
    <div className="dash-skeleton" aria-busy="true">
      <span className="dash-sr-only">正在加载看板数据…</span>
      <div className="dash-kpi-grid">
        {Array.from({ length: 6 }).map((_, index) => (
          <div className="dash-kpi dash-skel-card" key={index} aria-hidden="true">
            <span className="dash-skel is-label" />
            <span className="dash-skel is-value" />
            <span className="dash-skel is-sub" />
          </div>
        ))}
      </div>
      <div className="dash-main-grid">
        <div className="dash-col-main">
          <div className="dash-panel dash-skel-panel" aria-hidden="true">
            <span className="dash-skel is-title" />
            {Array.from({ length: 5 }).map((_, index) => (
              <span className="dash-skel is-row" key={index} />
            ))}
          </div>
          <div className="dash-panel dash-skel-panel" aria-hidden="true">
            <span className="dash-skel is-title" />
            <span className="dash-skel is-chart" />
          </div>
        </div>
        <div className="dash-col-side">
          <div className="dash-panel dash-skel-panel" aria-hidden="true">
            <span className="dash-skel is-title" />
            {Array.from({ length: 3 }).map((_, index) => (
              <span className="dash-skel is-row" key={index} />
            ))}
          </div>
          <div className="dash-panel dash-skel-panel" aria-hidden="true">
            <span className="dash-skel is-title" />
            <span className="dash-skel is-chart is-short" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function HomePage() {
  const appData = useAppData();
  const navigate = useAppNavigate();
  const workspaceId = appData.activeWorkspaceId;
  const workspaceName =
    appData.workspaces.find((workspace) => workspace.workspaceId === workspaceId)?.name ?? null;
  const theme = useDocumentTheme();
  const now = useNow(1000);

  const [dashboard, setDashboard] = useState<DashboardData | null>(() =>
    workspaceId ? readDashboardCache(workspaceId)?.data ?? null : null,
  );
  const [loading, setLoading] = useState(() => !(workspaceId && readDashboardCache(workspaceId)));
  const [error, setError] = useState<string | null>(null);
  const [lastOkAt, setLastOkAt] = useState<number | null>(() =>
    workspaceId ? readDashboardCache(workspaceId)?.savedAt ?? null : null,
  );
  const [syncedOnce, setSyncedOnce] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [trendView, setTrendView] = useState<"chart" | "table">("chart");

  // Switch workspace: show that workspace's cached snapshot immediately (if any)
  // and let the polling loop refresh it in the background.
  useEffect(() => {
    setSelection(null);
    setError(null);
    setSyncedOnce(false);
    if (!workspaceId) {
      setDashboard(null);
      setLoading(true);
      return;
    }
    const cached = readDashboardCache(workspaceId);
    setDashboard(cached?.data ?? null);
    setLastOkAt(cached?.savedAt ?? null);
    setLoading(!cached);
  }, [workspaceId]);

  useEffect(() => {
    if (appData.isPreview || !workspaceId) return;
    let cancelled = false;
    let inFlight = false;
    let timer: number | undefined;
    let abortController: AbortController | null = null;
    const tick = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      abortController = new AbortController();
      const timeout = window.setTimeout(() => abortController?.abort(), 12000);
      try {
        const response = await authFetch(
          `/api/v1/dashboard/overview?workspaceId=${encodeURIComponent(workspaceId)}&tz=${encodeURIComponent(BROWSER_TIMEZONE)}`,
          { signal: abortController.signal },
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as DashboardData;
        if (cancelled) return;
        setDashboard(payload);
        writeDashboardCache(workspaceId, payload);
        setLastOkAt(Date.now());
        setSyncedOnce(true);
        setError(null);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error && err.name === "AbortError"
            ? "请求超时"
            : err instanceof Error
              ? err.message
              : String(err);
        setError(message);
        setLoading(false);
      } finally {
        window.clearTimeout(timeout);
        abortController = null;
        inFlight = false;
        if (!cancelled && !document.hidden) {
          timer = window.setTimeout(() => void tick(), POLL_MS);
        }
      }
    };
    const kick = () => {
      if (cancelled || inFlight || document.hidden) return;
      if (timer) window.clearTimeout(timer);
      void tick();
    };
    void tick();
    const onVisibility = () => {
      if (document.hidden) {
        if (timer) window.clearTimeout(timer);
        return;
      }
      kick();
    };
    const onProjectUpdated = () => kick();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("reintest:project-updated", onProjectUpdated);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("reintest:project-updated", onProjectUpdated);
    };
  }, [workspaceId, appData.isPreview, refreshKey]);

  const drawerRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!selection) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const getFocusable = () => {
      const drawer = drawerRef.current;
      if (!drawer) return [] as HTMLElement[];
      return Array.from(
        drawer.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
    };
    const frame = requestAnimationFrame(() => {
      const drawer = drawerRef.current;
      const closeButton = drawer?.querySelector<HTMLButtonElement>(".dash-drawer-close");
      (closeButton ?? getFocusable()[0])?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelection(null);
        return;
      }
      if (event.key !== "Tab") return;
      const items = getFocusable();
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [selection]);

  const handleRefresh = () => {
    setRefreshing(true);
    setRefreshKey((value) => value + 1);
    window.setTimeout(() => setRefreshing(false), 700);
  };

  const openRun = (runId: string) => setSelection({ kind: "run", id: runId });
  const openProject = (projectId: string) => setSelection({ kind: "project", id: projectId });
  const openSession = (session: DashboardSession) => {
    if (!session.projectId) return;
    navigate(
      `/projects/${encodeURIComponent(session.projectId)}/sessions/${encodeURIComponent(session.id)}`,
    );
  };

  const syncPill = (() => {
    if (error) {
      return {
        className: "is-error",
        text: dashboard ? "同步中断 · 显示上次数据" : "连接失败，重试中",
        meta: null as string | null,
      };
    }
    if (!dashboard) {
      return { className: "is-pending", text: "正在连接", meta: null as string | null };
    }
    if (!syncedOnce) {
      return { className: "is-pending", text: "正在同步…", meta: null as string | null };
    }
    return {
      className: "is-ok",
      text: "实时同步",
      meta: lastOkAt ? relTime(new Date(lastOkAt).toISOString(), now) : null,
    };
  })();

  const renderBody = (): ReactNode => {
    if (appData.isPreview && !dashboard) {
      return <div className="dash-panel dash-notice">预览模式不加载实时看板数据。</div>;
    }
    if (!workspaceId) {
      if (appData.loading) return <DashboardSkeleton />;
      return (
        <div className="dash-panel dash-notice">还没有工作空间，请先在侧栏创建或切换工作区。</div>
      );
    }
    if (!dashboard) {
      if (loading) return <DashboardSkeleton />;
      return (
        <div className="dash-panel dash-notice is-error">
          <AlertTriangle size={18} /> 加载看板失败：{error ?? "未知错误"}
          <button type="button" className="dash-btn is-primary" onClick={handleRefresh}>
            <RefreshCw size={14} /> 重试
          </button>
        </div>
      );
    }

    const quality = dashboard.quality;
    const projects = dashboard.projects;
    const sessions = dashboard.sessions;
    const executions = dashboard.executions;
    const activeExecutions = executions.filter((run) => run.active);
    const activeSessions = sessions.filter((session) => session.active);
    const attentionSessions = sessions
      .filter((session) => session.active || session.pendingAction)
      .slice(0, 6);
    const totalCases = projects.reduce((sum, project) => sum + project.caseCount, 0);
    const sortedProjects = [...projects].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return new Date(b.lastActivityAt ?? b.updatedAt).getTime() - new Date(a.lastActivityAt ?? a.updatedAt).getTime();
    });
    const selectedProject =
      selection?.kind === "project" ? projects.find((project) => project.id === selection.id) ?? null : null;
    const selectedRun = selection?.kind === "run" ? findRun(dashboard, selection.id) : null;
    const selectedProjectRuns = selectedProject
      ? executions.filter((run) => run.projectId === selectedProject.id)
      : [];

    const delta =
      quality.current.passRate != null && quality.previous.passRate != null
        ? (() => {
            const diff = quality.current.passRate - quality.previous.passRate;
            if (diff === 0) return { text: `与前 ${quality.windowDays} 天持平`, tone: "flat" as const };
            return {
              text: `${diff > 0 ? "+" : ""}${diff}% 较前 ${quality.windowDays} 天`,
              tone: diff > 0 ? ("good" as const) : ("bad" as const),
            };
          })()
        : null;
    const latestFailureAt = quality.failures[0]?.createdAt ?? null;
    const trendHasData = quality.trend.some(
      (point) => point.passRate != null || point.passed + point.failed + point.skipped > 0,
    );
    const sceneSummary = `${projects.filter((project) => project.active).length} 个活跃 · ${projects.length} 个项目`;

    return (
      <>
        <section className="dash-kpi-grid">
          <KpiCard
            label={`近 ${quality.windowDays} 日通过率`}
            value={quality.current.passRate}
            format={fmtPercent}
            tone="green"
            icon={<Gauge size={13} />}
            wide
            sub={
              quality.current.passRate == null
                ? `近 ${quality.windowDays} 天暂无完成结果`
                : `通过 ${fmtInt(quality.current.passed)} · 失败 ${fmtInt(quality.current.failed)} 条结果`
            }
            delta={delta}
            spark={quality.trend.map((point) => point.passRate)}
          />
          <KpiCard
            label="失败用例"
            value={quality.current.failedCases}
            tone="rose"
            icon={<AlertTriangle size={13} />}
            hot={quality.current.failedCases > 0}
            sub={
              quality.current.failedCases > 0
                ? `共 ${fmtInt(quality.current.failedResults)} 次失败${latestFailureAt ? ` · 最近 ${relTime(latestFailureAt, now)}` : ""}`
                : `近 ${quality.windowDays} 天没有失败用例`
            }
          />
          <KpiCard
            label="疑似不稳定"
            value={quality.current.flakyCount}
            tone="amber"
            icon={<Activity size={13} />}
            sub={
              quality.current.flakyCount > 0
                ? `近 ${quality.windowDays} 天既有通过又有失败`
                : `近 ${quality.windowDays} 天无不稳定用例`
            }
          />
          <KpiCard
            label="运行中测试"
            value={dashboard.summary.executions.active}
            tone="cyan"
            icon={<PlayCircle size={13} />}
            hot={dashboard.summary.executions.active > 0}
            sub={`共 ${fmtInt(dashboard.summary.executions.total)} 次运行 · 近 ${quality.windowDays} 天 ${fmtInt(quality.current.runs)} 次`}
          />
          <KpiCard
            label="等待确认"
            value={dashboard.summary.sessions.pendingApproval}
            tone="violet"
            icon={<BellRing size={13} />}
            hot={dashboard.summary.sessions.pendingApproval > 0}
            sub={`${activeSessions.length} 个进行中会话 · 共 ${dashboard.summary.sessions.total} 个`}
          />
          <KpiCard
            label="用例总数"
            value={totalCases}
            tone="blue"
            icon={<Layers size={13} />}
            sub={`${projects.length} 个项目 · ${dashboard.summary.projects.active} 个活跃`}
          />
        </section>

        <div className="dash-main-grid">
          <div className="dash-col-main">
            <section className="dash-panel">
              <div className="dash-section-head">
                <div>
                  <h2>运行趋势</h2>
                  <p>近 {quality.windowDays} 天每日通过率与结果数量</p>
                </div>
                <div className="dash-seg-toggle" role="group" aria-label="趋势显示方式">
                  <button
                    type="button"
                    className={trendView === "chart" ? "is-active" : ""}
                    aria-pressed={trendView === "chart"}
                    onClick={() => setTrendView("chart")}
                  >
                    图表
                  </button>
                  <button
                    type="button"
                    className={trendView === "table" ? "is-active" : ""}
                    aria-pressed={trendView === "table"}
                    onClick={() => setTrendView("table")}
                  >
                    表格
                  </button>
                </div>
              </div>
              {trendHasData ? (
                trendView === "chart" ? (
                  <div className="dash-trend-pair">
                    <div className="dash-chart-block">
                      <div className="dash-chart-title">每日通过率</div>
                      <TrendChart points={quality.trend} />
                    </div>
                    <div className="dash-chart-block">
                      <div className="dash-chart-title-row">
                        <span className="dash-chart-title">每日结果数量</span>
                        <span className="dash-chart-legend">
                          <span>
                            <i className="is-pass" />
                            通过
                          </span>
                          <span>
                            <i className="is-fail" />
                            失败
                          </span>
                          <span>
                            <i className="is-skip" />
                            跳过
                          </span>
                        </span>
                      </div>
                      <TrendVolumeChart points={quality.trend} />
                    </div>
                  </div>
                ) : (
                  <TrendTable points={quality.trend} />
                )
              ) : (
                <div className="dash-empty-state">
                  近 {quality.windowDays} 天暂无通过 / 失败结果
                </div>
              )}
            </section>

            <section className="dash-panel">
              <div className="dash-section-head">
                <div>
                  <h2>需要关注</h2>
                  <p>近 {quality.windowDays} 天失败用例，按最近失败时间排序</p>
                </div>
                <span className="dash-chip">
                  {fmtInt(quality.current.failedResults)} 次失败 · {fmtInt(quality.current.failedCases)} 条用例
                </span>
              </div>
              {quality.failureClasses.length ? (
                <div className="dash-failure-classes">
                  <div className="dash-chart-title">失败原因分布</div>
                  <FailureClassChart items={quality.failureClasses} />
                </div>
              ) : null}
              {quality.failures.length ? (
                <div className="dash-failure-rows">
                  {quality.failures.map((item) => (
                    <button
                      type="button"
                      className="dash-failure-row"
                      key={item.id}
                      onClick={() => openRun(item.executionId)}
                    >
                      <span className="dash-failure-main">
                        <span className="dash-failure-head">
                          <span className="dash-failure-project" title={item.projectName ?? undefined}>
                            {item.projectName ?? "—"}
                          </span>
                          <span className="dash-failure-title" title={item.title ?? item.caseKey}>
                            {item.title ?? item.caseKey}
                          </span>
                          {item.flaky ? <span className="dash-tag is-flaky">不稳定</span> : null}
                          {item.failureClass ? (
                            <span className="dash-tag is-class">{failureLabel(item.failureClass)}</span>
                          ) : null}
                        </span>
                        <span className="dash-failure-error" title={item.failureError ?? item.failureSignature ?? ""}>
                          {briefError(item.failureError, item.failureSignature) || "无错误摘要"}
                        </span>
                        <span className="dash-failure-meta">
                          <span className="dash-mono">{item.caseKey}</span>
                          {item.retryCount ? <span>重试 {item.retryCount}</span> : null}
                          <span>{relTime(item.createdAt, now)}</span>
                        </span>
                      </span>
                      <ChevronRight size={14} className="dash-row-chevron" />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="dash-empty-state is-ok">
                  <CircleCheck size={16} /> 近 {quality.windowDays} 天没有失败用例
                </div>
              )}
            </section>

            <section className="dash-panel">
              <div className="dash-section-head">
                <div>
                  <h2>最近运行</h2>
                  <p>最近的测试执行、通过 / 失败进度与失败分类</p>
                </div>
                <span className="dash-chip">
                  活跃 {dashboard.summary.executions.active} / 共 {fmtInt(dashboard.summary.executions.total)} 次
                </span>
              </div>
              {executions.length ? (
                <div className="dash-run-list dash-scroll-list">
                  {executions.map((run) => (
                    <ExecutionRow
                      key={run.id}
                      run={run}
                      now={now}
                      selected={selection?.kind === "run" && selection.id === run.id}
                      onOpen={() => openRun(run.id)}
                    />
                  ))}
                </div>
              ) : (
                <div className="dash-empty-state">还没有测试运行记录</div>
              )}
            </section>
          </div>

          <div className="dash-col-side">
            <section className="dash-panel">
              <div className="dash-section-head">
                <div>
                  <h2>进行中</h2>
                  <p>实时运行中的测试与等待确认的对话</p>
                </div>
                <span className="dash-chip is-live">
                  {activeExecutions.length} 运行 · {attentionSessions.length} 对话
                </span>
              </div>
              {activeExecutions.length || attentionSessions.length ? (
                <div className="dash-live-list">
                  {activeExecutions.slice(0, 3).map((run) => (
                    <ExecutionRow
                      key={run.id}
                      run={run}
                      now={now}
                      compact
                      onOpen={() => openRun(run.id)}
                    />
                  ))}
                  {attentionSessions.map((session) => (
                    <SessionRow
                      key={session.id}
                      session={session}
                      now={now}
                      compact
                      onOpen={session.projectId ? () => openSession(session) : undefined}
                    />
                  ))}
                </div>
              ) : (
                <div className="dash-empty-state">当前没有进行中的运行或对话</div>
              )}
            </section>

            <section className="dash-panel dash-orchard-panel">
              <div className="dash-section-head">
                <div>
                  <h2>项目果园</h2>
                  <p>每棵树是一个项目，点击果树查看详情</p>
                </div>
                <span className="dash-chip">{projects.length} 个项目</span>
              </div>
              <div className="dash-scene-card is-compact">
                <ProjectConstellation
                  projects={projects}
                  selectedId={selectedProject?.id ?? null}
                  theme={theme}
                  onSelect={openProject}
                />
                <div className="dash-scene-head">
                  <div className="dash-legend">
                    <span>
                      <i className="is-exec" />
                      运行测试
                    </span>
                    <span>
                      <i className="is-session" />
                      对话中
                    </span>
                    <span>
                      <i className="is-recent" />
                      24h 活跃
                    </span>
                    <span>
                      <i className="is-idle" />
                      空闲
                    </span>
                  </div>
                </div>
                <div className="dash-scene-foot">
                  <span>{sceneSummary}</span>
                  <span className="dash-hint">拖拽旋转 · 点击查看</span>
                </div>
              </div>
            </section>

            <section className="dash-panel">
              <div className="dash-section-head">
                <div>
                  <h2>疑似不稳定用例</h2>
                  <p>近 {quality.windowDays} 天同一用例既有通过又有失败</p>
                </div>
                <span className="dash-chip">{fmtInt(quality.current.flakyCount)} 条</span>
              </div>
              {quality.flaky.length ? (
                <>
                  <div className="dash-chart-legend dash-flaky-legend">
                    <span>
                      <i className="is-pass" />
                      通过
                    </span>
                    <span>
                      <i className="is-fail" />
                      失败
                    </span>
                  </div>
                  <div className="dash-flaky-rows">
                    {quality.flaky.map((item) => {
                      const total = item.passed + item.failed;
                      const passPct = total ? (item.passed / total) * 100 : 0;
                      return (
                        <div className="dash-flaky-row" key={`${item.projectId}-${item.caseKey}`}>
                          <div className="dash-flaky-head">
                            <span className="dash-flaky-project" title={item.projectName ?? undefined}>
                              {item.projectName ?? "—"}
                            </span>
                            <span className="dash-flaky-title" title={item.title ?? item.caseKey}>
                              {item.title ?? item.caseKey}
                            </span>
                          </div>
                          <div className="dash-flaky-body">
                            <div
                              className="dash-flaky-bar"
                              role="img"
                              aria-label={`通过 ${item.passed} 次，失败 ${item.failed} 次`}
                            >
                              <span className="dash-flaky-pass" style={{ width: `${passPct}%` }} />
                              <span className="dash-flaky-fail" style={{ width: `${100 - passPct}%` }} />
                            </div>
                            <span className="dash-flaky-counts">
                              <span className="is-ok">通过 {item.passed}</span>
                              <span className="is-bad">失败 {item.failed}</span>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {quality.current.flakyCount > quality.flaky.length ? (
                    <div className="dash-list-note">
                      仅显示失败次数最多的 {quality.flaky.length} 条
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="dash-empty-state is-ok">
                  <CircleCheck size={16} /> 近 {quality.windowDays} 天无同时通过 / 失败的用例
                </div>
              )}
            </section>

            <section className="dash-panel">
              <div className="dash-section-head">
                <div>
                  <h2>项目</h2>
                  <p>用例数量、最近运行与活跃状态</p>
                </div>
                <span className="dash-chip">{dashboard.summary.projects.active} 个活跃</span>
              </div>
              {sortedProjects.length ? (
                <div className="dash-project-list dash-scroll-list">
                  {sortedProjects.map((project) => (
                    <ProjectRow
                      key={project.id}
                      project={project}
                      now={now}
                      onOpen={() => openProject(project.id)}
                    />
                  ))}
                </div>
              ) : (
                <div className="dash-empty-state">
                  还没有项目。{" "}
                  <button type="button" className="dash-link-btn" onClick={() => navigate("/projects/new")}>
                    新建项目
                  </button>
                </div>
              )}
            </section>
          </div>
        </div>

        <footer className="dash-footer">
          <span>
            数据每 {POLL_MS / 1000} 秒刷新 · 通过率与失败按近 {quality.windowDays} 天统计 · 活跃判定窗口{" "}
            {Math.round(dashboard.freshnessWindowMs / 60000)} 分钟
          </span>
          <span>会话为私有数据，仅展示当前账号可见内容</span>
        </footer>

        {selection ? (
          <>
            <div className="dash-drawer-backdrop" aria-hidden="true" onClick={() => setSelection(null)} />
            <aside
              className="dash-drawer"
              ref={drawerRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="dash-drawer-title"
            >
              {selection.kind === "project" && selectedProject ? (
                <ProjectDrawerContent
                  project={selectedProject}
                  sessions={sessions.filter((session) => session.projectId === selectedProject.id)}
                  executions={(() => {
                    const list = [...selectedProjectRuns];
                    for (const extra of [selectedProject.activeExecution, selectedProject.latestRun]) {
                      if (extra && !list.some((run) => run.id === extra.id)) list.unshift(extra);
                    }
                    return list;
                  })()}
                  now={now}
                  onClose={() => setSelection(null)}
                  onNavigate={navigate}
                  onOpenRun={(runId) => setSelection({ kind: "run", id: runId })}
                />
              ) : selection.kind === "run" && selectedRun ? (
                <RunDrawerContent
                  run={selectedRun}
                  project={projects.find((project) => project.id === selectedRun.projectId) ?? null}
                  now={now}
                  onClose={() => setSelection(null)}
                  onNavigate={navigate}
                  onOpenProject={(projectId) => setSelection({ kind: "project", id: projectId })}
                />
              ) : (
                <>
                  <div className="dash-drawer-head">
                    <div className="dash-drawer-title">
                      <h3 id="dash-drawer-title">记录已不在当前视图</h3>
                      <p>请刷新或从列表重新打开</p>
                    </div>
                    <button
                      type="button"
                      className="dash-icon-btn dash-drawer-close"
                      onClick={() => setSelection(null)}
                      aria-label="关闭"
                    >
                      <X size={16} />
                    </button>
                  </div>
                  <div className="dash-drawer-body">
                    <div className="dash-empty-state">该记录可能已被新数据替换。</div>
                  </div>
                </>
              )}
            </aside>
          </>
        ) : null}
      </>
    );
  };

  return (
    <div className="dash-home">
      <header className="dash-topbar">
        <div className="dash-title-block">
          <h1>测试看板</h1>
          <p className="dash-sub">
            {workspaceName ? `当前工作区：${workspaceName} · ` : ""}
            通过率、失败与不稳定用例按近 7 天统计。
          </p>
        </div>
        {!appData.isPreview && workspaceId ? (
          <div className="dash-top-actions">
            <div className={`dash-live-pill ${syncPill.className}`}>
              <span className="dash-live-dot" />
              <span>{syncPill.text}</span>
              {syncPill.meta ? <span className="dash-live-meta">{syncPill.meta}</span> : null}
            </div>
            <button
              type="button"
              className={`dash-icon-btn ${refreshing ? "is-spinning" : ""}`}
              onClick={handleRefresh}
              title="立即刷新"
              aria-label="立即刷新"
            >
              <RefreshCw size={15} />
            </button>
          </div>
        ) : null}
      </header>
      {renderBody()}
    </div>
  );
}
