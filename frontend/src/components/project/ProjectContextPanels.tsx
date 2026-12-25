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
import { useViewParam, INSIGHT_TABS } from "./shared";

export interface ProjectCaseRow {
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

export const CASE_STATUS_LABEL: Record<string, string> = {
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

export function failureFactsFromRun(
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

export function caseBadge(status: string): string {
  if (status === "passed" || status === "success" || status === "succeeded") {
    return "badge badge-pass";
  }
  if (status === "failed" || status === "error") return "badge badge-fail";
  if (status === "skipped" || status === "blocked") return "badge badge-warn";
  if (status === "not_run") return "badge badge-muted";
  return "badge badge-outline";
}

export function InfoTip({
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

export function PanelPageSummary({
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

export function ProjectSettingsPanel({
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

export interface ProjectActivityItem {
  id: string;
  kind: "run" | "session" | "audit";
  title: string;
  detail?: string;
  at: string;
}

const ACTIVITY_PAGE_SIZE = 20;

export function ProjectActivityPanel({ projectId }: { projectId?: string }) {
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

export function InsightsPanel({ projectId }: { projectId?: string }) {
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

