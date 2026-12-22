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
  ExternalLink,
  FolderKanban,
  Gauge,
  Layers,
  MessageSquare,
  PlayCircle,
  RefreshCw,
  X,
} from "lucide-react";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";
import { useAppNavigate } from "../useAppNavigate";
import { ProjectConstellation, type ThemeMode } from "../components/ProjectConstellation";
import type {
  DashboardActivity,
  DashboardData,
  DashboardProject,
  DashboardRun,
  DashboardRunCase,
  DashboardRunCasesResponse,
  DashboardSession,
} from "../dashboard-types";
import "../home-dashboard.css";

const POLL_MS = 2000;
const EXECUTION_LIMIT = 14;
const SESSION_LIMIT = 20;
const ACTIVITY_LIMIT = 18;

type FilterKey = "all" | "active" | "recent" | "draft";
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

function shortUrl(url: string | null): string {
  if (!url) return "";
  const cleaned = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return cleaned.length > 42 ? `${cleaned.slice(0, 40)}…` : cleaned;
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

function activatableChild(handler: () => void) {
  return {
    role: "button" as const,
    tabIndex: 0,
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      event.stopPropagation();
      handler();
    },
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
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

function KpiCard({
  label,
  value,
  sub,
  tone,
  icon,
  format = fmtInt,
  hot = false,
}: {
  label: string;
  value: number | null;
  sub: string;
  tone: "blue" | "cyan" | "violet" | "green" | "amber" | "rose";
  icon: ReactNode;
  format?: (value: number) => string;
  hot?: boolean;
}) {
  return (
    <article className={`dash-kpi ${hot ? "is-hot" : ""}`} data-tone={tone}>
      <div className="dash-kpi-top">
        <span className="dash-kpi-label">{label}</span>
        <span className="dash-kpi-glyph">{icon}</span>
      </div>
      <div className="dash-kpi-value">
        <AnimatedNumber value={value} format={format} />
      </div>
      <div className="dash-kpi-sub">{sub}</div>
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

function ProjectCard({
  project,
  selected,
  now,
  onOpen,
  onOpenRun,
}: {
  project: DashboardProject;
  selected: boolean;
  now: number;
  onOpen: () => void;
  onOpenRun: (runId: string) => void;
}) {
  const run = project.activeExecution ?? project.latestRun;
  const runStatus = run?.status ?? "";
  const lastAt = project.lastActivityAt ?? project.updatedAt;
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
      className={`dash-project-card ${project.active ? "is-active" : ""} ${selected ? "is-selected" : ""}`}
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
        </div>
      </div>
      <div className="dash-project-sub">
        {project.workspaceName ?? "—"} · {project.baseUrl ? shortUrl(project.baseUrl) : "未配置环境"} ·{" "}
        {project.creatorName ?? "—"}
      </div>
      <div className="dash-project-stats">
        <div>
          <span>用例</span>
          <b>{fmtInt(project.caseCount)}</b>
        </div>
        <div>
          <span>运行</span>
          <b>{fmtInt(project.runCount)}</b>
        </div>
        <div>
          <span>会话</span>
          <b>
            {project.sessionCount}
            {project.activeSessionCount ? <em> {project.activeSessionCount} 活跃</em> : null}
          </b>
        </div>
        <div>
          <span>更新</span>
          <b>{relTime(lastAt, now)}</b>
        </div>
      </div>
      {run ? (
        <div
          className="dash-project-run is-action"
          {...activatableChild(() => onOpenRun(run.id))}
          aria-label={`查看运行详情 ${run.projectName ?? project.name}`}
        >
          <div className="dash-project-run-head">
            <StatusBadge status={runStatus} />
            <span className="dash-project-run-meta">
              通过 {run.progress.passed} · 失败 {run.progress.failed} · 共{" "}
              {run.progress.total || run.expectedCount}
            </span>
            <span
              className="dash-project-run-time"
              title={`开始于 ${fmtDateTime(run.startedAt ?? run.createdAt)}`}
            >
              {relTime(run.finishedAt ?? run.createdAt, now)}
            </span>
            <ChevronRight size={13} className="dash-row-chevron" />
          </div>
          <ProgressBar progress={run.progress} />
        </div>
      ) : (
        <div className="dash-project-run is-empty">尚未运行测试</div>
      )}
    </article>
  );
}

function SpotCard({
  project,
  sessions,
  now,
  onOpen,
  onOpenSession,
  onOpenRun,
}: {
  project: DashboardProject;
  sessions: DashboardSession[];
  now: number;
  onOpen: () => void;
  onOpenSession: (session: DashboardSession) => void;
  onOpenRun: (runId: string) => void;
}) {
  const execution = project.activeExecution;
  const liveCase =
    execution?.liveCases.find((item) => item.phase === "running") ?? execution?.liveCases[0];
  const activeSessions = sessions.filter((session) => session.projectId === project.id && session.active);
  return (
    <article
      className="dash-spot-card"
      {...activatable(onOpen)}
      aria-label={`查看活跃项目 ${project.name}`}
    >
      <div className="dash-spot-head">
        <span className="dash-spot-name">{project.name}</span>
        <span className="dash-spot-badges">{activeReasonBadges(project)}</span>
      </div>
      <div className="dash-spot-meta">
        {project.workspaceName ?? "—"}
        {project.baseUrl ? ` · ${shortUrl(project.baseUrl)}` : ""}
      </div>
      <div className="dash-spot-body">
        {activeSessions.slice(0, 2).map((session) => (
          <div
            className="dash-spot-line is-action"
            key={session.id}
            {...activatableChild(() => onOpenSession(session))}
            aria-label={`打开会话 ${session.title}`}
          >
            <span className="dash-pulse-dot is-violet" />
            <span className="dash-spot-line-title" title={session.title}>
              {session.title}
            </span>
            <span className="dash-spot-line-tag">对话进行中 · {relTime(session.lastActivityAt, now)}</span>
            <ArrowUpRight size={13} className="dash-row-chevron" />
          </div>
        ))}
        {execution ? (
          <div
            className="dash-spot-run is-action"
            {...activatableChild(() => onOpenRun(execution.id))}
            aria-label={`查看运行详情 ${execution.projectName ?? project.name}`}
          >
            <div className="dash-spot-line">
              <span className="dash-pulse-dot is-cyan" />
              <span className="dash-spot-line-title">
                测试运行中 · {sourceLabel(execution.runSource)}
              </span>
              <span className="dash-spot-line-tag">
                {execution.progress.passed + execution.progress.failed + execution.progress.skipped}/
                {execution.progress.total || execution.expectedCount}
              </span>
            </div>
            <ProgressBar progress={execution.progress} />
            <div className="dash-mini-counts">
              <span className="is-ok">通过 {execution.progress.passed}</span>
              <span className="is-bad">失败 {execution.progress.failed}</span>
              <span>执行中 {execution.progress.running}</span>
              <span>等待 {execution.progress.pending}</span>
              {liveCase ? (
                <span className="is-live">
                  → {liveCase.label || liveCase.phase}
                  {liveCase.stepIndex != null && liveCase.stepTotal != null
                    ? ` (${liveCase.stepIndex}/${liveCase.stepTotal})`
                    : ""}
                </span>
              ) : null}
              <ChevronRight size={12} className="dash-row-chevron" />
            </div>
          </div>
        ) : null}
      </div>
    </article>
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
          <strong className="dash-run-project">{run.projectName ?? "—"}</strong>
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
          <span>{session.projectName ?? "未关联项目"}</span>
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

function ActivityRow({ item, now }: { item: DashboardActivity; now: number }) {
  return (
    <div className={`dash-activity-item is-${item.kind}`}>
      <span className="dash-act-dot" />
      <div className="dash-act-body">
        <div className="dash-act-title">{item.title}</div>
        {item.detail ? <div className="dash-act-detail">{item.detail}</div> : null}
        <div className="dash-act-meta">
          {item.projectName ?? "—"} · {relTime(item.at, now)}
        </div>
      </div>
    </div>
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
          <h3 id="dash-drawer-title">{project.name}</h3>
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
          <h3 id="dash-drawer-title">测试运行 · {projectName}</h3>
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

export function HomePage() {
  const appData = useAppData();
  const navigate = useAppNavigate();
  const workspaceId = appData.activeWorkspaceId;
  const workspaceName =
    appData.workspaces.find((workspace) => workspace.workspaceId === workspaceId)?.name ?? null;
  const theme = useDocumentTheme();
  const now = useNow(1000);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [lastOkAt, setLastOkAt] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [selection, setSelection] = useState<Selection | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    setDashboard(null);
    setLoading(true);
    setError(null);
    setSelection(null);
    setFilter("all");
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
      const started = performance.now();
      abortController = new AbortController();
      const timeout = window.setTimeout(() => abortController?.abort(), 12000);
      try {
        const response = await authFetch(
          `/api/v1/dashboard/overview?workspaceId=${encodeURIComponent(workspaceId)}`,
          { signal: abortController.signal },
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as DashboardData;
        if (cancelled) return;
        setDashboard(payload);
        setLastOkAt(Date.now());
        setLatency(Math.round(performance.now() - started));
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

  if (appData.isPreview && !dashboard) {
    return (
      <div className="dash-home">
        <div className="dash-panel dash-notice">预览模式不加载实时看板数据。</div>
      </div>
    );
  }

  if (!workspaceId) {
    if (appData.loading) {
      return (
        <div className="dash-home">
          <div className="dash-panel dash-notice is-loading">
            <RefreshCw size={18} className="dash-spin" /> 正在读取工作区…
          </div>
        </div>
      );
    }
    return (
      <div className="dash-home">
        <div className="dash-panel dash-notice">还没有工作空间，请先在侧栏创建或切换工作区。</div>
      </div>
    );
  }

  if (!dashboard && loading) {
    return (
      <div className="dash-home">
        <div className="dash-panel dash-notice is-loading">
          <RefreshCw size={18} className="dash-spin" /> 正在读取实时运行数据…
        </div>
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="dash-home">
        <div className="dash-panel dash-notice is-error">
          <AlertTriangle size={18} /> 加载看板失败：{error ?? "未知错误"}
          <button type="button" className="dash-btn is-primary" onClick={handleRefresh}>
            <RefreshCw size={14} /> 重试
          </button>
        </div>
      </div>
    );
  }

  const summary = dashboard.summary;
  const projects = dashboard.projects;
  const activeProjects = projects.filter((project) => project.active);
  const filteredProjects = projects.filter((project) => {
    if (filter === "active") return project.active;
    if (filter === "recent") return project.activityState === "active" || project.activityState === "recent";
    if (filter === "draft") return project.status === "draft";
    return true;
  });
  const sessions = dashboard.sessions;
  const activeSessions = sessions.filter((session) => session.active);
  const executions = dashboard.executions;
  const selectedProject =
    selection?.kind === "project" ? projects.find((project) => project.id === selection.id) ?? null : null;
  const selectedRun = selection?.kind === "run" ? findRun(dashboard, selection.id) : null;
  const selectedProjectRuns = selectedProject
    ? executions.filter((run) => run.projectId === selectedProject.id)
    : [];

  const sceneSummary = selectedProject
    ? `${selectedProject.name} · ${selectedProject.active ? "活跃" : "空闲"}`
    : `${activeProjects.length} 个活跃 · ${projects.length} 个项目星体`;

  const recentProject = [...projects]
    .filter((project) => project.lastActivityAt)
    .sort((a, b) => new Date(b.lastActivityAt ?? 0).getTime() - new Date(a.lastActivityAt ?? 0).getTime())[0];

  const liveMeta = error
    ? error.slice(0, 30)
    : lastOkAt
      ? `${latency ?? "—"}ms · ${relTime(new Date(lastOkAt).toISOString(), now)}`
      : "2s";

  const openRun = (runId: string) => setSelection({ kind: "run", id: runId });
  const openProject = (projectId: string) => setSelection({ kind: "project", id: projectId });
  const openSession = (session: DashboardSession) => {
    if (!session.projectId) return;
    navigate(
      `/projects/${encodeURIComponent(session.projectId)}/sessions/${encodeURIComponent(session.id)}`,
    );
  };

  const filterButtons: Array<{ key: FilterKey; label: string }> = [
    { key: "all", label: "全部" },
    { key: "active", label: "活跃" },
    { key: "recent", label: "24h" },
    { key: "draft", label: "草稿" },
  ];

  return (
    <div className="dash-home">
      <header className="dash-topbar">
        <div className="dash-title-block">
          <div className="dash-eyebrow">
            <span className="dash-eyebrow-line" /> REALTIME OPERATIONS BOARD
          </div>
          <h1>
            项目运行 <span className="dash-grad">全景看板</span>
          </h1>
          <p className="dash-sub">
            统一观测项目、对话会话与用例运行。<b>活跃</b> = 会话正在对话，或测试正在执行（10
            分钟内仍有活动）。
            {workspaceName ? ` 当前工作区：${workspaceName}。` : ""}
          </p>
        </div>
        <div className="dash-top-actions">
          <div className={`dash-live-pill ${error ? "is-error" : "is-ok"}`}>
            <span className="dash-live-dot" />
            <span>{error ? "连接中断，重试中" : "实时同步中"}</span>
            <span className="dash-live-meta">{liveMeta}</span>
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
      </header>

      <section className="dash-hero">
        <div className="dash-kpi-grid">
          <KpiCard
            label="项目总数"
            value={summary.projects.total}
            sub={`草稿 ${summary.projects.draft} · 已创建 ${summary.projects.created}`}
            tone="blue"
            icon={<Layers size={13} />}
          />
          <KpiCard
            label="活跃项目"
            value={summary.projects.active}
            sub={summary.projects.active ? "对话或测试进行中" : "当前无活跃项目"}
            tone="cyan"
            icon={<Activity size={13} />}
            hot={summary.projects.active > 0}
          />
          <KpiCard
            label="进行中会话"
            value={summary.sessions.active}
            sub={`共 ${summary.sessions.total} 个会话 · ${summary.sessions.pendingApproval} 待确认`}
            tone="violet"
            icon={<MessageSquare size={13} />}
          />
          <KpiCard
            label="运行中测试"
            value={summary.executions.active}
            sub={`累计 ${summary.executions.total} 次运行`}
            tone="green"
            icon={<PlayCircle size={13} />}
            hot={summary.executions.active > 0}
          />
          <KpiCard
            label="24h 通过率"
            value={summary.last24h.passRate}
            sub={
              summary.last24h.passRate == null
                ? "24 小时内暂无运行结果"
                : `通过 ${summary.last24h.passed} · 失败 ${summary.last24h.failed} · ${summary.last24h.executions} 次运行`
            }
            tone="amber"
            icon={<Gauge size={13} />}
            format={fmtPercent}
          />
          <KpiCard
            label="等待确认"
            value={summary.sessions.pendingApproval}
            sub={summary.sessions.pendingApproval ? "等待用户确认后继续" : "没有等待中的确认卡"}
            tone="rose"
            icon={<BellRing size={13} />}
          />
        </div>

        <div className="dash-scene-card">
          <ProjectConstellation
            projects={projects}
            selectedId={selectedProject?.id ?? null}
            theme={theme}
            onSelect={openProject}
          />
          <div className="dash-scene-head">
            <span>项目星图</span>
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
            <span className="dash-hint">果树越大用例越多 · 拖拽旋转 · 点击查看</span>
          </div>
        </div>
      </section>

      <section className="dash-panel dash-spotlight">
        <div className="dash-section-head">
          <div>
            <h2>此刻正在发生</h2>
            <p>活跃项目：正在对话的会话与运行中的测试执行</p>
          </div>
          <span className="dash-chip is-live">{activeProjects.length} 个活跃</span>
        </div>
        <div className="dash-spot-grid">
          {activeProjects.length ? (
            activeProjects.map((project) => (
              <SpotCard
                key={project.id}
                project={project}
                sessions={sessions}
                now={now}
                onOpen={() => openProject(project.id)}
                onOpenSession={openSession}
                onOpenRun={openRun}
              />
            ))
          ) : (
            <div className="dash-quiet">
              <div className="dash-quiet-orb" aria-hidden="true" />
              <div>
                <strong>当前没有正在进行的工作</strong>
                <p>
                  没有活跃的对话会话或运行中的测试。
                  {recentProject
                    ? `最近活动：${recentProject.name} · ${relTime(recentProject.lastActivityAt, now)}`
                    : "点击项目卡片查看详情。"}
                </p>
              </div>
            </div>
          )}
        </div>
      </section>

      <div className="dash-main-grid">
        <div className="dash-col-main">
          <section className="dash-panel">
            <div className="dash-section-head">
              <div>
                <h2>项目</h2>
                <p>当前工作区内的全部项目、最近运行与活跃状态</p>
              </div>
              <div className="dash-filters" role="group" aria-label="筛选项目">
                {filterButtons.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`dash-filter ${filter === item.key ? "is-active" : ""}`}
                    aria-pressed={filter === item.key}
                    onClick={() => setFilter(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            {filteredProjects.length ? (
              <div className="dash-project-grid">
                {filteredProjects.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    selected={selection?.kind === "project" && selection.id === project.id}
                    now={now}
                    onOpen={() => openProject(project.id)}
                    onOpenRun={openRun}
                  />
                ))}
              </div>
            ) : projects.length === 0 ? (
              <div className="dash-empty-state">
                还没有项目。{" "}
                <button type="button" className="dash-link-btn" onClick={() => navigate("/projects/new")}>
                  新建项目
                </button>
              </div>
            ) : (
              <div className="dash-empty-state">没有符合当前筛选条件的项目</div>
            )}
          </section>

          <section className="dash-panel">
            <div className="dash-section-head">
              <div>
                <h2>用例运行</h2>
                <p>最近测试执行、通过 / 失败进度与失败分类</p>
              </div>
              <span className="dash-chip">
                活跃 {summary.executions.active} / 共 {summary.executions.total} 次
              </span>
            </div>
            {executions.length ? (
              <div className="dash-run-list">
                {executions.slice(0, EXECUTION_LIMIT).map((run) => (
                  <ExecutionRow
                    key={run.id}
                    run={run}
                    now={now}
                    selected={selection?.kind === "run" && selection.id === run.id}
                    onOpen={() => openRun(run.id)}
                  />
                ))}
                {executions.length > EXECUTION_LIMIT ? (
                  <div className="dash-list-note">仅显示最近 {EXECUTION_LIMIT} 条运行记录</div>
                ) : null}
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
                <h2>会话</h2>
                <p>当前账号可见的最近对话会话</p>
              </div>
              <span className="dash-chip">
                {sessions.length} 个 · {activeSessions.length} 进行中
              </span>
            </div>
            {sessions.length ? (
              <div className="dash-session-list">
                {sessions.slice(0, SESSION_LIMIT).map((session) => (
                  <SessionRow
                    key={session.id}
                    session={session}
                    now={now}
                    onOpen={session.projectId ? () => openSession(session) : undefined}
                  />
                ))}
              </div>
            ) : (
              <div className="dash-empty-state">当前账号暂无会话</div>
            )}
          </section>

          <section className="dash-panel">
            <div className="dash-section-head">
              <div>
                <h2>实时动态</h2>
                <p>对话与测试运行的最近事件</p>
              </div>
            </div>
            {dashboard.activity.length ? (
              <div className="dash-activity-list">
                {dashboard.activity.slice(0, ACTIVITY_LIMIT).map((item) => (
                  <ActivityRow key={item.id} item={item} now={now} />
                ))}
              </div>
            ) : (
              <div className="dash-empty-state">暂无最近动态</div>
            )}
          </section>
        </div>
      </div>

      <footer className="dash-footer">
        <span>
          数据来自 Reintest API 实时聚合 · 每 {POLL_MS / 1000} 秒刷新 · 活跃判定窗口{" "}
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
    </div>
  );
}
