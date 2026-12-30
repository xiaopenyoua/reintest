import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import {
  AlertCircle, ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  ClipboardList, Code2, Compass, Filter, Flag, Globe2, ImageOff, Info, LayoutGrid, Link2,
  ListTree, Loader2, Maximize2, MonitorPlay, MoreHorizontal, MousePointer2, PanelRightClose,
  PanelRightOpen, Pause, Pencil, SlidersHorizontal, Play, Plus, Search, SkipBack, SkipForward,
  Sparkles, Trash2, Video, X,
} from "lucide-react";
import type {
  A2UIActionEvent, GiteaRepoSummary, PendingActionSummary, ProjectDocumentRef, ProjectSummary, SessionEvent,
} from "@reintest/shared";
import { authFetch } from "../../keycloak";
import {
  parseProjectPath, projectViewPath, type ProjectCaseTab, type ProjectPanelTab, type ProjectView,
} from "../../project-route";
import { useAppData } from "../../app-data";
import { useAppNavigate } from "../../useAppNavigate";
import { useGiteaRepos } from "../../useGiteaRepos";
import { Composer } from "../Composer";
import { ConfirmDialog } from "../ConfirmDialog";
import { SLASH_COMMANDS } from "../../commands";
import { PendingCard } from "../PendingCard";
import { MarkdownText } from "../MarkdownText";
import { A2UIView } from "../A2UI";
import { RunDispatchView } from "../RunDispatchView";
import { ProjectContextPanel } from "../ProjectContextPanel";
import { EnvironmentDialog } from "../EnvironmentDialog";
import { EditEnvironmentDialog, type EnvironmentRecord } from "../EditEnvironmentDialog";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { usePendingAction } from "../../usePendingAction";
import {
  RunListView, RunMap, RunTestsPanel, RunPageInspector, RunElementInspector,
  type ExecutionDetail, type ExecutionTouch,
} from "../../pages/RunsPage";
import {
  readQuestions, readQuestionsFromArgs, toOverrides, type AnswerPayload, type ConfirmOverrides,
  type PendingQuestion, type SecretPayload,
} from "../../pending";
import { looksLikeSecretInput, SECRET_CHAT_WARNING } from "../../secret-guard";
import { mockQuestionPending, type PlanGroup, type SessionRow } from "../../data/mock";
import {
  useViewParam,
  useProjectSessionId,
  RUN_STATUS_FILTERS,
  RUN_SOURCE_FILTERS,
  RUN_SORT_DIRS,
  RUN_VIEWS,
} from "./shared";
import { PanelPageSummary, InfoTip } from "./ProjectContextPanels";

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

export function runTimeAgo(value: string): string {
  const diff = Date.now() - new Date(value).getTime();
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

export function clockText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function RunsPanel({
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
        return "测试准备";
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

export function RunPanel({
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
      } catch {
        // Transient API/proxy hiccup: polling keeps retrying on the next tick.
      } finally {
        inFlight = false;
      }
    };
    void load();
    const startPolling = () => {
      if (cancelled || fallback) return;
      started = true;
      fallback = window.setInterval(() => void load(), 1000);
    };
    const fallbackTimer = () => {
      if (started) return;
      startPolling();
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
        if (!cancelled) {
          // SSE stream ended (proxy idle timeout, tab suspended, ...): keep
          // polling so the run view never goes stale mid-run.
          void load();
          startPolling();
        }
      } catch {
        if (!cancelled) startPolling();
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
  const reportArtifact = detail?.artifacts?.find((artifact) => artifact.kind === "report");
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
    if (analyzing) parts.push(`正在分析 ${analyzing} 条失败用例…`);
    const verifying = byStatus("verifying");
    if (verifying.length) {
      const generatorOnly = verifying.every(
        (item) =>
          item.classification === "generation_error" ||
          item.classification === "syntax_error",
      );
      parts.push(
        generatorOnly
          ? `已重新生成测试步骤并验证 ${verifying.length} 条用例…`
          : `正在重新生成测试步骤并验证 ${verifying.length} 条用例…`,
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
          `完成分析 ${completed.length - verified} 条，未提交用例修改。`,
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
        `${skipped.length} 条未进入自动修复：${skipped[0]?.reason ?? "已按失败类型分流。"}`,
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
            : "无法启动自动修复，请稍后重试。",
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
                {runningCases ? "运行中" : pendingCases ? "准备测试" : "准备中"}
              </strong>
              <span className="muted">
                {runningCases
                  ? `${runningCases} 条执行中`
                  : pendingCases
                    ? `${pendingCases} 条待准备`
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
                {clockText(
                  Math.max(
                    0,
                    now - new Date(detail.execution.createdAt).getTime(),
                  ),
                )}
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

