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
import { roleDisplayName } from "@reintest/shared";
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
import { useViewParam, CASE_STATUS_TABS } from "./shared";
import {
  ProjectCaseRow,
  PanelPageSummary,
  InfoTip,
  caseBadge,
  CASE_STATUS_LABEL,
} from "./ProjectContextPanels";
import { runTimeAgo } from "./RunsPanels";

function caseRole(item: ProjectCaseRow): string | null {
  const raw = item as ProjectCaseRow & {
    role?: unknown;
    runSettings?: { role?: unknown } | null;
  };
  if (typeof raw.role === "string" && raw.role.trim()) return raw.role.trim();
  if (typeof raw.runSettings?.role === "string" && raw.runSettings.role.trim()) {
    return raw.runSettings.role.trim();
  }
  return null;
}

export function TestCasesPanel({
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
                    {caseRole(item) && (
                      <span
                        className="test-case-role-chip"
                        title="运行该用例使用的环境角色"
                      >
                        角色: {roleDisplayName(caseRole(item))}
                      </span>
                    )}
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

