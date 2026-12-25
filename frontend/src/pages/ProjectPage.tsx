import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Code2,
  Compass,
  Filter,
  Flag,
  Globe2,
  ImageOff,
  Info,
  LayoutGrid,
  Link2,
  ListTree,
  Loader2,
  Maximize2,
  MonitorPlay,
  MoreHorizontal,
  MousePointer2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pencil,
  SlidersHorizontal,
  Play,
  Plus,
  Search,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Video,
  X,
} from "lucide-react";
import type {
  A2UIActionEvent,
  GiteaRepoSummary,
  PendingActionSummary,
  ProjectDocumentRef,
  ProjectSummary,
  SessionEvent,
} from "@reintest/shared";
import { authFetch } from "../keycloak";
import {
  parseProjectPath,
  projectViewPath,
  type ProjectCaseTab,
  type ProjectPanelTab,
  type ProjectView,
} from "../project-route";
import { useAppData } from "../app-data";
import { useAppNavigate } from "../useAppNavigate";
import { useGiteaRepos } from "../useGiteaRepos";
import { Composer } from "../components/Composer";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { SLASH_COMMANDS } from "../commands";
import { PendingCard } from "../components/PendingCard";
import { MarkdownText } from "../components/MarkdownText";
import { A2UIView } from "../components/A2UI";
import { RunDispatchView } from "../components/RunDispatchView";
import { ProjectContextPanel } from "../components/ProjectContextPanel";
import { EnvironmentDialog } from "../components/EnvironmentDialog";
import {
  EditEnvironmentDialog,
  type EnvironmentRecord,
} from "../components/EditEnvironmentDialog";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { usePendingAction } from "../usePendingAction";
import {
  RunListView,
  RunMap,
  RunTestsPanel,
  RunPageInspector,
  RunElementInspector,
  type ExecutionDetail,
  type ExecutionTouch,
} from "./RunsPage";
import {
  readQuestions,
  readQuestionsFromArgs,
  toOverrides,
  type AnswerPayload,
  type ConfirmOverrides,
  type PendingQuestion,
  type SecretPayload,
} from "../pending";
import { looksLikeSecretInput, SECRET_CHAT_WARNING } from "../secret-guard";
import { mockQuestionPending, type PlanGroup, type SessionRow } from "../data/mock";

/** 页面内筛选/视图用 query 参数表达；默认值不写进 URL，切换用 replace 不污染历史。 */
function useViewParam(
  name: string,
  fallback: string,
  allowed: readonly string[],
): [string, (value: string) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get(name);
  const value = raw && allowed.includes(raw) ? raw : fallback;
  const setValue = useCallback(
    (next: string) => {
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous);
          if (next === fallback) params.delete(name);
          else params.set(name, next);
          return params;
        },
        { replace: true },
      );
    },
    [name, fallback, setSearchParams],
  );
  return [value, setValue];
}

const CASE_STATUS_TABS = [
  "all",
  "planned",
  "generated",
  "running",
  "passed",
  "failed",
  "blocked",
] as const;
const RUN_STATUS_FILTERS = ["all", "completed", "failed", "running"] as const;
const RUN_SOURCE_FILTERS = ["all", "manual", "schedule", "api"] as const;
const RUN_SORT_DIRS = ["desc", "asc"] as const;
const INSIGHT_TABS = ["all", "covered", "planned", "gap"] as const;
const RUN_VIEWS = ["map", "list", "dispatch"] as const;
const CASE_RESULT_TABS = ["analysis", "runlog", "console"] as const;
const CASE_VIEWS = ["replay", "recording"] as const;

interface ProjectPageProps {
  projectId?: string;
  sessionId?: string;
  project?: ProjectSummary;
  projectName: string;
  mode: "new" | "session";
  isPreview?: boolean;
  session?: SessionRow;
  events?: SessionEvent[];
  plan: PlanGroup[];
  onSend: (
    text: string,
    meta?: { documents?: ProjectDocumentRef[]; repoFullName?: string },
  ) => Promise<boolean> | boolean | void;
}

interface ComposerAttachment {
  id: string;
  name: string;
  path: string;
}

interface OptimisticSend {
  id: string;
  raw: string;
  fullText: string;
  attachments: ComposerAttachment[];
  repo?: string | null;
  status: "sending" | "sent" | "failed";
  baseSeq: number;
}

interface SetupPanelProps {
  projectId?: string;
  projectName: string;
  project?: ProjectSummary;
  pending: PendingActionSummary | null;
  overrides: ConfirmOverrides;
  onOverrideChange: (field: keyof ConfirmOverrides, value: string) => void;
  onTestAccountChange: (
    field: "username" | "loginUrl",
    value: string,
  ) => void;
  environment: { id?: string; name: string; baseUrl: string } | null;
  environments?: EnvironmentOption[];
  environmentCount?: number;
  refreshKey?: number;
  onManageSettings?: (tab: "general" | "environment" | "context") => void;
  onConfirm: () => void;
  onReject: () => void;
  busy: boolean;
  onEnvironmentsChanged?: () => void;
}

interface EnvironmentOption {
  id?: string;
  name: string;
  baseUrl: string;
  variables?: Record<string, unknown>;
}

interface PanelRunRow {
  id: string;
  environmentName?: string;
  runSource?: string;
  status: string;
  passed: number;
  failed: number;
  total: number;
  createdAt: string;
}

function runTimeAgo(value: string): string {
  const diff = Date.now() - new Date(value).getTime();
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

function RunsPanel({
  projectId,
  onOpenRun,
}: {
  projectId?: string;
  onOpenRun: (runId: string, createdAt: string) => void;
}) {
  const [rows, setRows] = useState<PanelRunRow[]>([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useViewParam("status", "all", RUN_STATUS_FILTERS);
  const [sourceFilter, setSourceFilter] = useViewParam("source", "all", RUN_SOURCE_FILTERS);
  const [sortDir, setSortDir] = useViewParam("sort", "desc", RUN_SORT_DIRS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const filterRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    if (!projectId) return;
    const response = await authFetch(`/api/v1/projects/${projectId}/executions`);
    if (response.ok) setRows((await response.json()) as PanelRunRow[]);
  }, [projectId]);

  const hasActiveRuns = useMemo(
    () => rows.some((row) => row.status === "running" || row.status === "dispatching"),
    [rows],
  );

  useEffect(() => {
    void load();
    const timer = window.setInterval(
      () => {
        if (!document.hidden) void load();
      },
      hasActiveRuns ? 3000 : 10000,
    );
    const onVisible = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, hasActiveRuns]);

  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (filterRef.current && !filterRef.current.contains(event.target as Node)) {
        setFilterOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [filterOpen]);

  const rerun = async (runId: string, failedOnly: boolean) => {
    setBusy(runId);
    try {
      const response = await authFetch(`/api/v1/executions/${runId}/rerun`, {
        method: "POST",
        body: JSON.stringify({ failedOnly }),
      });
      if (response.ok) {
        const created = (await response.json()) as { executionId: string };
        await load();
        onOpenRun(created.executionId, new Date().toISOString());
      }
    } finally {
      setBusy(null);
    }
  };

  const sourceLabel = (source?: string) => {
    switch (source) {
      case "single":
        return "单条运行";
      case "selected":
        return "选中运行";
      case "plan_apply":
        return "应用计划";
      case "schedule":
        return "排期";
      case "test_list":
        return "测试列表";
      case "rerun":
        return "重跑";
      case "heal":
        return "修复验证";
      case "code":
        return "生成脚本";
      case "api":
        return "API";
      default:
        return "手动";
    }
  };

  const visible = useMemo(() => {
    const text = query.trim().toLowerCase();
    return [...rows]
      .filter((row) => {
        if (statusFilter === "completed" && row.status !== "completed") return false;
        if (statusFilter === "failed" && row.failed === 0) return false;
        if (statusFilter === "running" && row.status !== "running") return false;
        if (sourceFilter !== "all") {
          const source = row.runSource ?? "manual";
          if (sourceFilter === "manual") {
            if (
              !["manual", "single", "selected", "plan_apply", "rerun", "code"].includes(
                source,
              )
            ) {
              return false;
            }
          } else if (sourceFilter === "api") {
            if (!["api", "test_list", "heal"].includes(source)) return false;
          } else if (source !== sourceFilter) {
            return false;
          }
        }
        if (!text) return true;
        return (
          row.id.includes(text) ||
          runTimeAgo(row.createdAt).includes(text) ||
          (row.environmentName ?? "default").toLowerCase().includes(text) ||
          sourceLabel(row.runSource).includes(text)
        );
      })
      .sort((left, right) =>
        sortDir === "desc"
          ? right.createdAt.localeCompare(left.createdAt)
          : left.createdAt.localeCompare(right.createdAt),
      );
  }, [rows, query, statusFilter, sourceFilter, sortDir]);

  const activeFilters =
    (statusFilter !== "all" ? 1 : 0) + (sourceFilter !== "all" ? 1 : 0);
  const latestId = rows[0]?.id;

  return (
    <div className="panel-body runs-panel">
      <PanelPageSummary
        info={
          <InfoTip title="关于测试运行">
            每次运行都是一次独立快照；这里展示运行来源、环境、结果，可以直接重跑失败用例或全部用例。
          </InfoTip>
        }
      >
        {rows.length
          ? `${rows.length} 次运行 · 最近一次 ${runTimeAgo(rows[0]!.createdAt)}`
          : "还没有运行"}
      </PanelPageSummary>

      <div className="runs-panel-toolbar">
        <label className="runs-search-box">
          <Search size={15} />
          <input
            placeholder="搜索运行"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="panel-page-menu" ref={filterRef} style={{ flex: "0 0 auto" }}>
          <button
            type="button"
            className="filter-button"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((value) => !value)}
          >
            <Filter size={15} />
            {activeFilters ? `筛选 (${activeFilters})` : "筛选"}
          </button>
          {filterOpen && (
            <div className="page-menu page-menu-right" style={{ width: 230 }}>
              <label className="settings-field">
                <span>结果</span>
                <select
                  className="setup-input"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                >
                  <option value="all">全部结果</option>
                  <option value="completed">已完成</option>
                  <option value="failed">有失败</option>
                  <option value="running">运行中</option>
                </select>
              </label>
              <label className="settings-field">
                <span>发起者</span>
                <select
                  className="setup-input"
                  value={sourceFilter}
                  onChange={(event) => setSourceFilter(event.target.value)}
                >
                  <option value="all">全部来源</option>
                  <option value="manual">手动</option>
                  <option value="schedule">排期</option>
                  <option value="api">API</option>
                </select>
              </label>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setStatusFilter("all");
                  setSourceFilter("all");
                }}
              >
                重置筛选
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="runs-table">
        <div className="runs-table-head">
          <button
            type="button"
            className="runs-sort-button"
            onClick={() => setSortDir(sortDir === "desc" ? "asc" : "desc")}
          >
            运行
            {sortDir === "desc" ? <ArrowDown size={12} /> : <ArrowUp size={12} />}
          </button>
          <span>环境</span>
          <span>结果</span>
          <span>发起者</span>
          <span />
        </div>
        {visible.map((row) => (
          <div className="runs-row" key={row.id}>
            <button
              type="button"
              className="runs-run-cell"
              onClick={() => onOpenRun(row.id, row.createdAt)}
            >
              <span className="runs-run-main">
                <strong>
                  {new Date(row.createdAt).toLocaleString("zh-CN", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </strong>
                {row.id === latestId && <span className="latest-pill">最新</span>}
              </span>
              <span className="muted">{runTimeAgo(row.createdAt)}</span>
            </button>
            <span className="env-chip">{row.environmentName ?? "default"}</span>
            <span className="runs-result">
              <span className="result-chip result-pass">
                <CheckCircle2 size={11} /> {row.passed}
              </span>
              <span className="result-chip result-fail">
                <X size={11} /> {row.failed}
              </span>
              {row.total > 0 && (
                <span className="muted">
                  {row.passed} / {row.total} 通过
                </span>
              )}
            </span>
            <span className="runs-started">
              <Play size={12} />
              {sourceLabel(row.runSource)}
              {row.status === "running" && <span className="badge badge-outline">运行中</span>}
            </span>
            <div className="runs-row-actions">
              <button
                type="button"
                className="text-button"
                disabled={busy === row.id || !row.failed}
                onClick={() => void rerun(row.id, true)}
              >
                重跑失败
              </button>
              <button
                type="button"
                className="text-button"
                disabled={busy === row.id}
                onClick={() => void rerun(row.id, false)}
              >
                重跑全部
              </button>
            </div>
          </div>
        ))}
        {!visible.length && (
          <div className="explore-empty">
            {rows.length ? "没有匹配的运行。" : "应用计划并运行后，这里会显示每一次运行。"}
          </div>
        )}
      </div>
    </div>
  );
}

function RunPanel({
  runId,
  onOpenCase,
}: {
  runId: string;
  onOpenCase: (caseKey: string, title: string) => void;
}) {
  const navigate = useAppNavigate();
  const [detail, setDetail] = useState<ExecutionDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [healBusy, setHealBusy] = useState(false);
  const [healMessage, setHealMessage] = useState<string | null>(null);
  const [rerunOpen, setRerunOpen] = useState(false);
  const [view, setView] = useViewParam("view", "map", RUN_VIEWS);
  const [hoverCaseKey, setHoverCaseKey] = useState<string | null>(null);
  const [selectedPage, setSelectedPage] = useState<string | null>(null);
  const [selectedElement, setSelectedElement] = useState<string | null>(null);
  const sessionId = useProjectSessionId();

  useEffect(() => {
    setSelectedPage(null);
    setSelectedElement(null);
  }, [runId]);

  const [now, setNow] = useState(Date.now());
  const runningRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let fallback: number | null = null;
    let started = false;
    const controller = new AbortController();
    let lastReload = 0;
    let inFlight = false;
    const load = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const response = await authFetch(`/api/v1/executions/${runId}`);
        if (!response.ok || cancelled) return;
        const body = (await response.json()) as ExecutionDetail;
        setDetail(body);
        runningRef.current =
          body.execution.status === "dispatching" ||
          body.execution.status === "running";
        if (!runningRef.current) setNow(Date.now());
      } finally {
        inFlight = false;
      }
    };
    void load();
    const fallbackTimer = () => {
      if (started) return;
      started = true;
      fallback = window.setInterval(() => void load(), 1000);
    };
    // If the SSE handshake stalls, start the polling fallback after a grace
    // period. While SSE is healthy it is the only trigger, so a slow detail
    // request is never multiplied into a queue of overlapping requests.
    const startup = window.setTimeout(() => fallbackTimer(), 4_000);
    void (async () => {
      try {
        const response = await authFetch(`/api/v1/executions/${runId}/live`, {
          signal: controller.signal,
          headers: { Accept: "text/event-stream" },
        });
        if (!response.ok || !response.body) {
          fallbackTimer();
          return;
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let split = buffer.indexOf("\n\n");
          while (split >= 0) {
            const chunk = buffer.slice(0, split);
            buffer = buffer.slice(split + 2);
            split = buffer.indexOf("\n\n");
            if (!chunk.includes("event: snapshot")) continue;
            if (fallback) {
              window.clearInterval(fallback);
              fallback = null;
            }
            started = true;
            window.clearTimeout(startup);
            const nowMs = Date.now();
            if (nowMs - lastReload < 800) continue;
            lastReload = nowMs;
            void load();
          }
        }
        if (!cancelled) void load();
      } catch {
        if (!cancelled) fallbackTimer();
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(startup);
      if (fallback) window.clearInterval(fallback);
    };
  }, [runId]);

  useEffect(() => {
    if (!runningRef.current) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [detail?.execution.status]);

  const passed = detail?.cases.filter((item) => item.status === "passed").length ?? 0;
  const failed = detail?.cases.filter((item) => item.status === "failed").length ?? 0;
  const blocked = detail?.cases.filter((item) => item.status === "skipped").length ?? 0;
  const total = detail?.cases.length ?? 0;
  const reportArtifact = detail?.artifacts.find((artifact) => artifact.kind === "report");
  const running =
    detail?.execution.status === "dispatching" || detail?.execution.status === "running";
  const runningCases =
    detail?.cases.filter((item) => item.status === "running").length ?? 0;
  const pendingCases =
    detail?.cases.filter((item) => item.status === "pending").length ?? 0;
  const allPassed = !running && total > 0 && failed === 0 && blocked === 0;
  const runStartedLabel = detail
    ? new Date(detail.execution.createdAt).toLocaleString("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";
  const firstFailure = detail?.cases.find((item) => item.status === "failed");
  const failureDescription =
    firstFailure?.failureError ??
    firstFailure?.failureCause ??
    firstFailure?.failureSignature ??
    "重跑失败用例通常能在几秒内确认是不是偶发问题。";
  const latestHeals = (() => {
    const map = new Map<
      string,
      NonNullable<ExecutionDetail["heals"]>[number]
    >();
    for (const item of detail?.heals ?? []) {
      if (!map.has(item.caseKey)) map.set(item.caseKey, item);
    }
    return [...map.values()];
  })();
  const healActive = latestHeals.some((item) =>
    ["queued", "running", "verifying", "awaiting_approval"].includes(item.status),
  );
  const verifyHeal = latestHeals.find((item) => item.verifyExecutionId);
  const healStatusText = (() => {
    if (!latestHeals.length) return null;
    const byStatus = (status: string) =>
      latestHeals.filter((item) => item.status === status);
    const parts: string[] = [];
    const analyzing =
      byStatus("queued").length + byStatus("running").length;
    if (analyzing) parts.push(`Healer 正在分析 ${analyzing} 条失败用例…`);
    const verifying = byStatus("verifying");
    if (verifying.length) {
      const generatorOnly = verifying.every(
        (item) =>
          item.classification === "generation_error" ||
          item.classification === "syntax_error",
      );
      parts.push(
        generatorOnly
          ? `已交由 Generator 重新生成脚本并验证 ${verifying.length} 条用例…`
          : `正在重新生成脚本并验证 ${verifying.length} 条用例…`,
      );
    }
    const awaiting = byStatus("awaiting_approval");
    if (awaiting.length) {
      parts.push(
        `${awaiting.length} 条修改方案待你确认：请在会话里点击「应用并运行」。`,
      );
    }
    const completed = byStatus("completed");
    if (completed.length) {
      const verified = completed.filter((item) => item.verifyExecutionId).length;
      if (verified) parts.push(`修复验证通过 ${verified} 条。`);
      if (completed.length - verified > 0) {
        parts.push(
          `Healer 完成分析 ${completed.length - verified} 条，未提交用例修改。`,
        );
      }
    }
    const failed = byStatus("failed");
    if (failed.length) {
      parts.push(`${failed.length} 条修复后验证未通过，可再次让 Agent 看看。`);
    }
    const escalated = byStatus("escalated");
    if (escalated.length) {
      parts.push(`${escalated.length} 条修复达到上限，建议人工介入。`);
    }
    const skipped = byStatus("skipped");
    if (skipped.length) {
      parts.push(
        `${skipped.length} 条未进入 Healer：${skipped[0]?.reason ?? "已按失败类型分流。"}`,
      );
    }
    return parts.join(" ") || null;
  })();

  const openRunReport = async () => {
    if (!reportArtifact) return;
    const response = await authFetch(
      `/api/v1/executions/${runId}/artifacts/${reportArtifact.id}`,
    );
    if (!response.ok) return;
    const url = URL.createObjectURL(await response.blob());
    window.open(url, "_blank");
  };

  const rerun = async (failedOnly: boolean) => {    if (busy) return;
    setBusy(true);
    try {
      const response = await authFetch(`/api/v1/executions/${runId}/rerun`, {
        method: "POST",
        body: JSON.stringify({ failedOnly }),
      });
      if (!response.ok || !detail) return;
      const created = (await response.json()) as { executionId: string };
      // 重跑后留在当前运行面板，只切换 runId，不再跳到独立运行详情页。
      navigate(
        projectViewPath(detail.execution.projectId, {
          kind: "run",
          runId: created.executionId,
          sessionId,
        }),
        { replace: true },
      );
    } finally {
      setBusy(false);
    }
  };

  const requestHeal = async () => {
    if (!detail || healBusy) return;
    setHealBusy(true);
    setHealMessage(null);
    try {
      const response = await authFetch(`/api/v1/executions/${runId}/heal`, {
        method: "POST",
        body: JSON.stringify(sessionId ? { sessionId } : {}),
      });
      const body = (await response.json().catch(() => null)) as
        | {
            status?: string;
            sessionId?: string;
            caseKeys?: string[];
            error?: string;
          }
        | null;
      if (!response.ok) {
        setHealMessage(
          body?.error === "no_failed_cases"
            ? "这次运行没有失败用例，无需修复。"
            : "无法启动 Agent 修复，请稍后重试。",
        );
        return;
      }
      if (body?.status === "in_progress") {
        setHealMessage("这些失败用例已有修复在进行中，请继续等待。");
      } else if (body?.sessionId && body.sessionId !== sessionId) {
        // Keep this run page open as a tab beside the chat; only attach the
        // run page to the session that will handle the repair.
        navigate(
          projectViewPath(detail.execution.projectId, {
            kind: "run",
            runId,
            sessionId: body.sessionId,
          }),
          { replace: true },
        );
      }
    } finally {
      setHealBusy(false);
    }
  };

  return (
    <div
      className={`panel-body run-tab-panel ${
        view === "dispatch" ? "run-tab-panel--dispatch" : ""
      }`}
    >
      <div className="run-header-card">
        {running && detail ? (
          <>
            <div className="run-header-title-row">
              <div>
                <div className="run-header-title">运行：{runStartedLabel}</div>
                <div className="run-header-sub">
                  {total} 条测试 · {detail.project.name} ·{" "}
                  {detail.execution.environmentName || "default"}
                </div>
              </div>
              <div className="run-header-actions">
                <button
                  className="secondary-button"
                  onClick={() =>
                    navigate(
                      projectViewPath(detail.execution.projectId, {
                        kind: "testCases",
                        sessionId,
                      }),
                    )
                  }
                >
                  查看测试用例
                </button>
              </div>
            </div>
            <div className="run-live-bar">
              <span className="run-live-dot" />
              <strong>
                {runningCases ? "运行中" : pendingCases ? "生成脚本" : "准备中"}
              </strong>
              <span className="muted">
                {runningCases
                  ? `${runningCases} 条执行中`
                  : pendingCases
                    ? `${pendingCases} 条待生成`
                    : `${detail.execution.completedCount}/${detail.execution.expectedCount}`}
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
          </>
        ) : (
          <>
            <div className="run-header-summary">
              {detail ? (
                <>
                  Reintest 运行了 <strong>{total}</strong> 条测试，
                  <strong>{passed}</strong> 条通过
                  {failed ? (
                    <>
                      ，<strong className="run-header-fail">{failed}</strong> 条需要你处理
                    </>
                  ) : null}
                  {blocked ? (
                    <>
                      ，<strong>{blocked}</strong> 条阻塞
                    </>
                  ) : null}
                  。
                </>
              ) : (
                "加载中…"
              )}
            </div>

            <div className="run-header-metrics">
              <div className="run-header-rate">
                <strong>{total ? Math.round((passed / total) * 100) : 0}%</strong>
                <span>通过率</span>
              </div>
              <span className="run-header-sep" />
              <span className="run-header-stat stat-pass">
                <CheckCircle2 size={14} /> {passed} 通过
              </span>
              <span className="run-header-stat stat-fail">
                <X size={14} /> {failed} 失败
              </span>
              <span className="run-header-stat stat-blocked">
                <AlertCircle size={14} /> {blocked} 阻塞
              </span>
              <span className="run-header-stat stat-total">
                <strong>{total}</strong> 总数
              </span>
            </div>

            {failed > 0 && (
              <div className="run-header-failure">
                <div className="run-header-failure-title">
                  <X size={14} /> {failed} 条用例失败
                </div>
                <p className="run-header-failure-desc">{failureDescription}</p>
                {healStatusText && (
                  <p className="run-header-failure-desc">{healStatusText}</p>
                )}
                {healMessage && (
                  <p className="run-header-failure-desc">{healMessage}</p>
                )}
                {verifyHeal?.verifyExecutionId && (
                  <button
                    className="text-button"
                    onClick={() => {
                      const projectId = detail?.execution.projectId;
                      if (!projectId || !verifyHeal.verifyExecutionId) return;
                      navigate(
                        `/projects/${projectId}/runs/${verifyHeal.verifyExecutionId}`,
                      );
                    }}
                  >
                    查看修复验证运行 →
                  </button>
                )}
                <div className="run-header-actions">
                  <div className="run-rerun">
                    <button
                      className="primary-button"
                      disabled={busy}
                      onClick={() => setRerunOpen((open) => !open)}
                    >
                      <Play size={14} /> 重新运行 <ChevronDown size={14} />
                    </button>
                    {rerunOpen && (
                      <div className="run-rerun-menu">
                        <button
                          onClick={() => {
                            setRerunOpen(false);
                            void rerun(true);
                          }}
                        >
                          重跑失败用例（{failed}）
                        </button>
                        <button
                          onClick={() => {
                            setRerunOpen(false);
                            void rerun(false);
                          }}
                        >
                          重跑全部用例
                        </button>
                      </div>
                    )}
                  </div>
                  <button
                    className="secondary-button"
                    disabled={healBusy || Boolean(healActive)}
                    onClick={() => void requestHeal()}
                  >
                    <Compass size={14} />{" "}
                    {healBusy
                      ? "正在准备…"
                      : healActive
                        ? "Agent 正在看…"
                        : "让 Agent 看看"}
                  </button>
                  <span className="run-header-spacer" />
                  {reportArtifact && (
                    <button
                      className="secondary-button"
                      onClick={() => void openRunReport()}
                    >
                      查看报告
                    </button>
                  )}
                </div>
              </div>
            )}

            {allPassed && (
              <div className="run-header-success">
                <button
                  className="secondary-button"
                  onClick={() =>
                    detail && navigate(`/projects/${detail.execution.projectId}`)
                  }
                >
                  <Sparkles size={14} /> 用 AI 添加更多测试
                </button>
                <span className="run-header-spacer" />
                {reportArtifact && (
                  <button
                    className="secondary-button"
                    onClick={() => void openRunReport()}
                  >
                    查看报告
                  </button>
                )}
              </div>
            )}

            <div className="run-header-note">
              下面的结果只属于本次运行，不是每条测试的最新结果。
              <button
                className="text-button"
                onClick={() =>
                  detail &&
                  navigate(
                    projectViewPath(detail.execution.projectId, {
                      kind: "testCases",
                      sessionId,
                    }),
                  )
                }
              >
                编辑测试 →
              </button>
            </div>
          </>
        )}
      </div>

      <div className="run-view-tabs run-tab-view-tabs" role="tablist">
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
        <button
          role="tab"
          aria-selected={view === "dispatch"}
          className={`run-view-tab ${view === "dispatch" ? "active" : ""}`}
          onClick={() => setView("dispatch")}
        >
          运行调度
        </button>
      </div>

      {detail ? (
        view === "dispatch" ? (
          <RunDispatchView detail={detail} now={now} />
        ) : view === "map" ? (
          <div className="run-live-layout">
            <RunMap
              runId={runId}
              cases={detail.cases}
              running={running}
              now={now}
              stats={detail.execution.stats}
              executionStatus={detail.execution.status}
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
              onPaneClick={() => {
                setSelectedElement(null);
                setSelectedPage(null);
              }}
            />
            {selectedPage ? (
              selectedElement ? (
                <RunElementInspector
                  runId={runId}
                  page={selectedPage}
                  action={selectedElement}
                  cases={detail.cases}
                  onBack={() => setSelectedElement(null)}
                  onSelectPage={(page) => {
                    setSelectedElement(null);
                    setSelectedPage(page);
                  }}
                  onOpenCase={(caseId) => {
                    const item = detail.cases.find((row) => row.id === caseId);
                    if (item) onOpenCase(item.caseKey, item.title ?? item.caseKey);
                  }}
                />
              ) : (
                <RunPageInspector
                  runId={runId}
                  page={selectedPage}
                  cases={detail.cases}
                  stats={detail.execution.stats}
                  onBack={() => setSelectedPage(null)}
                  onSelectElement={setSelectedElement}
                  onSelectPage={(page) => {
                    setSelectedElement(null);
                    setSelectedPage(page);
                  }}
                  onOpenCase={(caseId) => {
                    const item = detail.cases.find((row) => row.id === caseId);
                    if (item) onOpenCase(item.caseKey, item.title ?? item.caseKey);
                  }}
                />
              )
            ) : (
              <RunTestsPanel
                runId={runId}
                cases={detail.cases}
                onHoverCase={setHoverCaseKey}
                onOpenCase={(caseId) => {
                  const item = detail.cases.find((row) => row.id === caseId);
                  if (item) onOpenCase(item.caseKey, item.title ?? item.caseKey);
                }}
              />
            )}
          </div>
        ) : (
          <RunListView
            cases={detail.cases}
            onOpenCase={(caseId) => {
              const item = detail.cases.find((row) => row.id === caseId);
              if (item) onOpenCase(item.caseKey, item.title ?? item.caseKey);
            }}
          />
        )
      ) : (
        <div className="run-map-empty live">
          <span className="run-live-dot" /> 正在加载运行详情…
        </div>
      )}

    </div>
  );
}

interface PanelPageState {
  id: string;
  kind:
    | "runs"
    | "run"
    | "testCases"
    | "testCase"
    | "insights"
    | "activity"
    | "settings";
  runId?: string;
  caseKey?: string;
  caseTab?: ProjectCaseTab;
  settingsTab?: "general" | "environment" | "context";
  label?: string;
}

function panelPageIdFor(view: ProjectView): string | null {
  switch (view.kind) {
    case "panel":
      return null;
    case "runs":
      return "runs";
    case "run":
      return `run:${view.runId}`;
    case "testCases":
      return "testCases";
    case "testCase":
      return view.runId ? `case:${view.caseKey}:${view.runId}` : `case:${view.caseKey}`;
    case "insights":
      return "insights";
    case "activity":
      return "activity";
    case "settings":
      return "settings";
  }
}

function panelPageFromView(view: ProjectView): PanelPageState | null {
  const id = panelPageIdFor(view);
  if (!id) return null;
  if (view.kind === "run") return { id, kind: "run", runId: view.runId };
  if (view.kind === "testCase") {
    return {
      id,
      kind: "testCase",
      caseKey: view.caseKey,
      caseTab: view.caseTab,
      runId: view.runId,
    };
  }
  if (view.kind === "settings") {
    return { id, kind: "settings", settingsTab: view.settingsTab ?? "general" };
  }
  if (view.kind === "runs") return { id, kind: "runs" };
  if (view.kind === "testCases") return { id, kind: "testCases" };
  if (view.kind === "insights") return { id, kind: "insights" };
  if (view.kind === "activity") return { id, kind: "activity" };
  return null;
}

function useProjectSessionId(): string | undefined {
  const location = useLocation();
  return useMemo(
    () => parseProjectPath(location.pathname)?.sessionId,
    [location.pathname],
  );
}

function viewFromPanelPage(
  page: PanelPageState,
  sessionId?: string,
): ProjectView | null {
  switch (page.kind) {
    case "runs":
      return { kind: "runs", sessionId };
    case "run":
      return page.runId ? { kind: "run", runId: page.runId, sessionId } : null;
    case "testCases":
      return { kind: "testCases", sessionId };
    case "testCase":
      return page.caseKey
        ? {
            kind: "testCase",
            caseKey: page.caseKey,
            caseTab: page.caseTab,
            runId: page.runId,
            sessionId,
          }
        : null;
    case "insights":
      return { kind: "insights", sessionId };
    case "activity":
      return { kind: "activity", sessionId };
    case "settings":
      return { kind: "settings", settingsTab: page.settingsTab, sessionId };
  }
}

interface ProjectCaseRow {
  caseKey: string;
  title: string;
  description?: string | null;
  priority: string | null;
  categorySlug: string | null;
  categoryName?: string | null;
  steps?: Array<{ type: string; description: string }>;
  runSettings?: {
    stepTimeoutMs?: number | null;
    device?: string | null;
  } | null;
  code?: string | null;
  codeGeneratedAt?: string | null;
  status: string;
  statusAt?: string | null;
}

const CASE_STATUS_LABEL: Record<string, string> = {
  passed: "通过",
  success: "通过",
  succeeded: "通过",
  failed: "失败",
  error: "失败",
  pending: "待运行",
  running: "运行中",
  skipped: "阻塞",
  blocked: "阻塞",
  not_run: "未运行",
};

function failureFactsFromRun(
  run: {
    failureSignature: string | null;
    failureError: string | null;
    failureCause: string | null;
    steps: Array<{
      stepIndex?: number;
      plannedType: string | null;
      actualAction: string | null;
      status: string;
      pageUrl?: string | null;
    }>;
  },
  planSteps?: Array<{ type: string; description: string }>,
): { expected: string; actual: string; observations: string[] } {
  const error = run.failureError ?? "";
  const failedStep = run.steps.find((step) => step.status === "failed");
  const planIndex =
    typeof failedStep?.stepIndex === "number"
      ? failedStep.stepIndex
      : failedStep
        ? run.steps.indexOf(failedStep)
        : -1;
  const planDescription =
    planIndex >= 0 ? planSteps?.[planIndex]?.description ?? "" : "";
  const extracted =
    error.match(/Actual value:\s*([^\n]+)/i)?.[1]?.trim() ??
    error.match(/unexpected value\s+"([^"]*)"/i)?.[1] ??
    error
      .split("\n")
      .find((line) => /AssertionError|TimeoutError|Error:/.test(line))
      ?.trim()
      .slice(0, 500);
  const actual =
    extracted ?? (run.failureError || run.failureSignature || "—");
  const observations: string[] = [];
  if (failedStep) {
    observations.push(
      `第 ${planIndex + 1} 步失败：${
        failedStep.plannedType === "assertion" ? "断言" : "操作"
      }`,
    );
    if (planDescription) {
      observations.push(`检查项：${planDescription.slice(0, 400)}`);
    } else if (failedStep.actualAction) {
      observations.push(`预期动作：${failedStep.actualAction.slice(0, 400)}`);
    }
    if (
      failedStep.plannedType !== "assertion" &&
      failedStep.actualAction
    ) {
      observations.push(`实际动作：${failedStep.actualAction.slice(0, 400)}`);
    }
    if (failedStep.pageUrl) observations.push(`失败页面：${failedStep.pageUrl}`);
  }
  const waiting = error.match(/waiting for (.+)/i)?.[1]?.trim();
  if (waiting) observations.push(`失败定位器：${waiting.slice(0, 300)}`);
  if (run.failureCause) observations.push(`初步原因：${run.failureCause.slice(0, 600)}`);
  return {
    expected:
      planDescription ||
      failedStep?.actualAction ||
      run.failureSignature ||
      "—",
    actual: actual.slice(0, 1500),
    observations,
  };
}

function caseBadge(status: string): string {
  if (status === "passed" || status === "success" || status === "succeeded") {
    return "badge badge-pass";
  }
  if (status === "failed" || status === "error") return "badge badge-fail";
  if (status === "skipped" || status === "blocked") return "badge badge-warn";
  if (status === "not_run") return "badge badge-muted";
  return "badge badge-outline";
}

function InfoTip({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="panel-page-menu" style={{ marginLeft: "auto" }}>
      <button
        type="button"
        className="icon-button ghost"
        title={title}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Info size={14} />
      </button>
      {open && (
        <div className="page-menu page-menu-right" style={{ width: 280, zIndex: 60 }}>
          <div style={{ padding: "6px 8px", fontSize: 12, lineHeight: 1.5 }}>
            <strong style={{ display: "block", marginBottom: 4 }}>{title}</strong>
            {children}
          </div>
        </div>
      )}
    </span>
  );
}

function PanelPageSummary({
  children,
  info,
}: {
  children: ReactNode;
  info?: ReactNode;
}) {
  return (
    <div className="panel-summary panel-page-summary">
      <div className="panel-page-nav">
        <button type="button" className="icon-button ghost" disabled title="后退">
          <ChevronLeft size={14} />
        </button>
        <button type="button" className="icon-button ghost" disabled title="前进">
          <ChevronRight size={14} />
        </button>
      </div>
      <span className="panel-summary-text">{children}</span>
      {info}
      <button
        type="button"
        className="icon-button ghost panel-copy-icon"
        title="复制此页链接"
        aria-label="复制此页链接"
        onClick={() =>
          void navigator.clipboard?.writeText(window.location.href).catch(() => undefined)
        }
      >
        <Link2 size={14} />
      </button>
    </div>
  );
}

function ProjectSettingsPanel({
  projectId,
  projectName,
  tab,
  onTabChange,
  onEnvironmentsChanged,
  onEnvironmentActivated,
}: {
  projectId?: string;
  projectName: string;
  tab: "general" | "environment" | "context";
  onTabChange: (tab: "general" | "environment" | "context") => void;
  onEnvironmentsChanged?: () => void;
  onEnvironmentActivated?: (environmentId: string) => void;
}) {
  const data = useAppData();
  const navigate = useAppNavigate();
  const [name, setName] = useState(projectName);
  const [saving, setSaving] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [environments, setEnvironments] = useState<EnvironmentRecord[]>([]);
  const [editingEnvironment, setEditingEnvironment] = useState<
    EnvironmentRecord | null | undefined
  >(undefined);

  useEffect(() => {
    setName(projectName);
  }, [projectName]);

  const saveName = async () => {
    if (!projectId || !name.trim() || name === projectName || saving) return;
    setSaving(true);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim() }),
      });
      if (response.ok) {
        await data.reloadProjects().catch(() => undefined);
        window.dispatchEvent(new Event("reintest:project-updated"));
      }
    } finally {
      setSaving(false);
    }
  };

  const removeAccount = async (environmentId: string) => {
    if (!projectId) return;
    if (!window.confirm("确定移除这个测试账号吗？")) return;
    const response = await authFetch(
      `/api/v1/projects/${projectId}/environments/${environmentId}/account`,
      { method: "DELETE" },
    );
    if (response.ok) {
      await loadEnvironments();
      onEnvironmentsChanged?.();
      window.dispatchEvent(new Event("reintest:project-updated"));
    }
  };

  const deleteProject = async () => {
    if (!projectId || deletingProject) return;
    setDeletingProject(true);
    setDeleteError(null);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}`, { method: "DELETE" });
      if (!response.ok) {
        setDeleteError(`删除项目失败：${response.status}`);
        setDeleteConfirmOpen(false);
        return;
      }
      setDeleteConfirmOpen(false);
      await data.reloadProjects().catch(() => undefined);
      navigate("/projects");
    } finally {
      setDeletingProject(false);
    }
  };

  const loadEnvironments = useCallback(async () => {
    if (!projectId) return;
    const response = await authFetch(`/api/v1/projects/${projectId}/environments`);
    if (response.ok) {
      setEnvironments((await response.json()) as EnvironmentRecord[]);
    }
  }, [projectId]);

  useEffect(() => {
    void loadEnvironments();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadEnvironments();
      }
    }, 5000);
    const refresh = () => {
      void loadEnvironments();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("reintest:project-updated", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("reintest:project-updated", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadEnvironments]);

  return (
    <div
      className={`panel-body project-settings ${
        tab === "context" ? "project-settings--context" : ""
      }`}
    >
      <div className="project-settings-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === "general"}
          className={`test-cases-tab ${tab === "general" ? "active" : ""}`}
          onClick={() => onTabChange("general")}
        >
          常规
        </button>
        <button
          role="tab"
          aria-selected={tab === "environment"}
          className={`test-cases-tab ${tab === "environment" ? "active" : ""}`}
          onClick={() => onTabChange("environment")}
        >
          环境
        </button>
        <button
          role="tab"
          aria-selected={tab === "context"}
          className={`test-cases-tab ${tab === "context" ? "active" : ""}`}
          onClick={() => onTabChange("context")}
        >
          上下文
        </button>
      </div>

      {tab === "general" && (
        <>
          <section className="settings-card">
            <div className="settings-field">
              <span>项目名称</span>
              <div className="settings-inline">
                <input
                  className="setup-input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <button
                  className="primary-button"
                  disabled={saving || !name.trim() || name === projectName}
                  onClick={() => void saveName()}
                >
                  {saving ? "保存中…" : "保存"}
                </button>
              </div>
            </div>
            <div className="settings-field">
              <span>项目 ID</span>
              <code>{projectId ?? "—"}</code>
            </div>
          </section>
          <section className="settings-card danger-card">
            <div className="settings-card-head">
              <strong>删除项目</strong>
              <span className="badge badge-fail">危险操作</span>
            </div>
            <p className="muted">
              删除后项目下的环境、计划、用例、会话、运行记录、产物和配置都会一并删除，且不可恢复。
            </p>
            <button
              className="danger-button"
              onClick={() => {
                setDeleteError(null);
                setDeleteConfirmOpen(true);
              }}
            >
              删除项目
            </button>
            {deleteError && <div className="global-error">{deleteError}</div>}
          </section>
        </>
      )}

      {tab === "context" && (
        <div className="project-settings-context">
          <section className="settings-card settings-card-memory">
            <div className="settings-card-head">
              <strong>Agent 写的上下文</strong>
              <span className="muted small">
                主 Agent 与 Discovery 写入的项目记忆，可直接编辑 Markdown。
              </span>
            </div>
            <ProjectContextPanel projectId={projectId} />
          </section>
        </div>
      )}

      {tab === "environment" && (
        <>
          <section className="settings-card">
            <div className="settings-card-head settings-card-head-between">
              <div className="settings-card-title">
                <strong>{environments.length} 个环境</strong>
                <span className="muted small">
                  每个环境都有自己的地址和测试账号。
                </span>
              </div>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setEditingEnvironment(null)}
              >
                <Plus size={13} /> 新建环境
              </button>
            </div>
            <div className="env-settings-list">
              {environments.map((environment) => {
                const openEdit = () => setEditingEnvironment(environment);
                return (
                  <div
                    className="env-settings-row env-row-clickable"
                    key={environment.id}
                    data-environment-id={environment.id}
                    role="button"
                    tabIndex={0}
                    onClick={openEdit}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        openEdit();
                      }
                    }}
                  >
                    <span className="env-icon">◎</span>
                    <div className="env-settings-info">
                      <div className="env-settings-line">
                        <strong>{environment.name}</strong>
                        <span
                          className={`badge ${
                            environment.hasAccount ? "badge-pass" : "badge-muted"
                          }`}
                        >
                          {environment.hasAccount
                            ? `账号已设置${
                                environment.passwordLast4
                                  ? ` · 末四位 ${environment.passwordLast4}`
                                  : ""
                              }`
                            : "未设置测试账号"}
                        </span>
                      </div>
                      <span className="env-settings-url">
                        {environment.baseUrl || "还没有环境地址"}
                      </span>
                    </div>
                    {environment.hasAccount && (
                      <button
                        type="button"
                        className="text-button danger-text"
                        onClick={(event) => {
                          event.stopPropagation();
                          void removeAccount(environment.id);
                        }}
                      >
                        移除
                      </button>
                    )}
                    <ChevronRight size={16} className="muted-icon" />
                  </div>
                );
              })}
              {!environments.length && (
                <div className="explore-empty">还没有环境。添加一个后，运行会使用它的地址。</div>
              )}
            </div>
          </section>
          {editingEnvironment !== undefined && projectId && (
            <EditEnvironmentDialog
              projectId={projectId}
              environment={editingEnvironment}
              onClose={() => setEditingEnvironment(undefined)}
              onSaved={(saved) => {
                setEditingEnvironment(undefined);
                void loadEnvironments();
                onEnvironmentActivated?.(saved.id);
                onEnvironmentsChanged?.();
                window.dispatchEvent(new Event("reintest:project-updated"));
              }}
              onDeleted={(environmentId) => {
                setEditingEnvironment(undefined);
                setEnvironments((previous) =>
                  previous.filter((item) => item.id !== environmentId),
                );
                onEnvironmentsChanged?.();
                window.dispatchEvent(new Event("reintest:project-updated"));
              }}
            />
          )}
        </>
      )}

      {deleteConfirmOpen && projectId && (
        <ConfirmDialog
          title="删除项目"
          message={`确定删除项目「${projectName}」吗？项目下的环境、计划、用例、会话、运行记录与产物都会删除，且不可恢复。`}
          confirmLabel="删除项目"
          danger
          busy={deletingProject}
          onCancel={() => !deletingProject && setDeleteConfirmOpen(false)}
          onConfirm={() => void deleteProject()}
        />
      )}
    </div>
  );
}

interface ProjectActivityItem {
  id: string;
  kind: "run" | "session" | "audit";
  title: string;
  detail?: string;
  at: string;
}

const ACTIVITY_PAGE_SIZE = 20;

function ProjectActivityPanel({ projectId }: { projectId?: string }) {
  const [items, setItems] = useState<ProjectActivityItem[]>([]);
  const [visibleCount, setVisibleCount] = useState(ACTIVITY_PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setVisibleCount(ACTIVITY_PAGE_SIZE);
    void (async () => {
      const [runResponse, sessionResponse, auditResponse] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/executions?limit=200`),
        authFetch(`/api/v1/projects/${projectId}/sessions`),
        authFetch(`/api/v1/projects/${projectId}/audit`),
      ]);
      if (cancelled) return;
      const merged = new Map<string, ProjectActivityItem>();
      if (runResponse.ok) {
        const runs = (await runResponse.json()) as Array<{
          id: string;
          status: string;
          passed?: number;
          failed?: number;
          total?: number;
          createdAt: string;
        }>;
        const statusLabel: Record<string, string> = {
          dispatching: "派发中",
          running: "运行中",
          completed: "已完成",
          failed: "失败",
          cancelled: "已取消",
        };
        for (const run of runs) {
          const failed = run.failed ?? 0;
          const passed = run.passed ?? 0;
          const total = run.total ?? 0;
          const segments = total
            ? [
                `${passed} 通过`,
                failed ? `${failed} 失败` : "",
              ].filter(Boolean).join(" · ")
            : "";
          merged.set(`run:${run.id}`, {
            id: `run:${run.id}`,
            kind: "run",
            title: "运行测试",
            detail: `${statusLabel[run.status] ?? run.status}${segments ? ` · ${segments}` : ""}`,
            at: run.createdAt,
          });
        }
      }
      if (sessionResponse.ok) {
        const sessions = (await sessionResponse.json()) as Array<{
          id: string;
          title: string | null;
          createdAt: string;
        }>;
        for (const session of sessions) {
          merged.set(`session:${session.id}`, {
            id: `session:${session.id}`,
            kind: "session",
            title: session.title ?? "新会话",
            at: session.createdAt,
          });
        }
      }
      if (auditResponse.ok) {
        const audit = (await auditResponse.json()) as Array<{
          id: string;
          action: string;
          metadata?: { name?: string } | null;
          actor: string;
          createdAt: string;
        }>;
        const titles: Record<string, string> = {
          "project.updated": "更新了项目",
          "environment.created": "添加了环境",
          "environment.deleted": "删除了环境",
          "environment.account_saved": "保存了测试账号",
          "environment.account_removed": "移除了测试账号",
          "plan.applied": "应用了测试计划",
          "plan.edited": "编辑了测试计划",
          "plan.usecase_added": "添加了用例集",
          "plan.rejected": "拒绝了测试计划",
          "test_case.updated": "编辑了测试用例",
          "test_case.created": "新建了测试用例",
          "test_case.deleted": "删除了测试用例",
        };
        for (const entry of audit) {
          merged.set(`audit:${entry.id}`, {
            id: `audit:${entry.id}`,
            kind: "audit",
            title: titles[entry.action] ?? entry.action,
            detail: [entry.actor, entry.metadata?.name].filter(Boolean).join(" · "),
            at: entry.createdAt,
          });
        }
      }
      const sorted = [...merged.values()].sort((a, b) => b.at.localeCompare(a.at));
      if (cancelled) return;
      setItems(sorted);
      setLoading(false);
    })().catch(() => {
      if (!cancelled) {
        setError("加载项目动态失败");
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const visibleItems = items.slice(0, visibleCount);
  const hasMore = visibleCount < items.length;

  return (
    <div className="panel-body">
      <div className="panel-summary">
        <span>
          {items.length} 条动态
          {hasMore ? ` · 已显示 ${visibleItems.length}` : ""}
        </span>
        <Info size={14} />
      </div>
      {error && <div className="global-error">{error}</div>}
      <div className="panel-list">
        {visibleItems.map((item) => (
          <div className="panel-list-row static" key={item.id}>
            <span className="panel-list-main">
              <span className={`badge ${item.kind === "run" ? "badge-outline" : "badge-muted"}`}>
                {item.kind === "run" ? "运行" : item.kind === "audit" ? "操作" : "会话"}
              </span>
              <span className="panel-list-title">{item.title}</span>
            </span>
            <span className="panel-list-meta">
              {item.detail ? `${item.detail} · ` : ""}
              {new Date(item.at).toLocaleString("zh-CN")}
            </span>
          </div>
        ))}
        {!items.length && !loading && (
          <div className="explore-empty">这个项目还没有活动和会话。</div>
        )}
        {loading && <div className="explore-empty">正在加载活动……</div>}
      </div>
      {hasMore && (
        <div className="load-more-row">
          <button
            type="button"
            className="secondary-button"
            onClick={() => setVisibleCount((count) => count + ACTIVITY_PAGE_SIZE)}
          >
            加载更多
          </button>
        </div>
      )}
    </div>
  );
}

function InsightsPanel({ projectId }: { projectId?: string }) {
  const navigate = useAppNavigate();
  const [runs, setRuns] = useState<
    Array<{ id: string; status: string; passed: number; failed: number; total: number; createdAt: string }>
  >([]);
  const [cases, setCases] = useState<ProjectCaseRow[]>([]);
  const [coverageTab, setCoverageTab] = useViewParam("tab", "all", INSIGHT_TABS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!projectId) return;
    const [runResponse, caseResponse] = await Promise.all([
      authFetch(`/api/v1/projects/${projectId}/executions`),
      authFetch(`/api/v1/projects/${projectId}/test-cases`),
    ]);
    if (runResponse.ok) {
      setRuns(((await runResponse.json()) as typeof runs).slice(0, 12).reverse());
    }
    if (caseResponse.ok) {
      const body = (await caseResponse.json()) as { cases: ProjectCaseRow[] };
      setCases(body.cases ?? []);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const failures = cases.filter((item) => item.status === "failed");
  const passedCases = cases.filter((item) => item.status === "passed").length;
  const latestRun = runs[runs.length - 1];
  const latestFailedRun = [...runs].reverse().find((run) => run.failed > 0);
  const maxTotal = Math.max(1, ...runs.map((run) => run.total));
  const plannedCount = cases.filter((item) => (item.steps?.length ?? 0) === 0).length;
  const coveredCount = cases.filter((item) => item.status !== "not_run").length;
  const latestRate = coveredCount
    ? Math.round((passedCases / coveredCount) * 100)
    : 0;

  const groups = useMemo(() => {
    const map = new Map<
      string,
      { name: string; items: ProjectCaseRow[] }
    >();
    for (const item of cases) {
      const key = item.categorySlug ?? "default";
      const bucket = map.get(key) ?? {
        name: item.categoryName ?? item.categorySlug ?? "默认用例集",
        items: [],
      };
      bucket.items.push(item);
      map.set(key, bucket);
    }
    return [...map.entries()];
  }, [cases]);

  const visibleGroups = groups.filter(([, group]) => {
    if (coverageTab === "covered") {
      return group.items.some((item) => item.status !== "not_run");
    }
    if (coverageTab === "planned") {
      return group.items.some((item) => (item.steps?.length ?? 0) === 0);
    }
    if (coverageTab === "gap") {
      return group.items.every((item) => (item.steps?.length ?? 0) === 0);
    }
    return true;
  });

  const rerunFailed = async () => {
    if (!projectId || !failures.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/test-cases/run`,
        {
          method: "POST",
          body: JSON.stringify({ caseKeys: failures.map((item) => item.caseKey) }),
        },
      );
      if (!response.ok) {
        setError(`重跑失败：${response.status}`);
        return;
      }
      const body = (await response.json()) as {
        execution: { executionId: string } | null;
      };
      if (body.execution) {
        navigate(`/projects/${projectId}/runs/${body.execution.executionId}`);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel-body insights-panel">
      <PanelPageSummary
        info={
          <InfoTip title="关于洞察">
            洞察汇总最近运行的整体通过率、待修复问题与用例集覆盖情况。所有数字都来自已执行的运行，
            不是估算值。
          </InfoTip>
        }
      >
        {latestRate}% 通过{latestRun ? ` · ${failures.length} 条待修复` : ""}
      </PanelPageSummary>

      {error && <div className="global-error">{error}</div>}

      <section className="insights-card insights-next">
        <div>
          <strong>下一步</strong>
          <p>
            已运行 {coveredCount} / {cases.length} 条测试，{passedCases} 条通过
            {failures.length ? `，${failures.length} 条需要你处理` : "，没有失败用例"}。
          </p>
          {latestFailedRun && (
            <p className="muted">
              最近一次有失败的运行：{new Date(latestFailedRun.createdAt).toLocaleString("zh-CN")}
            </p>
          )}
        </div>
        <div className="insights-next-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={!latestFailedRun}
            onClick={() => {
              if (latestFailedRun) {
                navigate(`/projects/${projectId}/runs/${latestFailedRun.id}`);
              }
            }}
          >
            查看失败运行
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!failures.length || busy}
            onClick={() => void rerunFailed()}
          >
            {busy ? "正在重跑…" : `重跑 ${failures.length} 条失败用例`}
          </button>
        </div>
      </section>

      <div className="insights-metrics">
        {[
          { label: "通过率", value: `${latestRate}%`, hint: `${passedCases} / ${coveredCount} 条已运行测试` },
          { label: "待修复问题", value: String(failures.length), hint: "最近一次状态的失败用例" },
          { label: "已修复", value: "0", hint: "Agent 自动修复的次数" },
          { label: "回归", value: "0", hint: "先通过后失败的用例" },
        ].map((metric) => (
          <section className="insights-metric" key={metric.label}>
            <span className="muted">{metric.label}</span>
            <strong>{metric.value}</strong>
            <span className="muted">{metric.hint}</span>
          </section>
        ))}
      </div>

      <section className="insights-card">
        <div className="insights-card-head">
          <strong>通过率趋势</strong>
          <span className="muted">最近 {runs.length} 次运行</span>
        </div>
        {runs.length ? (
          <div className="insights-bars">
            {runs.map((run) => {
              const height = Math.max(6, Math.round((run.total / maxTotal) * 64));
              const passedHeight = run.total
                ? Math.round((run.passed / run.total) * height)
                : 0;
              return (
                <button
                  type="button"
                  className="insights-bar"
                  key={run.id}
                  title={`${run.passed}/${run.total} 通过`}
                  onClick={() => navigate(`/projects/${projectId}/runs/${run.id}`)}
                >
                  <div className="insights-bar-track" style={{ height }}>
                    <span
                      className="insights-bar-pass"
                      style={{ height: passedHeight }}
                    />
                  </div>
                  <span className="insights-bar-label">
                    {new Date(run.createdAt).toLocaleDateString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                    })}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="explore-empty">还没有运行。应用并运行计划后，这里会显示通过率趋势。</div>
        )}
      </section>

      <section className="insights-card">
        <div className="insights-card-head">
          <strong>待修复问题</strong>
          <span className="muted">{failures.length} 条</span>
        </div>
        {failures.length ? (
          <div className="insights-failures">
            {failures.map((item) => (
              <button
                type="button"
                className="insights-failure"
                key={item.caseKey}
                onClick={() => navigate(`/projects/${projectId}/runs`)}
              >
                <code>{item.caseKey}</code>
                <span>{item.title}</span>
                <span className="badge badge-fail">{item.priority ?? "—"}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="explore-empty">最近一次运行没有失败用例。</div>
        )}
      </section>

      <section className="insights-card">
        <div className="insights-card-head">
          <strong>用例集覆盖</strong>
          <span className="muted">
            {groups.length} 个用例集 · {cases.length} 条测试
          </span>
        </div>
        <div className="insights-coverage-summary">
          <span>通过 {passedCases}</span>
          <span>失败 {failures.length}</span>
          <span>未运行 {cases.length - coveredCount}</span>
          <span>计划中 {plannedCount}</span>
        </div>
        <div className="test-cases-tabs insights-tabs" role="tablist">
          {[
            { key: "all", label: `全部 ${groups.length}` },
            { key: "covered", label: `已覆盖 ${coveredCount}` },
            { key: "planned", label: `计划中 ${plannedCount}` },
            { key: "gap", label: "缺口" },
          ].map((tab) => (
            <button
              key={tab.key}
              role="tab"
              aria-selected={coverageTab === tab.key}
              className={`test-cases-tab ${coverageTab === tab.key ? "active" : ""}`}
              onClick={() => setCoverageTab(tab.key as typeof coverageTab)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <table className="insights-table">
          <thead>
            <tr>
              <th>用例集</th>
              <th>最新结果</th>
            </tr>
          </thead>
          <tbody>
            {visibleGroups.map(([key, group]) => {
              const passed = group.items.filter((item) => item.status === "passed").length;
              const failed = group.items.filter((item) => item.status === "failed").length;
              const rate = group.items.length
                ? Math.round((passed / group.items.length) * 100)
                : 0;
              return (
                <tr key={key}>
                  <td>
                    <strong>{group.name}</strong>
                    <span className="muted">
                      {group.items.length} 条测试 · {Math.round((group.items.length / Math.max(1, cases.length)) * 100)}%
                    </span>
                  </td>
                  <td>
                    {group.items.length
                      ? `${group.items.length} 条 · ${passed} 通过 · ${failed} 失败 · ${rate}% 通过率`
                      : "还没有用例"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!visibleGroups.length && (
          <div className="explore-empty">
            {coverageTab === "gap" ? "没有发现未生成步骤的用例集。" : "没有匹配的用例集。"}
          </div>
        )}
      </section>
    </div>
  );
}

function TestCasePanel({
  projectId,
  caseKey,
  caseTab,
  runId: scopedRunId,
  onCaseTabChange,
  onDeleted,
  onOpenRun,
  environmentId: activeEnvironmentId,
}: {
  projectId?: string;
  caseKey: string;
  caseTab?: ProjectCaseTab;
  runId?: string;
  onCaseTabChange?: (tab: ProjectCaseTab) => void;
  onDeleted: () => void;
  onOpenRun: (runId: string, createdAt: string) => void;
  environmentId?: string;
}) {
  const navigate = useAppNavigate();
  const data = useAppData();
  const [item, setItem] = useState<ProjectCaseRow | null>(null);
  const [environments, setEnvironments] = useState<
    Array<{ id: string; name: string; baseUrl?: string }>
  >([]);
  const [envId, setEnvId] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lists, setLists] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedListId, setSelectedListId] = useState("");
  const [newListName, setNewListName] = useState("");
  const [pickerBusy, setPickerBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState("Medium");
  const [goal, setGoal] = useState("");
  const [steps, setSteps] = useState<
    Array<{ type: "action" | "assertion"; description: string }>
  >([]);
  const [editingStep, setEditingStep] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [runSettings, setRunSettings] = useState<{
    stepTimeoutMs?: number | null;
    device?: string | null;
  } | null>(null);
  const [runSettingsOpen, setRunSettingsOpen] = useState(false);
  const [stepTimeout, setStepTimeout] = useState("");
  const [device, setDevice] = useState("inherit");
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [codeSource, setCodeSource] = useState<"generated_script" | "runtime_trace" | null>(null);
  const [codeGeneratedAt, setCodeGeneratedAt] = useState<string | null>(null);
  const [codeLoading, setCodeLoading] = useState(false);
  const [tab, setTab] = useState<ProjectCaseTab>(caseTab ?? "preview");
  useEffect(() => {
    if (caseTab) setTab(caseTab);
  }, [caseTab]);
  const [resultTab, setResultTab] = useViewParam("result", "analysis", CASE_RESULT_TABS);
  const [view, setView] = useViewParam("view", "replay", CASE_VIEWS);
  const [speed, setSpeed] = useState(1);
  const [latest, setLatest] = useState<{
    runId: string;
    createdAt: string;
    resultId: string;
    status: string;
    failureSignature: string | null;
    failureError: string | null;
    failureCause: string | null;
    failureFixPrompt: string | null;
    steps: Array<{
      id?: string;
      stepIndex?: number;
      plannedType: string | null;
      actualAction: string | null;
      status: string;
      durationMs: number | null;
      pageUrl?: string | null;
      pageTitle?: string | null;
      screenshotPath?: string | null;
    }>;
    touches?: ExecutionTouch[];
    artifacts: Array<{ id: string; kind: string; resultId?: string | null }>;
  } | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoError, setVideoError] = useState(false);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [activeTouchId, setActiveTouchId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [replayImage, setReplayImage] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<HTMLDivElement | null>(null);
  const replayImageCache = useRef(new Map<string, string>());
  const autoplayedResult = useRef<string | null>(null);
  const [history, setHistory] = useState<
    Array<{
      id: string;
      status: string;
      passed: number;
      failed: number;
      total: number;
      createdAt: string;
      caseStatus: string | null;
    }>
  >([]);

  const load = useCallback(async () => {
    if (!projectId) return;
    const [caseResponse, runResponse, envResponse] = await Promise.all([
      authFetch(`/api/v1/projects/${projectId}/test-cases`),
      authFetch(`/api/v1/projects/${projectId}/executions?limit=3`),
      authFetch(`/api/v1/projects/${projectId}/environments`),
    ]);
    if (envResponse.ok) {
      const rows = (await envResponse.json()) as Array<{
        id: string;
        name: string;
        baseUrl?: string;
      }>;
      setEnvironments(rows);
      setEnvId((current) =>
        current && rows.some((row) => row.id === current)
          ? current
          : activeEnvironmentId && rows.some((row) => row.id === activeEnvironmentId)
            ? activeEnvironmentId
            : (rows[0]?.id ?? ""),
      );
    }
    let found: ProjectCaseRow | null = null;
    if (caseResponse.ok) {
      const body = (await caseResponse.json()) as { cases: ProjectCaseRow[] };
      found = (body.cases ?? []).find((row) => row.caseKey === caseKey) ?? null;
      if (found) {
        setItem(found);
        setTitle(found.title);
        setPriority(found.priority ?? "Medium");
        setGoal(found.description ?? "");
        setRunSettings(found.runSettings ?? null);
        setStepTimeout(
          found.runSettings?.stepTimeoutMs ? String(found.runSettings.stepTimeoutMs) : "",
        );
        setDevice(found.runSettings?.device ?? "inherit");
        setCodeGeneratedAt(found.codeGeneratedAt ?? null);
        setSteps(
          (found.steps ?? []).map((step) => ({
            type: step.type === "assertion" ? "assertion" : "action",
            description: step.description,
          })),
        );
        setEditingStep(null);
      }
    }
    if (scopedRunId) {
      const response = await authFetch(`/api/v1/executions/${scopedRunId}`);
      if (response.ok) {
        const detail = (await response.json()) as {
          execution: { id: string; status: string; createdAt: string };
          cases: Array<{
            id: string;
            caseKey: string;
            status: string;
            failureSignature: string | null;
            failureError?: string | null;
            failureCause?: string | null;
            failureFixPrompt?: string | null;
            steps?: Array<{
              id?: string;
              stepIndex?: number;
              plannedType: string | null;
              actualAction: string | null;
              status: string;
              durationMs: number | null;
              pageUrl?: string | null;
              pageTitle?: string | null;
              screenshotPath?: string | null;
            }>;
            touches?: ExecutionTouch[];
          }>;
          artifacts?: Array<{ id: string; kind: string; resultId?: string | null }>;
        };
        const matched = detail.cases?.find((row) => row.caseKey === caseKey);
        const passedCount = detail.cases?.filter((row) => row.status === "passed").length ?? 0;
        const failedCount = detail.cases?.filter((row) => row.status === "failed").length ?? 0;
        setHistory([
          {
            id: scopedRunId,
            status: detail.execution?.status ?? "",
            passed: passedCount,
            failed: failedCount,
            total: detail.cases?.length ?? 0,
            createdAt: detail.execution?.createdAt ?? new Date().toISOString(),
            caseStatus: matched?.status ?? null,
          },
        ]);
        setLatest(
          matched
            ? {
                runId: scopedRunId,
                createdAt: detail.execution?.createdAt ?? new Date().toISOString(),
                resultId: matched.id,
                status: matched.status,
                failureSignature: matched.failureSignature,
                failureError: matched.failureError ?? null,
                failureCause: matched.failureCause ?? null,
                failureFixPrompt: matched.failureFixPrompt ?? null,
                steps: matched.steps ?? [],
                touches: matched.touches ?? [],
                artifacts: detail.artifacts ?? [],
              }
            : null,
        );
      } else {
        setLatest(null);
      }
      return;
    }
    if (runResponse.ok) {
      const runRows = (await runResponse.json()) as Array<{
        id: string;
        status: string;
        passed?: number;
        failed?: number;
        total?: number;
        createdAt: string;
      }>;
      const details = await Promise.all(
        runRows.slice(0, 3).map(async (run) => {
          const response = await authFetch(`/api/v1/executions/${run.id}`);
          if (!response.ok) return { run, detail: null };
          return {
            run,
            detail: (await response.json()) as {
              cases: Array<{
                id: string;
                caseKey: string;
                status: string;
                failureSignature: string | null;
                failureError?: string | null;
                failureCause?: string | null;
                failureFixPrompt?: string | null;
                steps: Array<{
                  id?: string;
                  stepIndex?: number;
                  plannedType: string | null;
                  actualAction: string | null;
                  status: string;
                  durationMs: number | null;
                  pageUrl?: string | null;
                  pageTitle?: string | null;
                  screenshotPath?: string | null;
                }>;
                touches?: ExecutionTouch[];
              }>;
              artifacts?: Array<{
                id: string;
                kind: string;
                resultId?: string | null;
              }>;
            },
          };
        }),
      );
      setHistory(
        details.map(({ run, detail }) => {
          const matched = detail?.cases.find((row) => row.caseKey === caseKey);
          return {
            id: run.id,
            status: run.status,
            passed: run.passed ?? 0,
            failed: run.failed ?? 0,
            total: run.total ?? 0,
            createdAt: run.createdAt,
            caseStatus: matched?.status ?? null,
          };
        }),
      );
      const candidates = details.filter(({ detail }) =>
        detail?.cases.some((row) => row.caseKey === caseKey),
      );
      // Prefer the newest run where this case actually finished. A freshly
      // started run can contain the case as pending/running with no steps yet;
      // selecting it would hide the previous run's log and evidence.
      const latestEntry =
        candidates.find(({ detail }) => {
          const matchedCase = detail?.cases.find((row) => row.caseKey === caseKey);
          return (
            (matchedCase?.status === "passed" ||
              matchedCase?.status === "failed" ||
              matchedCase?.status === "skipped") &&
            (matchedCase.steps?.length ?? 0) > 0
          );
        }) ??
        candidates.find(({ detail }) => {
          const status = detail?.cases.find((row) => row.caseKey === caseKey)?.status;
          return status === "passed" || status === "failed" || status === "skipped";
        }) ??
        candidates[0];
      const latestDetail = latestEntry?.detail;
      const matched = latestDetail?.cases.find((row) => row.caseKey === caseKey);
      setLatest(
        matched && latestEntry
          ? {
              runId: latestEntry.run.id,
              createdAt: latestEntry.run.createdAt,
              resultId: matched.id,
              status: matched.status,
              failureSignature: matched.failureSignature,
              failureError: matched.failureError ?? null,
              failureCause: matched.failureCause ?? null,
              failureFixPrompt: matched.failureFixPrompt ?? null,
              steps: matched.steps,
              touches: matched.touches ?? [],
              artifacts: latestDetail?.artifacts ?? [],
            }
          : null,
      );
    }
  }, [projectId, caseKey, activeEnvironmentId, scopedRunId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Hydrate the existing generated script when the Code tab is opened, so a
  // passed case does not show an empty code tab even though the runner used a script.
  const codeHydrated = useRef(false);
  useEffect(() => {
    codeHydrated.current = false;
    setGeneratedCode(null);
    setCodeSource(null);
    setCodeGeneratedAt(null);
  }, [caseKey, scopedRunId]);
  useEffect(() => {
    if (tab !== "code") codeHydrated.current = false;
  }, [tab]);
  useEffect(() => {
    if (
      tab !== "code" ||
      !projectId ||
      generatedCode ||
      codeLoading ||
      codeHydrated.current
    ) {
      return;
    }
    codeHydrated.current = true;
    setCodeLoading(true);
    void (async () => {
      try {
        const params = new URLSearchParams();
        if (activeEnvironmentId) params.set("environmentId", activeEnvironmentId);
        if (scopedRunId) params.set("runId", scopedRunId);
        const query = params.toString();
        const response = await authFetch(
          `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}/code${
            query ? `?${query}` : ""
          }`,
        );
        if (!response.ok) return;
        const body = (await response.json()) as {
          code: string | null;
          generatedAt: string | null;
          source?: "generated_script" | "runtime_trace" | null;
        };
        setGeneratedCode(body.code);
        setCodeSource(body.source ?? null);
        setCodeGeneratedAt(body.generatedAt);
      } finally {
        setCodeLoading(false);
      }
    })();
  }, [tab, projectId, caseKey, activeEnvironmentId, scopedRunId, generatedCode, codeLoading]);

  useEffect(() => {
    const artifact = latest?.artifacts.find(
      (entry) => entry.kind === "video" && entry.resultId === latest.resultId,
    );
    if (!artifact || !latest) {
      setVideoUrl(null);
      setVideoError(false);
      return;
    }
    let objectUrl: string | null = null;
    let cancelled = false;
    setVideoError(false);
    void (async () => {
      const response = await authFetch(
        `/api/v1/executions/${latest.runId}/artifacts/${artifact.id}`,
      );
      if (cancelled) return;
      if (!response.ok) {
        setVideoError(true);
        return;
      }
      objectUrl = URL.createObjectURL(await response.blob());
      setVideoUrl(objectUrl);
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [latest]);

  const save = async () => {
    if (!projectId || !item || saving) return;
    setSaving(true);
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            title: title.trim() || item.title,
            priority,
            description: goal,
            steps: steps
              .map((step) => ({
                type: step.type,
                description: step.description.trim(),
              }))
              .filter((step) => step.description),
          }),
        },
      );
      if (response.ok) await load();
    } finally {
      setSaving(false);
    }
  };

  const run = async () => {
    if (!projectId) return;
    const selectedEnvironmentId = envId || environments[0]?.id;
    if (!selectedEnvironmentId) return;
    const response = await authFetch(
      `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}/run`,
      {
        method: "POST",
        body: JSON.stringify({ environmentId: selectedEnvironmentId }),
      },
    );
    if (!response.ok) return;
    const body = (await response.json()) as {
      execution: { executionId: string } | null;
    };
    if (body.execution) onOpenRun(body.execution.executionId, new Date().toISOString());
  };

  const remove = async () => {
    if (!projectId) return;
    if (!window.confirm(`确定删除用例「${item?.title ?? caseKey}」吗？`)) return;
    const response = await authFetch(
      `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}`,
      { method: "DELETE" },
    );
    if (response.ok) onDeleted();
  };

  const openPicker = async () => {
    const workspaceId = data.activeWorkspaceId;
    if (!workspaceId) return;
    const response = await authFetch(
      `/api/v1/test-lists?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
    if (!response.ok) return;
    const rows = (await response.json()) as Array<{ id: string; name: string }>;
    setLists(rows);
    setSelectedListId(rows[0]?.id ?? "");
    setNewListName("");
    setPickerOpen(true);
  };

  const addToExistingList = async () => {
    if (!projectId || !selectedListId || pickerBusy) return;
    setPickerBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${selectedListId}/items`, {
        method: "POST",
        body: JSON.stringify({ items: [{ projectId, caseKey }] }),
      });
      if (response.ok) {
        setMessage("已加入测试列表");
        setPickerOpen(false);
      }
    } finally {
      setPickerBusy(false);
    }
  };

  const createListWithCase = async () => {
    const workspaceId = data.activeWorkspaceId;
    const name = newListName.trim();
    if (!workspaceId || !projectId || !name || pickerBusy) return;
    setPickerBusy(true);
    try {
      const response = await authFetch("/api/v1/test-lists", {
        method: "POST",
        body: JSON.stringify({
          workspaceId,
          name,
          items: [{ projectId, caseKey }],
        }),
      });
      if (response.ok) {
        setMessage(`已创建列表「${name}」并加入该用例`);
        setPickerOpen(false);
      }
    } finally {
      setPickerBusy(false);
    }
  };

  const saveRunSettings = async () => {
    if (!projectId || settingsSaving) return;
    setSettingsSaving(true);
    try {
      const settings = {
        stepTimeoutMs: stepTimeout.trim() ? Number(stepTimeout) : null,
        device,
      };
      const response = await authFetch(
        `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ runSettings: settings }),
        },
      );
      if (!response.ok) return;
      setRunSettings(settings);
      setRunSettingsOpen(false);
    } finally {
      setSettingsSaving(false);
    }
  };

  // Playback steps follow the recorded runtime action trace (like the
  // reference run detail), not the natural-language plan step count: one
  // preview/log entry per observed browser action/assertion.
  const playbackSteps = (() => {
    const touches = [...(latest?.touches ?? [])].sort((a, b) => a.seq - b.seq);
    if (touches.length) {
      return touches.map((touch) => {
        const meta = touch.elementMeta ?? {};
        const plannedType =
          meta.actionType === "assert" || meta.stepType === "assertion"
            ? "assertion"
            : "action";
        const failed = meta.status === "failed";
        return {
          id: touch.id,
          touch,
          stepIndex: typeof meta.stepIndex === "number" ? meta.stepIndex : null,
          plannedType,
          actualAction: touch.action ?? "",
          description:
            meta.stepDescription ||
            touch.action ||
            (typeof meta.stepIndex === "number"
              ? steps[meta.stepIndex]?.description ?? ""
              : ""),
          status: failed ? "failed" : "passed",
          durationMs: null as number | null,
          pageUrl: touch.pageUrl,
          pageTitle: touch.pageTitle,
          screenshotPath: touch.screenshotPath,
        };
      });
    }
    return (latest?.steps ?? []).map((step) => ({
      id: step.id,
      touch: null as ExecutionTouch | null,
      stepIndex: step.stepIndex ?? null,
      plannedType: step.plannedType,
      actualAction: step.actualAction ?? "",
      description:
        (typeof step.stepIndex === "number"
          ? steps[step.stepIndex]?.description
          : "") ??
        step.actualAction ??
        "",
      status: step.status,
      durationMs: step.durationMs,
      pageUrl: step.pageUrl ?? null,
      pageTitle: step.pageTitle ?? null,
      screenshotPath: step.screenshotPath ?? null,
    }));
  })();
  const actionSteps = playbackSteps;
  const actionCount = actionSteps.length;
  const currentAction = actionSteps[Math.min(activeStepIndex, Math.max(actionCount - 1, 0))];
  const activeStepNumber = currentAction?.stepIndex ?? null;
  const stepTouches = (latest?.touches ?? []).filter((touch) =>
    activeStepNumber === null
      ? touch.id === currentAction?.touch?.id
      : touch.elementMeta?.stepIndex === activeStepNumber &&
        Boolean(touch.elementMeta?.actionType),
  );
  const activeTouch =
    currentAction?.touch ??
    stepTouches.find((touch) => touch.id === activeTouchId) ??
    [...stepTouches].reverse().find((touch) => touch.screenshotPath) ??
    stepTouches[stepTouches.length - 1] ??
    null;
  const currentStepDescription =
    activeTouch?.action ??
    currentAction?.actualAction ??
    (activeStepNumber !== null ? steps[activeStepNumber]?.description : "") ??
    "";
  const actionTypeLabel = (value?: string | null) => {
    switch (value) {
      case "click":
        return "点击";
      case "double_click":
        return "双击";
      case "fill":
        return "输入";
      case "type":
        return "输入";
      case "select":
        return "选择";
      case "press":
        return "按键";
      case "check":
        return "勾选";
      case "uncheck":
        return "取消勾选";
      case "upload":
        return "上传";
      case "goto":
        return "打开页面";
      case "assert":
        return "断言";
      default:
        return value || "操作";
    }
  };
  const touchBoxStyle = (touch: ExecutionTouch | null) => {
    const box = touch?.elementMeta?.box;
    if (!box) return null;
    const viewport = touch?.elementMeta?.viewport;
    const vw = Number(viewport?.width) > 0 ? Number(viewport?.width) : 1280;
    const vh = Number(viewport?.height) > 0 ? Number(viewport?.height) : 800;
    const left = Math.max(0, Math.min(100, (box.x / vw) * 100));
    const top = Math.max(0, Math.min(100, (box.y / vh) * 100));
    const width = Math.max(0, Math.min(100 - left, (box.width / vw) * 100));
    const height = Math.max(0, Math.min(100 - top, (box.height / vh) * 100));
    return {
      left: `${left}%`,
      top: `${top}%`,
      width: `${width}%`,
      height: `${height}%`,
    };
  };
  const activeTouchBox = touchBoxStyle(activeTouch);
  const activeTouchCaption = (() => {
    if (!activeTouch) return "";
    const meta = activeTouch.elementMeta;
    const label = meta?.label || meta?.locator || "";
    return `${actionTypeLabel(meta?.actionType)}${label ? ` · ${String(label).slice(0, 100)}` : ""}`;
  })();
  const actionTypeAt = (index: number) => actionSteps[index]?.plannedType ?? null;
  const overallFailed = latest?.status === "failed";
  const failedResultStep = overallFailed
    ? (latest?.steps ?? []).find((step) => step.status === "failed")
    : undefined;
  const failedActionIndex = (() => {
    if (!overallFailed) return -1;
    const failedStepIndex =
      typeof failedResultStep?.stepIndex === "number"
        ? failedResultStep.stepIndex
        : null;
    if (failedStepIndex !== null) {
      const candidates = actionSteps
        .map((step, index) => ({ step, index }))
        .filter(
          ({ step }) =>
            step.stepIndex === failedStepIndex &&
            (failedResultStep?.plannedType === "assertion"
              ? step.plannedType === "assertion"
              : true),
        );
      const failedCandidate = [...candidates]
        .reverse()
        .find(({ step }) => step.status === "failed");
      if (failedCandidate) return failedCandidate.index;
      if (candidates.length) return candidates[candidates.length - 1]!.index;
    }
    return actionSteps.findIndex((step) => step.status === "failed");
  })();
  const isActualFailureIndex = (index: number) =>
    overallFailed && index === failedActionIndex;
  const hasRecording = Boolean(videoUrl);
  const projectTitle = data.projectRows.find((row) => row.id === projectId)?.name;
  const currentPageTitle =
    activeTouch?.pageTitle ?? currentAction?.pageTitle ?? null;
  const currentHost =
    (activeTouch?.pageUrl ? hostOf(activeTouch.pageUrl) : "") ||
    (currentAction?.pageUrl ? hostOf(currentAction.pageUrl) : "") ||
    hostOf(environments.find((environment) => environment.id === envId)?.baseUrl ?? "");
  const deviceLabel =
    runSettings?.device === "desktop"
      ? "Desktop 1920 × 1080"
      : runSettings?.device === "laptop"
        ? "Laptop 1440 × 900"
        : runSettings?.device === "mobile"
          ? "Mobile 390 × 844"
          : "项目默认";
  const environmentLabel =
    environments.find((environment) => environment.id === envId)?.name ?? "default";

  const videoTimeForStep = (index: number) => {
    const durations = actionSteps.map((step) => Math.max(0, step.durationMs ?? 0));
    const totalMs = durations.reduce((sum, value) => sum + value, 0);
    if (totalMs > 0) {
      return durations.slice(0, index).reduce((sum, value) => sum + value, 0) / 1000;
    }
    const video = videoRef.current;
    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      return (video.duration * index) / Math.max(actionCount, 1);
    }
    return 0;
  };

  const selectActionStep = (index: number) => {
    if (!actionCount) return;
    setActiveStepIndex(Math.min(Math.max(index, 0), actionCount - 1));
    setView("replay");
    setPlaying(false);
    if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
  };

  const switchToReplay = () => {
    if (!actionCount) return;
    setView("replay");
    if (activeStepIndex >= actionCount - 1) setActiveStepIndex(0);
    setPlaying(true);
  };

  const goToAdjacentAction = (delta: number) => {
    if (!actionCount) return;
    const next = Math.min(Math.max(activeStepIndex + delta, 0), actionCount - 1);
    const wasRecording = view === "recording";
    setActiveStepIndex(next);
    if (wasRecording) {
      setView("replay");
      setPlaying(true);
      if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
    } else if (next >= actionCount - 1) {
      setPlaying(false);
    }
  };

  const togglePlayback = () => {
    if (view === "recording") {
      switchToReplay();
      return;
    }
    if (playing) {
      setPlaying(false);
      return;
    }
    if (activeStepIndex >= actionCount - 1) setActiveStepIndex(0);
    setPlaying(true);
  };

  const toggleFullscreen = () => {
    const node = playerRef.current;
    if (!node) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void node.requestFullscreen?.().catch(() => undefined);
    }
  };

  useEffect(() => {
    if (!hasRecording && view === "recording") setView("replay");
  }, [hasRecording, view]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = speed;
  }, [speed, view, videoUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (view !== "recording") {
      if (video && !video.paused) video.pause();
      return;
    }
    setPlaying(false);
    if (!video) return;
    video.currentTime = videoTimeForStep(activeStepIndex);
    video.playbackRate = speed;
    void video.play().catch(() => undefined);
    // Only react to view/video changes; step changes in recording mode are driven by the video.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, videoUrl]);

  useEffect(() => {
    if (tab !== "preview" || view !== "replay" || !latest) return;
    const playback = actionSteps[Math.min(activeStepIndex, Math.max(actionCount - 1, 0))];
    setActiveTouchId(playback?.touch?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest?.resultId, latest?.runId, latest?.touches?.length, activeStepIndex]);

  useEffect(() => {
    if (tab !== "preview" || view !== "replay" || !latest) return;
    // 1) Prefer the action-time screenshot with its target element box. This
    //    keeps the camera frame aligned with the exact click/fill/select.
    if (activeTouch?.id && activeTouch.screenshotPath) {
      const key = `${latest.runId}:touch:${activeTouch.id}`;
      const cached = replayImageCache.current.get(key);
      if (cached) {
        setReplayImage(cached);
        return;
      }
      let cancelled = false;
      void (async () => {
        const response = await authFetch(
          `/api/v1/executions/${latest.runId}/touches/${activeTouch.id}/asset`,
        );
        if (!response.ok || cancelled) return;
        const url = URL.createObjectURL(await response.blob());
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        replayImageCache.current.set(key, url);
        setReplayImage(url);
      })();
      return () => {
        cancelled = true;
      };
    }
    // 2) Fall back to the latest recorded screenshot (touch or result step).
    let source: (typeof actionSteps)[number] | null = null;
    for (let index = Math.min(activeStepIndex, actionCount - 1); index >= 0; index -= 1) {
      const step = actionSteps[index];
      if (step?.screenshotPath && step.id) {
        source = step;
        break;
      }
    }
    if (!source?.id) return;
    const key = `${latest.runId}:${source.touch ? "touch" : "step"}:${source.id}`;
    const cached = replayImageCache.current.get(key);
    if (cached) {
      setReplayImage(cached);
      return;
    }
    let cancelled = false;
    void (async () => {
      const response = await authFetch(
        source.touch
          ? `/api/v1/executions/${latest.runId}/touches/${source.touch.id}/asset`
          : `/api/v1/executions/${latest.runId}/steps/${source.id}/asset?kind=screenshot`,
      );
      if (!response.ok || cancelled) return;
      const url = URL.createObjectURL(await response.blob());
      if (cancelled) {
        URL.revokeObjectURL(url);
        return;
      }
      replayImageCache.current.set(key, url);
      setReplayImage(url);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    tab,
    view,
    latest,
    activeStepIndex,
    actionSteps,
    activeTouch?.id,
    activeTouch?.screenshotPath,
  ]);

  useEffect(() => {
    const cache = replayImageCache.current;
    return () => {
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
      setReplayImage(null);
    };
  }, [latest?.runId]);

  useEffect(() => {
    if (tab !== "preview" || view !== "replay" || !playing || !actionCount) return;
    if (activeStepIndex >= actionCount - 1) return;
    const step = actionSteps[activeStepIndex];
    const dwellMs =
      (step?.durationMs && step.durationMs > 200 ? Math.min(step.durationMs, 5000) : 1000) / speed;
    const timer = window.setTimeout(() => {
      setActiveStepIndex((previous) => Math.min(previous + 1, actionCount - 1));
    }, dwellMs);
    return () => window.clearTimeout(timer);
  }, [tab, view, playing, activeStepIndex, speed, latest, actionCount, actionSteps]);

  useEffect(() => {
    if (playing && actionCount > 0 && activeStepIndex >= actionCount - 1) setPlaying(false);
  }, [playing, activeStepIndex, actionCount]);

  useEffect(() => {
    setPlaying(false);
    setActiveStepIndex(0);
    setView("replay");
  }, [latest?.resultId]);

  useEffect(() => {
    if (!latest || latest.steps.length < 2) return;
    if (autoplayedResult.current === latest.resultId) return;
    autoplayedResult.current = latest.resultId;
    setPlaying(true);
  }, [latest]);

  return (
    <div className="panel-body test-case-page">
      <div className="test-case-page-head">
        <div>
          <div className="test-case-page-meta">
            <code className="muted">{caseKey}</code>
            <span className={caseBadge(latest?.status ?? item?.status ?? "not_run")}>
              {CASE_STATUS_LABEL[latest?.status ?? item?.status ?? "not_run"] ??
                latest?.status ??
                item?.status ??
                "未运行"}
            </span>
          </div>
          <input
            className="setup-input test-case-page-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        <div className="test-case-page-actions">
          <button className="secondary-button" onClick={() => void openPicker()}>
            加入测试列表
          </button>
          <div className="panel-page-menu run-settings-menu">
            <button
              type="button"
              className="icon-button ghost"
              title="运行设置"
              aria-label="运行设置"
              aria-expanded={runSettingsOpen}
              onClick={() => setRunSettingsOpen((value) => !value)}
            >
              <SlidersHorizontal size={15} />
            </button>
            {runSettingsOpen && (
              <div className="page-menu page-menu-right run-settings-popover">
                <div className="run-settings-head">
                  <strong>运行设置</strong>
                  <span className="muted">这次运行如何执行。保存在这里，与测试计划分开。</span>
                </div>
                <label className="run-settings-row">
                  <span>Step timeout</span>
                  <div className="run-settings-input">
                    <input
                      className="setup-input"
                      inputMode="numeric"
                      placeholder="Default"
                      value={stepTimeout}
                      onChange={(event) => setStepTimeout(event.target.value)}
                    />
                    <span className="muted">ms</span>
                  </div>
                </label>
                <label className="run-settings-row">
                  <span>Device</span>
                  <select
                    className="setup-input"
                    value={device}
                    onChange={(event) => setDevice(event.target.value)}
                  >
                    <option value="inherit">Inherit from project (默认 1280 × 800)</option>
                    <option value="desktop">Desktop (1920 × 1080)</option>
                    <option value="laptop">Laptop (1440 × 900)</option>
                    <option value="mobile">Mobile (390 × 844)</option>
                  </select>
                </label>
                <div className="run-settings-actions">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setRunSettingsOpen(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={settingsSaving}
                    onClick={() => void saveRunSettings()}
                  >
                    {settingsSaving ? "保存中…" : "保存"}
                  </button>
                </div>
              </div>
            )}
          </div>
          <button className="primary-button" onClick={() => void run()}>
            运行此用例
          </button>
          <button className="secondary-button" disabled={saving} onClick={() => void save()}>
            {saving ? "保存中…" : "保存"}
          </button>
        </div>
      </div>

      {message && <div className="inline-notice">{message}</div>}

      <div className="test-case-detail-layout">
        <aside className="test-case-plan-pane">
          <div className="test-case-plan-head">
            <strong>测试计划</strong>
            <span className="muted">{steps.length} 步 · 点击一行编辑</span>
            <select
              className="setup-input test-case-plan-priority"
              value={priority}
              title="优先级"
              onChange={(event) => setPriority(event.target.value)}
            >
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
      <label className="settings-field">
        <span>目标</span>
        <textarea
          className="setup-input test-case-goal"
          rows={3}
          placeholder="这个用例通过时，什么必须为真？"
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
        />
      </label>

      <div className="test-case-steps-head">
        <span>步骤</span>
        <button
          className="secondary-button"
          onClick={() => {
            setSteps((prev) => [...prev, { type: "action", description: "" }]);
            setEditingStep(steps.length);
          }}
        >
          <Plus size={13} /> 添加步骤
        </button>
      </div>
      <div className="test-case-steps">
        {steps.map((step, index) => {
          const editing = editingStep === index;
          return (
            <div
              className={`test-case-step-row ${editing ? "is-editing" : "is-readonly"}`}
              key={`${index}-${step.type}`}
              onClick={editing ? undefined : () => setEditingStep(index)}
            >
              <span className="plan-step-index">{index + 1}</span>
              {editing ? (
                <>
                  <select
                    className="setup-input test-case-step-type"
                    value={step.type}
                    onChange={(event) =>
                      setSteps((prev) =>
                        prev.map((entry, entryIndex) =>
                          entryIndex === index
                            ? {
                                ...entry,
                                type: event.target.value as "action" | "assertion",
                              }
                            : entry,
                        ),
                      )
                    }
                  >
                    <option value="action">操作</option>
                    <option value="assertion">断言</option>
                  </select>
                  <textarea
                    className="setup-input test-case-step-text"
                    rows={2}
                    value={step.description}
                    onChange={(event) =>
                      setSteps((prev) =>
                        prev.map((entry, entryIndex) =>
                          entryIndex === index
                            ? { ...entry, description: event.target.value }
                            : entry,
                        ),
                      )
                    }
                  />
                  <div className="test-case-step-actions">
                    <button
                      className="icon-button ghost"
                      title="上移步骤"
                      disabled={index === 0}
                      onClick={() => {
                        setSteps((prev) => {
                          if (index === 0) return prev;
                          const next = [...prev];
                          [next[index - 1], next[index]] = [
                            next[index]!,
                            next[index - 1]!,
                          ];
                          return next;
                        });
                        setEditingStep(null);
                      }}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      className="icon-button ghost"
                      title="下移步骤"
                      disabled={index === steps.length - 1}
                      onClick={() => {
                        setSteps((prev) => {
                          if (index >= prev.length - 1) return prev;
                          const next = [...prev];
                          [next[index], next[index + 1]] = [
                            next[index + 1]!,
                            next[index]!,
                          ];
                          return next;
                        });
                        setEditingStep(null);
                      }}
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      className="icon-button ghost"
                      title="删除步骤"
                      onClick={() => {
                        setSteps((prev) => prev.filter((_, i) => i !== index));
                        setEditingStep(null);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setEditingStep(null)}
                    >
                      完成
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span
                    className={`plan-step-icon ${step.type === "assertion" ? "assert" : "action"}`}
                    aria-hidden="true"
                  >
                    {step.type === "assertion" ? "⚑" : "✻"}
                  </span>
                  <span className="test-case-step-text-read">
                    {step.description || "未填写步骤内容"}
                  </span>
                  <button
                    type="button"
                    className="icon-button ghost"
                    title="编辑步骤"
                    onClick={(event) => {
                      event.stopPropagation();
                      setEditingStep(index);
                    }}
                  >
                    <Pencil size={13} />
                  </button>
                </>
              )}
            </div>
          );
        })}
        {!steps.length && <div className="muted test-case-steps-empty">还没有步骤。</div>}
      </div>
        </aside>

        <section className="test-case-run-pane">
      <div className="run-view-tabs test-case-page-tabs" role="tablist">
        {[
          { key: "preview", label: "预览" },
          ...(latest ? [{ key: "code", label: "代码" }] : []),
          { key: "history", label: `历史 ${history.length}` },
        ].map((entry) => (
          <button
            key={entry.key}
            role="tab"
            aria-selected={tab === entry.key}
            className={`run-view-tab ${tab === entry.key ? "active" : ""}`}
            onClick={() => {
              const next = entry.key as ProjectCaseTab;
              setTab(next);
              onCaseTabChange?.(next);
            }}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {tab === "preview" && (
        <div className="test-case-preview">
          {latest ? (
            <>
              <div className="test-case-player" ref={playerRef}>
                <div className="test-case-player-head">
                  <span className="test-case-player-title">
                    {projectTitle ?? "用例"}
                    {currentPageTitle ? `: ${currentPageTitle}` : ""}
                  </span>
                  {view === "replay" && stepTouches.length > 0 && (
                    <span className="test-case-player-camera">运镜 · 元素框选</span>
                  )}
                  {view === "recording" && videoUrl && (
                    <span className="test-case-player-camera">录屏回放</span>
                  )}
                  {currentHost && <span className="test-case-player-host">{currentHost}</span>}
                </div>
                <div className="test-case-player-stage">
                  {view === "recording" && videoUrl ? (
                    <video
                      ref={videoRef}
                      src={videoUrl}
                      className="test-case-player-video"
                      controls
                    />
                  ) : replayImage ? (
                    <span className="test-case-player-media">
                      <img src={replayImage} alt="" className="test-case-player-image" />
                      {view === "replay" && activeTouchBox ? (
                        <>
                          <span
                            className="test-case-action-box"
                            style={activeTouchBox}
                          >
                            <i />
                          </span>
                          <span
                            className="test-case-action-box-label"
                            style={{
                              left: activeTouchBox.left,
                              top: activeTouchBox.top,
                            }}
                          >
                            {actionTypeLabel(activeTouch?.elementMeta?.actionType)}
                            {activeTouch?.elementMeta?.label
                              ? `「${String(activeTouch.elementMeta.label).slice(0, 40)}」`
                              : ""}
                          </span>
                        </>
                      ) : null}
                    </span>
                  ) : (
                    <div className="test-case-player-blank">
                      {videoError ? "运行录像加载失败。" : "这一步没有页面截图。"}
                    </div>
                  )}
                  {view === "replay" && (
                    <>
                      {isActualFailureIndex(activeStepIndex) && (
                        <div className="test-case-player-wash" />
                      )}
                      {currentAction && (
                        <div
                          className={`test-case-player-caption ${
                            isActualFailureIndex(activeStepIndex) ? "failed" : ""
                          }`}
                        >
                          <span className={`test-case-caption-icon ${currentAction.status}`}>
                            {actionTypeAt(activeStepIndex) === "assertion" ? (
                              <Flag size={12} />
                            ) : (
                              <MousePointer2 size={12} />
                            )}
                          </span>
                          <span className="test-case-caption-step">#{activeStepIndex + 1}</span>
                          <span className="test-case-caption-text">
                            {currentStepDescription || "（没有记录实际动作）"}
                            {activeTouch && activeTouchCaption ? (
                              <span className="test-case-caption-action">
                                {" "}
                                · Agent 操作：{activeTouchCaption}
                              </span>
                            ) : null}
                          </span>
                          {isActualFailureIndex(activeStepIndex) && latest.failureError && (
                            <span className="test-case-caption-error">{latest.failureError}</span>
                          )}
                        </div>
                      )}
                      {isActualFailureIndex(activeStepIndex) ? (
                        <span className="test-case-player-badge failed" title="失败">
                          <X size={12} />
                        </span>
                      ) : (
                        actionCount > 0 &&
                        !playing &&
                        activeStepIndex >= actionCount - 1 &&
                        latest.status === "passed" && (
                          <span className="test-case-player-badge">
                            <CheckCircle2 size={12} /> 通过 · {actionCount} 个动作
                          </span>
                        )
                      )}
                      <button
                        type="button"
                        className="test-case-player-fullscreen"
                        title="全屏"
                        aria-label="全屏"
                        onClick={toggleFullscreen}
                      >
                        <Maximize2 size={13} />
                      </button>
                    </>
                  )}
                </div>
                {view === "replay" && stepTouches.length > 0 && (
                  <div className="test-case-action-strip" aria-label="本步骤的 Agent 操作">
                    {stepTouches.map((touch, index) => {
                      const meta = touch.elementMeta;
                      const selected = touch.id === activeTouch?.id;
                      return (
                        <button
                          key={touch.id}
                          type="button"
                          className={`test-case-action-chip ${selected ? "active" : ""} ${
                            meta?.status === "failed" ? "failed" : ""
                          }`}
                          onClick={() => {
                            const playbackIndex = actionSteps.findIndex(
                              (entry) => entry.touch?.id === touch.id,
                            );
                            if (playbackIndex >= 0) setActiveStepIndex(playbackIndex);
                            setActiveTouchId(touch.id);
                            setPlaying(false);
                          }}
                          title={meta?.locator ?? touch.action ?? undefined}
                        >
                          <span className="test-case-action-chip-index">{index + 1}</span>
                          <span className="test-case-action-chip-op">
                            {actionTypeLabel(meta?.actionType)}
                          </span>
                          <span className="test-case-action-chip-label">
                            {meta?.label || meta?.locator || touch.action || "页面操作"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="test-case-player-controls">
                  <div className="test-case-controls-left">
                    <button
                      type="button"
                      className="test-case-control-button"
                      title="上一步"
                      aria-label="上一步"
                      disabled={activeStepIndex <= 0}
                      onClick={() => goToAdjacentAction(-1)}
                    >
                      <SkipBack size={15} />
                    </button>
                    <button
                      type="button"
                      className="test-case-control-button primary"
                      title={
                        view === "recording" ? "切换到步骤回放" : playing ? "暂停" : "播放"
                      }
                      aria-label={
                        view === "recording" ? "切换到步骤回放" : playing ? "暂停" : "播放"
                      }
                      onClick={togglePlayback}
                    >
                      {view === "recording" ? (
                        <Play size={15} />
                      ) : playing ? (
                        <Pause size={15} />
                      ) : (
                        <Play size={15} />
                      )}
                    </button>
                    <button
                      type="button"
                      className="test-case-control-button"
                      title="下一步"
                      aria-label="下一步"
                      disabled={activeStepIndex >= actionCount - 1}
                      onClick={() => goToAdjacentAction(1)}
                    >
                      <SkipForward size={15} />
                    </button>
                    <span className="test-case-controls-count">
                      {actionCount ? `${activeStepIndex + 1} / ${actionCount}` : "0 / 0"}
                    </span>
                  </div>
                  <div className="test-case-controls-right">
                    <button
                      type="button"
                      className="test-case-speed"
                      title="播放速度"
                      onClick={() => setSpeed((value) => (value === 1 ? 2 : value === 2 ? 4 : 1))}
                    >
                      {speed}×
                    </button>
                    {hasRecording && (
                      <div className="test-case-view-toggle" role="group" aria-label="视图">
                        <button
                          type="button"
                          className={view === "replay" ? "active" : ""}
                          title="步骤回放与元素框选"
                          aria-label="步骤回放"
                          aria-pressed={view === "replay"}
                          onClick={switchToReplay}
                        >
                          <MonitorPlay size={13} />
                          <span>步骤回放</span>
                        </button>
                        <button
                          type="button"
                          className={view === "recording" ? "active" : ""}
                          title="录屏回放"
                          aria-label="录屏回放"
                          aria-pressed={view === "recording"}
                          onClick={() => setView("recording")}
                        >
                          <Video size={13} />
                          <span>录屏回放</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="test-case-timeline" role="listbox" aria-label="步骤">
                  {actionSteps.map((step, index) => {
                    const state = isActualFailureIndex(index)
                      ? "failed"
                      : step.status === "skipped"
                        ? "skipped"
                        : "passed";
                    return (
                      <button
                        key={`${index}-${step.status}`}
                        type="button"
                        role="option"
                        aria-selected={index === activeStepIndex}
                        aria-label={`#${index + 1} ${step.actualAction || step.description || ""}`}
                        data-tip={`#${index + 1} ${step.actualAction || step.description || ""}`}
                        className={`test-case-timeline-segment ${state} ${
                          index === activeStepIndex ? "current" : ""
                        }`}
                        onClick={() => selectActionStep(index)}
                      >
                        {index === activeStepIndex ? index + 1 : ""}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="test-case-result-tabs" role="tablist">
                {[
                  { key: "analysis", label: "分析" },
                  { key: "runlog", label: `运行日志 ${actionCount}` },
                  { key: "console", label: "控制台" },
                ].map((entry) => (
                  <button
                    key={entry.key}
                    role="tab"
                    aria-selected={resultTab === entry.key}
                    className={`test-case-result-tab ${resultTab === entry.key ? "active" : ""}`}
                    onClick={() => setResultTab(entry.key as typeof resultTab)}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>

              {resultTab === "analysis" && (
                <div className="test-case-analysis">
                  {latest.status === "passed" ? (
                    <>
                      <div className="test-case-analysis-banner pass">
                        <CheckCircle2 size={14} />
                        <strong>测试通过</strong>
                        <span className="test-case-analysis-meta">
                          {new Date(latest.createdAt).toLocaleString("zh-CN")} · {environmentLabel}
                        </span>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => navigate(`/projects/${projectId}/runs/${latest.runId}`)}
                        >
                          查看完整运行
                        </button>
                      </div>
                      <p className="test-case-analysis-note">没有检测到错误。</p>
                    </>
                  ) : latest.status !== "failed" ? (
                    <>
                      <div className="test-case-analysis-banner">
                        <span className="run-live-dot" />
                        <strong>测试运行中</strong>
                        <span className="test-case-analysis-meta">
                          {new Date(latest.createdAt).toLocaleString("zh-CN")} · {environmentLabel}
                        </span>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => navigate(`/projects/${projectId}/runs/${latest.runId}`)}
                        >
                          查看完整运行
                        </button>
                      </div>
                      <p className="test-case-analysis-note">
                        用例仍在执行，完成后会在这里给出最终结果。
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="test-case-analysis-banner fail">
                        <X size={14} />
                        <strong>测试失败</strong>
                        <span className="test-case-analysis-meta">
                          {new Date(latest.createdAt).toLocaleString("zh-CN")} · {environmentLabel}
                        </span>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => navigate(`/projects/${projectId}/runs/${latest.runId}`)}
                        >
                          查看完整运行
                        </button>
                      </div>
                      {(() => {
                        const facts = failureFactsFromRun(latest, steps);
                        return (
                          <div className="test-case-analysis-facts">
                            <div className="test-case-fact">
                              <h4>Expected</h4>
                              <p>{facts.expected}</p>
                              {failedActionIndex >= 0 && (
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => selectActionStep(failedActionIndex)}
                                >
                                  查看第 {failedActionIndex + 1} 步
                                </button>
                              )}
                            </div>
                            <div className="test-case-fact actual">
                              <h4>Actual</h4>
                              <p>{facts.actual}</p>
                            </div>
                            {facts.observations.length > 0 && (
                              <div className="test-case-fact wide">
                                <h4>Observations</h4>
                                <ul>
                                  {facts.observations.map((entry, index) => (
                                    <li key={index}>{entry}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {(latest.failureSignature || latest.failureError) && (
                              <section className="test-case-fact wide">
                                <h4>Error</h4>
                                <p>{latest.failureError || latest.failureSignature}</p>
                              </section>
                            )}
                            {latest.failureCause && (
                              <section className="test-case-fact wide">
                                <h4>Cause</h4>
                                <p>{latest.failureCause}</p>
                              </section>
                            )}
                            {latest.failureFixPrompt && (
                              <section className="test-case-fact wide">
                                <h4>Fix</h4>
                                <p>{latest.failureFixPrompt}</p>
                                <button
                                  type="button"
                                  className="secondary-button"
                                  onClick={() =>
                                    void navigator.clipboard
                                      ?.writeText(latest.failureFixPrompt ?? "")
                                      .catch(() => undefined)
                                  }
                                >
                                  复制修复提示
                                </button>
                              </section>
                            )}
                          </div>
                        );
                      })()}
                    </>
                  )}
                  <div className="test-case-run-details">
                    <span>运行详情</span>
                    <span className="muted">
                      {environmentLabel} · {deviceLabel}
                    </span>
                  </div>
                </div>
              )}

              {resultTab === "runlog" && (
                <div className="test-case-runlog">
                  {actionCount ? (
                    <>
                      <div className="test-case-runlog-head">
                        {failedActionIndex >= 0
                          ? `第 ${failedActionIndex + 1} 个动作失败 · 计划 ${steps.length} 步 · 共执行 ${actionCount} 个动作`
                          : `计划 ${steps.length} 步 · 执行 ${actionCount} 个动作`}
                      </div>
                      {actionSteps.map((step, index) => {
                        const type = actionTypeAt(index);
                        const rowFailed = isActualFailureIndex(index);
                        const recovered = step.status === "failed" && !rowFailed;
                        return (
                          <button
                            type="button"
                            key={`${index}-${step.status}`}
                            className={`test-case-runlog-row ${
                              rowFailed ? "failed" : ""
                            } ${recovered ? "recovered" : ""} ${
                              index === activeStepIndex ? "selected" : ""
                            }`}
                            onClick={() => selectActionStep(index)}
                          >
                            <span className={`test-case-runlog-status ${rowFailed ? "failed" : "passed"}`}>
                              {rowFailed ? (
                                <X size={11} />
                              ) : (
                                <CheckCircle2 size={11} />
                              )}
                            </span>
                            <span className="test-case-runlog-index">#{index + 1}</span>
                            <span className="test-case-runlog-text">
                              {step.actualAction || step.description || "（没有记录实际动作）"}
                              {recovered ? (
                                <em className="test-case-runlog-actual">重试后已恢复</em>
                              ) : null}
                              {step.description &&
                              step.actualAction &&
                              step.description !== step.actualAction ? (
                                <em className="test-case-runlog-actual">
                                  计划步骤：{step.description}
                                </em>
                              ) : null}
                            </span>
                            {type && (
                              <span className="test-case-runlog-type">
                                {type === "assertion" ? (
                                  <Flag size={11} />
                                ) : (
                                  <MousePointer2 size={11} />
                                )}
                                {type === "assertion" ? "断言" : "操作"}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </>
                  ) : (
                    <div className="explore-empty">还没有运行日志。</div>
                  )}
                </div>
              )}

              {resultTab === "console" && (
                <div className="explore-empty test-case-console">
                  本次运行没有记录控制台日志。
                </div>
              )}
            </>
          ) : (
            <div className="test-case-preview-empty">
              <span className="test-case-preview-art">▶</span>
              <strong>还没有运行</strong>
              <p>运行这个测试后，这里会逐步展示执行过程。</p>
            </div>
          )}
        </div>
      )}

      {tab === "code" && (
        <>
          <div className="test-case-code-bar">
            <p className="muted test-case-code-note">
              {generatedCode
                ? codeSource === "runtime_trace"
                  ? `由本次运行时动作轨迹导出的 Playwright Python 复现代码（只读审计）${
                      codeGeneratedAt
                        ? ` · ${new Date(codeGeneratedAt).toLocaleString("zh-CN")}`
                        : ""
                    }`
                  : codeGeneratedAt
                    ? `旧 script 模式生成的历史脚本（默认运行时 Agent 直接执行自然语言步骤）· ${new Date(codeGeneratedAt).toLocaleString("zh-CN")}`
                    : "旧 script 模式生成的历史脚本（默认运行时 Agent 直接执行自然语言步骤）"
                : "还没有生成脚本。运行测试后会根据实际动作轨迹导出 Playwright Python 代码。"}
            </p>
          </div>
          {codeLoading ? (
            <div className="test-case-code-loading">
              <span className="run-live-dot" /> 正在加载脚本…
            </div>
          ) : generatedCode ? (
            <pre className="test-case-code">{generatedCode}</pre>
          ) : (
            <div className="test-case-preview-empty">
              <strong>还没有生成脚本</strong>
              <p>默认运行时 Agent 直接执行自然语言步骤；运行后会根据实际动作轨迹导出 Playwright Python 复现代码。</p>
            </div>
          )}
        </>
      )}

      {tab === "history" && (
        <div className="test-case-history">
          {history.length ? (
            history.map((entry) => (
              <div className="panel-list-row static" key={entry.id}>
                <span className="panel-list-main">
                  <span className={caseBadge(entry.caseStatus ?? "not_run")}>
                    {CASE_STATUS_LABEL[entry.caseStatus ?? "not_run"] ??
                      entry.caseStatus ??
                      "未运行"}
                  </span>
                  <span className="panel-list-title">
                    {new Date(entry.createdAt).toLocaleString("zh-CN")}
                  </span>
                </span>
                <span className="panel-list-meta">
                  {entry.passed} 通过 · {entry.failed} 失败 · {entry.total} 条
                  <button
                    className="text-button"
                    onClick={() => navigate(`/projects/${projectId}/runs/${entry.id}`)}
                  >
                    查看
                  </button>
                </span>
              </div>
            ))
          ) : (
            <div className="explore-empty">这个用例还没有运行历史。</div>
          )}
        </div>
      )}

        </section>
      </div>

      <div className="test-case-page-footer">
        <button className="text-button danger-text" onClick={() => void remove()}>
          删除用例
        </button>
      </div>

      {pickerOpen && (
        <div className="modal-backdrop" onClick={() => setPickerOpen(false)}>
          <div
            className="repo-modal workspace-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <strong>加入测试列表</strong>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>现有列表</span>
                <select
                  className="setup-input"
                  value={selectedListId}
                  onChange={(event) => setSelectedListId(event.target.value)}
                >
                  {lists.map((list) => (
                    <option key={list.id} value={list.id}>
                      {list.name}
                    </option>
                  ))}
                  {!lists.length && <option value="">还没有测试列表</option>}
                </select>
              </label>
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setPickerOpen(false)}>
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={pickerBusy || !selectedListId}
                  onClick={() => void addToExistingList()}
                >
                  加入
                </button>
              </div>
              <div className="settings-field">
                <span>或新建一个列表</span>
                <div className="settings-inline">
                  <input
                    className="setup-input"
                    placeholder="列表名称"
                    value={newListName}
                    onChange={(event) => setNewListName(event.target.value)}
                  />
                  <button
                    className="secondary-button"
                    disabled={pickerBusy || !newListName.trim()}
                    onClick={() => void createListWithCase()}
                  >
                    新建并加入
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TestCasesPanel({
  projectId,
  onEditPlan,
  onRunAll,
  onAddTests,
  onOpenCase,
  onOpenRun,
  running,
  environments = [],
  environmentId,
  onEnvironmentChange,
  onRequestEnvironment,
}: {
  projectId?: string;
  onEditPlan: () => void;
  onRunAll: () => void;
  onAddTests?: () => void;
  onOpenCase: (caseKey: string, title: string) => void;
  onOpenRun: (runId: string, createdAt: string) => void;
  running: boolean;
  environments?: Array<{ id?: string; name: string; baseUrl: string }>;
  environmentId?: string;
  onEnvironmentChange?: (id: string) => void;
  onRequestEnvironment?: (title: string) => Promise<string | null>;
}) {
  const [cases, setCases] = useState<ProjectCaseRow[]>([]);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusTab, setStatusTab] = useViewParam("status", "all", CASE_STATUS_TABS);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [sortKey, setSortKey] = useState<"caseKey" | "status" | "name" | "priority">("caseKey");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<ProjectCaseRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editPriority, setEditPriority] = useState("Medium");
  const [editDescription, setEditDescription] = useState("");
  const [editSteps, setEditSteps] = useState<
    Array<{ type: "action" | "assertion"; description: string }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    void (async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/test-cases`);
      if (!response.ok || cancelled) return;
      const body = (await response.json()) as {
        cases: ProjectCaseRow[];
        lastRunAt: string | null;
      };
      setCases(body.cases ?? []);
      setLastRunAt(body.lastRunAt ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, running, refresh]);

  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (filterRef.current && !filterRef.current.contains(event.target as Node)) {
        setFilterOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [filterOpen]);

  const openCreate = () => {
    const blank: ProjectCaseRow = {
      caseKey: "",
      title: "",
      priority: "Medium",
      categorySlug: null,
      status: "not_run",
      steps: [],
    };
    setEditing(blank);
    setEditTitle("");
    setEditPriority("Medium");
    setEditDescription("");
    setEditSteps([]);
  };

  const openEdit = (item: ProjectCaseRow) => {
    setEditing(item);
    setEditTitle(item.title);
    setEditPriority(item.priority ?? "Medium");
    setEditDescription(item.description ?? "");
    setEditSteps(
      (item.steps ?? []).map((step) => ({
        type: step.type === "assertion" ? "assertion" : "action",
        description: step.description,
      })),
    );
  };

  const saveEdit = async () => {
    if (!projectId || !editing || saving) return;
    const payload = {
      title: editTitle.trim() || editing.title,
      priority: editPriority,
      description: editDescription,
      steps: editSteps
        .map((step) => ({
          type: step.type,
          description: step.description.trim(),
        }))
        .filter((step) => step.description),
    };
    if (!payload.title) return;
    setSaving(true);
    try {
      const creating = !editing.caseKey;
      const response = await authFetch(
        creating
          ? `/api/v1/projects/${projectId}/test-cases`
          : `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(editing.caseKey)}`,
        {
          method: creating ? "POST" : "PATCH",
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) return;
      setEditing(null);
      setRefresh((value) => value + 1);
    } finally {
      setSaving(false);
    }
  };

  const runCase = async () => {
    if (!projectId || !editing) return;
    const selectedEnvironmentId = onRequestEnvironment
      ? await onRequestEnvironment("运行这条测试用例")
      : environmentId || environments[0]?.id;
    if (!selectedEnvironmentId) return;
    const response = await authFetch(
      `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(editing.caseKey)}/run`,
      {
        method: "POST",
        body: JSON.stringify({ environmentId: selectedEnvironmentId }),
      },
    );
    if (!response.ok) return;
    const body = (await response.json()) as {
      execution: { executionId: string } | null;
    };
    if (body.execution) onOpenRun(body.execution.executionId, new Date().toISOString());
  };

  const deleteCase = async () => {
    if (!projectId || !editing) return;
    if (!window.confirm(`确定删除用例「${editing.title}」吗？`)) return;
    const response = await authFetch(
      `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(editing.caseKey)}`,
      { method: "DELETE" },
    );
    if (!response.ok) return;
    setEditing(null);
    setRefresh((value) => value + 1);
  };

  const counts = useMemo(() => {
    const passed = cases.filter((item) => item.status === "passed").length;
    const failed = cases.filter((item) => item.status === "failed").length;
    const planned = cases.filter((item) => (item.steps?.length ?? 0) === 0).length;
    const running = cases.filter((item) => item.status === "running").length;
    const blocked = cases.filter(
      (item) => item.status === "skipped" || item.status === "blocked",
    ).length;
    const generated = cases.filter(
      (item) =>
        (item.steps?.length ?? 0) > 0 &&
        (item.status === "not_run" || item.status === "pending"),
    ).length;
    return { passed, failed, planned, running, blocked, generated };
  }, [cases]);

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase();
    return cases.filter((item) => {
      if (statusTab === "planned" && (item.steps?.length ?? 0) > 0) return false;
      if (
        statusTab === "generated" &&
        ((item.steps?.length ?? 0) === 0 ||
          (item.status !== "not_run" && item.status !== "pending"))
      ) {
        return false;
      }
      if (statusTab === "running" && item.status !== "running") return false;
      if (statusTab === "passed" && item.status !== "passed") return false;
      if (statusTab === "failed" && item.status !== "failed") return false;
      if (
        statusTab === "blocked" &&
        item.status !== "skipped" &&
        item.status !== "blocked"
      ) {
        return false;
      }
      if (priorityFilter !== "all" && (item.priority ?? "") !== priorityFilter) return false;
      if (categoryFilter !== "all" && (item.categorySlug ?? "default") !== categoryFilter) {
        return false;
      }
      if (!text) return true;
      return (
        item.title.toLowerCase().includes(text) || item.caseKey.toLowerCase().includes(text)
      );
    });
  }, [cases, query, statusTab, priorityFilter, categoryFilter]);

  const sorted = useMemo(() => {
    const direction = sortDir === "asc" ? 1 : -1;
    const statusRank: Record<string, number> = {
      not_run: 0,
      pending: 0,
      running: 1,
      passed: 2,
      failed: 3,
      skipped: 4,
      blocked: 4,
    };
    const priorityRank: Record<string, number> = { High: 0, Medium: 1, Low: 2 };
    const value = (item: ProjectCaseRow) => {
      if (sortKey === "caseKey") return item.caseKey;
      if (sortKey === "status") return statusRank[item.status] ?? 9;
      if (sortKey === "priority") return priorityRank[item.priority ?? ""] ?? 9;
      return item.title.toLowerCase();
    };
    return [...filtered].sort((a, b) => {
      const left = value(a);
      const right = value(b);
      const result =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right), "zh-CN", { numeric: true });
      return result * direction;
    });
  }, [filtered, sortKey, sortDir]);

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey === key) {
      setSortDir((value) => (value === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const activeFilterCount =
    (priorityFilter !== "all" ? 1 : 0) + (categoryFilter !== "all" ? 1 : 0);

  const selectedKeys = filtered
    .filter((item) => selected[item.caseKey])
    .map((item) => item.caseKey);

  const runSelected = async () => {
    if (!projectId || !selectedKeys.length) return;
    const selectedEnvironmentId = onRequestEnvironment
      ? await onRequestEnvironment(`运行选中的 ${selectedKeys.length} 条用例`)
      : environmentId || environments[0]?.id;
    if (!selectedEnvironmentId) return;
    const response = await authFetch(`/api/v1/projects/${projectId}/test-cases/run`, {
      method: "POST",
      body: JSON.stringify({
        caseKeys: selectedKeys,
        environmentId: selectedEnvironmentId,
      }),
    });
    if (!response.ok) return;
    const body = (await response.json()) as {
      execution: { executionId: string } | null;
    };
    if (body.execution) onOpenRun(body.execution.executionId, new Date().toISOString());
  };

  const groups = useMemo(() => {
    const map = new Map<string, ProjectCaseRow[]>();
    for (const item of sorted) {
      const key = item.categorySlug ?? "default";
      const bucket = map.get(key) ?? [];
      bucket.push(item);
      map.set(key, bucket);
    }
    return [...map.entries()];
  }, [sorted]);

  return (
    <div className="panel-body test-cases-panel">
      <PanelPageSummary
        info={
          <InfoTip title="关于测试用例">
            测试用例按用例集分组展示。「计划中」表示还没有生成步骤，「已生成」表示已有步骤但尚未运行。
            点击表头可按 ID、状态、名称、优先级升序或降序排序；筛选可以按优先级和用例集收窄列表。
          </InfoTip>
        }
      >
        {cases.length} 条用例
        {counts.failed ? ` · ${counts.failed} 条失败` : ""}
        {lastRunAt ? ` · 最近运行 ${new Date(lastRunAt).toLocaleString("zh-CN")}` : " · 未运行"}
      </PanelPageSummary>

      <div className="test-cases-toolbar">
        <input
          className="setup-input"
          placeholder="搜索用例"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="panel-page-menu" ref={filterRef} style={{ flex: "0 0 auto" }}>
          <button
            type="button"
            className="secondary-button"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((value) => !value)}
          >
            筛选{activeFilterCount ? ` (${activeFilterCount})` : ""}
          </button>
          {filterOpen && (
            <div className="page-menu page-menu-right" style={{ width: 240 }}>
              <label className="settings-field">
                <span>优先级</span>
                <select
                  className="setup-input"
                  value={priorityFilter}
                  onChange={(event) => setPriorityFilter(event.target.value)}
                >
                  <option value="all">全部优先级</option>
                  <option value="High">P0 / High</option>
                  <option value="Medium">P1 / Medium</option>
                  <option value="Low">P2 / Low</option>
                </select>
              </label>
              <label className="settings-field">
                <span>用例集</span>
                <select
                  className="setup-input"
                  value={categoryFilter}
                  onChange={(event) => setCategoryFilter(event.target.value)}
                >
                  <option value="all">全部用例集</option>
                  {[
                    ...new Map(
                      cases.map((item) => [
                        item.categorySlug ?? "default",
                        item.categoryName ?? item.categorySlug ?? "default",
                      ]),
                    ).entries(),
                  ].map(([slug, name]) => (
                    <option key={slug} value={slug}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setPriorityFilter("all");
                  setCategoryFilter("all");
                }}
              >
                重置筛选
              </button>
            </div>
          )}
        </div>
        <button type="button" className="secondary-button" onClick={onEditPlan}>
          编辑测试计划
        </button>
        <button type="button" className="secondary-button" onClick={openCreate}>
          添加测试
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={!onAddTests}
          onClick={onAddTests}
        >
          添加更多测试
        </button>
        {environments.length > 1 && (
          <select
            className="setup-input"
            title="运行环境"
            aria-label="运行环境"
            value={environmentId ?? ""}
            onChange={(event) => onEnvironmentChange?.(event.target.value)}
          >
            {environments.map((environment) => (
              <option key={environment.id ?? environment.name} value={environment.id ?? ""}>
                {environment.name}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="secondary-button"
          disabled={!selectedKeys.length}
          onClick={() => void runSelected()}
        >
          运行选中 {selectedKeys.length}
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={!cases.length || running}
          onClick={onRunAll}
        >
          {running ? "运行中…" : `全部运行 ${cases.length}`}
        </button>
      </div>

      <div className="test-cases-select-row">
        <label className="test-cases-select-all">
          <input
            type="checkbox"
            checked={filtered.length > 0 && selectedKeys.length === filtered.length}
            onChange={(event) => {
              if (event.target.checked) {
                setSelected(
                  Object.fromEntries(filtered.map((item) => [item.caseKey, true])),
                );
              } else {
                setSelected({});
              }
            }}
          />
          全选当前筛选（{filtered.length}）
        </label>
        <button
          type="button"
          className="text-button"
          onClick={() =>
            setCollapsed(
              Object.fromEntries(
                [...new Set(cases.map((item) => item.categorySlug ?? "default"))].map(
                  (slug) => [slug, true],
                ),
              ),
            )
          }
        >
          收起全部
        </button>
      </div>

      <div className="test-cases-tabs" role="tablist">
        {[
          { key: "all", label: `全部 ${cases.length}` },
          { key: "planned", label: `计划中 ${counts.planned}` },
          { key: "generated", label: `已生成 ${counts.generated}` },
          { key: "running", label: `运行中 ${counts.running}` },
          { key: "passed", label: `通过 ${counts.passed}` },
          { key: "failed", label: `失败 ${counts.failed}` },
          { key: "blocked", label: `阻塞 ${counts.blocked}` },
        ].map((tab) => (
          <button
            key={tab.key}
            role="tab"
            aria-selected={statusTab === tab.key}
            className={`test-cases-tab ${statusTab === tab.key ? "active" : ""}`}
            onClick={() => setStatusTab(tab.key as typeof statusTab)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div
        className="test-cases-row"
        style={{ border: "1px solid transparent", background: "transparent", padding: "2px 10px" }}
      >
        <span style={{ width: 13, flex: "0 0 13px" }} />
        {(
          [
            { key: "caseKey", label: "ID", style: { minWidth: 120, textAlign: "left" as const } },
            { key: "status", label: "状态", style: { minWidth: 56, textAlign: "left" as const } },
            { key: "name", label: "用例", style: { flex: 1, textAlign: "left" as const } },
            { key: "priority", label: "优先级", style: { minWidth: 72, textAlign: "left" as const } },
          ] as const
        ).map((column) => (
          <button
            key={column.key}
            type="button"
            className="text-button"
            style={column.style}
            onClick={() => toggleSort(column.key)}
          >
            {column.label}
            {sortKey === column.key &&
              (sortDir === "asc" ? (
                <ArrowUp size={11} style={{ marginLeft: 3 }} />
              ) : (
                <ArrowDown size={11} style={{ marginLeft: 3 }} />
              ))}
          </button>
        ))}
        <span style={{ width: 22, flex: "0 0 22px" }} />
      </div>

      {groups.map(([category, rows]) => {
        const passed = rows.filter((item) => item.status === "passed").length;
        const isCollapsed = Boolean(collapsed[category]);
        const groupSelected = rows.every((item) => selected[item.caseKey]);
        return (
          <section className="test-cases-group" key={category}>
            <div className="test-cases-group-head">
              <input
                type="checkbox"
                aria-label={`选择 ${category} 中全部用例`}
                checked={rows.length > 0 && groupSelected}
                onChange={() =>
                  setSelected((previous) => {
                    const next = { ...previous };
                    for (const item of rows) next[item.caseKey] = !groupSelected;
                    return next;
                  })
                }
              />
              <button
                type="button"
                className="test-cases-group-toggle"
                onClick={() =>
                  setCollapsed((prev) => ({ ...prev, [category]: !prev[category] }))
                }
              >
                <ChevronDown size={13} className={isCollapsed ? undefined : "chevron-open"} />
                <strong>{category}</strong>
                <span className="muted">
                  {rows.length} 条用例 · {passed === rows.length && rows.length > 0 ? "全部通过" : `${passed} 通过`}
                </span>
              </button>
            </div>
            {!isCollapsed && (
              <div className="test-cases-rows">
                {rows.map((item) => (
                  <div className="test-cases-row" key={item.caseKey} data-case-key={item.caseKey}>
                    <input
                      type="checkbox"
                      aria-label={`选择 ${item.title}`}
                      checked={Boolean(selected[item.caseKey])}
                      onChange={(event) =>
                        setSelected((prev) => ({
                          ...prev,
                          [item.caseKey]: event.target.checked,
                        }))
                      }
                    />
                    <code>{item.caseKey}</code>
                    <span className="test-cases-status">
                      <span className={caseBadge(item.status)}>
                        {CASE_STATUS_LABEL[item.status] ?? item.status}
                      </span>
                      {item.statusAt && (
                        <span className="muted">{runTimeAgo(item.statusAt)}</span>
                      )}
                    </span>
                    <button
                      type="button"
                      className="test-cases-title test-cases-title-btn"
                      onClick={() => onOpenCase(item.caseKey, item.title)}
                    >
                      {item.title}
                    </button>
                    <span className="test-cases-priority">{item.priority ?? "—"}</span>
                    <button
                      type="button"
                      className="icon-button ghost"
                      title="编辑用例"
                      onClick={() => openEdit(item)}
                    >
                      <Pencil size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}

      {!groups.length && (
        <div className="explore-empty">
          {cases.length ? "没有匹配的用例。" : "还没有测试计划。先在对话里让 Agent 生成计划并应用。"}
        </div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div
            className="repo-modal test-case-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <strong>{editing.caseKey ? "编辑测试用例" : "新建测试用例"}</strong>
              {editing.caseKey && <code className="muted">{editing.caseKey}</code>}
            </div>
            <div className="test-case-body">
              <label className="settings-field">
                <span>标题</span>
                <input
                  className="setup-input"
                  value={editTitle}
                  onChange={(event) => setEditTitle(event.target.value)}
                />
              </label>
              <label className="settings-field">
                <span>优先级</span>
                <select
                  className="setup-input"
                  value={editPriority}
                  onChange={(event) => setEditPriority(event.target.value)}
                >
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </label>
              <label className="settings-field">
                <span>目标</span>
                <textarea
                  className="setup-input test-case-goal"
                  rows={3}
                  placeholder="这个用例通过时，什么必须为真？"
                  value={editDescription}
                  onChange={(event) => setEditDescription(event.target.value)}
                />
              </label>

              <div className="test-case-steps-head">
                <span>步骤 · 点击一行编辑</span>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() =>
                    setEditSteps((prev) => [
                      ...prev,
                      { type: "action", description: "" },
                    ])
                  }
                >
                  <Plus size={13} /> 添加步骤
                </button>
              </div>
              <div className="test-case-steps">
                {editSteps.map((step, index) => (
                  <div className="test-case-step-row" key={`${index}-${step.type}`}>
                    <span className="plan-step-index">{index + 1}</span>
                    <select
                      className="setup-input test-case-step-type"
                      value={step.type}
                      onChange={(event) =>
                        setEditSteps((prev) =>
                          prev.map((item, itemIndex) =>
                            itemIndex === index
                              ? {
                                  ...item,
                                  type: event.target.value as "action" | "assertion",
                                }
                              : item,
                          ),
                        )
                      }
                    >
                      <option value="action">操作</option>
                      <option value="assertion">断言</option>
                    </select>
                    <textarea
                      className="setup-input test-case-step-text"
                      rows={2}
                      placeholder="Agent 在这里要做什么？"
                      value={step.description}
                      onChange={(event) =>
                        setEditSteps((prev) =>
                          prev.map((item, itemIndex) =>
                            itemIndex === index
                              ? { ...item, description: event.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                    <div className="test-case-step-actions">
                      <button
                        type="button"
                        className="icon-button ghost"
                        title="上移步骤"
                        disabled={index === 0}
                        onClick={() =>
                          setEditSteps((prev) => {
                            if (index === 0) return prev;
                            const next = [...prev];
                            [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                            return next;
                          })
                        }
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-button ghost"
                        title="下移步骤"
                        disabled={index === editSteps.length - 1}
                        onClick={() =>
                          setEditSteps((prev) => {
                            if (index >= prev.length - 1) return prev;
                            const next = [...prev];
                            [next[index], next[index + 1]] = [next[index + 1]!, next[index]!];
                            return next;
                          })
                        }
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-button ghost"
                        title="在此后插入步骤"
                        onClick={() =>
                          setEditSteps((prev) => [
                            ...prev.slice(0, index + 1),
                            { type: "action", description: "" },
                            ...prev.slice(index + 1),
                          ])
                        }
                      >
                        <Plus size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-button ghost"
                        title="删除步骤"
                        onClick={() =>
                          setEditSteps((prev) =>
                            prev.filter((_, itemIndex) => itemIndex !== index),
                          )
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
                {!editSteps.length && (
                  <div className="muted test-case-steps-empty">还没有步骤。</div>
                )}
              </div>
            </div>
            <div className="modal-actions">
              {editing.caseKey && (
                <button className="text-button danger-text" onClick={() => void deleteCase()}>
                  删除用例
                </button>
              )}
              <span className="modal-actions-spacer" />
              {editing.caseKey && (
                <button className="secondary-button" onClick={() => void runCase()}>
                  运行此用例
                </button>
              )}
              <button className="secondary-button" onClick={() => setEditing(null)}>
                取消
              </button>
              <button
                className="primary-button"
                disabled={saving || !editTitle.trim()}
                onClick={() => void saveEdit()}
              >
                {saving ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SetupPanel({
  projectId,
  projectName,
  onManageSettings,
  project,
  pending,
  overrides,
  onOverrideChange,
  onTestAccountChange,
  environment,
  environments,
  environmentCount,
  refreshKey,
  onConfirm,
  onReject,
  busy,
  onEnvironmentsChanged,
}: SetupPanelProps) {
  const proposed = pending?.kind === "confirm" && pending.status === "proposed";
  const draft = project?.status === "draft" && !proposed;
  const [memoryCount, setMemoryCount] = useState(0);
  const [accounts, setAccounts] = useState<
    Record<string, { username: string; last4: string | null } | null>
  >({});
  const [accountEnvId, setAccountEnvId] = useState<string | null>(null);
  const [accountUser, setAccountUser] = useState("");
  const [accountPass, setAccountPass] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [editingEnv, setEditingEnv] = useState<EnvironmentRecord | null | undefined>(
    undefined,
  );
  const [envRefresh, setEnvRefresh] = useState(0);

  const environmentList = useMemo(() => {
    if (proposed) return [];
    if (environments && environments.length) return environments;
    return environment ? [environment] : [];
  }, [proposed, environments, environment]);

  useEffect(() => {
    if (!projectId) {
      setMemoryCount(0);
      return;
    }
    let cancelled = false;
    const loadCount = async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/context`);
      if (!response.ok || cancelled) return;
      const body = (await response.json()) as { entries?: unknown[] };
      if (!cancelled) setMemoryCount(body.entries?.length ?? 0);
    };
    void loadCount();
    const onEvent = () => void loadCount();
    window.addEventListener("reintest:project-updated", onEvent);
    return () => {
      cancelled = true;
      window.removeEventListener("reintest:project-updated", onEvent);
    };
  }, [projectId, refreshKey, envRefresh]);

  useEffect(() => {
    if (!projectId) {
      setAccounts({});
      return;
    }
    const ids = environmentList
      .map((item) => item.id)
      .filter((id): id is string => Boolean(id));
    if (!ids.length) {
      setAccounts({});
      return;
    }
    let cancelled = false;
    void Promise.all(
      ids.map(async (environmentId) => {
        const response = await authFetch(
          `/api/v1/projects/${projectId}/environments/${environmentId}/account`,
        );
        if (!response.ok) return [environmentId, null] as const;
        const body = (await response.json()) as {
          username: string | null;
          last4: string | null;
        };
        return [
          environmentId,
          body.username ? { username: body.username, last4: body.last4 } : null,
        ] as const;
      }),
    ).then((entries) => {
      if (!cancelled) setAccounts(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, environmentList, envRefresh, refreshKey]);

  const saveAccount = async () => {
    if (!projectId || !accountEnvId || accountBusy) return;
    if (!accountUser.trim() || !accountPass) {
      setAccountError("请填写用户名和密码");
      return;
    }
    setAccountBusy(true);
    setAccountError(null);
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/environments/${accountEnvId}/account`,
        {
          method: "PUT",
          body: JSON.stringify({ username: accountUser, password: accountPass }),
        },
      );
      if (!response.ok) {
        setAccountError(`保存失败：${response.status}`);
        return;
      }
      const body = (await response.json()) as {
        username: string;
        last4: string | null;
      };
      setAccounts((previous) => ({ ...previous, [accountEnvId]: body }));
      setAccountEnvId(null);
      setAccountPass("");
    } finally {
      setAccountBusy(false);
    }
  };

  if (draft) {
    return (
      <div className="panel-body">
        <div className="panel-summary">
          <span>暂无项目</span>
          <Info size={14} />
        </div>
        <div className="empty-panel">
          Agent 会在对话里提出项目；确认前，名称、类型和环境会显示在这里。
        </div>
      </div>
    );
  }

  const name = proposed ? (overrides.name ?? "") : (project?.name ?? projectName);
  const type = proposed ? (overrides.type ?? "frontend") : (project?.type ?? "frontend");
  const environmentName = proposed
    ? (overrides.environmentName ?? "Default")
    : (environment?.name ?? "Default");
  const baseUrl = proposed ? (overrides.baseUrl ?? "") : (environment?.baseUrl ?? "");
  const pendingAccount = (proposed ? pending?.args?.testAccount : null) as
    | {
        username?: string;
        loginUrl?: string;
        requiresPassword?: boolean;
      }
    | null
    | undefined;
  const accountUsername =
    overrides.testAccount?.username ?? pendingAccount?.username ?? "";
  const accountLoginUrl =
    overrides.testAccount?.loginUrl ?? pendingAccount?.loginUrl ?? "";
  const accountEnvironment =
    environmentList.find((item) => item.id === accountEnvId) ?? null;

  return (
    <div className="panel-body setup-body--memory">
      {proposed && (
        <div className="setup-summary-row">
          <div className="setup-summary-text">
            <div className="panel-summary">
              <span>{name || "项目"} · 待创建</span>
            </div>
            <p className="setup-summary-hint">没有测试账号时，只会测试公开页面。</p>
          </div>
          <div className="setup-proposal-actions">
            <button className="secondary-button" disabled={busy} onClick={onReject}>
              暂不
            </button>
            <button className="primary-button" disabled={busy} onClick={onConfirm}>
              创建项目
            </button>
          </div>
        </div>
      )}

      <section className="setup-section">
        <div className="section-head">
          <button className="section-title">属性 <ChevronDown size={14} /></button>
          <button className="text-button" onClick={() => onManageSettings?.("general")}>管理</button>
        </div>
        <div className="setup-card">
          <div className="setup-row">
            <span className="row-icon">◈</span>
            <span className="row-label">名称</span>
            {proposed ? (
              <input
                className="setup-input"
                value={overrides.name ?? ""}
                placeholder="项目名称"
                onChange={(event) => onOverrideChange("name", event.target.value)}
              />
            ) : (
              <span className="row-value">{name}</span>
            )}
          </div>
          <div className="setup-row">
            <span className="row-icon">▣</span>
            <span className="row-label">类型</span>
            {proposed ? (
              <div className="type-tabs" role="tablist" aria-label="类型">
                <button
                  type="button"
                  role="tab"
                  aria-selected={type === "frontend"}
                  className={`type-tab ${type === "frontend" ? "active" : ""}`}
                  onClick={() => onOverrideChange("type", "frontend")}
                >
                  前端
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={type === "backend"}
                  className={`type-tab ${type === "backend" ? "active" : ""}`}
                  onClick={() => onOverrideChange("type", "backend")}
                >
                  后端
                </button>
              </div>
            ) : (
              <span className="row-value">
                {type === "frontend" ? "前端" : "后端"}
              </span>
            )}
          </div>
        </div>
      </section>

      <section className="setup-section">
        <div className="section-head">
          <button className="section-title">
            环境 {environmentList.length || environmentCount || 1} <ChevronDown size={14} />
          </button>
          <button className="text-button" onClick={() => onManageSettings?.("environment")}>管理</button>
        </div>
        <div className="setup-card">
          {proposed ? (
            <div className="env-row">
              <span className="env-icon">◎</span>
              <div className="env-text">
                <span className="env-line">
                  <strong>{environmentName}</strong>
                  <span className="env-pill">本次会话</span>
                </span>
                <span>{baseUrl || "还没有环境地址"}</span>
                <span className="env-account">
                  <i />
                  {accountUsername
                    ? `测试账号：${accountUsername} · 创建后通过安全卡片输入密码`
                    : "未提供测试账号（只测试公开页面）"}
                </span>
                <div className="env-account-fields">
                  <input
                    className="setup-input"
                    placeholder="测试账号用户名（可选）"
                    value={accountUsername}
                    onChange={(event) =>
                      onTestAccountChange("username", event.target.value)
                    }
                  />
                  {accountLoginUrl && (
                    <input
                      className="setup-input"
                      placeholder="登录页 URL（可选）"
                      value={accountLoginUrl}
                      onChange={(event) =>
                        onTestAccountChange("loginUrl", event.target.value)
                      }
                    />
                  )}
                </div>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  密码请创建项目后在安全卡片中输入，服务端用 AES-256-GCM 加密保存，不会写入对话、事件或 Agent 上下文。
                </span>
              </div>
            </div>
          ) : environmentList.length ? (
            environmentList.map((item) => {
              const environmentAccount = item.id ? accounts[item.id] : null;
              const openEdit = () => {
                if (!item.id) return;
                setEditingEnv({
                  id: item.id,
                  name: item.name,
                  baseUrl: item.baseUrl,
                  variables: (item as EnvironmentRecord).variables,
                  hasAccount: Boolean(environmentAccount),
                  passwordLast4: environmentAccount?.last4 ?? null,
                });
              };
              return (
                <div
                  className="env-row env-row-clickable"
                  key={item.id ?? item.name}
                  role="button"
                  tabIndex={item.id ? 0 : -1}
                  onClick={openEdit}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      openEdit();
                    }
                  }}
                >
                  <span className="env-icon">◎</span>
                  <div className="env-text">
                    <span className="env-line">
                      <strong>{item.name}</strong>
                    </span>
                    <span>{item.baseUrl || "还没有环境地址"}</span>
                    <span className="env-account">
                      <i />
                      {environmentAccount
                        ? `${environmentAccount.username} · ••••${environmentAccount.last4 ?? ""}`
                        : "No test account"}
                    </span>
                  </div>
                  <button
                    className="secondary-button"
                    disabled={!projectId || !item.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      setAccountEnvId(item.id ?? null);
                      setAccountUser(environmentAccount?.username ?? "");
                      setAccountPass("");
                      setAccountError(null);
                    }}
                  >
                    {environmentAccount ? "更新测试账号" : "添加测试账号"}
                  </button>
                  <ChevronRight size={16} className="muted-icon" />
                </div>
              );
            })
          ) : (
            <div className="context-empty">还没有环境，点击新建环境</div>
          )}
        </div>
      </section>
      {editingEnv !== undefined && projectId && (
        <EditEnvironmentDialog
          projectId={projectId}
          environment={editingEnv}
          onClose={() => setEditingEnv(undefined)}
          onSaved={() => {
            setEditingEnv(undefined);
            setEnvRefresh((value) => value + 1);
            onEnvironmentsChanged?.();
          }}
          onDeleted={() => {
            setEditingEnv(undefined);
            setEnvRefresh((value) => value + 1);
            onEnvironmentsChanged?.();
          }}
        />
      )}

      <section className="setup-section">
        <div className="section-head">
          <button className="section-title">上下文 <ChevronDown size={14} /></button>
          <button
            className="text-button"
            onClick={() => onManageSettings?.("context")}
          >
            管理
          </button>
        </div>
        <div className="context-tabs">
          <div className="context-tab active">
            项目记忆 <span>{memoryCount}</span>
          </div>
        </div>
        <div className="setup-card setup-memory">
          <ProjectContextPanel
            projectId={projectId}
            refreshKey={refreshKey}
            onCountChange={setMemoryCount}
            onChanged={() => {
              setEnvRefresh((value) => value + 1);
              window.dispatchEvent(new Event("reintest:project-updated"));
            }}
          />
        </div>
      </section>
      {accountEnvId && (
        <div className="modal-backdrop" onClick={() => setAccountEnvId(null)}>
          <div
            className="repo-modal workspace-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <strong>
                测试账号
                {accountEnvironment ? ` · ${accountEnvironment.name}` : ""}
              </strong>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>用户名</span>
                <input
                  className="setup-input"
                  value={accountUser}
                  onChange={(event) => setAccountUser(event.target.value)}
                />
              </label>
              <label className="settings-field">
                <span>密码</span>
                <input
                  className="setup-input"
                  type="password"
                  value={accountPass}
                  autoComplete="new-password"
                  onChange={(event) => setAccountPass(event.target.value)}
                />
              </label>
              <p className="muted" style={{ fontSize: 11.5 }}>
                凭据只保存在服务端，使用 AES-256-GCM 加密；页面只显示用户名和密码后四位。
              </p>
              {accountError && <div className="global-error">{accountError}</div>}
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setAccountEnvId(null)}>
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={accountBusy}
                  onClick={() => void saveAccount()}
                >
                  {accountBusy ? "保存中…" : "保存"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PlanPanel({
  plan,
  planVersionId,
  onApply,
  onPlan,
  status,
  diff,
  onChanged,
  onNotify,
  onGroupRemoved,
  editorRequest,
  onEditorRequestHandled,
  projectId,
  environments = [],
  environmentId,
  onEnvironmentChange,
}: {
  plan: PlanGroup[];
  projectId?: string;
  planVersionId: string | null;
  onApply?: (run: boolean, caseKeys?: string[]) => void;
  onPlan?: () => void;
  status?: string | null;
  diff?: { added: number; changed: number; removed: number; unchanged: number } | null;
  onChanged?: () => void;
  onNotify?: (message: string) => void;
  onGroupRemoved?: (groupKey: string) => void;
  editorRequest?: number;
  onEditorRequestHandled?: () => void;
  environments?: Array<{ id?: string; name: string; baseUrl: string }>;
  environmentId?: string;
  onEnvironmentChange?: (id: string) => void;
}) {
  const showSelection = status === "proposed" || status == null;
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const group of plan) {
      initial[group.title] = true;
      for (const item of group.cases) initial[item.key] = true;
    }
    return initial;
  });
  const [openCases, setOpenCases] = useState<Record<string, boolean>>({});
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<"form" | "yaml">("form");
  const [draft, setDraft] = useState<PlanGroup[]>([]);
  const [yamlText, setYamlText] = useState("");
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [removedCaseKeys, setRemovedCaseKeys] = useState<string[]>([]);
  const [editorBaseline, setEditorBaseline] = useState("");
  const [expandedCases, setExpandedCases] = useState<Record<string, boolean>>({});
  const [openEditorMenu, setOpenEditorMenu] = useState<number | null>(null);
  const [groupMenuKey, setGroupMenuKey] = useState<string | null>(null);
  const [pendingDeleteGroup, setPendingDeleteGroup] = useState<PlanGroup | null>(null);
  const [pendingDeleteEditorGroup, setPendingDeleteEditorGroup] = useState<{
    index: number;
    title: string;
    count: number;
  } | null>(null);
  const [discardEditorConfirm, setDiscardEditorConfirm] = useState(false);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);
  const editorRequestRef = useRef(0);
  const openEditorRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!groupMenuKey) return;
    const onPointerDown = (event: PointerEvent) => {
      if (groupMenuRef.current && !groupMenuRef.current.contains(event.target as Node)) {
        setGroupMenuKey(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [groupMenuKey]);

  useEffect(() => {
    setChecked((previous) => {
      const next = { ...previous };
      for (const group of plan) {
        if (next[group.title] === undefined) next[group.title] = true;
        for (const item of group.cases) {
          if (next[item.key] === undefined) next[item.key] = true;
        }
      }
      return next;
    });
  }, [plan]);

  // /cases 的“编辑测试计划”会请求 /plan 打开编辑态；/plan 默认仍是列表态。
  // 请求只消费一次：打开后通知父组件清零，避免面板重新挂载时再次进入编辑态。
  useEffect(() => {
    if (!editorRequest) {
      editorRequestRef.current = 0;
      return;
    }
    if (editorRequest === editorRequestRef.current) return;
    if (status !== "applied" || !planVersionId || plan.length === 0) return;
    editorRequestRef.current = editorRequest;
    openEditorRef.current();
    onEditorRequestHandled?.();
  }, [editorRequest, status, planVersionId, plan.length, onEditorRequestHandled]);

  const total = plan.reduce((sum, group) => sum + group.cases.length, 0);
  const selectedKeys = plan
    .flatMap((group) => group.cases)
    .filter((item) => checked[item.key])
    .map((item) => item.key);
  const selectedTotal = selectedKeys.length;

  if (total === 0) {
    return (
      <div className="panel-body plan-body">
        <div className="panel-summary">
          <span>未编写</span>
          <InfoTip title="关于测试计划">
            测试计划在应用前只是提案；应用后才会写入项目并参与运行。每条用例包含目标与步骤，
            可以展开查看，也可以在编辑器中用 Form 或 YAML 批量修改。
          </InfoTip>
        </div>
        <div className="plan-empty">
          <ClipboardList size={44} className="plan-empty-art" />
          <strong>还没有测试计划</strong>
          <p>
            Agent 读取应用后会把计划写在这里。
            <br />
            在你应用之前，Reintest 上不会有任何变化。
          </p>
          <button
            type="button"
            className="secondary-button"
            disabled={!onPlan}
            onClick={onPlan}
          >
            规划测试
          </button>
        </div>
      </div>
    );
  }

  const planToYaml = (groups: PlanGroup[]) => {
    const header = [
      "# Reintest test plan",
      "#",
      "# How to edit:",
      '# - Change a test case by editing its "name", "description", "priority" or "steps".',
      '# - Add a test case anywhere; leave out "id" (or use a new one).',
      '# - Move a test case by placing it under another use case.',
      '# - Add a use case with a new "useCase" block; "slug" is optional.',
      '# - Remove a test case or a whole use case by deleting it from this file.',
      '# - Steps: a plain line is an action, "assert: ..." checks the expected result.',
      "#",
      "# Save when you are done to apply your changes.",
      "# ----------------------------------------------------------------------------",
      "",
    ].join("\n");
    const body = stringifyYaml(
      {
        useCases: groups.map((group) => ({
        useCase: group.title,
        slug: group.slug,
        testCases: group.cases.map((item) => ({
          id: item.key,
          priority:
            ({
              P0: "High",
              P1: "Medium",
              P2: "Low",
              高: "High",
              中: "Medium",
              低: "Low",
            } as Record<string, string>)[item.priority] ?? item.priority,
          name: item.title,
          description: item.goal ?? "",
          steps: (item.stepList ?? []).map((step) =>
            step.type === "assertion"
              ? `assert: ${step.description}`
              : step.description,
          ),
        })),
        })),
      },
      { lineWidth: 0 },
    );
    return `${header}${body}`;
  };

  const yamlToPlan = (text: string): PlanGroup[] => {
    const parsed = parseYaml(text) as unknown;
    const asList = (value: unknown): unknown[] => {
      if (Array.isArray(value)) return value;
      if (value && typeof value === "object") return [value];
      return [];
    };
    const rawGroups = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>).useCases !== undefined
          ? asList((parsed as Record<string, unknown>).useCases)
          : (parsed as Record<string, unknown>).useCase !== undefined
            ? asList((parsed as Record<string, unknown>).useCase)
            : (parsed as Record<string, unknown>).testCases !== undefined
              ? [
                  {
                    name: (parsed as Record<string, unknown>).name,
                    id: (parsed as Record<string, unknown>).id,
                    cases: (parsed as Record<string, unknown>).testCases,
                  },
                ]
              : []
        : [];
    if (!rawGroups.length) {
      throw new Error("YAML 里至少需要一个 useCases 或 useCase");
    }

    const parseStep = (raw: unknown): { type: "action" | "assertion"; description: string } => {
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        const assertion = /^(assert|assertion|断言)\s*[:：]\s*(.*)$/i.exec(trimmed);
        if (assertion) {
          return {
            type: "assertion",
            description: assertion[2] || trimmed,
          };
        }
        return { type: "action", description: trimmed };
      }
      if (raw && typeof raw === "object") {
        const step = raw as Record<string, unknown>;
        const type = String(step.type ?? (step.assert ? "assertion" : "action"));
        return {
          type: type === "assertion" ? "assertion" : "action",
          description: String(step.description ?? step.text ?? step.assert ?? ""),
        };
      }
      return { type: "action", description: "" };
    };

    return rawGroups.map((rawGroup, groupIndex) => {
      const useCase = (rawGroup ?? {}) as Record<string, unknown>;
      const rawCases = asList(useCase.cases ?? useCase.testCases);
      return {
        title: String(useCase.title ?? useCase.name ?? `用例集 ${groupIndex + 1}`),
        slug: String(
          useCase.slug ??
            useCase.id ??
            `usecase-${crypto.randomUUID().slice(0, 8)}`,
        ),
        isNew: true,
        cases: rawCases.map((rawCase, caseIndex) => {
          const item = (rawCase ?? {}) as Record<string, unknown>;
          const rawPriority = String(item.priority ?? item.severity ?? "Medium");
          const aliases: Record<string, "High" | "Medium" | "Low"> = {
            P0: "High",
            P1: "Medium",
            P2: "Low",
            high: "High",
            medium: "Medium",
            low: "Low",
            高: "High",
            中: "Medium",
            低: "Low",
          };
          const priority = aliases[rawPriority] ?? "Medium";
          const rawSteps = item.steps;
          const stepList = (
            typeof rawSteps === "string"
              ? rawSteps.split(/\r?\n/)
              : asList(rawSteps)
          )
            .map(parseStep)
            .filter((step) => step.description);
          return {
            key: String(
              item.key ??
                item.id ??
                `case-${crypto.randomUUID().slice(0, 8)}`,
            ),
            title: String(item.title ?? item.name ?? `测试 ${caseIndex + 1}`),
            priority,
            steps: stepList.length,
            isNew: true,
            goal:
              (item.goal ?? item.description)
                ? String(item.goal ?? item.description)
                : undefined,
            stepList,
          };
        }),
      };
    });
  };

  const openEditor = () => {
    const copy = plan.map((group) => ({
      ...group,
      cases: group.cases.map((item) => ({
        ...item,
        stepList: (item.stepList ?? []).map((step) => ({ ...step })),
      })),
    }));
    setDraft(copy);
    setYamlText(planToYaml(copy));
    setEditorTab("form");
    setEditorError(null);
    setRemovedCaseKeys([]);
    setEditorBaseline(planToYaml(copy));
    const firstKey = copy[0]?.cases[0]?.key;
    setExpandedCases(firstKey ? { [firstKey]: true } : {});
    setEditorOpen(true);
  };
  openEditorRef.current = openEditor;

  const patchCase = (groupIndex: number, caseIndex: number, patch: Partial<PlanGroup["cases"][number]>) => {
    setDraft((previous) =>
      previous.map((group, gIndex) =>
        gIndex === groupIndex
          ? {
              ...group,
              cases: group.cases.map((item, cIndex) =>
                cIndex === caseIndex ? { ...item, ...patch } : item,
              ),
            }
          : group,
      ),
    );
  };

  const addTestCase = (groupIndex: number) => {
    const key = `case-${crypto.randomUUID().slice(0, 8)}`;
    setExpandedCases((previous) => ({ ...previous, [key]: true }));
    setDraft((previous) =>
      previous.map((group, gIndex) =>
        gIndex === groupIndex
          ? {
              ...group,
              cases: [
                ...group.cases,
                {
                  key,
                  title: "新测试",
                  priority: "Medium" as const,
                  steps: 0,
                  isNew: true,
                  goal: "",
                  stepList: [],
                },
              ],
            }
          : group,
      ),
    );
  };

  const removeTestCase = (groupIndex: number, caseIndex: number) => {
    setDraft((previous) =>
      previous.map((group, gIndex) =>
        gIndex === groupIndex
          ? { ...group, cases: group.cases.filter((_, cIndex) => cIndex !== caseIndex) }
          : group,
      ),
    );
    const removed = draft[groupIndex]?.cases[caseIndex];
    if (removed) setRemovedCaseKeys((keys) => [...keys, removed.key]);
  };

  const addUseCaseGroup = () => {
    setDraft((previous) => [
      ...previous,
      {
        title: "新用例集",
        slug: `usecase-${crypto.randomUUID().slice(0, 8)}`,
        isNew: true,
        cases: [],
      },
    ]);
  };

  const persistGroups = async (groups: PlanGroup[], removed: string[] = []) => {
    if (!projectId || !planVersionId || groupBusy) return false;
    setGroupBusy(true);
    setGroupError(null);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}/plan/edits`, {
        method: "POST",
        body: JSON.stringify({
          planVersionId,
          categories: groups.map((group) => ({
            slug: group.slug ?? `usecase-${group.title}`,
            name: group.title,
          })),
          cases: groups.flatMap((group) =>
            group.cases.map((item) => ({
              caseKey: item.key,
              title: item.title,
              priority: item.priority,
              description: item.goal ?? "",
              categorySlug: group.slug ?? null,
              steps: (item.stepList ?? []).map((step) => ({
                type: step.type,
                description: step.description,
              })),
            })),
          ),
          removedCaseKeys: removed,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setGroupError(body.error ?? `操作失败：${response.status}`);
        return false;
      }
      onChanged?.();
      return true;
    } finally {
      setGroupBusy(false);
    }
  };

  const renameGroup = async (group: PlanGroup) => {
    const value = renameValue.trim();
    if (!value || value === group.title) {
      setRenamingKey(null);
      return;
    }
    const groupKey = group.slug ?? group.title;
    const next = plan.map((item) =>
      (item.slug ?? item.title) === groupKey ? { ...item, title: value } : item,
    );
    if (await persistGroups(next)) {
      setRenamingKey(null);
    }
  };

  const deleteGroup = (group: PlanGroup) => {
    setGroupMenuKey(null);
    setPendingDeleteGroup(group);
  };

  const confirmDeleteGroup = async () => {
    const group = pendingDeleteGroup;
    if (!group) return;
    const groupKey = group.slug ?? group.title;
    const next = plan.filter((item) => (item.slug ?? item.title) !== groupKey);
    const removed = group.cases.map((item) => item.key);
    if (!(await persistGroups(next, removed))) {
      setPendingDeleteGroup(null);
      setGroupError("删除用例集失败，请重试");
      onNotify?.("删除用例集失败，请重试");
      return;
    }
    setPendingDeleteGroup(null);
    onGroupRemoved?.(groupKey);
    onNotify?.(
      removed.length > 0
        ? `已删除用例集「${group.title}」及 ${removed.length} 条测试`
        : `已删除用例集「${group.title}」`,
    );
  };

  const saveEditor = async () => {
    if (!projectId || editorSaving) return;
    let groups = draft;
    if (editorTab === "yaml") {
      try {
        groups = yamlToPlan(yamlText);
        setDraft(groups);
      } catch (error) {
        setEditorError(error instanceof Error ? error.message : "YAML 解析失败");
        return;
      }
    }
    if (groups.some((group) => !group.title.trim())) {
      setEditorError("用例集名称不能为空");
      return;
    }
    if (groups.some((group) => group.cases.some((item) => !item.title.trim()))) {
      setEditorError("测试名称不能为空");
      return;
    }
    const keys = groups.flatMap((group) => group.cases.map((item) => item.key));
    if (new Set(keys).size !== keys.length) {
      setEditorError("测试 key 重复，请检查 YAML");
      return;
    }
    if (!planVersionId) {
      setEditorError("当前计划版本不可编辑，请刷新后重试");
      return;
    }
    setEditorSaving(true);
    setEditorError(null);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}/plan/edits`, {
        method: "POST",
        body: JSON.stringify({
          planVersionId,
          categories: groups.map((group) => ({
            slug: group.slug ?? `usecase-${group.title}`,
            name: group.title,
          })),
          cases: groups.flatMap((group) =>
            group.cases.map((item) => ({
              caseKey: item.key,
              title: item.title,
              priority: item.priority,
              description: item.goal ?? "",
              categorySlug: group.slug ?? null,
              steps: (item.stepList ?? []).map((step) => ({
                type: step.type,
                description: step.description,
              })),
            })),
          ),
          removedCaseKeys,
        }),
      });
      if (!response.ok) {
        if (response.status === 409) {
          setEditorError("计划已被更新，请刷新后重试");
          onChanged?.();
          return;
        }
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setEditorError(body.error ?? `保存失败：${response.status}`);
        return;
      }
      setEditorOpen(false);
      onChanged?.();
      onNotify?.("测试计划已保存");
    } finally {
      setEditorSaving(false);
    }
  };

  if (editorOpen) {
    return (
      <div className="panel-body plan-editor">
        <div className="plan-editor-summary">
          <span>
            {draft.reduce((sum, group) => sum + group.cases.length, 0)} 条测试 ·{" "}
            {draft.length} 个用例集
          </span>
          <InfoTip title="关于测试计划">
            编辑后点击保存才会写入项目；Form 和 YAML 是同一份计划数据的两种视图。
            步骤中普通行是操作，`assert:` 开头是断言。
          </InfoTip>
        </div>
        <div className="plan-editor-bar">
          <div className="run-view-tabs" role="tablist" aria-label="编辑方式">
            <button
              role="tab"
              aria-selected={editorTab === "form"}
              className={`run-view-tab ${editorTab === "form" ? "active" : ""}`}
              onClick={() => {
                if (editorTab === "yaml") {
                  try {
                    setDraft(yamlToPlan(yamlText));
                  } catch (error) {
                    setEditorError(
                      error instanceof Error ? error.message : "YAML 解析失败",
                    );
                    return;
                  }
                }
                setEditorError(null);
                setEditorTab("form");
              }}
            >
              Form
            </button>
            <button
              role="tab"
              aria-selected={editorTab === "yaml"}
              className={`run-view-tab ${editorTab === "yaml" ? "active" : ""}`}
              onClick={() => {
                setYamlText(planToYaml(draft));
                setEditorTab("yaml");
              }}
            >
              YAML
            </button>
          </div>
          <div className="plan-editor-actions">
            <button
              className="secondary-button"
              disabled={editorSaving}
              onClick={() => {
                const current = editorTab === "yaml" ? yamlText : planToYaml(draft);
                if (current !== editorBaseline) {
                  setDiscardEditorConfirm(true);
                  return;
                }
                setEditorOpen(false);
              }}
            >
              取消
            </button>
            <button
              className="primary-button"
              disabled={
                editorSaving ||
                (editorTab === "yaml" ? yamlText : planToYaml(draft)) === editorBaseline
              }
              onClick={() => void saveEditor()}
            >
              {editorSaving ? "保存中…" : "保存"}
            </button>
          </div>
        </div>

        {editorError && <div className="global-error">{editorError}</div>}

        {editorTab === "yaml" ? (
          <textarea
            className="setup-input plan-yaml"
            value={yamlText}
            spellCheck={false}
            onChange={(event) => setYamlText(event.target.value)}
          />
        ) : (
          <div className="plan-editor-groups">
            {draft.map((group, groupIndex) => (
              <section className="plan-editor-group" key={group.slug ?? groupIndex}>
                <div className="plan-editor-group-head">
                  <input
                    className="setup-input plan-editor-group-name"
                    value={group.title}
                    onChange={(event) =>
                      setDraft((previous) =>
                        previous.map((item, index) =>
                          index === groupIndex
                            ? { ...item, title: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                  <span className="muted">
                    {group.cases.length} 条测试 · {group.isNew ? "新增" : "已有"}
                  </span>
                  <div className="row-menu-wrap">
                    <button
                      className="icon-button ghost"
                      title="用例集操作"
                      onClick={() =>
                        setOpenEditorMenu(openEditorMenu === groupIndex ? null : groupIndex)
                      }
                    >
                      <MoreHorizontal size={15} />
                    </button>
                    {openEditorMenu === groupIndex && (
                      <div className="row-menu" role="menu">
                        <button
                          role="menuitem"
                          onClick={() => {
                            setOpenEditorMenu(null);
                            addTestCase(groupIndex);
                          }}
                        >
                          <Plus size={13} /> 添加测试
                        </button>
                        <button
                          role="menuitem"
                          onClick={() => {
                            setOpenEditorMenu(null);
                            document
                              .querySelectorAll<HTMLInputElement>(".plan-editor-group-name")
                              [groupIndex]?.focus();
                          }}
                        >
                          重命名用例集
                        </button>
                        <button
                          className="danger"
                          role="menuitem"
                          onClick={() => {
                            setOpenEditorMenu(null);
                            setPendingDeleteEditorGroup({
                              index: groupIndex,
                              title: group.title,
                              count: group.cases.length,
                            });
                          }}
                        >
                          <Trash2 size={13} /> 删除用例集
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="plan-editor-cases">
                  {group.cases.map((item, caseIndex) => {
                    const expanded = expandedCases[item.key] === true;
                    const stepList = item.stepList ?? [];
                    return (
                      <div className={`plan-editor-case ${expanded ? "expanded" : ""}`} key={item.key}>
                        <button
                          type="button"
                          className="plan-editor-case-head"
                          onClick={() =>
                            setExpandedCases((previous) => ({
                              ...previous,
                              [item.key]: !expanded,
                            }))
                          }
                        >
                          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          <span className={`priority priority-${item.priority.toLowerCase()}`} />
                          <strong className="plan-editor-case-title">
                            {item.title || "未命名测试"}
                          </strong>
                          <span className="muted">{stepList.length || item.steps || 0} 步</span>
                        </button>
                        {expanded && (
                          <div className="plan-editor-case-body">
                            <label className="plan-editor-field">
                              <span>Priority</span>
                              <select
                                className="setup-input"
                                value={item.priority}
                                onChange={(event) =>
                                  patchCase(groupIndex, caseIndex, {
                                    priority: event.target.value as "High" | "Medium" | "Low",
                                  })
                                }
                              >
                                <option value="High">High</option>
                                <option value="Medium">Medium</option>
                                <option value="Low">Low</option>
                              </select>
                            </label>
                            <label className="plan-editor-field">
                              <span>Name</span>
                              <input
                                className="setup-input"
                                value={item.title}
                                placeholder="测试名称"
                                onChange={(event) =>
                                  patchCase(groupIndex, caseIndex, { title: event.target.value })
                                }
                              />
                            </label>
                            <label className="plan-editor-field plan-editor-field-block">
                              <span>Goal</span>
                              <textarea
                                className="setup-input plan-editor-goal"
                                rows={3}
                                placeholder="这个测试通过时必须为真"
                                value={item.goal ?? ""}
                                onChange={(event) =>
                                  patchCase(groupIndex, caseIndex, { goal: event.target.value })
                                }
                              />
                            </label>
                            <div className="plan-editor-steps">
                              {stepList.map((step, stepIndex) => (
                                <div className="plan-editor-step" key={stepIndex}>
                                  <button
                                    type="button"
                                    className={`plan-step-icon ${step.type === "assertion" ? "assert" : "action"}`}
                                    title={
                                      step.type === "assertion"
                                        ? "断言（点击改为操作）"
                                        : "操作（点击改为断言）"
                                    }
                                    onClick={() => {
                                      const next = [...stepList];
                                      next[stepIndex] = {
                                        ...step,
                                        type:
                                          step.type === "assertion" ? "action" : "assertion",
                                      };
                                      patchCase(groupIndex, caseIndex, {
                                        stepList: next,
                                        steps: next.length,
                                      });
                                    }}
                                  >
                                    {step.type === "assertion" ? "⚑" : "✻"}
                                  </button>
                                  <input
                                    className="setup-input plan-editor-step-input"
                                    value={step.description}
                                    placeholder="步骤描述"
                                    onChange={(event) => {
                                      const next = [...stepList];
                                      next[stepIndex] = {
                                        ...step,
                                        description: event.target.value,
                                      };
                                      patchCase(groupIndex, caseIndex, {
                                        stepList: next,
                                        steps: next.length,
                                      });
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="icon-button ghost"
                                    title="删除步骤"
                                    onClick={() => {
                                      const next = stepList.filter(
                                        (_, index) => index !== stepIndex,
                                      );
                                      patchCase(groupIndex, caseIndex, {
                                        stepList: next,
                                        steps: next.length,
                                      });
                                    }}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              ))}
                              <button
                                type="button"
                                className="text-button plan-editor-add-step"
                                onClick={() => {
                                  const next = [
                                    ...stepList,
                                    { type: "action" as const, description: "" },
                                  ];
                                  patchCase(groupIndex, caseIndex, {
                                    stepList: next,
                                    steps: next.length,
                                  });
                                }}
                              >
                                <Plus size={12} /> Add Step
                              </button>
                            </div>
                            <button
                              type="button"
                              className="text-button danger-text plan-editor-delete-test"
                              onClick={() => removeTestCase(groupIndex, caseIndex)}
                            >
                              <Trash2 size={12} /> Delete Test
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <button
                  className="secondary-button plan-editor-add"
                  onClick={() => addTestCase(groupIndex)}
                >
                  <Plus size={13} /> 添加测试
                </button>
              </section>
            ))}
            <button className="secondary-button plan-editor-add" onClick={addUseCaseGroup}>
              <Plus size={13} /> 添加用例集
            </button>
          </div>
        )}

        {pendingDeleteEditorGroup && (
          <ConfirmDialog
            title="删除用例集"
            message={
              pendingDeleteEditorGroup.count > 0
                ? `将删除用例集「${pendingDeleteEditorGroup.title}」及其中的 ${pendingDeleteEditorGroup.count} 条测试，保存后生效。`
                : `将删除用例集「${pendingDeleteEditorGroup.title}」，保存后生效。`
            }
            confirmLabel="删除"
            danger
            onConfirm={() => {
              const target = pendingDeleteEditorGroup;
              setDraft((previous) =>
                previous.filter((_, index) => index !== target.index),
              );
              setPendingDeleteEditorGroup(null);
              onNotify?.(`已从计划中移除用例集「${target.title}」，保存后生效`);
            }}
            onCancel={() => setPendingDeleteEditorGroup(null)}
          />
        )}

        {discardEditorConfirm && (
          <ConfirmDialog
            title="放弃修改"
            message="还有未保存的修改，确定离开编辑吗？"
            confirmLabel="放弃"
            danger
            onConfirm={() => {
              setDiscardEditorConfirm(false);
              setEditorOpen(false);
            }}
            onCancel={() => setDiscardEditorConfirm(false)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="panel-body plan-body">
      <div className="plan-toolbar">
        <span className="plan-count">
          {total} 条测试
          {showSelection ? (
            <span className="blue"> · +{total} 条来自本次会话</span>
          ) : (
            <span className="muted"> · {plan.length} 个用例集</span>
          )}
        </span>
        {diff && showSelection && (
          <span className="plan-diff-summary">
            <span className="diff-added">+{diff.added} 新增</span>
            <span className="diff-changed">~{diff.changed} 修改</span>
            <span className="diff-removed">−{diff.removed} 删除</span>
            <span className="muted">{diff.unchanged} 未变</span>
          </span>
        )}
        <div className="plan-actions">
          {showSelection && environments.length > 1 && (
            <label className="plan-environment-picker">
              <span>环境</span>
              <select
                className="setup-input"
                value={environmentId ?? ""}
                onChange={(event) => onEnvironmentChange?.(event.target.value)}
              >
                {environments.map((item) => (
                  <option key={item.id ?? item.name} value={item.id ?? ""}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <InfoTip title="关于测试计划">
            应用前这里是提案，勾选后才会写入项目。应用后每条用例都带有目标与步骤；
            用例集右上角的菜单可以重命名或删除。
          </InfoTip>
          {showSelection ? (
            <>
              <button
                className="secondary-button"
                disabled={!planVersionId || selectedTotal === 0}
                onClick={() => onApply?.(false, selectedKeys)}
              >
                仅应用
              </button>
              <button
                className="primary-button"
                disabled={!planVersionId || selectedTotal === 0}
                onClick={() => onApply?.(true, selectedKeys)}
              >
                应用并运行 {selectedTotal} 条测试 <ChevronDown size={14} />
              </button>
            </>
          ) : (
            <>
              {status === "applied" && (
                <button className="secondary-button" onClick={openEditor}>
                  编辑测试计划
                </button>
              )}
              <button
                className="primary-button"
                disabled={!planVersionId}
                onClick={() => onApply?.(true)}
              >
                运行 {total} 条测试
              </button>
            </>
          )}
        </div>
      </div>

      {groupError && <div className="global-error">{groupError}</div>}

      <div className="plan-tree">
        {plan.map((group) => {
          const groupChecked = group.cases.every((item) => checked[item.key]);
          const groupKey = group.slug ?? group.title;
          const canManage = status === "applied" && !showSelection;
          return (
            <div className="plan-group" key={groupKey}>
              <div className="plan-group-head">
                {showSelection && (
                  <input
                    type="checkbox"
                    checked={groupChecked}
                    onChange={(event) => {
                      const value = event.target.checked;
                      setChecked((previous) => {
                        const next = { ...previous, [group.title]: value };
                        for (const item of group.cases) next[item.key] = value;
                        return next;
                      });
                    }}
                  />
                )}
                {renamingKey === groupKey ? (
                  <>
                    <input
                      className="setup-input plan-editor-group-name"
                      autoFocus
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void renameGroup(group);
                        if (event.key === "Escape") setRenamingKey(null);
                      }}
                    />
                    <button
                      type="button"
                      className="text-button"
                      disabled={groupBusy}
                      onClick={() => void renameGroup(group)}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setRenamingKey(null)}
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    <span className="plan-group-name">{group.title}</span>
                    <span className="muted">{group.cases.length} 条测试</span>
                    {showSelection && group.cases.filter((item) => item.isNew).length > 0 && (
                      <span className="plan-group-delta">
                        · +{group.cases.filter((item) => item.isNew).length}
                      </span>
                    )}
                    {showSelection && group.isNew && <span className="new-pill">新用例</span>}
                  </>
                )}
                {canManage && (
                  <div
                    ref={groupMenuKey === groupKey ? groupMenuRef : undefined}
                    style={{ position: "relative", marginLeft: "auto" }}
                  >
                    <button
                      type="button"
                      className="icon-button ghost"
                      title="用例集操作"
                      aria-expanded={groupMenuKey === groupKey}
                      onClick={() =>
                        setGroupMenuKey((value) => (value === groupKey ? null : groupKey))
                      }
                    >
                      ⋯
                    </button>
                    {groupMenuKey === groupKey && (
                      <div className="page-menu page-menu-right" style={{ width: 150 }}>
                        <button
                          type="button"
                          className="page-menu-item"
                          onClick={() => {
                            setRenamingKey(groupKey);
                            setRenameValue(group.title);
                            setGroupMenuKey(null);
                          }}
                        >
                          <strong>重命名</strong>
                        </button>
                        <button
                          type="button"
                          className="page-menu-item"
                          disabled={groupBusy}
                          onClick={() => void deleteGroup(group)}
                        >
                          <strong>删除用例集</strong>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="plan-cases">
                {group.cases.map((item) => {
                  const expanded = Boolean(openCases[item.key]);
                  const hasDetail = Boolean(item.goal || item.stepList?.length);
                  return (
                    <div key={item.key} className="plan-case-block">
                      <div className={`plan-case ${showSelection && checked[item.key] ? "selected" : ""}`}>
                        {showSelection && (
                          <input
                            type="checkbox"
                            checked={!!checked[item.key]}
                            onChange={(event) =>
                              setChecked((prev) => ({ ...prev, [item.key]: event.target.checked }))
                            }
                          />
                        )}
                        <button
                          type="button"
                          className="plan-case-main"
                          aria-expanded={expanded}
                          disabled={!hasDetail}
                          onClick={() =>
                            setOpenCases((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                          }
                        >
                          <span className={`priority priority-${item.priority.toLowerCase()}`} />
                          <span className="case-title">{item.title}</span>
                          {showSelection && item.isNew && <span className="new-pill">新</span>}
                          {item.change === "added" && <span className="plan-change added">新增</span>}
                          {item.change === "changed" && <span className="plan-change changed">修改</span>}
                          <span className="case-steps">{item.steps} 步</span>
                          {hasDetail && (
                            <ChevronDown
                              size={14}
                              className={`muted-icon ${expanded ? "case-chevron-open" : ""}`}
                            />
                          )}
                        </button>
                      </div>
                      {expanded && hasDetail && (
                        <div className="plan-case-detail">
                          {item.goal && (
                            <div className="plan-detail-row">
                              <span className="plan-detail-label">目标</span>
                              <p className="plan-detail-text">{item.goal}</p>
                            </div>
                          )}
                          {item.stepList && item.stepList.length > 0 && (
                            <div className="plan-detail-row">
                              <span className="plan-detail-label">步骤</span>
                              <ol className="plan-detail-steps">
                                {item.stepList.map((step, index) => (
                                  <li key={`${item.key}-${index}`}>
                                    <span className="plan-step-index">{index + 1}</span>
                                    <span
                                      className={`plan-step-icon ${step.type === "assertion" ? "assert" : "action"}`}
                                      aria-hidden="true"
                                    >
                                      {step.type === "assertion" ? "⚑" : "✻"}
                                    </span>
                                    <span className="plan-step-text">{step.description}</span>
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {pendingDeleteGroup && (
        <ConfirmDialog
          title="删除用例集"
          message={
            pendingDeleteGroup.cases.length > 0
              ? `将删除用例集「${pendingDeleteGroup.title}」及其中的 ${pendingDeleteGroup.cases.length} 条测试，此操作不可撤销。`
              : `将删除用例集「${pendingDeleteGroup.title}」。`
          }
          confirmLabel="删除"
          danger
          busy={groupBusy}
          onConfirm={() => void confirmDeleteGroup()}
          onCancel={() => {
            if (!groupBusy) setPendingDeleteGroup(null);
          }}
        />
      )}
    </div>
  );
}

interface BrowserStepView {
  id: string;
  title: string;
  status: string;
  pageUrl?: string;
  screenshot?: string;
  error?: string;
  detail?: string;
  durationMs?: number;
  point?: { x: number; y: number };
}

interface PageReadView {
  url: string;
  title?: string;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function pathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

function explorationData(events: SessionEvent[]) {
  const stepMap = new Map<string, BrowserStepView>();
  const reads: PageReadView[] = [];
  const readSeen = new Set<string>();
  const opened: string[] = [];
  const openedSeen = new Set<string>();
  let filesRead = 0;
  let filesWritten = 0;
  let notes = "";
  let notesUpdatedAt = "";

  for (const event of events) {
    if (event.type === "exploration_notes") {
      const payload = event.payload as Record<string, unknown>;
      if (typeof payload.content === "string") notes = payload.content;
      if (typeof payload.updatedAt === "string") notesUpdatedAt = payload.updatedAt;
    }
    if (event.type === "browser_step") {
      const payload = event.payload as Record<string, unknown>;
      const id = String(payload.id ?? `step-${event.seq}`);
      const previous = stepMap.get(id);
      stepMap.set(id, {
        id,
        title: String(payload.title ?? previous?.title ?? "浏览器步骤"),
        status: String(payload.status ?? previous?.status ?? "running"),
        pageUrl: typeof payload.pageUrl === "string" ? payload.pageUrl : previous?.pageUrl,
        screenshot:
          typeof payload.screenshot === "string" ? payload.screenshot : previous?.screenshot,
        error: typeof payload.error === "string" ? payload.error : previous?.error,
        detail: typeof payload.detail === "string" ? payload.detail : previous?.detail,
        durationMs:
          typeof payload.durationMs === "number" ? payload.durationMs : previous?.durationMs,
        point:
          payload.point &&
          typeof (payload.point as Record<string, unknown>).x === "number" &&
          typeof (payload.point as Record<string, unknown>).y === "number"
            ? {
                x: Number((payload.point as Record<string, unknown>).x),
                y: Number((payload.point as Record<string, unknown>).y),
              }
            : previous?.point,
      });
      if (typeof payload.pageUrl === "string" && !openedSeen.has(payload.pageUrl)) {
        openedSeen.add(payload.pageUrl);
        opened.push(payload.pageUrl);
      }
    }
    if (event.type === "browser_page") {
      const payload = event.payload as Record<string, unknown>;
      const url = typeof payload.url === "string" ? payload.url : "";
      if (url && !openedSeen.has(url)) {
        openedSeen.add(url);
        opened.push(url);
      }
    }
    if (event.type === "web_page_read") {
      const payload = event.payload as Record<string, unknown>;
      const url = typeof payload.url === "string" ? payload.url : "";
      if (url && !readSeen.has(url)) {
        readSeen.add(url);
        reads.push({ url, title: typeof payload.title === "string" ? payload.title : undefined });
      }
    }
    if (event.type === "tool_end") {
      const toolName = String(event.payload.toolName ?? "");
      if (/^(gitea_|get_repo_summary|read_file|read|grep|find|ls)$/.test(toolName) && !event.payload.isError) {
        filesRead += 1;
      }
      if (/^write_file/.test(toolName) && !event.payload.isError) {
        filesWritten += 1;
      }
    }
  }

  const steps = [...stepMap.values()];
  const active = steps.some((step) => step.status === "running");
  const current = [...steps].reverse().find((step) => step.status === "running") ?? steps.at(-1);
  const currentUrl =
    [...opened].reverse()[0] ??
    [...steps].reverse().find((step) => step.pageUrl)?.pageUrl ??
    "";
  const screenshot = [...steps].reverse().find((step) => step.screenshot)?.screenshot;
  return {
    steps,
    reads,
    opened,
    filesRead,
    filesWritten,
    active,
    current,
    currentUrl,
    screenshot,
    notes,
    notesUpdatedAt,
  };
}

function AuthImage({
  sessionId,
  file,
  alt,
}: {
  sessionId: string;
  file: string;
  alt: string;
}) {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    void (async () => {
      const response = await authFetch(
        `/api/v1/sessions/${sessionId}/exploration/${encodeURIComponent(file)}`,
      );
      if (!response.ok || cancelled) return;
      const blob = await response.blob();
      if (cancelled) return;
      objectUrl = URL.createObjectURL(blob);
      setSource(objectUrl);
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [sessionId, file]);
  if (!source) {
    return (
      <div className="browser-image-loading">
        <Loader2 size={18} className="spin" /> 正在加载页面截图…
      </div>
    );
  }
  return <img className="browser-image" src={source} alt={alt} />;
}

function LiveBrowserFrame({
  sessionId,
  active,
  file,
  alt,
}: {
  sessionId?: string;
  active: boolean;
  file?: string;
  alt: string;
}) {
  const [liveSource, setLiveSource] = useState<string | null>(null);
  useEffect(() => {
    if (!sessionId || !active) {
      setLiveSource(null);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let currentUrl: string | null = null;
    const tick = async () => {
      try {
        const response = await authFetch(
          `/api/v1/sessions/${sessionId}/exploration/live.jpg?t=${Date.now()}`,
          { cache: "no-store" },
        );
        if (response.ok && !cancelled) {
          const blob = await response.blob();
          if (blob.size > 0 && !cancelled) {
            const nextUrl = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => {
              if (cancelled) {
                URL.revokeObjectURL(nextUrl);
                return;
              }
              const previous = currentUrl;
              currentUrl = nextUrl;
              setLiveSource(nextUrl);
              if (previous) URL.revokeObjectURL(previous);
            };
            img.onerror = () => URL.revokeObjectURL(nextUrl);
            img.src = nextUrl;
          }
        }
      } catch {
        // keep the previous frame; static screenshots remain available
      }
      if (!cancelled) timer = window.setTimeout(() => void tick(), 140);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [sessionId, active]);

  if (active && liveSource) {
    return <img className="browser-image browser-live-image" src={liveSource} alt={alt} />;
  }
  if (file && sessionId) {
    return <AuthImage sessionId={sessionId} file={file} alt={alt} />;
  }
  if (active) {
    return (
      <div className="browser-skeleton" aria-label="正在打开页面">
        <span className="skeleton-line long" />
        <span className="skeleton-line" />
        <span className="skeleton-line short" />
        <div className="skeleton-cards">
          <span />
          <span />
          <span />
        </div>
      </div>
    );
  }
  return null;
}

function ExplorationPanel({
  events,
  sessionId,
  repoSummary,
  onAddCode,
  isPreview,
}: {
  events: SessionEvent[];
  sessionId?: string;
  repoSummary: Record<string, unknown> | null;
  onAddCode: () => void;
  isPreview: boolean;
}) {
  const data = explorationData(events);
  const hasActivity =
    data.steps.length > 0 ||
    data.reads.length > 0 ||
    data.opened.length > 0 ||
    data.filesWritten > 0;

  return (
    <div className="panel-body exploration-body">
      <div className="panel-summary">
        <span>
          {!hasActivity
            ? "尚未打开"
            : [
                data.steps.length ? `${data.steps.length} 步` : "",
                data.reads.length ? `${data.reads.length} 页读取` : "",
                data.filesRead ? `${data.filesRead} 个文件读取` : "",
                data.filesWritten ? `${data.filesWritten} 个文件写入` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
        </span>
        <Info size={14} />
      </div>

      <div className="browser-frame">
        <div className="browser-bar">
          <span className="browser-dots">
            <i />
            <i />
            <i />
          </span>
          <span className="browser-address">
            {data.currentUrl
              ? `${hostOf(data.currentUrl)}${pathOf(data.currentUrl)}`
              : "about:blank"}
          </span>
          <span className={`browser-state ${data.active ? "active" : ""}`}>
            {data.active ? "Live" : data.currentUrl ? "已关闭" : "未打开"}
          </span>
        </div>
        <div className="browser-canvas">
          {!isPreview && (data.active || data.screenshot) ? (
            <>
              <LiveBrowserFrame
                sessionId={sessionId}
                active={data.active}
                file={data.screenshot}
                alt={data.current?.title ?? "浏览器截图"}
              />
              {data.active && data.current?.point && (
                <span
                  key={`${data.current.id}-${data.current.status}`}
                  className="browser-cursor-dot"
                  style={{
                    left: `${(data.current.point.x / 1440) * 100}%`,
                    top: `${(data.current.point.y / 900) * 100}%`,
                  }}
                />
              )}
            </>
          ) : !data.active && data.currentUrl ? (
            <div className="browser-empty">
              <span className="browser-closed-chip">
                <ImageOff size={13} /> 浏览器已关闭
              </span>
            </div>
          ) : (
            <div className="browser-empty">
              <Globe2 size={22} />
              <span>当 Agent 打开应用时，浏览器会在这里实时显示。</span>
            </div>
          )}
        </div>
        <div className="browser-caption">
          <span className={`step-state ${data.current?.status ?? "idle"}`}>
            {data.current?.status === "error" ? (
              <AlertCircle size={13} />
            ) : data.current?.status === "running" ? (
              <Loader2 size={13} className="spin" />
            ) : (
              <CheckCircle2 size={13} />
            )}
          </span>
          <span className="browser-caption-text">
            {data.current?.title ??
              (data.currentUrl ? "浏览器已关闭" : "等待 Agent 打开应用")}
          </span>
          {data.active && <Loader2 size={13} className="spin muted-icon" />}
        </div>
      </div>

      {data.notes && (
        <section className="explore-section exploration-notes-section">
          <div className="explore-section-head">
            <h4>Exploration Notes</h4>
            <span>{data.active ? "实时更新" : data.notesUpdatedAt ? "探索笔记" : ""}</span>
          </div>
          <div className="exploration-notes-card">
            <MarkdownText text={data.notes} />
          </div>
        </section>
      )}

      {data.opened.length > 0 && (
        <section className="explore-section">
          <div className="explore-section-head">
            <h4>已打开页面</h4>
            {data.opened[0] && <span>{hostOf(data.opened[0])}</span>}
          </div>
          <div className="explore-list">
            {data.opened.map((url) => (
              <div className="explore-row" key={url}>
                <Globe2 size={14} />
                <span className="explore-path">{pathOf(url)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="explore-section">
        <div className="explore-section-head">
          <h4>已读取页面</h4>
          <span>以文本方式在浏览器外获取</span>
        </div>
        {data.reads.length ? (
          <div className="explore-list">
            {data.reads.map((page) => (
              <div className="explore-row" key={page.url}>
                <Globe2 size={14} />
                <span className="explore-path">
                  {hostOf(page.url)} {pathOf(page.url)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="explore-empty">还没有读取页面。给 Agent 一个 URL 后，它读过的页面会显示在这里。</div>
        )}
      </section>

      <section className="explore-section">
        <div className="explore-section-head">
          <h4>代码</h4>
        </div>
        {repoSummary ? (
          <div className="explore-code">
            <Code2 size={14} />
            <div>
              <strong>{String(repoSummary.repoFullName ?? "Gitea 仓库")}</strong>
              <span>Agent 读取过的代码会显示在这里。</span>
            </div>
          </div>
        ) : (
          <div className="explore-code-empty">
            <span>还没有关联仓库。在对话中给 Agent 一个 Gitea 仓库，它读过的代码会显示在这里。</span>
            <button className="secondary-button" onClick={onAddCode}>
              添加
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function SuggestedCards({
  failed = 0,
  caseCount = 0,
  hasRepo = false,
  onSend,
}: {
  failed?: number;
  caseCount?: number;
  hasRepo?: boolean;
  onSend?: (text: string) => void;
}) {
  return (
    <div className="suggested">
      <div className="suggested-head">建议</div>
      <div className="suggested-cards">
        {failed > 0 ? (
          <button
            className="suggested-card"
            onClick={() =>
              onSend?.("帮我分析一下最近的失败用例，判断是产品问题还是用例问题")
            }
          >
            <div className="suggested-art art-plan">
              <span className="art-line" />
              <span className="art-tag">/failures</span>
            </div>
            <strong>处理 {failed} 条失败</strong>
            <span>分析原因与下一步</span>
          </button>
        ) : (
          <button
            className="suggested-card"
            onClick={() => onSend?.("帮我了解这个应用，生成一份项目简介")}
          >
            <div className="suggested-art art-learn">
              <span className="art-line" />
              <span className="art-line short" />
              <span className="art-tag">/setup</span>
            </div>
            <strong>了解应用</strong>
            <span>生成项目简介</span>
          </button>
        )}
        <button
          className="suggested-card"
          onClick={() => onSend?.("帮我为这个项目规划测试")}
        >
          <div className="suggested-art art-plan">
            <span className="art-line" />
            <span className="art-tag">/plan</span>
          </div>
          <strong>{caseCount ? "扩充测试计划" : "制定首批测试"}</strong>
          <span>{caseCount} 条测试</span>
        </button>
        <button
          className="suggested-card"
          onClick={() =>
            onSend?.("帮我看看这个应用的代码，结合实现补充更准确的测试用例")
          }
        >
          <div className="suggested-art art-code">
            <span className="art-line" />
            <span className="art-tag">添加 Git 仓库</span>
          </div>
          <strong>{hasRepo ? "更新代码仓库" : "阅读代码"}</strong>
          <span>关联 Gitea 代码仓库</span>
        </button>
      </div>
    </div>
  );
}

function SessionTranscript({ session }: { session?: SessionRow }) {
  return (
    <div className="transcript">
      <div className="session-heading">{session?.title ?? "Session"}</div>

      <div className="step-card">
        <details open>
          <summary>1 步完成 <ChevronDown size={14} /></summary>
          <div className="qa-line">https://example.com 是公开页面，我按“无需登录”来建项目，可以吗？</div>
          <div className="qa-answer">无需登录 <span>(Recommended)</span></div>
          <div className="qa-line">“正常”的标准按哪种来判断？</div>
          <div className="qa-answer">按当前页面为准 <span>(Recommended)</span></div>
        </details>
      </div>

      <div className="tool-card">
        <div className="tool-card-title"><span className="tiny-glyph">▣</span> Created example.com</div>
        <div className="tool-card-sub">example.com</div>
      </div>

      <div className="step-card row-between">
        <details open>
          <summary>18 步完成 <ChevronDown size={14} /></summary>
          <div className="qa-line">首页已没有“More information”链接，现在唯一的链接是“Learn more”（指向 IANA 的 Example Domains 页面）。测试用例怎么写？</div>
          <div className="qa-answer">改测 Learn more <span>(Recommended)</span></div>
        </details>
        <button className="text-button">查看浏览器</button>
      </div>

      <div className="waiting-card">
        <div className="waiting-head">
          <span className="waiting-icon">◷</span>
          <strong>等待你 · 5 步</strong>
          <ChevronDown size={14} />
        </div>
        <div className="waiting-inner">
          <details open>
            <summary>1 file read · 3 files written <ChevronDown size={14} /></summary>
            <div className="task-line"><span className="task-pencil">✎</span> Updating test case HOME-TITLE <ChevronRight size={13} /></div>
            <div className="task-line"><span className="task-pencil">✎</span> Updating test case HOME-LEARN-MORE-LINK <ChevronRight size={13} /></div>
            <div className="task-line"><span className="task-book">▤</span> Reading the project’s notes <ChevronRight size={13} /></div>
            <div className="task-line"><span className="task-book">▤</span> Updating the project’s notes <ChevronRight size={13} /></div>
          </details>
        </div>
        <div className="waiting-ok">
          <span className="ok-icon">✓</span>
          <div>
            <strong>正在将测试用例保存到 Reintest</strong>
            <div className="muted small">等待你的确认</div>
          </div>
          <ChevronDown size={14} />
        </div>
      </div>

      <div className="plan-change-card">
        <div className="plan-change-title">✳ 2 changes to the Test Plan</div>
        <div className="plan-change-sub">
          来自本次会话的 Agent。在你应用之前，现有测试保持不变。
        </div>
        <div className="plan-change-actions">
          <button className="secondary-button">查看变更</button>
          <button className="secondary-button">拒绝</button>
          <button className="primary-button">应用并运行 2 条测试</button>
          <button className="icon-button bordered">⌄</button>
        </div>
      </div>
    </div>
  );
}

function textFromEvent(event: SessionEvent): string {
  const payload = event.payload as Record<string, unknown>;
  if (event.type === "user_message") return String(payload.text ?? "");
  if (event.type === "message") {
    const message = payload.message as { role?: string; content?: unknown } | undefined;
    if (!message) return "";
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .map((part) => {
          if (part && typeof part === "object" && "text" in part) {
            return String((part as { text: unknown }).text ?? "");
          }
          return "";
        })
        .join("");
    }
  }
  return "";
}

interface TranscriptNotice {
  id: string;
  text: string;
  href?: string;
  label?: string;
}

interface ToolStepView {
  id: string;
  name: string;
  title: string;
  status: "running" | "done" | "error";
  args?: string;
  detail?: string;
  durationMs?: number;
  /** Child agent label for delegated work (absent for the orchestrator). */
  agent?: string;
}

const TOOL_TITLES: Record<string, string> = {
  browser: "浏览器",
  read_web_page: "读取网页",
  create_project: "创建项目",
  update_environment: "更新测试环境",
  request_secret: "收集测试凭据",
  AskUserQuestion: "询问用户",
  get_project_info: "读取项目信息",
  get_environment_info: "读取环境信息",
  get_repo_info: "读取代码仓信息",
  list_test_cases: "列出项目用例",
  get_test_case: "读取单条用例",
  get_test_case_code: "读取用例脚本",
  create_test_cases: "创建用例",
  update_test_cases: "修改用例",
  list_test_runs: "列出测试运行",
  get_test_run: "读取单次运行",
  get_test_case_result: "读取用例运行结果",
  list_project_memory: "列出项目记忆目录",
  read_project_memory: "读取项目记忆文件",
  write_project_memory: "写入项目记忆文件",
  delete_project_memory: "归档项目记忆文件",
  propose_project_memory: "提交项目记忆提案",
  save_evidence_brief: "保存证据摘要",
  get_evidence_brief: "读取证据摘要",
  record_inventory: "记录应用清单",
  record_behaviors: "记录行为证据",
  record_cleanup: "记录清理验证",
  get_test_design_status: "读取测试设计进度",
  get_coverage_snapshot: "读取已有用例覆盖",
  declare_evidence_gap: "声明证据缺口",
  verify_page_facts: "核验页面事实",
  save_test_code: "保存测试脚本",
  echo: "回声测试",
  run_specialist: "调用子 Agent",
  list_agents: "查看子 Agent 列表",
  control_panel: "切换右侧面板",
  workspace_sync: "同步代码目录",
  read: "读取文件",
  grep: "搜索代码",
  find: "查找文件",
  ls: "列出目录",
  bash: "执行命令",
  get_repo_summary: "读取代码",
  gitea_tree: "读取代码",
  gitea_read_file: "读取代码",
  gitea_search_code: "读取代码",
  read_file: "读取文件",
  write_file: "写入文件",
};

function toolTitle(name: string): string {
  return TOOL_TITLES[name] ?? "运行命令";
}

function collectToolSteps(events: SessionEvent[]): ToolStepView[] {
  const runInfo = new Map<
    string,
    { name: string; depth: number }
  >();
  for (const event of events) {
    if (event.type !== "agent_run_started") continue;
    const runId = String(event.payload.runId ?? "");
    if (!runId) continue;
    runInfo.set(runId, {
      name: String(
        event.payload.agentName ?? event.payload.agentKey ?? "子 Agent",
      ),
      depth: Number(event.payload.depth ?? 0),
    });
  }
  const map = new Map<string, ToolStepView>();
  for (const event of events) {
    const payload = event.payload;
    if (event.type === "agent_run_started") {
      const depth = Number(payload.depth ?? 0);
      if (depth === 0) continue;
      const runId = String(payload.runId ?? `run-${event.seq}`);
      const info = runInfo.get(runId);
      map.set(`agent-${runId}`, {
        id: `agent-${runId}`,
        name: "agent",
        title: `子 Agent · ${info?.name ?? String(payload.agentKey ?? "子 Agent")}`,
        status: "running",
        args:
          typeof payload.task === "string"
            ? payload.task.slice(0, 240)
            : undefined,
        agent: info?.name ?? String(payload.agentKey ?? "子 Agent"),
      });
      continue;
    }
    if (event.type === "agent_run_finished") {
      const runId = String(payload.runId ?? "");
      const info = runInfo.get(runId);
      if (!info || info.depth === 0) continue;
      const id = `agent-${runId}`;
      const previous = map.get(id);
      const status = String(payload.status ?? "");
      const detail =
        typeof payload.summary === "string" && payload.summary.trim()
          ? payload.summary
          : typeof payload.error === "string" && payload.error.trim()
            ? payload.error
            : previous?.detail;
      map.set(id, {
        id,
        name: "agent",
        title: previous?.title ?? `子 Agent · ${info.name}`,
        status: status === "completed" ? "done" : "error",
        args: previous?.args,
        detail: detail ? detail.slice(0, 1200) : undefined,
        durationMs:
          typeof payload.durationMs === "number"
            ? payload.durationMs
            : previous?.durationMs,
        agent: info.name,
      });
      continue;
    }
    if (event.type === "skill_loaded") {
      const skill = String(payload.skill ?? "skill");
      const toolCallId = String(payload.toolCallId ?? "");
      if (toolCallId && map.has(toolCallId)) {
        const previous = map.get(toolCallId)!;
        map.set(toolCallId, {
          ...previous,
          name: "skill",
          title: `读取 Skill · ${skill}`,
          detail:
            typeof payload.detail === "string"
              ? payload.detail
              : previous.detail,
        });
      } else {
        const skillAgentRunId =
          typeof payload.agentRunId === "string" ? payload.agentRunId : "";
        const skillDepth = Number(
          payload.depth ?? runInfo.get(skillAgentRunId)?.depth ?? 0,
        );
        map.set(`skill-${event.seq}`, {
          id: `skill-${event.seq}`,
          name: "skill",
          title: `读取 Skill · ${skill}`,
          status: "done",
          detail:
            typeof payload.detail === "string" ? payload.detail : undefined,
          agent:
            skillDepth > 0
              ? (runInfo.get(skillAgentRunId)?.name ??
                String(payload.agentKey ?? "子 Agent"))
              : undefined,
        });
      }
      continue;
    }
    if (event.type !== "tool_start" && event.type !== "tool_end") continue;
    const name = String(payload.toolName ?? "");
    if (isBrowserTool(name)) continue;
    const id = String(payload.toolCallId ?? `tool-${event.seq}`);
    const previous = map.get(id);
    const agentRunId =
      typeof payload.agentRunId === "string" ? payload.agentRunId : "";
    const depth = Number(
      payload.depth ?? runInfo.get(agentRunId)?.depth ?? 0,
    );
    const agent =
      depth > 0
        ? (runInfo.get(agentRunId)?.name ??
          String(payload.agentKey ?? "子 Agent"))
        : previous?.agent;
    const isEnd = event.type === "tool_end";
    map.set(id, {
      id,
      name,
      title: toolTitle(name),
      status: isEnd
        ? payload.isError
          ? "error"
          : "done"
        : (previous?.status ?? "running"),
      args:
        typeof payload.args === "string" ? payload.args : previous?.args,
      detail:
        isEnd && typeof payload.detail === "string"
          ? payload.detail
          : previous?.detail,
      durationMs:
        typeof payload.durationMs === "number"
          ? payload.durationMs
          : previous?.durationMs,
      agent,
    });
  }
  return [...map.values()];
}

function StepIcon({ status }: { status: string }) {
  if (status === "error") return <AlertCircle size={13} className="step-error" />;
  if (status === "running") return <Loader2 size={13} className="spin step-running" />;
  return <CheckCircle2 size={13} className="step-done" />;
}

function StepRow({
  status,
  title,
  meta,
  detail,
  note,
  agent,
}: {
  status: string;
  title: string;
  meta?: string;
  detail?: string;
  note?: string;
  agent?: string;
}) {
  const body = detail?.trim();
  if (!body) {
    return (
      <div className="agent-step-row">
        <StepIcon status={status} />
        {agent && <span className="agent-step-agent">{agent}</span>}
        <span className="agent-step-title">{title}</span>
        {meta && <span className="agent-step-url" title={meta}>{meta}</span>}
        {note && <span className="agent-step-note">{note}</span>}
      </div>
    );
  }
  return (
    <details className="agent-step-expandable">
      <summary className="agent-step-row">
        <StepIcon status={status} />
        {agent && <span className="agent-step-agent">{agent}</span>}
        <span className="agent-step-title">{title}</span>
        {meta && <span className="agent-step-url" title={meta}>{meta}</span>}
        <ChevronDown size={12} className="agent-step-chevron" />
      </summary>
      <pre className="agent-step-detail">{body}</pre>
    </details>
  );
}

function AgentStepsCard({
  browserSteps,
  steps,
  waiting,
  onViewBrowser,
}: {
  browserSteps: BrowserStepView[];
  steps: ToolStepView[];
  waiting: boolean;
  onViewBrowser: () => void;
}) {
  const [open, setOpen] = useState(false);
  const running =
    waiting ||
    browserSteps.some((step) => step.status === "running") ||
    steps.some((step) => step.status === "running");
  const total = browserSteps.length + steps.length;
  const lastFailed = [...steps, ...browserSteps].at(-1)?.status === "error";
  const activeStep =
    [...steps, ...browserSteps].find((step) => step.status === "running") ?? undefined;

  const [now, setNow] = useState(() => Date.now());
  const startedRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  if (activeStep && !startedRef.current.has(activeStep.id)) {
    startedRef.current.set(activeStep.id, Date.now());
  }
  const activeStarted = activeStep ? startedRef.current.get(activeStep.id) : undefined;
  const elapsed =
    activeStarted !== undefined ? Math.max(0, Math.round((now - activeStarted) / 1000)) : 0;

  const filesRead = steps.filter(
    (step) =>
      /^(gitea_|get_repo_summary|read_file|read|grep|find|ls)$/.test(step.name) &&
      step.status === "done",
  ).length;
  const filesWritten = steps.filter(
    (step) =>
      /^(write|write_file|edit|write_exploration_notes)$/.test(step.name) &&
      step.status === "done",
  ).length;
  const planUpdates = steps.filter(
    (step) =>
      (step.name === "create_test_cases" || step.name === "update_test_cases") &&
      step.status === "done",
  ).length;
  const pagesRead =
    new Set(browserSteps.map((step) => step.pageUrl).filter(Boolean)).size +
    steps.filter((step) => step.name === "read_web_page" && step.status === "done").length;
  const progress = [
    filesRead ? `读取 ${filesRead} 文件` : "",
    planUpdates ? `生成 ${planUpdates} 次计划` : "",
    pagesRead ? `读取 ${pagesRead} 页面` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const headText = lastFailed
    ? `已完成（最后一步未成功） ${total} 步`
    : `已完成 ${total} 步`;

  return (
    <div className="agent-steps">
      <div className="agent-steps-head">
        <button
          type="button"
          className="agent-steps-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <span>{headText}</span>
          <ChevronDown size={13} className={open ? "chevron-open" : undefined} />
        </button>
        <span className="agent-steps-tools">
          {running && <Loader2 size={13} className="spin" />}
          {browserSteps.length > 0 && (
            <button type="button" className="text-button" onClick={onViewBrowser}>
              查看浏览器
            </button>
          )}
        </span>
      </div>

      {open && (
        <div className="agent-steps-body">
          <div className="agent-steps-summary">
            {browserSteps.length > 0 && <span>{browserSteps.length} 个浏览器步骤</span>}
            {filesRead > 0 && <span>{filesRead} 个文件读取</span>}
            {filesWritten > 0 && <span>{filesWritten} 个文件写入</span>}
            {planUpdates > 0 && <span>{planUpdates} 次计划生成</span>}
            {pagesRead > 0 && <span>{pagesRead} 个页面读取</span>}
          </div>
          {browserSteps.length > 0 && (
            <details className="agent-group" open>
              <summary>
                <span className="agent-group-label">
                  使用浏览器 · {browserSteps.length} 个浏览器步骤
                </span>
                <ChevronDown size={13} />
              </summary>
              <div className="agent-step-list">
                {browserSteps.map((step) => {
                  const path = step.pageUrl ? pathOf(step.pageUrl) : undefined;
                  // "打开 http://host/path" already shows the path in its title.
                  const meta = path && !step.title.includes(path) ? path : undefined;
                  return (
                    <StepRow
                      key={step.id}
                      status={step.status}
                      title={step.title}
                      meta={meta}
                      detail={step.detail ?? step.error}
                      note={step.status === "error" ? "未成功，Agent 继续执行" : undefined}
                    />
                  );
                })}
              </div>
            </details>
          )}

          {steps.length > 0 && (
            <details className="agent-group" open={browserSteps.length === 0}>
              <summary>
                <span className="agent-group-label">{steps.length} 个其他步骤</span>
                <ChevronDown size={13} />
              </summary>
              <div className="agent-step-list">
                {steps.map((step) => (
                  <StepRow
                    key={step.id}
                    status={step.status}
                    title={step.title}
                    meta={step.args}
                    detail={step.detail}
                    note={step.status === "error" ? "未成功，Agent 继续执行" : undefined}
                    agent={step.agent}
                  />
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function isBrowserTool(name: string): boolean {
  return (
    name === "browser" ||
    name === "browser_open" ||
    name === "browser_click" ||
    name === "browser_read"
  );
}

function eventTimeMs(event: SessionEvent | undefined): number {
  if (!event) return 0;
  const parsed = Date.parse(event.createdAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return `${minutes}m${seconds.toString().padStart(2, "0")}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h${(minutes % 60).toString().padStart(2, "0")}m`;
}

interface LiveProcessItem {
  id: string;
  at: number;
  kind: "tool" | "browser" | "assistant" | "thinking" | "result";
  text: string;
}

interface LiveActivityView {
  label: string;
  detail?: string;
  thinking?: string;
  streamText?: string;
  lastCompleted?: string;
  phaseStartedAt: number;
  runStartedAt: number;
  lastEventAt: number;
  waitingForModel: boolean;
  process: LiveProcessItem[];
}

function deriveLiveActivity(events: SessionEvent[]): LiveActivityView | null {
  let runIndex = -1;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.type === "run_started") {
      runIndex = index;
      break;
    }
  }
  if (runIndex < 0) return null;
  const runStart = events[runIndex]!;
  const runStartedAt = eventTimeMs(runStart);
  const runEvents = events.slice(runIndex + 1);
  let lastEventAt = runStartedAt;
  for (const event of runEvents) {
    const at = eventTimeMs(event);
    if (at > lastEventAt) lastEventAt = at;
  }

  const agentNames = new Map<string, string>();
  for (const event of events) {
    if (event.type !== "agent_run_started") continue;
    const runId = String(event.payload.runId ?? "");
    if (!runId) continue;
    agentNames.set(
      runId,
      String(event.payload.agentName ?? event.payload.agentKey ?? "子 Agent"),
    );
  }
  const activeTools = new Map<
    string,
    { name: string; startedAt: number; args?: string; agent?: string }
  >();
  const runningBrowserSteps = new Map<
    string,
    { title: string; startedAt: number }
  >();
  let lastBrowserDone: { title: string; at: number } | null = null;
  let lastToolDone: { title: string; at: number } | null = null;
  let boundarySeq = runStart.seq;
  let lastAssistantMessageSeq = -1;

  const process: LiveProcessItem[] = [];
  const clip = (value: string, max = 120) => {
    const flat = value.replace(/\s+/g, " ").trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  };
  for (const event of runEvents) {
    const payload = event.payload;
    if (event.type === "tool_start") {
      const id = String(payload.toolCallId ?? `tool-${event.seq}`);
      const agentRunId =
        typeof payload.agentRunId === "string" ? payload.agentRunId : "";
      const depth = Number(payload.depth ?? 0);
      const args = typeof payload.args === "string" ? payload.args : "";
      activeTools.set(id, {
        name: String(payload.toolName ?? ""),
        startedAt: eventTimeMs(event),
        args: typeof payload.args === "string" ? payload.args : undefined,
        agent:
          depth > 0
            ? (agentNames.get(agentRunId) ??
              String(payload.agentKey ?? "子 Agent"))
            : undefined,
      });
      const toolName = String(payload.toolName ?? "");
      process.push({
        id: `tool-start-${event.seq}`,
        at: eventTimeMs(event),
        kind: isBrowserTool(toolName) ? "browser" : "tool",
        text: `${depth > 0 ? `${agentNames.get(agentRunId) ?? String(payload.agentKey ?? "子 Agent")} · ` : ""}调用 ${toolTitle(toolName)}${args ? `：${clip(args)}` : ""}`,
      });
      boundarySeq = event.seq;
    } else if (event.type === "tool_end") {
      const id = String(payload.toolCallId ?? `tool-${event.seq}`);
      const started = activeTools.get(id);
      activeTools.delete(id);
      lastToolDone = {
        title: toolTitle(String(payload.toolName ?? started?.name ?? "")),
        at: eventTimeMs(event),
      };
      const toolName = String(payload.toolName ?? started?.name ?? "");
      if (!isBrowserTool(toolName)) {
        const detail = String(payload.detail ?? "");
        const firstLine = detail.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
        process.push({
          id: `tool-end-${event.seq}`,
          at: eventTimeMs(event),
          kind: detail ? "result" : "tool",
          text: `${toolTitle(toolName)} 返回${firstLine ? `：${clip(firstLine)}` : "（完成）"}`,
        });
      }
      boundarySeq = event.seq;
    } else if (event.type === "browser_step") {
      const id = String(payload.id ?? `step-${event.seq}`);
      const status = String(payload.status ?? "");
      if (status === "running") {
        runningBrowserSteps.set(id, {
          title: String(payload.title ?? "浏览器步骤"),
          startedAt: eventTimeMs(event),
        });
      } else {
        const step = runningBrowserSteps.get(id);
        runningBrowserSteps.delete(id);
        lastBrowserDone = {
          title: String(payload.title ?? step?.title ?? "浏览器步骤"),
          at: eventTimeMs(event),
        };
        const title = String(payload.title ?? step?.title ?? "浏览器步骤");
        process.push({
          id: `browser-step-${event.seq}`,
          at: eventTimeMs(event),
          kind: "browser",
          text:
            status === "error"
              ? `浏览器：${title}（失败）`
              : `浏览器：${title}`,
        });
      }
      boundarySeq = event.seq;
    } else if (
      event.type === "message" &&
      assistantMessageRole(event) === "assistant"
    ) {
      const text = textFromEvent(event);
      if (text) {
        lastAssistantMessageSeq = event.seq;
        process.push({
          id: `assistant-${event.seq}`,
          at: eventTimeMs(event),
          kind: "assistant",
          text: `模型回复：${clip(text, 160)}`,
        });
      }
      boundarySeq = event.seq;
    } else if (
      event.type === "agent_activity" &&
      String(event.payload.activity ?? "") === "thinking"
    ) {
      const phase = String(event.payload.phase ?? "");
      const id = String(event.payload.id ?? `thinking-${event.seq}`);
      if (phase === "start") {
        process.push({
          id: `thinking-start-${id}`,
          at: eventTimeMs(event),
          kind: "thinking",
          text: "模型开始思考…",
        });
      } else if (phase === "end") {
        const durationMs = Number(event.payload.durationMs ?? 0);
        process.push({
          id: `thinking-end-${event.seq}`,
          at: eventTimeMs(event),
          kind: "thinking",
          text: durationMs > 0 ? `模型思考完成（${formatElapsed(durationMs)}）` : "模型思考完成",
        });
      }
      boundarySeq = event.seq;
    } else if (
      event.type === "user_message" ||
      event.type === "pending_result" ||
      event.type === "message_delta"
    ) {
      boundarySeq = event.seq;
    }
  }

  let activeTool: {
    name: string;
    startedAt: number;
    args?: string;
    agent?: string;
  } | null = null;
  for (const tool of activeTools.values()) {
    if (!activeTool || tool.startedAt >= activeTool.startedAt) {
      activeTool = tool;
    }
  }
  const browserToolActive = Boolean(
    activeTool && isBrowserTool(activeTool.name),
  );
  let activeBrowserStep: { title: string; startedAt: number } | null = null;
  if (browserToolActive) {
    for (const step of runningBrowserSteps.values()) {
      if (!activeBrowserStep || step.startedAt >= activeBrowserStep.startedAt) {
        activeBrowserStep = step;
      }
    }
  }

  let thinkingText = "";
  let thinkingStartedAt = 0;
  for (const event of runEvents) {
    if (event.seq <= boundarySeq) continue;
    if (event.type !== "agent_activity") continue;
    const payload = event.payload;
    if (String(payload.activity ?? "") !== "thinking") continue;
    const phase = String(payload.phase ?? "");
    if (phase === "start") {
      thinkingText = "";
      thinkingStartedAt = eventTimeMs(event);
    } else if (phase === "delta") {
      if (typeof payload.delta === "string") {
        if (!thinkingStartedAt) thinkingStartedAt = eventTimeMs(event);
        thinkingText += payload.delta;
      }
    } else if (
      phase === "end" &&
      !thinkingText &&
      typeof payload.text === "string"
    ) {
      thinkingText = payload.text;
    }
  }

  let streamText = "";
  let firstDeltaAt = 0;
  let lastEventType = "";
  for (const event of runEvents) {
    lastEventType = event.type;
    if (event.seq <= lastAssistantMessageSeq) continue;
    if (
      event.type === "message_delta" &&
      typeof event.payload.delta === "string"
    ) {
      if (!firstDeltaAt) firstDeltaAt = eventTimeMs(event);
      streamText += event.payload.delta;
    }
  }

  const lastCompleted =
    lastBrowserDone &&
    (!lastToolDone || lastBrowserDone.at >= lastToolDone.at)
      ? lastBrowserDone.title
      : lastToolDone?.title;

  let label = "正在思考";
  let detail: string | undefined;
  let phaseStartedAt = thinkingStartedAt || lastEventAt || runStartedAt;

  if (activeTool && browserToolActive) {
    label = activeBrowserStep
      ? `正在${activeBrowserStep.title}`
      : "正在操作浏览器";
    phaseStartedAt =
      activeBrowserStep?.startedAt || activeTool.startedAt || phaseStartedAt;
  } else if (activeTool) {
    phaseStartedAt = activeTool.startedAt || phaseStartedAt;
    label = `正在${activeTool.agent ? `${activeTool.agent} · ` : ""}${toolTitle(activeTool.name)}`;
    detail = activeTool.args;
  } else if (streamText && lastEventType === "message_delta") {
    label = "正在生成回复";
    phaseStartedAt = firstDeltaAt || lastEventAt || runStartedAt;
  }

  const activeStreamText =
    streamText && !activeTool && lastEventType === "message_delta"
      ? streamText
      : undefined;

  return {
    label,
    detail,
    thinking: thinkingText.trim() ? thinkingText : undefined,
    streamText: activeStreamText,
    lastCompleted,
    phaseStartedAt,
    runStartedAt,
    lastEventAt,
    waitingForModel:
      !activeTool && !(streamText && lastEventType === "message_delta"),
    process,
  };
}

function LiveAgentStatus({
  activity,
  events,
}: {
  activity: LiveActivityView;
  events: SessionEvent[];
}) {
  const lastEvent = events[events.length - 1];
  const skewRef = useRef(0);
  useEffect(() => {
    const server = eventTimeMs(lastEvent);
    if (server) skewRef.current = Date.now() - server;
  }, [lastEvent]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const thinkingRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = thinkingRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [activity.thinking]);

  const localNow = now - skewRef.current;
  const phaseElapsed = Math.max(0, localNow - activity.phaseStartedAt);
  const runElapsed = Math.max(0, localNow - activity.runStartedAt);
  const sinceLastEvent = Math.max(0, localNow - activity.lastEventAt);
  const waitingModel = activity.waitingForModel && sinceLastEvent >= 3000;
  const liveLabel = waitingModel ? "正在等待模型响应" : activity.label;
  const liveDetail = waitingModel
    ? `模型仍在推理或压缩上下文，已等待 ${formatElapsed(sinceLastEvent)}`
    : activity.detail;

  return (
    <div className="msg msg-assistant msg-live">
      <div className="msg-role">
        <span>Reintest</span>
        <span className="msg-time">
          当前步骤 {formatElapsed(phaseElapsed)} · 本次运行{" "}
          {formatElapsed(runElapsed)}
        </span>
      </div>
      <div className="live-status-head">
        <Loader2 size={13} className="spin step-running" />
        <span className="typing-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="live-status-label">{liveLabel}…</span>
      </div>
      {liveDetail && (
        <div className="live-status-detail" title={liveDetail}>
          {liveDetail}
        </div>
      )}
      {activity.process.length > 0 && (
        <details className="live-process">
          <summary className="live-process-label">实时处理过程</summary>
          <ol className="live-process-list">
            {activity.process.slice(-12).map((item) => (
              <li
                key={item.id}
                className={`live-process-item live-process-${item.kind}`}
              >
                <span className="live-process-time">
                  +{formatElapsed(Math.max(0, item.at - activity.runStartedAt))}
                </span>
                <span className="live-process-text">{item.text}</span>
              </li>
            ))}
            {waitingModel && (
              <li className="live-process-item live-process-wait">
                <span className="live-process-time">
                  +{formatElapsed(runElapsed)}
                </span>
                <span className="live-process-text">
                  等待模型响应…（已 {formatElapsed(sinceLastEvent)}
                  ，可能正在推理或压缩上下文）
                </span>
              </li>
            )}
          </ol>
        </details>
      )}
      {activity.thinking && (
        <details className="live-thinking">
          <summary className="live-thinking-label">思考过程</summary>
          <div className="live-thinking-body" ref={thinkingRef}>
            {activity.thinking}
          </div>
        </details>
      )}
      {activity.lastCompleted && (
        <div className="live-last-step">上一步 · {activity.lastCompleted}</div>
      )}
    </div>
  );
}

function AnsweredCard({
  questions,
  answers,
  freeText,
}: {
  questions: PendingQuestion[];
  answers: Record<string, string | string[]>;
  freeText: Record<string, string>;
}) {
  return (
    <div className="answer-card">
      {questions.map((question) => {
        const raw =
          freeText[question.id]?.trim() || answers[question.id];
        const value = Array.isArray(raw) ? raw.join("、") : raw;
        return (
          <div className="answer-row" key={question.id}>
            <div className="answer-question">{question.question}</div>
            <div className="answer-value">{value || "（未回答）"}</div>
          </div>
        );
      })}
    </div>
  );
}

function CreatedProjectCard({ name, baseUrl }: { name: string; baseUrl?: string }) {
  return (
    <div className="created-card">
      <span className="created-icon">◈</span>
      <div className="created-body">
        <strong>已创建 {name}</strong>
        {baseUrl && <span>{`${hostOf(baseUrl)}${pathOf(baseUrl)}`}</span>}
      </div>
    </div>
  );
}

function formatEventTime(createdAt: string | undefined): string | null {
  if (!createdAt) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function assistantMessageRole(event: SessionEvent): string | undefined {
  return (event.payload.message as { role?: string } | undefined)?.role;
}

// Hide an optimistic bubble once a matching user_message event has arrived.
// Match by occurrence (after the send's baseline seq) instead of by text alone,
// so sending the same text twice does not hide the second bubble early.
function visibleOptimisticMessages(
  optimistic: OptimisticSend[],
  events: SessionEvent[],
): OptimisticSend[] {
  const userMessages = events.filter((event) => event.type === "user_message");
  const matchedSeqs = new Set<number>();
  const visible: OptimisticSend[] = [];
  for (const item of optimistic) {
    if (item.status === "failed") {
      visible.push(item);
      continue;
    }
    const match = userMessages.find(
      (event) =>
        event.seq > item.baseSeq &&
        !matchedSeqs.has(event.seq) &&
        textFromEvent(event) === item.fullText,
    );
    if (match) matchedSeqs.add(match.seq);
    else visible.push(item);
  }
  return visible;
}

function RealTranscript({
  events,
  pending,
  running,
  notices,
  optimistic,
  onRetry,
  onViewBrowser,
  onA2UIAction,
}: {
  events: SessionEvent[];
  pending: PendingActionSummary | null;
  running: boolean;
  notices: TranscriptNotice[];
  optimistic: OptimisticSend[];
  onRetry: (item: OptimisticSend) => void;
  onViewBrowser: () => void;
  onA2UIAction?: (action: A2UIActionEvent) => void;
}) {
  const navigate = useAppNavigate();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const a2uiMessages = useMemo(
    () =>
      events.flatMap((event) =>
        event.type === "a2ui" &&
        event.payload &&
        Array.isArray((event.payload as Record<string, unknown>).messages)
          ? ((event.payload as Record<string, unknown>).messages as unknown[])
          : [],
      ),
    [events],
  );

  const scrollToBottom = (smooth = true) => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    setAtBottom(true);
  };

  useEffect(() => {
    if (atBottom) {
      const node = scrollRef.current;
      if (node) node.scrollTop = node.scrollHeight;
    }
  }, [events.length, notices.length, optimistic.length, atBottom]);

  const visibleOptimistic = visibleOptimisticMessages(optimistic, events);
  const liveActivity = running ? deriveLiveActivity(events) : null;

  if (!events.length && !pending && notices.length === 0 && visibleOptimistic.length === 0) {
    return (
      <div className="transcript real" role="log" aria-live="polite" aria-label="会话消息">
        <div className="empty-panel">会话已开始，等待 Agent……</div>
      </div>
    );
  }
  // Split tool/browser traffic into blocks between visible assistant messages
  // so each steps card sits next to the message it actually belongs to.
  const stepsCards = new Map<
    number,
    { browserSteps: BrowserStepView[]; steps: ToolStepView[] }
  >();
  let stepsBlock: SessionEvent[] = [];
  let stepsBlockStart: number | null = null;
  const flushStepsBlock = () => {
    if (stepsBlockStart !== null && stepsBlock.length) {
      const data = {
        browserSteps: explorationData(stepsBlock).steps,
        steps: collectToolSteps(stepsBlock),
      };
      if (data.browserSteps.length || data.steps.length) {
        stepsCards.set(stepsBlockStart, data);
      }
    }
    stepsBlock = [];
    stepsBlockStart = null;
  };
  for (const event of events) {
    if (
      event.type === "browser_step" ||
      event.type === "tool_start" ||
      event.type === "tool_end" ||
      event.type === "agent_run_started" ||
      event.type === "agent_run_finished" ||
      event.type === "skill_loaded"
    ) {
      if (stepsBlockStart === null) stepsBlockStart = event.seq;
      stepsBlock.push(event);
      continue;
    }
    if (
      event.type === "user_message" ||
      event.type === "pending_result" ||
      event.type === "run_started" ||
      event.type === "run_finished" ||
      (event.type === "message" &&
        assistantMessageRole(event) === "assistant" &&
        Boolean(textFromEvent(event)))
    ) {
      flushStepsBlock();
    }
  }
  flushStepsBlock();
  const lastStepsCardSeq = [...stepsCards.keys()].at(-1);
  // Keep every assistant message as its own bubble so each one keeps its real
  // timestamp; only mark the later ones in a run as continuations so the role
  // label is not repeated.
  const assistantContinuationSeqs = new Set<number>();
  let previousAssistantSeq: number | null = null;
  for (const event of events) {
    if (event.type === "message" && assistantMessageRole(event) === "assistant") {
      if (textFromEvent(event)) {
        if (previousAssistantSeq !== null) assistantContinuationSeqs.add(event.seq);
        previousAssistantSeq = event.seq;
        continue;
      }
    }
    if (
      event.type === "user_message" ||
      event.type === "pending_result" ||
      event.type === "run_started" ||
      event.type === "run_finished"
    ) {
      previousAssistantSeq = null;
    }
  }
  return (
    <div
      className="transcript real"
      role="log"
      aria-live="polite"
      aria-relevant="additions"
      aria-label="会话消息"
      ref={scrollRef}
      onScroll={(event) => {
        const node = event.currentTarget;
        const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
        setAtBottom(distance < 48);
      }}
    >
      {events.map((event) => {
        if (
          event.type === "browser_step" ||
          event.type === "tool_start" ||
          event.type === "tool_end" ||
          event.type === "agent_run_started" ||
          event.type === "agent_run_finished" ||
          event.type === "skill_loaded"
        ) {
          const data = stepsCards.get(event.seq);
          if (!data) return null;
          return (
            <AgentStepsCard
              key={`agent-steps-${event.seq}`}
              browserSteps={data.browserSteps}
              steps={data.steps}
              waiting={Boolean(pending) && event.seq === lastStepsCardSeq}
              onViewBrowser={onViewBrowser}
            />
          );
        }
        if (event.type === "user_message") {
          const time = formatEventTime(event.createdAt);
          return (
            <div key={event.seq} className="msg msg-user">
              <div className="msg-role">
                <span>你</span>
                {time && <span className="msg-time">{time}</span>}
              </div>
              <div className="msg-body">{textFromEvent(event)}</div>
            </div>
          );
        }
        if (event.type === "message") {
          const text = textFromEvent(event);
          const role = assistantMessageRole(event);
          if (!text || role !== "assistant") return null;
          const time = formatEventTime(event.createdAt);
          const continuation = assistantContinuationSeqs.has(event.seq);
          return (
            <div
              key={event.seq}
              className={`msg msg-assistant${continuation ? " msg-continuation" : ""}`}
            >
              <div className="msg-role">
                {!continuation && <span>Reintest</span>}
                {time && <span className="msg-time">{time}</span>}
              </div>
              <div className="msg-body">
                <MarkdownText text={text} />
              </div>
            </div>
          );
        }
        if (event.type === "pending_result") {
          const decision = String(event.payload.decision ?? "");
          const time = formatEventTime(event.createdAt);
          const result = event.payload.result as
            | {
                answers?: Record<string, string | string[]>;
                freeText?: Record<string, string>;
                appliedArgs?: Record<string, unknown>;
                username?: string;
                passwordLast4?: string;
              }
            | undefined;
          if (decision === "answered") {
            const questions = readQuestionsFromArgs(event.payload.questions);
            if (!questions.length) return null;
            return (
              <div key={event.seq} className="transcript-result">
                <div className="msg-role">
                  <span>你的回答</span>
                  {time && <span className="msg-time">{time}</span>}
                </div>
                <AnsweredCard
                  questions={questions}
                  answers={result?.answers ?? {}}
                  freeText={result?.freeText ?? {}}
                />
              </div>
            );
          }
          if (decision === "confirmed") {
            if (event.payload.toolName === "request_secret") {
              return (
                <div key={event.seq} className="transcript-result">
                  <div className="msg-role">
                    <span>你的确认</span>
                    {time && <span className="msg-time">{time}</span>}
                  </div>
                  <div className="created-card">
                    <span className="created-icon">✦</span>
                    <div className="created-body">
                      <strong>凭据已加密保存</strong>
                      {result?.username && (
                        <span>
                          {result.username}
                          {result.passwordLast4 ? ` · ••••${result.passwordLast4}` : ""}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            }
            const applied = result?.appliedArgs ?? {};
            const name = typeof applied.name === "string" ? applied.name : "";
            if (!name) return null;
            return (
              <div key={event.seq} className="transcript-result">
                <div className="msg-role">
                  <span>你的确认</span>
                  {time && <span className="msg-time">{time}</span>}
                </div>
                <CreatedProjectCard
                  name={name}
                  baseUrl={typeof applied.baseUrl === "string" ? applied.baseUrl : undefined}
                />
              </div>
            );
          }
          if (decision === "rejected") {
            const reason =
              typeof event.payload.reason === "string" ? event.payload.reason.trim() : "";
            return (
              <div key={event.seq} className="transcript-result">
                <div className="msg-role">
                  <span>你的决定</span>
                  {time && <span className="msg-time">{time}</span>}
                </div>
                <div className="run-stopped-card">
                  {reason ? `已拒绝该操作：${reason}` : "已拒绝该操作"}
                </div>
              </div>
            );
          }
          return null;
        }
        if (event.type === "run_started") return null;
        if (event.type === "run_finished") {
          if (event.payload.stopReason === "error") {
            return (
              <div key={event.seq} className="run-error-card">
                <strong>Agent 运行出错</strong>
                <span>{String(event.payload.error ?? "未知错误")}</span>
              </div>
            );
          }
          if (event.payload.stopReason === "aborted") {
            return (
              <div key={event.seq} className="run-stopped-card">
                已停止本次运行
              </div>
            );
          }
          return null;
        }
        return null;
      })}
      {a2uiMessages.length > 0 && (
        <div className="a2ui-chat-card">
          <A2UIView
            messages={a2uiMessages}
            interactive={Boolean(onA2UIAction)}
            onAction={(action) => onA2UIAction?.(action)}
          />
        </div>
      )}
      {visibleOptimistic.map((item) => (
        <div key={item.id} className="msg msg-user">
          <div className="msg-role">
            你
            {item.status === "sending"
              ? " · 发送中…"
              : item.status === "failed"
                ? " · 发送失败"
                : ""}
          </div>
          <div className="msg-body">{item.raw}</div>
          {item.status === "failed" && (
            <button type="button" className="text-button" onClick={() => onRetry(item)}>
              重试
            </button>
          )}
        </div>
      ))}
      {notices.map((notice) => (
        <div key={notice.id} className="tool-card transcript-notice">
          <div className="tool-card-title">
            <span className="tiny-glyph">✓</span> {notice.text}
          </div>
          {notice.href && (
            <button
              type="button"
              className="text-button"
              onClick={() => navigate(notice.href!)}
            >
              {notice.label ?? "查看"}
            </button>
          )}
        </div>
      ))}
      {running && !pending && liveActivity?.streamText && (
        <div className="msg msg-assistant msg-streaming">
          <div className="msg-role">
            <span>Reintest</span>
            <span className="msg-time">正在回复…</span>
          </div>
          <div className="msg-body">
            <MarkdownText text={liveActivity.streamText} />
          </div>
        </div>
      )}
      {running && !pending && liveActivity && (
        <LiveAgentStatus activity={liveActivity} events={events} />
      )}
      {running && !pending && !liveActivity && (
        <div className="msg msg-assistant msg-typing">
          <div className="msg-role">
            <span>Reintest</span>
          </div>
          <div className="msg-body">
            <span className="typing-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>正在处理…</span>
          </div>
        </div>
      )}
      {!atBottom && (
        <button
          type="button"
          className="jump-latest"
          onClick={() => scrollToBottom()}
        >
          跳到最新 ↓
        </button>
      )}
    </div>
  );
}

type PanelNavSource = "user" | "agent" | "system";

export function ProjectPage({
  projectId,
  sessionId,
  project,
  projectName,
  mode,
  isPreview = false,
  session,
  events = [],
  plan,
  onSend,
}: ProjectPageProps) {
  const data = useAppData();
  const navigate = useAppNavigate();
  const location = useLocation();
  const [pages, setPages] = useState<PanelPageState[]>([]);
  const [pagesReady, setPagesReady] = useState(false);
  const parsedView = useMemo(
    () => parseProjectPath(location.pathname)?.view,
    [location.pathname],
  );
  const view: ProjectView = parsedView ?? { kind: "panel", panel: "setup" };
  const activePage = panelPageIdFor(view);
  const lastPanelTabRef = useRef<ProjectPanelTab>("setup");
  const panelTab: ProjectPanelTab = view.kind === "panel" ? view.panel : "setup";
  const [value, setValue] = useState("");
  const [agentModel, setAgentModel] = useState("");
  const [composerAttachments, setComposerAttachments] = useState<ComposerAttachment[]>([]);
  const [composerRepo, setComposerRepo] = useState<string | null>(null);
  const {
    repos: giteaRepos,
    loading: giteaReposLoading,
    error: giteaReposError,
    load: loadGiteaRepos,
  } = useGiteaRepos();
  const [optimisticSends, setOptimisticSends] = useState<OptimisticSend[]>([]);
  const [sendFailure, setSendFailure] = useState<{
    raw: string;
    attachments: ComposerAttachment[];
    repo?: string | null;
  } | null>(null);

  const uploadAttachment = async (file: File) => {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] ?? "" : dataUrl;
      const response = await authFetch("/api/v1/uploads", {
        method: "POST",
        body: JSON.stringify({ name: file.name, mimeType: file.type, data: base64 }),
      });
      if (!response.ok) {
        setToast({ id: `upload-${Date.now()}`, text: `上传失败：${response.status}` });
        return;
      }
      const created = (await response.json()) as { id: string; name: string; path: string };
      setComposerAttachments((prev) => [...prev, created]);
    } catch {
      setToast({ id: `upload-${Date.now()}`, text: "上传失败，请重试" });
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const workspaceId = data.activeWorkspaceId;
      const query = workspaceId
        ? `?workspaceId=${encodeURIComponent(workspaceId)}`
        : "";
      const response = await authFetch(`/api/v1/agent/model${query}`);
      if (cancelled || !response.ok) return;
      const body = (await response.json()) as { model?: string };
      if (body.model) setAgentModel(body.model);
    })();
    return () => {
      cancelled = true;
    };
  }, [data.activeWorkspaceId]);

  const withAttachments = (
    text: string,
    attachments: ComposerAttachment[],
    repo: string | null = null,
  ) => {
    let out = text;
    if (attachments.length) {
      out += `\n\n附件：\n${attachments
        .map((item) => `- ${item.name}（${item.path}）`)
        .join("\n")}`;
    }
    if (repo) out += `\n\n关联代码仓库：${repo}`;
    return out;
  };
  const [collapsed, setCollapsed] = useState(
    () =>
      mode === "session" &&
      view.kind === "panel" &&
      view.panel === "setup" &&
      !/\/setup\/?$/.test(location.pathname),
  );
  const [chatWidth, setChatWidth] = useState(() => {
    const saved = Number(window.localStorage.getItem("reintest:chatWidth"));
    return Number.isFinite(saved) && saved >= 480 ? Math.max(561, saved) : 561;
  });
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const pageMenuRef = useRef<HTMLDivElement | null>(null);
  const [repoPickerOpen, setRepoPickerOpen] = useState(false);
  const [repos, setRepos] = useState<GiteaRepoSummary[]>([]);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoSummary, setRepoSummary] = useState<Record<string, unknown> | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);

  useEffect(() => {
    window.localStorage.setItem("reintest:chatWidth", String(Math.round(chatWidth)));
  }, [chatWidth]);

  const startChatResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = chatWidth;
    const onMove = (move: PointerEvent) => {
      const maxWidth = Math.max(420, window.innerWidth - 480);
      const next = Math.min(Math.max(380, startWidth + move.clientX - startX), maxWidth);
      setChatWidth(next);
    };
    const onUp = () => {
      document.body.classList.remove("resizing-columns");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    document.body.classList.add("resizing-columns");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const [previewPending, setPreviewPending] = useState<PendingActionSummary | null>(
    mockQuestionPending,
  );
  const [notices, setNotices] = useState<TranscriptNotice[]>([]);
  const [overrides, setOverrides] = useState<ConfirmOverrides>({});
  const [environment, setEnvironment] = useState<{
    id?: string;
    name: string;
    baseUrl: string;
  } | null>(isPreview ? { name: "Default", baseUrl: "https://example.com/" } : null);
  const [environments, setEnvironments] = useState<EnvironmentOption[]>(
    isPreview ? [{ name: "Default", baseUrl: "https://example.com/" }] : [],
  );
  const [applyEnvironmentId, setApplyEnvironmentId] = useState("");
  const [environmentRequest, setEnvironmentRequest] = useState<{
    title: string;
    resolve: (environmentId: string | null) => void;
  } | null>(null);
  const [environmentCount, setEnvironmentCount] = useState(0);
  const [environmentRefresh, setEnvironmentRefresh] = useState(0);
  const [confirmedProject, setConfirmedProject] = useState<ProjectSummary | null>(null);
  const [realPlan, setRealPlan] = useState<PlanGroup[]>([]);
  const [realPlanVersionId, setRealPlanVersionId] = useState<string | null>(null);
  const [realPlanStatus, setRealPlanStatus] = useState<string | null>(null);
  const [realPlanDiff, setRealPlanDiff] = useState<{
    added: number;
    changed: number;
    removed: number;
    unchanged: number;
  } | null>(null);
  const [applyBusy, setApplyBusy] = useState(false);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    id: string;
    text: string;
    href?: string;
    label?: string;
  } | null>(null);
  const [planRefresh, setPlanRefresh] = useState(0);
  const [planEditorRequest, setPlanEditorRequest] = useState(0);
  const [dismissedPlanVersions, setDismissedPlanVersions] = useState<string[]>([]);
  const panelSeqRef = useRef(0);
  const followStorageKey = sessionId
    ? `reintest:panel-follow:${sessionId}`
    : `reintest:panel-follow:${projectId ?? "none"}`;
  const [panelFollowMode, setPanelFollowMode] = useState<"following" | "user">(
    () => {
      try {
        return sessionStorage.getItem(followStorageKey) === "user"
          ? "user"
          : "following";
      } catch {
        return "following";
      }
    },
  );
  const latestSuggestionRef = useRef<{
    tab: ProjectPanelTab;
    expanded?: boolean;
    seq: number;
  } | null>(null);

  useEffect(() => {
    try {
      setPanelFollowMode(
        sessionStorage.getItem(followStorageKey) === "user"
          ? "user"
          : "following",
      );
    } catch {
      setPanelFollowMode("following");
    }
  }, [followStorageKey]);

  useEffect(() => {
    try {
      sessionStorage.setItem(followStorageKey, panelFollowMode);
    } catch {
      // ignore storage failures
    }
  }, [followStorageKey, panelFollowMode]);

  const clearPlanEditorRequest = useCallback(() => setPlanEditorRequest(0), []);

  const openPage = useCallback(
    (page: PanelPageState, source: PanelNavSource = "user") => {
      if (source === "user") setPanelFollowMode("user");
      setPages((previous) =>
        previous.some((item) => item.id === page.id)
          ? previous.map((item) =>
              item.id === page.id
                ? { ...item, ...page, label: page.label ?? item.label }
                : item,
            )
          : [...previous, page],
      );
      setCollapsed(false);
      if (!projectId) return;
      const target = viewFromPanelPage(page, sessionId);
      if (target) navigate(projectViewPath(projectId, target));
    },
    [projectId, sessionId, navigate],
  );

  const openPanel = useCallback(
    (panel: ProjectPanelTab, replace = false, source: PanelNavSource = "user") => {
      if (source === "user") setPanelFollowMode("user");
      setCollapsed(false);
      if (!projectId) return;
      navigate(projectViewPath(projectId, { kind: "panel", panel, sessionId }), {
        replace,
      });
    },
    [projectId, sessionId, navigate],
  );

  const resumeAgentFollow = useCallback(() => {
    setPanelFollowMode("following");
    const suggestion = latestSuggestionRef.current;
    if (!suggestion) return;
    openPanel(suggestion.tab, true, "agent");
    if (suggestion.expanded === false) setCollapsed(true);
    else setCollapsed(false);
  }, [openPanel]);

  const closePage = (id: string) => {
    setPanelFollowMode("user");
    setPages((previous) => previous.filter((item) => item.id !== id));
    if (id !== activePage || !projectId) return;
    navigate(
      projectViewPath(projectId, {
        kind: "panel",
        panel: lastPanelTabRef.current,
        sessionId,
      }),
      { replace: true },
    );
  };

  const pageLabel = (page: PanelPageState): string => {
    if (page.kind === "runs") return "测试运行";
    if (page.kind === "testCases") return "测试用例";
    if (page.kind === "insights") return "洞察";
    if (page.kind === "activity") return "活动日志";
    if (page.kind === "settings") return "设置";
    return page.label ?? "运行";
  };

  useEffect(() => {
    if (!projectId) {
      setPagesReady(true);
      return;
    }
    try {
      const raw = sessionStorage.getItem(`reintest:pages:${projectId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as PanelPageState[];
        if (Array.isArray(parsed) && parsed.length) setPages(parsed);
      }
    } catch {
      // ignore malformed state
    }
    setPagesReady(true);
  }, [projectId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 9000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!projectId || !pagesReady) return;
    try {
      sessionStorage.setItem(`reintest:pages:${projectId}`, JSON.stringify(pages));
    } catch {
      // ignore storage failures
    }
  }, [pages, projectId, pagesReady]);

  useEffect(() => {
    if (view.kind === "panel") lastPanelTabRef.current = view.panel;
  }, [view]);

  useEffect(() => {
    if (activePage) setCollapsed(false);
  }, [activePage]);

  // 直接访问/刷新某个页面时，把它补进打开的 tab 列表。
  useEffect(() => {
    if (!projectId || !pagesReady) return;
    const page = panelPageFromView(view);
    if (!page) return;
    setPages((previous) =>
      previous.some((item) => item.id === page.id) ? previous : [...previous, page],
    );
  }, [projectId, pagesReady, view]);

  const renderActivePage = () => {
    if (view.kind === "settings") {
      return (
        <ProjectSettingsPanel
          projectId={projectId}
          projectName={projectName}
          tab={view.settingsTab ?? "general"}
          onTabChange={(settingsTab) =>
            openPage({ id: "settings", kind: "settings", settingsTab })
          }
          onEnvironmentsChanged={() => setEnvironmentRefresh((value) => value + 1)}
          onEnvironmentActivated={changeEnvironment}
        />
      );
    }
    if (view.kind === "activity") {
      return <ProjectActivityPanel projectId={projectId} />;
    }
    if (view.kind === "insights") {
      return <InsightsPanel projectId={projectId} />;
    }
    if (view.kind === "testCases") {
      return (
        <TestCasesPanel
          projectId={projectId}
          running={applyBusy}
          environments={environments}
          environmentId={applyEnvironmentId}
          onEnvironmentChange={changeEnvironment}
          onRequestEnvironment={requestRunEnvironment}
          onOpenRun={(runId, createdAt) =>
            openPage({
              id: `run:${runId}`,
              kind: "run",
              runId,
              label: `运行 · ${new Date(createdAt).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}`,
            })
          }
          onEditPlan={() => {
            setPlanEditorRequest((value) => value + 1);
            openPanel("plan");
          }}
          onRunAll={() =>
            void handleApplyPlan(true, realPlanVersionId, undefined, true)
          }
          onAddTests={() =>
            onSend("请为这个项目补充更多测试用例，覆盖还没测到的关键路径和边界情况")
          }
          onOpenCase={(caseKey, title) =>
            openPage({
              id: `case:${caseKey}`,
              kind: "testCase",
              caseKey,
              label: title,
            })
          }
        />
      );
    }
    if (view.kind === "testCase") {
      return (
        <TestCasePanel
          projectId={projectId}
          caseKey={view.caseKey}
          caseTab={view.caseTab}
          runId={view.runId}
          onCaseTabChange={(caseTab) =>
            openPage({
              id: view.runId
                ? `case:${view.caseKey}:${view.runId}`
                : `case:${view.caseKey}`,
              kind: "testCase",
              caseKey: view.caseKey,
              caseTab,
              runId: view.runId,
            })
          }
          environmentId={applyEnvironmentId}
          onDeleted={() => closePage(activePage ?? "")}
          onOpenRun={(runId, createdAt) =>
            openPage({
              id: `run:${runId}`,
              kind: "run",
              runId,
              label: `运行 · ${new Date(createdAt).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}`,
            })
          }
        />
      );
    }
    if (view.kind === "runs") {
      return (
        <RunsPanel
          projectId={projectId}
          onOpenRun={(runId, createdAt) =>
            openPage({
              id: `run:${runId}`,
              kind: "run",
              runId,
              label: `运行 · ${new Date(createdAt).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}`,
            })
          }
        />
      );
    }
    if (view.kind !== "run") return null;
    return (
      <RunPanel
        runId={view.runId}
        onOpenCase={(caseKey, title) =>
          openPage({
            id: `case:${caseKey}:${view.runId}`,
            kind: "testCase",
            caseKey,
            runId: view.runId,
            label: title,
          })
        }
      />
    );
  };

  const isRealSession = !isPreview && mode === "session" && Boolean(sessionId);

  const submitMessage = async (
    raw: string,
    attachments: ComposerAttachment[],
    repo: string | null = composerRepo,
  ) => {
    const fullText = withAttachments(raw, attachments, repo);
    const optimisticId = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const baseSeq = events.reduce((max, event) => Math.max(max, event.seq), 0);
    if (isRealSession) {
      setOptimisticSends((previous) => [
        ...previous,
        { id: optimisticId, raw, fullText, attachments, repo, status: "sending", baseSeq },
      ]);
    }
    let ok = false;
    try {
      const result = await onSend(fullText, {
        ...(attachments.length
          ? {
              documents: attachments.map((item) => ({
                name: item.name,
                path: item.path,
              })),
            }
          : {}),
        ...(repo ? { repoFullName: repo } : {}),
      });
      ok = result !== false;
    } catch {
      ok = false;
    }
    if (!ok) {
      if (isRealSession) {
        setOptimisticSends((previous) =>
          previous.map((item) =>
            item.id === optimisticId ? { ...item, status: "failed" } : item,
          ),
        );
      }
      setSendFailure({ raw, attachments, repo });
      setValue(raw);
      setComposerAttachments(attachments);
      setComposerRepo(repo);
      return;
    }
    setSendFailure(null);
    if (isRealSession) {
      setOptimisticSends((previous) =>
        previous.map((item) =>
          item.id === optimisticId ? { ...item, status: "sent" } : item,
        ),
      );
    }
  };

  const retrySend = (
    target?: {
      raw: string;
      attachments: ComposerAttachment[];
      repo?: string | null;
    },
  ) => {
    const pending = target ?? sendFailure;
    if (!pending) return;
    const { raw, attachments, repo } = pending;
    const fullText = withAttachments(raw, attachments, repo ?? null);
    setOptimisticSends((previous) =>
      previous.filter(
        (item) => !(item.status === "failed" && item.fullText === fullText),
      ),
    );
    setSendFailure(null);
    setValue((current) => (current.trim() === raw ? "" : current));
    setComposerAttachments((current) =>
      current.length === attachments.length &&
      current.every((item, index) => item.id === attachments[index]?.id)
        ? []
        : current,
    );
    setComposerRepo(repo ?? null);
    void submitMessage(raw, attachments, repo ?? null);
  };

  useEffect(() => {
    if (!optimisticSends.length) return;
    setOptimisticSends((previous) => {
      const next = visibleOptimisticMessages(previous, events);
      if (next.length === previous.length) return previous;
      // Keep still-pending items from matching events that already arrived
      // (including those just consumed by the removed optimistic bubbles).
      const maxSeq = events.reduce((max, event) => Math.max(max, event.seq), 0);
      return next.map((item) =>
        item.status === "failed"
          ? item
          : { ...item, baseSeq: Math.max(item.baseSeq, maxSeq) },
      );
    });
  }, [events, optimisticSends.length]);
  const isRunning = useMemo(() => {
    let running = false;
    for (const event of events) {
      if (event.type === "run_started") running = true;
      else if (event.type === "run_finished") running = false;
    }
    return running;
  }, [events]);

  const stopRun = useCallback(async () => {
    if (!sessionId || isPreview) return;
    await authFetch(`/api/v1/sessions/${sessionId}/abort`, { method: "POST" }).catch(
      () => undefined,
    );
  }, [sessionId, isPreview]);

  useEffect(() => {
    if (!isRunning) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") void stopRun();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isRunning, stopRun]);
  const pendingState = usePendingAction(isRealSession ? sessionId : undefined, events);
  const activePending = isPreview ? previewPending : pendingState.pending;
  const proposed = activePending?.status === "proposed";
  const confirmPending = proposed && activePending?.kind === "confirm" ? activePending : null;
  const secretPending = proposed && activePending?.kind === "secret" ? activePending : null;
  const questionPending = proposed && activePending?.kind === "question" ? activePending : null;

  useEffect(() => {
    if (!pageMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (pageMenuRef.current && !pageMenuRef.current.contains(event.target as Node)) {
        setPageMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPageMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pageMenuOpen]);

  useEffect(() => {
    if (activePending && activePending.kind === "confirm" && activePending.status === "proposed") {
      setOverrides(toOverrides(activePending));
    }
  }, [activePending]);

  useEffect(() => {
    if (isPreview || !sessionId) return;
    data.setSessionPending(
      sessionId,
      projectId,
      activePending?.status === "proposed" ? activePending.kind : null,
    );
    return () => data.setSessionPending(sessionId, projectId, null);
  }, [isPreview, sessionId, projectId, activePending, data.setSessionPending]);

  const planEventSeq =
    events.filter((event) => event.type === "panel_state").at(-1)?.seq ?? 0;

  useEffect(() => {
    if (isPreview || !projectId) return;
    void (async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/plan`);
      if (!response.ok) return;
      const data = (await response.json()) as {
        planVersionId?: string | null;
        status?: string | null;
        strategy?: { categories?: Array<{ slug: string; name: string }> } | null;
        diff?: {
          added: number;
          changed: number;
          removed: number;
          unchanged: number;
        } | null;
        cases?: Array<{
          categorySlug?: string | null;
          caseKey: string;
          title: string;
          priority?: string | null;
          description?: string | null;
          change?: "added" | "changed" | "unchanged" | null;
          steps?: Array<{ type: string; description: string }>;
        }>;
      };
      setRealPlanVersionId(data.planVersionId ?? null);
      setRealPlanStatus(data.status ?? null);
      setRealPlanDiff(data.diff ?? null);
      const names = new Map<string, string>();
      for (const category of data.strategy?.categories ?? []) {
        names.set(category.slug, category.name);
      }
      const groups = new Map<string, PlanGroup>();
      for (const category of data.strategy?.categories ?? []) {
        groups.set(category.slug, {
          title: category.name,
          slug: category.slug,
          cases: [],
          isNew: true,
        });
      }
      for (const testCase of data.cases ?? []) {
        const slug = testCase.categorySlug ?? "plan";
        const group =
          groups.get(slug) ??
          { title: names.get(slug) ?? slug, slug, cases: [], isNew: true };
        const priority = (testCase.priority ?? "Medium") as PlanGroup["cases"][number]["priority"];
        group.cases.push({
          key: testCase.caseKey,
          title: testCase.title,
          priority,
          steps: testCase.steps?.length ?? 0,
          isNew: true,
          goal: testCase.description ?? undefined,
          stepList: testCase.steps,
          change: testCase.change ?? undefined,
        });
        groups.set(slug, group);
      }
      setRealPlan([...groups.values()]);
    })();
  }, [projectId, isPreview, planEventSeq, planRefresh]);

  useEffect(() => {
    const last = [...events].reverse().find((event) => event.type === "panel_state");
    if (!last || last.seq <= panelSeqRef.current) return;
    panelSeqRef.current = last.seq;
    const tab = last.payload.tab;
    const expanded =
      typeof last.payload.expanded === "boolean"
        ? last.payload.expanded
        : undefined;
    const validTab =
      tab === "setup" || tab === "exploration" || tab === "plan"
        ? tab
        : null;
    if (validTab) {
      latestSuggestionRef.current = { tab: validTab, expanded, seq: last.seq };
    } else if (expanded !== undefined) {
      latestSuggestionRef.current = {
        tab: latestSuggestionRef.current?.tab ?? panelTab,
        expanded,
        seq: last.seq,
      };
    }
    // Once the user manually controls the panel, Agent suggestions never steal
    // focus; they are kept in latestSuggestionRef for an explicit resume.
    if (panelFollowMode !== "following") return;
    if (validTab) openPanel(validTab, true, "agent");
    if (expanded === false) setCollapsed(true);
    if (expanded === true) setCollapsed(false);
  }, [events, openPanel, panelFollowMode, panelTab]);

  const displayPlan = isPreview ? plan : realPlan;

  const watchExecution = (executionId: string) => {
    const noticeId = `run-${executionId}`;
    setNotices((prev) => [
      ...prev.filter((item) => item.id !== noticeId),
      { id: noticeId, text: "测试运行已开始…" },
    ]);
    const tick = async (): Promise<boolean> => {
      const response = await authFetch(`/api/v1/executions/${executionId}`);
      if (!response.ok) return false;
      const body = (await response.json()) as {
        execution: { status: string };
        cases: Array<{ status: string }>;
      };
      if (body.execution.status !== "completed" && body.execution.status !== "failed") {
        return false;
      }
      const passed = body.cases.filter((item) => item.status === "passed").length;
      const failed = body.cases.filter((item) => item.status === "failed").length;
      setNotices((prev) =>
        prev.map((item) =>
          item.id === noticeId
            ? {
                ...item,
                text: `运行完成 · ${passed} 通过${failed ? ` · ${failed} 失败` : ""}`,
                href: `/projects/${projectId}/runs/${executionId}`,
                label: "查看运行",
              }
            : item,
        ),
      );
      return true;
    };
    void tick();
    const timer = window.setInterval(() => {
      void tick().then((done) => {
        if (done) window.clearInterval(timer);
      });
    }, 4000);
  };

  const handleApplyPlan = async (
    run: boolean,
    versionId = realPlanVersionId,
    caseKeys?: string[],
    chooseEnvironment = false,
  ) => {
    if (!projectId || !versionId || applyBusy) return;
    const requestedKeys =
      caseKeys?.length
        ? `${caseKeys.length} selected`
        : `all ${realPlan.reduce((sum, group) => sum + group.cases.length, 0)}`;
    const environmentId =
      run && chooseEnvironment
        ? await requestRunEnvironment(`Run ${requestedKeys}`)
        : applyEnvironmentId || environments[0]?.id || "";
    if (run && !environmentId) {
      setToast({
        id: `apply-environment-${Date.now()}`,
        text: "请先在测试用例或编辑测试计划页面选择测试环境",
      });
      return;
    }
    setApplyBusy(true);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}/plan/apply`, {
        method: "POST",
        body: JSON.stringify({
          planVersionId: versionId,
          run,
          ...(run && environmentId ? { environmentId } : {}),
          ...(caseKeys?.length ? { caseKeys } : {}),
        }),
      });
      if (!response.ok) {
        let detail = String(response.status);
        try {
          const body = (await response.json()) as { error?: string };
          if (body.error) detail = body.error;
        } catch {
          // keep status code
        }
        setToast({
          id: `apply-error-${Date.now()}`,
          text: `应用计划失败：${detail}`,
        });
        return;
      }
      const data = (await response.json()) as {
        executionId?: string | null;
        cases?: Array<{ caseKey: string }>;
      };
      if (environmentId) {
        setApplyEnvironmentId(environmentId);
        if (sessionId && !isPreview) {
          void authFetch(`/api/v1/sessions/${sessionId}/environment`, {
            method: "PATCH",
            body: JSON.stringify({ environmentId }),
          }).catch(() => undefined);
        }
      }
      setToast({
        id: `apply-${Date.now()}`,
        text: data.executionId ? "计划已应用，测试开始运行" : "计划已应用",
        href: data.executionId
          ? `/projects/${projectId}/runs/${data.executionId}`
          : undefined,
        label: "查看运行",
      });
      if (data.executionId) {
        watchExecution(data.executionId);
        openPage({
          id: `run:${data.executionId}`,
          kind: "run",
          runId: data.executionId,
          label: `运行 · ${new Date().toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
          })}`,
        });
      } else {
        const count = data.cases?.length ?? 0;
        setNotices((prev) => [
          ...prev,
          {
            id: `plan-${Date.now()}`,
            text: `已保存 ${count} 条测试用例，Agent 正在总结…`,
            href: projectViewPath(projectId!, {
              kind: "panel",
              panel: "plan",
              sessionId,
            }),
            label: "查看计划",
          },
        ]);
      }
      setDismissedPlanVersions((previous) =>
        previous.includes(versionId) ? previous : [...previous, versionId],
      );
      setPlanRefresh((value) => value + 1);
      window.dispatchEvent(new Event("reintest:project-updated"));
      if (sessionId && !isPreview) {
        void authFetch(`/api/v1/sessions/${sessionId}/internal-message`, {
          method: "POST",
          body: JSON.stringify({
            text: data.executionId
              ? "测试计划已应用并开始运行。运行结束后请根据结果分析失败原因并给出下一步建议。"
              : "测试计划已应用（尚未运行）。请基于本次会话已有的真实探索证据，用中文直接总结，不要重复调用工具：1）你手动验证过的关键事实；2）需要用户确认的注意事项；3）已应用的测试计划（按用例集列出用例名与优先级）；4）按用户要求没有覆盖的内容；5）下一步可以做什么。",
          }),
        }).catch(() => undefined);
      }
    } finally {
      setApplyBusy(false);
    }
  };

  const updateOverride = (field: keyof ConfirmOverrides, next: string) => {
    setOverrides((previous) => ({ ...previous, [field]: next }));
  };

  const updateTestAccount = (
    field: "username" | "loginUrl",
    next: string,
  ) => {
    setOverrides((previous) => ({
      ...previous,
      testAccount: { ...previous.testAccount, [field]: next },
    }));
  };

  const handleConfirm = async () => {
    if (isPreview) {
      setPreviewPending(null);
      return;
    }
    const response = await pendingState.confirm(overrides);
    if (!response) return;
    setEnvironment(response.environment);
    if (response.environment) {
      const created = response.environment;
      setEnvironments((previous) => {
        const index = previous.findIndex(
          (item) =>
            (created.id && item.id === created.id) || item.name === created.name,
        );
        if (index === -1) return [...previous, created];
        const next = [...previous];
        next[index] = created;
        return next;
      });
    }
    setConfirmedProject(response.project);
    setOverrides({});
    await data.reloadProjects().catch(() => {});
    setToast({
      id: `created-${response.project.id}`,
      text: `项目「${response.project.name}」已创建`,
      href: `/projects/${response.project.id}`,
      label: "打开项目",
    });
  };

  const handleReject = async () => {
    if (isPreview) {
      setPreviewPending(null);
      return;
    }
    const response = await pendingState.reject();
    if (!response) return;
    setNotices((previous) => [
      ...previous,
      { id: `rejected-${response.pendingAction.id}`, text: "项目创建已拒绝" },
    ]);
  };

  const handleAnswer = async (payload: AnswerPayload) => {
    if (isPreview) {
      setPreviewPending(null);
      return;
    }
    const response = await pendingState.answer(payload);
    if (!response) return;
  };

  const handleSecret = async (payload: SecretPayload) => {
    if (isPreview) {
      setPreviewPending(null);
      return;
    }
    const response = await pendingState.submitSecret(payload);
    if (!response) return;
    setEnvironmentRefresh((value) => value + 1);
    setToast({ id: `secret-${Date.now()}`, text: "测试账号凭据已加密保存" });
  };

  useEffect(() => {
    setConfirmedProject(null);
    setEnvironment(isPreview ? { name: "Default", baseUrl: "https://example.com/" } : null);
    setEnvironments(
      isPreview ? [{ name: "Default", baseUrl: "https://example.com/" }] : [],
    );
    setApplyEnvironmentId("");
  }, [projectId, isPreview]);

  useEffect(() => {
    if (!applyEnvironmentId || !sessionId || isPreview) return;
    void authFetch(`/api/v1/sessions/${sessionId}/environment`, {
      method: "PATCH",
      body: JSON.stringify({ environmentId: applyEnvironmentId }),
    }).catch(() => undefined);
  }, [applyEnvironmentId, sessionId, isPreview]);

  useEffect(() => {
    if (!projectId || isPreview) return;
    void (async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/environments`);
      if (!response.ok) return;
      const rows = (await response.json()) as EnvironmentOption[];
      setEnvironmentCount(rows.length);
      setEnvironments(rows);
      setApplyEnvironmentId((current) =>
        current && rows.some((row) => row.id === current)
          ? current
          : (rows[0]?.id ?? ""),
      );
      if (rows[0])
        setEnvironment({ id: rows[0].id, name: rows[0].name, baseUrl: rows[0].baseUrl });
    })();
  }, [projectId, isPreview, environmentRefresh]);

  useEffect(() => {
    if (!projectId) return;
    void (async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/repo`);
      if (response.ok) {
        const data = (await response.json()) as { summary?: Record<string, unknown> };
        setRepoSummary(
          data.summary ? { repoFullName: "", ...data.summary } : null,
        );
      }
    })();
  }, [projectId, environmentRefresh]);

  // Agents write environments and project context without emitting dedicated
  // UI events. Refresh on relevant session events, window focus and a slow
  // poll so the setup panel never shows stale data.
  const projectDataEventSeq =
    events
      .filter(
        (event) =>
          event.type === "tool_end" ||
          event.type === "pending_result" ||
          event.type === "run_finished" ||
          event.type === "agent_run_finished",
      )
      .at(-1)?.seq ?? 0;
  useEffect(() => {
    if (!projectId || isPreview || !projectDataEventSeq) return;
    setEnvironmentRefresh((value) => value + 1);
  }, [projectId, isPreview, projectDataEventSeq]);

  useEffect(() => {
    if (!projectId || isPreview) return;
    const refresh = () => setEnvironmentRefresh((value) => value + 1);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 5000);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("reintest:project-updated", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("reintest:project-updated", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [projectId, isPreview]);

  const changeEnvironment = useCallback(
    (environmentId: string) => {
      setApplyEnvironmentId(environmentId);
      if (environmentId && sessionId && !isPreview) {
        void authFetch(`/api/v1/sessions/${sessionId}/environment`, {
          method: "PATCH",
          body: JSON.stringify({ environmentId }),
        }).catch(() => undefined);
      }
    },
    [sessionId, isPreview],
  );

  // Every run entry point goes through here when a project has more than one
  // environment, so the environment is an explicit choice rather than an
  // invisible default. The same selection is written to the agent session so
  // discovery/planner/generator see the URL, variables and test account.
  const requestRunEnvironment = useCallback(
    (title: string): Promise<string | null> => {
      const id = applyEnvironmentId || environments[0]?.id || "";
      if (!isPreview && environments.length > 0) {
        return new Promise<string | null>((resolve) => {
          setEnvironmentRequest({ title, resolve });
        });
      }
      if (!id) {
        setToast({
          id: `environment-missing-${Date.now()}`,
          text: "这个项目还没有测试环境，请先在设置里添加环境",
        });
        return Promise.resolve(null);
      }
      return Promise.resolve(id);
    },
    [applyEnvironmentId, environments, isPreview],
  );

  const openRepoPicker = async () => {
    setRepoPickerOpen(true);
    setRepoBusy(true);
    setRepoError(null);
    try {
      const response = await authFetch("/api/v1/gitea/repos");
      if (!response.ok) throw new Error(`Gitea ${response.status}`);
      setRepos((await response.json()) as GiteaRepoSummary[]);
    } catch (error) {
      setRepoError(error instanceof Error ? error.message : String(error));
    } finally {
      setRepoBusy(false);
    }
  };

  const linkRepo = async (fullName: string) => {
    if (!projectId) return;
    setRepoBusy(true);
    setRepoError(null);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}/repo`, {
        method: "POST",
        body: JSON.stringify({ fullName }),
      });
      if (!response.ok) throw new Error(`关联失败 ${response.status}`);
      const data = (await response.json()) as { summary: Record<string, unknown> };
      setRepoSummary({ repoFullName: fullName, ...data.summary });
      setRepoPickerOpen(false);
      setToast({ id: `repo-${Date.now()}`, text: `已关联代码仓库：${fullName}` });
    } catch (error) {
      setRepoError(error instanceof Error ? error.message : String(error));
    } finally {
      setRepoBusy(false);
    }
  };

  const isDraftProject = project?.status === "draft";
  const selectComposerRepo = (fullName: string) => {
    if (isPreview || isDraftProject) {
      setComposerRepo(fullName);
      return;
    }
    void linkRepo(fullName);
  };

  const latestProposal = [...events]
    .reverse()
    .find((event) => event.type === "plan_proposal");
  const proposalPayload = latestProposal?.payload as
    | {
        planVersionId?: string;
        total?: number;
        version?: number;
        changes?: number;
        changedCaseKeys?: string[];
      }
    | undefined;
  const activePlanProposal =
    proposalPayload?.planVersionId &&
    (realPlanStatus === "proposed" || isPreview) &&
    !dismissedPlanVersions.includes(proposalPayload.planVersionId)
      ? {
          planVersionId: proposalPayload.planVersionId,
          total: Number(
            proposalPayload.changes ?? proposalPayload.total ?? 0,
          ),
          version: Number(proposalPayload.version ?? 0),
          changedCaseKeys: Array.isArray(proposalPayload.changedCaseKeys)
            ? proposalPayload.changedCaseKeys
            : [],
        }
      : null;

  const rejectPlan = async (planVersionId: string) => {
    if (!projectId) return;
    await authFetch(`/api/v1/projects/${projectId}/plan/reject`, {
      method: "POST",
      body: JSON.stringify({ planVersionId }),
    });
    setDismissedPlanVersions((previous) =>
      previous.includes(planVersionId) ? previous : [...previous, planVersionId],
    );
    setPlanRefresh((value) => value + 1);
    setToast({ id: `reject-${Date.now()}`, text: "已拒绝计划变更" });
    if (sessionId && !isPreview) {
      void authFetch(`/api/v1/sessions/${sessionId}/internal-message`, {
        method: "POST",
        body: JSON.stringify({
          text: "我拒绝了这次计划变更。请说明你打算如何调整计划，等待我的进一步指示。",
        }),
      }).catch(() => undefined);
    }
  };

  const sessionTitle =
    data.sessions.find((item) => item.id === sessionId)?.title ||
    (() => {
      const first = events.find((event) => event.type === "user_message");
      return first ? textFromEvent(first).slice(0, 120) : "新会话";
    })();
  const chatStatus =
    activePending && activePending.status === "proposed"
      ? activePending.kind === "question"
        ? "等待你的回答"
        : activePending.kind === "secret"
          ? "等待你输入凭据"
          : "项目待创建"
      : activePlanProposal
        ? `${activePlanProposal.total} 个计划变更待审`
        : isRunning
          ? "运行中"
          : (() => {
              const row = data.projectRows.find((item) => item.id === projectId);
              if (!row?.latestTotal) return "新会话";
              return `${row.latestPassed ?? 0} 通过 · ${row.latestFailed ?? 0} 失败`;
            })();

  return (
    <div
      className={`project-main ${collapsed ? "panel-collapsed" : ""} ${mode === "session" ? "session-mode" : ""}`}
      style={{ "--chat-width": `${Math.round(chatWidth)}px` } as CSSProperties}
    >
      <div className="chat-column">
        {mode === "session" && (
          <div className="chat-session-header">
            <span className="chat-session-title">{sessionTitle}</span>
            <div className="chat-session-actions">
              <span
                className={`chat-session-status ${isRunning || (activePending?.kind === "confirm" && activePending?.status === "proposed") ? "ready" : ""}`}
              >
                <span className="chat-status-dot" />
                {isRunning ? "工作中" : chatStatus}
              </span>
              <button
                type="button"
                className="chat-new-button"
                onClick={() => navigate("/projects/new")}
              >
                ＋ 新建
              </button>
              <button
                type="button"
                className="icon-button ghost"
                title={collapsed ? "打开面板" : "收起面板"}
                aria-label={collapsed ? "打开面板" : "收起面板"}
                onClick={() => setCollapsed((value) => !value)}
              >
                {collapsed ? <PanelRightOpen size={15} /> : <PanelRightClose size={15} />}
              </button>
            </div>
          </div>
        )}
        <div className="project-title">
          <span className="project-glyph large">◈</span>
          <h1>
            {sessionId
              ? data.sessions.find((item) => item.id === sessionId)?.title ?? projectName
              : projectName}
          </h1>
          <span className={`project-status ${activePlanProposal || activePending || isRunning ? "active" : ""}`}>
            {activePlanProposal
              ? `${activePlanProposal.total} 个计划变更待审`
              : activePending
                ? "等待你的回答"
                : isRunning
                  ? "运行中"
                  : (() => {
                      const row = data.projectRows.find((item) => item.id === projectId);
                      if (!row?.latestTotal) return "未运行";
                      return `${row.latestPassed ?? 0} 通过 · ${row.latestFailed ?? 0} 失败 · ${row.latestTotal} 条用例`;
                    })()}
          </span>
          {mode === "session" && (
            <button
              className="text-button project-new"
              onClick={() => navigate(`/projects/${projectId}`)}
            >
              新建
            </button>
          )}
        </div>

        {sendFailure && (
          <div className="global-error" role="alert">
            <span>消息发送失败，请重试。</span>
            <button type="button" className="text-button" onClick={() => retrySend()}>
              重试
            </button>
          </div>
        )}

        {mode === "new" ? (
          <>
            <Composer
              placeholder="让 Agent 测试一些内容，例如结算流程"
              commands={SLASH_COMMANDS}
              value={value}
              onChange={setValue}
              model={agentModel || undefined}
              attachments={composerAttachments}
              onUploadFile={(file) => void uploadAttachment(file)}
              onRemoveAttachment={(id) =>
                setComposerAttachments((prev) => prev.filter((item) => item.id !== id))
              }
              repo={composerRepo}
              onRemoveRepo={() => setComposerRepo(null)}
              repos={giteaRepos}
              reposLoading={giteaReposLoading}
              reposError={giteaReposError}
              onLoadRepos={(force) => void loadGiteaRepos(force)}
              onSelectRepo={selectComposerRepo}
              onSend={() => {
                if (!value.trim()) return;
                if (looksLikeSecretInput(value)) {
                  setToast({
                    id: `secret-guard-${Date.now()}`,
                    text: SECRET_CHAT_WARNING,
                  });
                  return;
                }
                const text = value.trim();
                const attachments = composerAttachments;
                const repo = composerRepo;
                setComposerAttachments([]);
                setComposerRepo(null);
                setValue("");
                void submitMessage(text, attachments, repo);
              }}
            />
            <SuggestedCards
              failed={
                data.projectRows.find((item) => item.id === projectId)?.latestFailed ?? 0
              }
              caseCount={
                data.projectRows.find((item) => item.id === projectId)?.latestTotal ?? 0
              }
              hasRepo={Boolean(
                data.projectRows.find((item) => item.id === projectId)?.type &&
                  data.projectRows.find((item) => item.id === projectId)?.type !== "—",
              )}
              onSend={onSend}
            />
          </>
        ) : (
          <>
            {session ? (
              <SessionTranscript session={session} />
            ) : (
              <RealTranscript
                events={events}
                pending={activePending}
                running={isRunning}
                notices={notices}
                optimistic={optimisticSends}
                onRetry={(item) =>
                  retrySend({
                    raw: item.raw,
                    attachments: item.attachments,
                    repo: item.repo ?? null,
                  })
                }
                onViewBrowser={() => openPanel("exploration")}
                onA2UIAction={(action) => {
                  void submitMessage(
                    `[A2UI action] ${JSON.stringify({
                      name: action.name,
                      surfaceId: action.surfaceId,
                      sourceComponentId: action.sourceComponentId,
                      userMessage: action.userMessage,
                      context: action.context ?? {},
                    })}`,
                    [],
                    null,
                  );
                }}
              />
            )}
            {activePlanProposal && (
              <div className="plan-change-card chat-plan-card">
                <div className="plan-change-title">✳ {activePlanProposal.total} 条测试变更待应用</div>
                <div className="plan-change-sub">
                  来自本次会话的 Agent。应用前现有测试保持不变。
                </div>
                <div className="plan-change-actions">
                  <button
                    className="secondary-button"
                    onClick={() => openPanel("plan")}
                  >
                    查看变更
                  </button>
                  <button
                    className="secondary-button"
                    onClick={() => void rejectPlan(activePlanProposal.planVersionId)}
                  >
                    拒绝
                  </button>
                  <button
                    className="secondary-button"
                    onClick={() => void handleApplyPlan(false, activePlanProposal.planVersionId)}
                  >
                    仅应用
                  </button>
                  <button
                    className="primary-button"
                    onClick={() =>
                      void handleApplyPlan(
                        true,
                        activePlanProposal.planVersionId,
                        activePlanProposal.changedCaseKeys.length
                          ? activePlanProposal.changedCaseKeys
                          : undefined,
                      )
                    }
                  >
                    应用并运行 {activePlanProposal.total} 条测试
                  </button>
                </div>
              </div>
            )}
            {activePending && (
              <div className="pending-dock">
                <PendingCard
                  onActiveQuestion={(questionId) => setActiveQuestionId(questionId)}
                  pending={activePending}
                  busy={isPreview ? false : pendingState.busy}
                  error={isPreview ? null : pendingState.error}
                  overrides={overrides}
                  onReview={() => openPanel("setup")}
                  onConfirm={() => void handleConfirm()}
                  onReject={() => void handleReject()}
                  onAnswer={(payload) => void handleAnswer(payload)}
                  onSubmitSecret={(payload) => void handleSecret(payload)}
                />
              </div>
            )}
            {isRunning && !isPreview && (
              <div className="run-stop-bar">
                <span className="run-stop-hint">Agent 正在运行</span>
                <button type="button" className="text-button run-stop" onClick={() => void stopRun()}>
                  Esc 停止
                </button>
              </div>
            )}
            <div className="composer-disabled-wrap">
              <Composer
                placeholder={
                  activePlanProposal
                    ? "请先处理上方的测试计划变更"
                    : confirmPending
                      ? "请先回答上方卡片"
                      : secretPending
                        ? "请先在安全卡片中保存凭据"
                        : questionPending
                          ? "输入你的回答"
                          : pendingState.resuming
                            ? "Agent 正在继续……"
                            : "让 Agent 继续……"
                }
                running={isRunning}
                onStop={() => void stopRun()}
                commands={SLASH_COMMANDS}
                disabled={
                  Boolean(confirmPending) ||
                  Boolean(secretPending) ||
                  Boolean(activePlanProposal) ||
                  (!isPreview && pendingState.resuming && !isRunning)
                }
                sendDisabled={!isPreview && (pendingState.busy || pendingState.resuming)}
                value={value}
                onChange={setValue}
                model={agentModel || undefined}
                attachments={composerAttachments}
                onUploadFile={(file) => void uploadAttachment(file)}
                onRemoveAttachment={(id) =>
                  setComposerAttachments((prev) => prev.filter((item) => item.id !== id))
                }
                repo={composerRepo}
                onRemoveRepo={() => setComposerRepo(null)}
                repos={giteaRepos}
                reposLoading={giteaReposLoading}
                reposError={giteaReposError}
                onLoadRepos={(force) => void loadGiteaRepos(force)}
                onSelectRepo={selectComposerRepo}
                onSend={() => {
                  const text = value.trim();
                  if (!text) return;
                  if (looksLikeSecretInput(text)) {
                    setToast({
                      id: `secret-guard-${Date.now()}`,
                      text: SECRET_CHAT_WARNING,
                    });
                    return;
                  }
                  if (questionPending) {
                    const questionId =
                      activeQuestionId ?? readQuestions(questionPending)[0]?.id;
                    if (questionId) {
                      void handleAnswer({ answers: {}, freeText: { [questionId]: text } });
                      setValue("");
                      return;
                    }
                  }
                  const attachments = composerAttachments;
                  const repo = composerRepo;
                  setComposerAttachments([]);
                  setComposerRepo(null);
                  setValue("");
                  void submitMessage(text, attachments, repo);
                }}
              />
            </div>
            <div className="chat-footer">
              <span>{projectName}</span>
              <span>{agentModel || "Reintest"}</span>
            </div>
          </>
        )}
      </div>

      {!collapsed && (
        <div
          className="panel-splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整对话与右侧面板宽度"
          onPointerDown={startChatResize}
        />
      )}

      <div className="workspace-panel">
        <div className="panel-topbar">
          <div className="panel-tabs">
            <button
              className={`panel-tab icon-only ${panelTab === "setup" && !activePage ? "active" : ""}`}
              title="设置"
              aria-label="设置"
              onClick={() => openPanel("setup")}
            >
              <LayoutGrid size={15} />
            </button>
            <button
              className={`panel-tab icon-only ${panelTab === "exploration" && !activePage ? "active" : ""}`}
              title={isRunning ? "探索，Agent 正在这里工作" : "探索"}
              aria-label="探索"
              onClick={() => openPanel("exploration")}
            >
              <Compass size={15} />
              {isRunning && <span className="tab-live-dot" />}
            </button>
            <button
              className={`panel-tab icon-only ${panelTab === "plan" && !activePage ? "active" : ""}`}
              title="计划"
              aria-label="计划"
              onClick={() => openPanel("plan")}
            >
              <ListTree size={15} />
              {displayPlan.length > 0 && realPlanStatus === "proposed" && (
                <span className="tab-count">
                  +{displayPlan.reduce((n, g) => n + g.cases.length, 0)}
                </span>
              )}
            </button>
            <span className="panel-tabs-divider" />
            <div className="panel-tabs-scroll">
            {pages.map((page, index) => (
              <span
                key={page.id}
                className={`panel-page-tab ${index < 4 ? "panel-page-tab--pinned" : ""} ${activePage === page.id ? "active" : ""}`}
              >
                <button
                  type="button"
                  className="panel-page-label"
                  role="tab"
                  aria-selected={activePage === page.id}
                  onClick={() => openPage(page)}
                >
                  {pageLabel(page)}
                </button>
                <button
                  type="button"
                  className="panel-page-close"
                  aria-label={`关闭 ${pageLabel(page)}`}
                  onClick={() => closePage(page.id)}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            </div>
            <div className="panel-page-menu" ref={pageMenuRef}>
              <button
                className={`panel-tab add-tab ${pageMenuOpen ? "active" : ""}`}
                title="打开页面"
                aria-label="打开页面"
                aria-expanded={pageMenuOpen}
                onClick={() => setPageMenuOpen((open) => !open)}
              >
                <Plus size={14} />
              </button>
              {pageMenuOpen && (
                <div className="page-menu page-menu-right" role="menu">
                  {[
                    {
                      key: "testCases",
                      label: "测试用例",
                      hint: "按使用场景分组的所有测试，以及它们的最新结果。",
                      run: () => openPage({ id: "testCases", kind: "testCases" }),
                    },
                    {
                      key: "testRuns",
                      label: "测试运行",
                      hint: "历史运行。打开一次查看结果或重新运行。",
                      run: () => openPage({ id: "runs", kind: "runs" }),
                    },
                    {
                      key: "insights",
                      label: "洞察",
                      hint: "这个项目的测试进行得如何，以及下一步该做什么。",
                      run: () => openPage({ id: "insights", kind: "insights" }),
                    },
                  ].map((item) => (
                    <button
                      key={item.key}
                      role="menuitem"
                      className="page-menu-item"
                      onClick={() => {
                        item.run();
                        setPageMenuOpen(false);
                      }}
                    >
                      <strong>{item.label}</strong>
                      <span>{item.hint}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="panel-tools">
            {mode === "session" && (
              <button
                type="button"
                className={`panel-follow-toggle ${
                  panelFollowMode === "following" ? "following" : "user"
                }`}
                title={
                  panelFollowMode === "following"
                    ? "正在跟随 Agent 自动切换页签；点击改为由我控制"
                    : "已由我控制页签；点击恢复跟随 Agent"
                }
                aria-pressed={panelFollowMode === "following"}
                onClick={() => {
                  if (panelFollowMode === "following") setPanelFollowMode("user");
                  else resumeAgentFollow();
                }}
              >
                {panelFollowMode === "following" ? (
                  <Sparkles size={13} />
                ) : (
                  <MousePointer2 size={13} />
                )}
                <span>
                  {panelFollowMode === "following" ? "跟随 Agent" : "由我控制"}
                </span>
              </button>
            )}
            <button className="icon-button ghost" title="展开面板" onClick={() => setCollapsed(false)}>
              <Maximize2 size={15} />
            </button>
            <button className="icon-button ghost" title="收起面板" onClick={() => setCollapsed(true)}>
              <PanelRightClose size={15} />
            </button>
          </div>
        </div>

        {activePage &&
          !["runs", "testCases", "insights"].includes(activePage) && (
          <div className="panel-page-chrome">
            <div className="panel-page-nav">
              <button type="button" className="icon-button ghost" disabled title="后退">
                <ChevronLeft size={14} />
              </button>
              <button type="button" className="icon-button ghost" disabled title="前进">
                <ChevronRight size={14} />
              </button>
            </div>
            <button
              type="button"
              className="text-button panel-page-copy"
              onClick={() =>
                void navigator.clipboard?.writeText(window.location.href).catch(() => undefined)
              }
            >
              复制此页链接
            </button>
          </div>
        )}

        <div className="panel-scroll">
        {activePage ? (
          renderActivePage()
        ) : (
        <>
        {panelTab === "setup" && (
          <SetupPanel
            projectId={projectId}
            projectName={projectName}
            project={confirmedProject ?? project}
            pending={activePending}
            overrides={overrides}
            onOverrideChange={updateOverride}
            onTestAccountChange={updateTestAccount}
            environment={environment}
            environments={environments}
            environmentCount={environmentCount}
            refreshKey={environmentRefresh}
            onManageSettings={(tab) =>
              openPage({
                id: "settings",
                kind: "settings",
                settingsTab: tab,
                label: "设置",
              })
            }
            onConfirm={() => void handleConfirm()}
            onReject={() => void handleReject()}
            busy={isPreview ? false : pendingState.busy}
            onEnvironmentsChanged={() => setEnvironmentRefresh((value) => value + 1)}
          />
        )}
        {panelTab === "exploration" && (
          <ExplorationPanel
            events={events}
            sessionId={sessionId}
            repoSummary={repoSummary}
            onAddCode={() => void openRepoPicker()}
            isPreview={isPreview}
          />
        )}
        {panelTab === "plan" && (
          <PlanPanel
            plan={displayPlan}
            planVersionId={isPreview ? null : realPlanVersionId}
            status={isPreview ? "proposed" : realPlanStatus}
            diff={isPreview ? null : realPlanDiff}
            projectId={projectId}
            onChanged={() => setPlanRefresh((value) => value + 1)}
            onNotify={(message) =>
              setToast({ id: `plan-${Date.now()}`, text: message })
            }
            onGroupRemoved={(groupKey) =>
              setRealPlan((previous) =>
                previous.filter(
                  (item) => (item.slug ?? item.title) !== groupKey,
                ),
              )
            }
            editorRequest={planEditorRequest}
            onEditorRequestHandled={clearPlanEditorRequest}
            onApply={(run, keys) =>
              void handleApplyPlan(run, realPlanVersionId, keys, true)
            }
            environments={environments}
            environmentId={applyEnvironmentId}
            onEnvironmentChange={changeEnvironment}
            onPlan={
              activePending
                ? undefined
                : () => {
                    onSend("帮我为这个项目规划测试");
                  }
            }
          />
        )}
        </>
        )}
        </div>
      </div>

      {collapsed && mode !== "session" && (
        <button className="panel-reopen" onClick={() => setCollapsed(false)} title="打开面板">
          <PanelRightOpen size={16} /> Panel
        </button>
      )}

      {toast && (
        <div className="app-toast" role="status">
          <span className="app-toast-text">{toast.text}</span>
          {toast.href && (
            <button
              type="button"
              className="text-button app-toast-action"
              onClick={() => navigate(toast.href!)}
            >
              {toast.label ?? "查看"}
            </button>
          )}
          <button
            type="button"
            className="icon-button ghost"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {environmentRequest && (
        <EnvironmentDialog
          title={environmentRequest.title}
          environments={environments}
          initialId={applyEnvironmentId || environments[0]?.id}
          onConfirm={(environmentId) => {
            const request = environmentRequest;
            setEnvironmentRequest(null);
            changeEnvironment(environmentId);
            request.resolve(environmentId);
          }}
          onCancel={() => {
            const request = environmentRequest;
            setEnvironmentRequest(null);
            request.resolve(null);
          }}
        />
      )}

      {repoPickerOpen && (
        <div className="modal-backdrop" onClick={() => setRepoPickerOpen(false)}>
          <div className="repo-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>从 Gitea 添加代码</strong>
              <button className="icon-button" onClick={() => setRepoPickerOpen(false)}>
                <X size={16} />
              </button>
            </div>
            {repoBusy && <div className="modal-empty">正在加载仓库……</div>}
            {repoError && <div className="modal-error">{repoError}</div>}
            {!repoBusy && !repoError && (
              <div className="repo-list">
                {repos.map((repo) => (
                  <button key={repo.fullName} className="repo-option" onClick={() => void linkRepo(repo.fullName)}>
                    <span className="repo-name">{repo.fullName}</span>
                    <span className="repo-meta">{repo.defaultBranch}{repo.private ? " · private" : ""}</span>
                  </button>
                ))}
                {!repos.length && <div className="modal-empty">没有找到仓库。</div>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
