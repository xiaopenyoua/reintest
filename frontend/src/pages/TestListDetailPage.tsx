import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { authFetch } from "../keycloak";
import { useAppNavigate } from "../useAppNavigate";
import { projectViewPath } from "../project-route";
import { ConfirmDialog } from "../components/ConfirmDialog";

interface StatusCounts {
  passed: number;
  failed: number;
  blocked: number;
  running: number;
  notRun: number;
  total: number;
}

interface ListItem {
  id: string;
  projectId: string;
  projectName: string;
  caseKey: string;
  title: string;
  priority: string | null;
  categorySlug: string | null;
  status: string;
  statusAt?: string | null;
  lastModified?: string | null;
}

interface ListProject {
  projectId: string;
  projectName: string;
  environmentId: string | null;
  environmentName: string | null;
  environments: Array<{ id: string; name: string }>;
}

interface ListDetail {
  id: string;
  name: string;
  lastRunAt: string | null;
  counts?: StatusCounts;
  projects?: ListProject[];
  items: ListItem[];
}

interface AddableCase {
  caseKey: string;
  title: string;
  priority: string | null;
  categorySlug: string | null;
  status: string;
  lastModified?: string;
  added: boolean;
}

interface AddableProject {
  projectId: string;
  name: string;
  type?: string;
  createdAt?: string;
  pinnedEnvironmentId?: string | null;
  environments?: Array<{ id: string; name: string }>;
  counts?: StatusCounts;
  cases: AddableCase[];
}

interface RunHistoryRow {
  executionId: string;
  projectId: string;
  projectName: string;
  status: string;
  runSource?: string;
  trigger?: string;
  passed: number;
  failed: number;
  blocked?: number;
  running?: number;
  pending?: number;
  total: number;
  createdAt: string;
}

type DetailView = "cases" | "results" | "settings";
type CaseSortKey = "caseKey" | "status" | "title" | "categorySlug" | "priority" | "lastModified";
type SortDir = "asc" | "desc";

const STATUS_LABEL: Record<string, string> = {
  passed: "通过",
  failed: "失败",
  pending: "待运行",
  running: "运行中",
  skipped: "阻塞",
  blocked: "阻塞",
  not_run: "未运行",
};

const STATUS_FILTERS = [
  { key: "all", label: "全部状态" },
  { key: "passed", label: "通过" },
  { key: "failed", label: "失败" },
  { key: "running", label: "运行中" },
  { key: "blocked", label: "阻塞" },
  { key: "not_run", label: "未运行" },
];

const TRIGGER_LABEL: Record<string, string> = {
  test_list: "手动运行",
  manual: "手动运行",
  schedule: "定时任务",
  rerun: "重跑",
  heal: "修复验证",
  plan_apply: "计划应用",
  selected: "选中运行",
};

const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
  return date.toLocaleString("zh-CN", options);
}

function projectTypeLabel(type?: string): string {
  if (!type) return "Web";
  if (type === "frontend") return "前端";
  if (type === "backend") return "后端";
  return type;
}

function priorityClass(priority: string | null): string {
  const key = (priority ?? "").toLowerCase();
  if (key === "high") return "high";
  if (key === "medium") return "medium";
  if (key === "low") return "low";
  return "none";
}

function StatusPill({ status }: { status: string }) {
  if (status === "passed" || status === "success" || status === "succeeded") {
    return (
      <span className="tl-status tl-status-pass">
        <Check size={11} strokeWidth={3} /> {STATUS_LABEL[status] ?? "通过"}
      </span>
    );
  }
  if (status === "failed" || status === "error") {
    return (
      <span className="tl-status tl-status-fail">
        <X size={11} strokeWidth={3} /> {STATUS_LABEL[status] ?? "失败"}
      </span>
    );
  }
  if (status === "running" || status === "pending") {
    return (
      <span className="tl-status tl-status-running">
        <span className="tl-dot" /> {STATUS_LABEL[status] ?? "运行中"}
      </span>
    );
  }
  if (status === "skipped" || status === "blocked") {
    return (
      <span className="tl-status tl-status-warn">
        {STATUS_LABEL[status] ?? "阻塞"}
      </span>
    );
  }
  return (
    <span className="tl-status tl-status-muted">{STATUS_LABEL[status] ?? status}</span>
  );
}

function SortHeader({
  label,
  active,
  dir,
  onClick,
  className,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`tl-sort-head ${active ? "active" : ""} ${className ?? ""}`}
      onClick={onClick}
      title={`按${label}排序`}
    >
      {label}
      {active &&
        (dir === "asc" ? (
          <ArrowUp size={11} strokeWidth={2.4} />
        ) : (
          <ArrowDown size={11} strokeWidth={2.4} />
        ))}
    </button>
  );
}

export function TestListDetailPage() {
  const { listId } = useParams();
  const navigate = useAppNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [detail, setDetail] = useState<ListDetail | null>(null);
  const [runs, setRuns] = useState<RunHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Test cases view
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilters, setCategoryFilters] = useState<string[]>([]);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement | null>(null);
  const [sortKey, setSortKey] = useState<CaseSortKey>("title");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [runBusy, setRunBusy] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState(false);

  // Results view
  const [runSortDir, setRunSortDir] = useState<SortDir>("desc");

  // Settings view
  const [nameDraft, setNameDraft] = useState("");
  const [nameStatus, setNameStatus] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Add tests dialog
  const [adding, setAdding] = useState(false);
  const [addLoading, setAddLoading] = useState(false);
  const [addable, setAddable] = useState<AddableProject[]>([]);
  const [addExpanded, setAddExpanded] = useState<Record<string, boolean>>({});
  const [addSelected, setAddSelected] = useState<Record<string, boolean>>({});
  const [addPins, setAddPins] = useState<Record<string, string>>({});
  const [addQuery, setAddQuery] = useState("");
  const [addTypeFilter, setAddTypeFilter] = useState("all");
  const [addFilterOpen, setAddFilterOpen] = useState(false);
  const addFilterRef = useRef<HTMLDivElement | null>(null);
  const [addPage, setAddPage] = useState(0);
  const [addPageSize, setAddPageSize] = useState(25);
  const [addBusy, setAddBusy] = useState(false);

  const viewParam = searchParams.get("view");
  const view: DetailView =
    viewParam === "results" || viewParam === "settings" ? viewParam : "cases";

  const setView = (next: DetailView) => {
    const params = new URLSearchParams(searchParams);
    if (next === "cases") params.delete("view");
    else params.set("view", next);
    setSearchParams(params, { replace: true });
  };

  const load = useCallback(async () => {
    if (!listId) return;
    const [response, runsResponse] = await Promise.all([
      authFetch(`/api/v1/test-lists/${listId}`),
      authFetch(`/api/v1/test-lists/${listId}/runs`),
    ]);
    if (!response.ok) {
      setError(`加载列表失败：${response.status}`);
      setLoading(false);
      return;
    }
    const body = (await response.json()) as ListDetail;
    setDetail(body);
    setNameDraft((current) => (current === "" ? body.name : current));
    if (runsResponse.ok) {
      const runsBody = (await runsResponse.json()) as { runs?: RunHistoryRow[] };
      setRuns(runsBody.runs ?? []);
    } else {
      setRuns([]);
    }
    setError(null);
    setLoading(false);
  }, [listId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (viewParam === "results" && listId) void load();
  }, [viewParam, listId, load]);

  const openAdd = useCallback(async () => {
    if (!listId) return;
    setAddLoading(true);
    setAdding(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${listId}/addable-tests`);
      if (!response.ok) {
        setError(`加载可添加的用例失败：${response.status}`);
        setAdding(false);
        return;
      }
      const projects = (await response.json()) as AddableProject[];
      setAddable(projects);
      setAddExpanded({});
      setAddSelected({});
      setAddPins(
        Object.fromEntries(
          projects.map((project) => [
            project.projectId,
            project.pinnedEnvironmentId ?? "",
          ]),
        ),
      );
      setAddQuery("");
      setAddTypeFilter("all");
      setAddPage(0);
    } finally {
      setAddLoading(false);
    }
  }, [listId]);

  useEffect(() => {
    if (searchParams.get("add") !== "1" || !listId) return;
    void openAdd();
    const params = new URLSearchParams(searchParams);
    params.delete("add");
    setSearchParams(params, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listId, searchParams]);

  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (filterRef.current && !filterRef.current.contains(event.target as Node)) {
        setFilterOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFilterOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [filterOpen]);

  useEffect(() => {
    if (!addFilterOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (addFilterRef.current && !addFilterRef.current.contains(event.target as Node)) {
        setAddFilterOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [addFilterOpen]);

  useEffect(() => {
    if (!detail) return;
    if (!nameDraft) setNameDraft(detail.name);
  }, [detail, nameDraft]);

  const items = detail?.items ?? [];
  const categories = useMemo(
    () =>
      [...new Set(items.map((item) => item.categorySlug).filter((value): value is string => Boolean(value)))].sort(
        (a, b) => a.localeCompare(b, "zh-CN"),
      ),
    [items],
  );

  const filteredItems = useMemo(() => {
    const text = query.trim().toLowerCase();
    return items.filter((item) => {
      if (
        text &&
        !item.title.toLowerCase().includes(text) &&
        !item.caseKey.toLowerCase().includes(text) &&
        !item.projectName.toLowerCase().includes(text)
      ) {
        return false;
      }
      if (statusFilter !== "all") {
        if (statusFilter === "blocked") {
          if (item.status !== "skipped" && item.status !== "blocked") return false;
        } else if (item.status !== statusFilter) {
          return false;
        }
      }
      if (categoryFilters.length && !categoryFilters.includes(item.categorySlug ?? "")) {
        return false;
      }
      return true;
    });
  }, [items, query, statusFilter, categoryFilters]);

  const valueForSort = useCallback((item: ListItem) => {
    switch (sortKey) {
      case "caseKey":
        return item.caseKey.toLowerCase();
      case "status":
        return item.status;
      case "title":
        return item.title.toLowerCase();
      case "categorySlug":
        return (item.categorySlug ?? "").toLowerCase();
      case "priority": {
        const rank = PRIORITY_RANK[(item.priority ?? "").toLowerCase()];
        return String(rank ?? 9);
      }
      case "lastModified":
        return item.lastModified ?? "";
      default:
        return item.title.toLowerCase();
    }
  }, [sortKey]);

  const groups = useMemo(() => {
    const projectOrder = detail?.projects?.map((project) => project.projectId) ?? [];
    const map = new Map<string, { projectName: string; items: ListItem[] }>();
    for (const item of filteredItems) {
      const group = map.get(item.projectId) ?? {
        projectName: item.projectName,
        items: [],
      };
      group.items.push(item);
      map.set(item.projectId, group);
    }
    const sortedEntries = [...map.entries()].map(([projectId, group]) => {
      const rows = [...group.items].sort((a, b) => {
        const left = valueForSort(a);
        const right = valueForSort(b);
        return sortDir === "asc" ? left.localeCompare(right) : right.localeCompare(left);
      });
      return [projectId, { projectName: group.projectName, items: rows }] as const;
    });
    if (projectOrder.length) {
      sortedEntries.sort((a, b) => {
        const left = projectOrder.indexOf(a[0]);
        const right = projectOrder.indexOf(b[0]);
        if (left === -1 && right === -1) return 0;
        if (left === -1) return 1;
        if (right === -1) return -1;
        return left - right;
      });
    }
    return sortedEntries;
  }, [filteredItems, detail, valueForSort, sortDir]);

  const selectedIds = useMemo(
    () => items.filter((item) => selected[item.id]).map((item) => item.id),
    [items, selected],
  );
  const allVisibleSelected =
    filteredItems.length > 0 && filteredItems.every((item) => selected[item.id]);

  const toggleSort = (key: CaseSortKey) => {
    if (sortKey === key) {
      setSortDir((dir) => (dir === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "lastModified" ? "desc" : "asc");
    }
  };

  const changePin = async (projectId: string, environmentId: string) => {
    if (!listId) return;
    const response = await authFetch(
      `/api/v1/test-lists/${listId}/projects/${projectId}/environment`,
      {
        method: "PUT",
        body: JSON.stringify({ environmentId: environmentId || null }),
      },
    );
    if (response.ok) await load();
    else setError(`切换环境失败：${response.status}`);
  };

  const runItems = async (itemIds?: string[]) => {
    if (!listId || runBusy) return;
    setRunBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${listId}/run`, {
        method: "POST",
        body: itemIds ? JSON.stringify({ itemIds }) : undefined,
      });
      if (!response.ok) {
        let code = "";
        try {
          code = ((await response.json()) as { error?: string }).error ?? "";
        } catch {
          code = "";
        }
        setError(
          code === "empty_selection"
            ? "请先选择要运行的用例。"
            : code === "empty_list"
              ? "这个列表还没有用例。"
              : `运行失败：${response.status}`,
        );
        return;
      }
      const body = (await response.json()) as {
        executions: Array<{ projectId: string; executionId: string; cases: number }>;
      };
      setError(null);
      const first = body.executions[0];
      if (first && body.executions.length === 1) {
        navigate(`/projects/${first.projectId}/runs/${first.executionId}`);
        return;
      }
      if (body.executions.length > 1) {
        setNotice(
          `已创建 ${body.executions.length} 个项目的运行（共 ${
            body.executions.reduce((sum, item) => sum + item.cases, 0)
          } 条用例），可到各项目的测试运行里查看。`,
        );
        await load();
      }
    } finally {
      setRunBusy(false);
    }
  };

  const removeSelected = async () => {
    if (!listId || !selectedIds.length || removeBusy) return;
    setRemoveBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${listId}/items`, {
        method: "DELETE",
        body: JSON.stringify({ itemIds: selectedIds }),
      });
      if (!response.ok) {
        setError(`移出失败：${response.status}`);
        return;
      }
      setRemoveConfirm(false);
      setSelected({});
      setError(null);
      await load();
    } finally {
      setRemoveBusy(false);
    }
  };

  const addSelectedCases = async () => {
    if (!listId || addBusy) return;
    const selectedItems = Object.entries(addSelected)
      .filter(([, value]) => value)
      .map(([key]) => {
        const [projectId, ...rest] = key.split(":");
        return { projectId: projectId!, caseKey: rest.join(":") };
      });
    if (!selectedItems.length) return;
    const selectedProjects = [...new Set(selectedItems.map((item) => item.projectId))];
    const pins = selectedProjects.map((projectId) => ({
      projectId,
      environmentId: addPins[projectId] || null,
    }));
    setAddBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${listId}/items`, {
        method: "POST",
        body: JSON.stringify({ items: selectedItems, pins }),
      });
      if (!response.ok) {
        setError(`添加失败：${response.status}`);
        return;
      }
      setAdding(false);
      setAddSelected({});
      setError(null);
      await load();
    } finally {
      setAddBusy(false);
    }
  };

  const saveName = async () => {
    if (!listId || !detail || savingName) return;
    const name = nameDraft.trim();
    if (!name || name === detail.name) {
      setNameDraft(detail.name);
      return;
    }
    setSavingName(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${listId}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        setError(`保存失败：${response.status}`);
        return;
      }
      const body = (await response.json()) as { id: string; name: string };
      setDetail((current) => (current ? { ...current, name: body.name } : current));
      setNameDraft(body.name);
      setNameStatus("已保存");
      window.setTimeout(() => setNameStatus(null), 2500);
      setError(null);
    } finally {
      setSavingName(false);
    }
  };

  const deleteList = async () => {
    if (!listId || deleteBusy) return;
    setDeleteBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${listId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        setError(`删除失败：${response.status}`);
        return;
      }
      navigate("/test-lists");
    } finally {
      setDeleteBusy(false);
    }
  };

  // Add tests dialog derived state
  const addTypes = useMemo(
    () =>
      [...new Set(addable.map((project) => projectTypeLabel(project.type)))].sort(
        (a, b) => a.localeCompare(b, "zh-CN"),
      ),
    [addable],
  );
  const filteredAddable = useMemo(() => {
    const text = addQuery.trim().toLowerCase();
    return addable.filter((project) => {
      if (text && !project.name.toLowerCase().includes(text)) return false;
      if (addTypeFilter !== "all" && projectTypeLabel(project.type) !== addTypeFilter) {
        return false;
      }
      return true;
    });
  }, [addable, addQuery, addTypeFilter]);
  const addPageCount = Math.max(1, Math.ceil(filteredAddable.length / addPageSize));
  const safeAddPage = Math.min(addPage, addPageCount - 1);
  const pagedAddable = filteredAddable.slice(
    safeAddPage * addPageSize,
    safeAddPage * addPageSize + addPageSize,
  );
  const addSelectedCount = Object.values(addSelected).filter(Boolean).length;

  const addableCaseSelectable = (project: AddableProject) =>
    project.cases.filter((item) => !item.added);
  const projectAllSelected = (project: AddableProject) => {
    const selectable = addableCaseSelectable(project);
    return (
      selectable.length > 0 &&
      selectable.every((item) => Boolean(addSelected[`${project.projectId}:${item.caseKey}`]))
    );
  };
  const toggleProjectSelection = (project: AddableProject) => {
    const selectable = addableCaseSelectable(project);
    const allSelected = projectAllSelected(project);
    setAddSelected((prev) => {
      const next = { ...prev };
      for (const item of selectable) {
        next[`${project.projectId}:${item.caseKey}`] = !allSelected;
      }
      return next;
    });
  };

  const sortedRuns = useMemo(() => {
    return [...runs].sort((a, b) =>
      runSortDir === "asc"
        ? a.createdAt.localeCompare(b.createdAt)
        : b.createdAt.localeCompare(a.createdAt),
    );
  }, [runs, runSortDir]);

  const counts = detail?.counts;

  if (loading) {
    return (
      <div className="projects-main">
        <div className="empty-panel">正在加载…</div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="projects-main">
        <button className="text-button run-back" onClick={() => navigate("/test-lists")}>
          <ChevronLeft size={14} /> 测试列表
        </button>
        <div className="global-error">{error ?? "测试列表不存在或已被删除。"}</div>
      </div>
    );
  }

  return (
    <div className="projects-main tl-detail">
      <div className="breadcrumb tl-breadcrumb">
        <button className="text-button" onClick={() => navigate("/test-lists")}>
          测试列表
        </button>
        <ChevronRight size={12} />
        <span className="tl-breadcrumb-current">{detail.name}</span>
      </div>

      <div className="tl-tabs" role="tablist" aria-label="测试列表视图">
        <button
          role="tab"
          aria-selected={view === "cases"}
          className={`tl-tab ${view === "cases" ? "active" : ""}`}
          onClick={() => setView("cases")}
        >
          测试用例
          <span className="tl-tab-count">{items.length}</span>
        </button>
        <button
          role="tab"
          aria-selected={view === "results"}
          className={`tl-tab ${view === "results" ? "active" : ""}`}
          onClick={() => setView("results")}
        >
          结果
          <span className="tl-tab-count">{runs.length}</span>
        </button>
        <button
          role="tab"
          aria-selected={view === "settings"}
          className={`tl-tab ${view === "settings" ? "active" : ""}`}
          onClick={() => setView("settings")}
        >
          设置
        </button>
      </div>

      {error && <div className="global-error tl-error">{error}</div>}
      {notice && <div className="inline-notice tl-notice">{notice}</div>}

      {view === "cases" && (
        <>
          <div className="page-heading">
            <div>
              <h1>测试用例</h1>
              <p>
                从各个项目挑选出来的测试用例，可以放在一起运行。每条用例仍属于它自己的项目。
              </p>
            </div>
          </div>

          <div className="toolbar tl-cases-toolbar">
            <div className="search-box">
              <Search size={15} />
              <input
                placeholder="搜索"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <div className="row-menu-wrap" ref={filterRef}>
              <button
                className={`toolbar-button ${
                  statusFilter !== "all" || categoryFilters.length ? "active" : ""
                }`}
                title="筛选"
                aria-label="筛选"
                aria-expanded={filterOpen}
                onClick={() => setFilterOpen((open) => !open)}
              >
                <Filter size={15} />
              </button>
              {filterOpen && (
                <div className="row-menu tl-menu tl-filter-menu" role="menu">
                  <div className="project-menu-label">状态</div>
                  {STATUS_FILTERS.map((item) => (
                    <button
                      key={item.key}
                      role="menuitemradio"
                      aria-checked={statusFilter === item.key}
                      className={statusFilter === item.key ? "active" : ""}
                      onClick={() => setStatusFilter(item.key)}
                    >
                      {item.label}
                    </button>
                  ))}
                  {categories.length > 0 && (
                    <>
                      <div className="project-menu-label">分类</div>
                      {categories.map((category) => (
                        <button
                          key={category}
                          role="menuitemcheckbox"
                          aria-checked={categoryFilters.includes(category)}
                          className={categoryFilters.includes(category) ? "active" : ""}
                          onClick={() =>
                            setCategoryFilters((prev) =>
                              prev.includes(category)
                                ? prev.filter((value) => value !== category)
                                : [...prev, category],
                            )
                          }
                        >
                          <span className="tl-check-box">
                            {categoryFilters.includes(category) ? <Check size={11} /> : null}
                          </span>
                          {category}
                        </button>
                      ))}
                    </>
                  )}
                  {(statusFilter !== "all" || categoryFilters.length > 0) && (
                    <button
                      className="tl-filter-clear"
                      onClick={() => {
                        setStatusFilter("all");
                        setCategoryFilters([]);
                        setFilterOpen(false);
                      }}
                    >
                      清除筛选
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="toolbar-spacer" />
            {selectedIds.length > 0 ? (
              <>
                <span className="tl-selection-count">
                  <strong>{selectedIds.length}</strong> 已选择
                </span>
                <button
                  className="secondary-button"
                  onClick={() => setSelected({})}
                  disabled={removeBusy}
                >
                  清除选择
                </button>
                <button
                  className="secondary-button"
                  onClick={() => setRemoveConfirm(true)}
                  disabled={removeBusy}
                >
                  移出列表
                </button>
                <button
                  className="primary-button"
                  disabled={runBusy}
                  onClick={() => void runItems(selectedIds)}
                >
                  <Play size={14} /> 运行选中 ({selectedIds.length})
                </button>
              </>
            ) : (
              <>
                <button className="secondary-button" onClick={() => void openAdd()}>
                  <Plus size={14} /> 添加测试
                </button>
                <button
                  className="primary-button"
                  disabled={runBusy || !items.length}
                  onClick={() => void runItems()}
                >
                  <Play size={14} /> 全部运行
                </button>
              </>
            )}
          </div>

          {items.length > 0 && counts && (
            <div className="tl-summary">
              <span className="badge badge-pass">✓ {counts.passed} 通过</span>
              <span className="badge badge-fail">✕ {counts.failed} 失败</span>
              {counts.blocked > 0 && <span className="badge badge-warn">{counts.blocked} 阻塞</span>}
              {counts.running > 0 && (
                <span className="badge badge-outline">{counts.running} 运行中</span>
              )}
              {counts.notRun > 0 && (
                <span className="badge badge-muted">{counts.notRun} 未运行</span>
              )}
            </div>
          )}

          {groups.length ? (
            <div className="tl-table-wrap">
              <div className="tl-row tl-head-row">
                <span className="tl-cell-check">
                  <input
                    type="checkbox"
                    aria-label="选择全部用例"
                    checked={allVisibleSelected}
                    onChange={() =>
                      setSelected((prev) => {
                        const next = { ...prev };
                        for (const item of filteredItems) next[item.id] = !allVisibleSelected;
                        return next;
                      })
                    }
                  />
                </span>
                <SortHeader
                  label="ID"
                  active={sortKey === "caseKey"}
                  dir={sortDir}
                  onClick={() => toggleSort("caseKey")}
                />
                <SortHeader
                  label="状态"
                  active={sortKey === "status"}
                  dir={sortDir}
                  onClick={() => toggleSort("status")}
                />
                <SortHeader
                  label="名称"
                  active={sortKey === "title"}
                  dir={sortDir}
                  onClick={() => toggleSort("title")}
                />
                <SortHeader
                  label="分类"
                  active={sortKey === "categorySlug"}
                  dir={sortDir}
                  onClick={() => toggleSort("categorySlug")}
                />
                <SortHeader
                  label="优先级"
                  active={sortKey === "priority"}
                  dir={sortDir}
                  onClick={() => toggleSort("priority")}
                />
                <SortHeader
                  label="最后修改"
                  active={sortKey === "lastModified"}
                  dir={sortDir}
                  onClick={() => toggleSort("lastModified")}
                />
              </div>

              {groups.map(([projectId, group]) => {
                const meta = detail.projects?.find((project) => project.projectId === projectId);
                const isCollapsed = Boolean(collapsed[projectId]);
                return (
                  <section className="tl-group" key={projectId}>
                    <div className="tl-group-head">
                      <button
                        type="button"
                        className="tl-group-toggle"
                        aria-expanded={!isCollapsed}
                        onClick={() =>
                          setCollapsed((prev) => ({
                            ...prev,
                            [projectId]: !prev[projectId],
                          }))
                        }
                      >
                        <ChevronDown
                          size={14}
                          className={isCollapsed ? "tl-chev-collapsed" : ""}
                        />
                        <span className="project-glyph">◈</span>
                        <strong>{group.projectName}</strong>
                        <span className="tl-count-pill">{group.items.length}</span>
                      </button>
                      {meta?.environments?.length ? (
                        <select
                          className="tl-env-select"
                          value={meta.environmentId ?? ""}
                          title="这个项目在列表里使用的环境"
                          onChange={(event) =>
                            void changePin(projectId, event.target.value)
                          }
                        >
                          <option value="">默认环境</option>
                          {meta.environments.map((environment) => (
                            <option key={environment.id} value={environment.id}>
                              {environment.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="tl-env-static">默认环境</span>
                      )}
                    </div>
                    {!isCollapsed &&
                      group.items.map((item) => (
                        <div
                          className={`tl-row tl-case-row ${
                            selected[item.id] ? "selected" : ""
                          }`}
                          key={item.id}
                          onClick={() =>
                            navigate(
                              projectViewPath(item.projectId, {
                                kind: "testCase",
                                caseKey: item.caseKey,
                              }),
                            )
                          }
                        >
                          <span className="tl-cell-check">
                            <input
                              type="checkbox"
                              aria-label={`选择 ${item.title}`}
                              checked={Boolean(selected[item.id])}
                              onClick={(event) => event.stopPropagation()}
                              onChange={(event) =>
                                setSelected((prev) => ({
                                  ...prev,
                                  [item.id]: event.target.checked,
                                }))
                              }
                            />
                          </span>
                          <code className="tl-case-id">{item.caseKey}</code>
                          <StatusPill status={item.status} />
                          <button
                            type="button"
                            className="tl-case-name"
                            onClick={(event) => {
                              event.stopPropagation();
                              navigate(
                                projectViewPath(item.projectId, {
                                  kind: "testCase",
                                  caseKey: item.caseKey,
                                }),
                              );
                            }}
                          >
                            {item.title}
                          </button>
                          <span className="tl-category">{item.categorySlug ?? "—"}</span>
                          <span className="tl-priority">
                            <i className={`tl-prio-dot ${priorityClass(item.priority)}`} />
                            {item.priority ?? "—"}
                          </span>
                          <span className="tl-modified">{formatDateTime(item.lastModified)}</span>
                        </div>
                      ))}
                  </section>
                );
              })}
            </div>
          ) : items.length ? (
            <div className="empty-panel tl-empty-inline">没有匹配的用例。</div>
          ) : (
            <div className="tl-empty">
              <strong>这个列表还没有用例</strong>
              <p className="muted">点「添加测试」从各个项目的计划里挑选用例。</p>
              <button className="primary-button" onClick={() => void openAdd()}>
                <Plus size={14} /> 添加测试
              </button>
            </div>
          )}
        </>
      )}

      {view === "results" && (
        <>
          <div className="page-heading">
            <div>
              <h1>结果</h1>
              <p>这个测试列表的运行历史。</p>
            </div>
          </div>
          {sortedRuns.length ? (
            <div className="tl-table-wrap">
              <div className="tl-results-head">
                <span>状态</span>
                <span>项目</span>
                <span>触发方式</span>
                <button
                  type="button"
                  className="tl-sort-head results-sort"
                  onClick={() =>
                    setRunSortDir((dir) => (dir === "desc" ? "asc" : "desc"))
                  }
                >
                  执行时间
                  {runSortDir === "desc" ? (
                    <ArrowDown size={11} strokeWidth={2.4} />
                  ) : (
                    <ArrowUp size={11} strokeWidth={2.4} />
                  )}
                </button>
              </div>
              {sortedRuns.map((run) => {
                const passed = run.passed;
                const failed = run.failed;
                const blocked = run.blocked ?? 0;
                const running = (run.running ?? 0) + (run.pending ?? 0);
                const hasAny = passed + failed + blocked + running > 0;
                return (
                  <button
                    type="button"
                    className="tl-results-row"
                    key={run.executionId}
                    onClick={() =>
                      navigate(`/projects/${run.projectId}/runs/${run.executionId}`)
                    }
                  >
                    <span className="tl-result-pills">
                      {passed > 0 && (
                        <span className="tl-pill tl-pill-pass">
                          <Check size={11} strokeWidth={3} /> {passed}
                        </span>
                      )}
                      {failed > 0 && (
                        <span className="tl-pill tl-pill-fail">
                          <X size={11} strokeWidth={3} /> {failed}
                        </span>
                      )}
                      {blocked > 0 && (
                        <span className="tl-pill tl-pill-warn">{blocked} 阻塞</span>
                      )}
                      {running > 0 && (
                        <span className="tl-pill tl-pill-running">
                          <span className="tl-dot" /> {running}
                        </span>
                      )}
                      {!hasAny &&
                        (run.status === "running" || run.status === "dispatching" ? (
                          <span className="tl-pill tl-pill-running">
                            <span className="tl-dot" /> 运行中
                          </span>
                        ) : run.status === "cancelled" ? (
                          <span className="badge badge-muted">已取消</span>
                        ) : run.status === "failed" ? (
                          <span className="tl-pill tl-pill-fail">
                            <X size={11} strokeWidth={3} /> 失败
                          </span>
                        ) : (
                          <span className="badge badge-muted">无结果</span>
                        ))}
                    </span>
                    <span className="tl-result-project">{run.projectName}</span>
                    <span className="tl-result-trigger">
                      {TRIGGER_LABEL[run.trigger ?? run.runSource ?? ""] ??
                        run.trigger ??
                        run.runSource ??
                        "手动运行"}
                    </span>
                    <span className="tl-result-time">{formatDateTime(run.createdAt)}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="tl-empty">
              <strong>还没有运行记录</strong>
              <p className="muted">运行这个列表后，每次运行的结果会显示在这里。</p>
            </div>
          )}
        </>
      )}

      {view === "settings" && (
        <>
          <div className="page-heading">
            <div>
              <h1>设置</h1>
              <p>修改测试列表的名称，或删除这个测试列表。</p>
            </div>
          </div>
          <section className="tl-settings-section">
            <label className="tl-settings-label" htmlFor="test-list-name">
              测试列表名称
            </label>
            <div className="tl-name-row">
              <input
                id="test-list-name"
                className="setup-input tl-name-input"
                maxLength={120}
                value={nameDraft}
                onChange={(event) => {
                  setNameDraft(event.target.value);
                  setNameStatus(null);
                }}
                onBlur={() => void saveName()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.currentTarget.blur();
                  }
                }}
              />
              {(savingName || nameStatus) && (
                <span className="tl-name-status muted">
                  {savingName ? "保存中…" : nameStatus}
                </span>
              )}
            </div>
          </section>
          <section className="tl-settings-section tl-danger-section">
            <div>
              <h2>删除此测试列表</h2>
              <span className="tl-danger-label">危险操作</span>
            </div>
            <p className="muted">
              删除后无法恢复。列表中的用例仍保留在各自项目里，但不会再从这个列表一起运行。
            </p>
            <button
              className="danger-button"
              onClick={() => setDeleteConfirm(true)}
              disabled={deleteBusy}
            >
              <Trash2 size={14} /> 删除测试列表
            </button>
          </section>
        </>
      )}

      {removeConfirm && (
        <ConfirmDialog
          title="移出列表"
          message={`确定把选中的 ${selectedIds.length} 条用例从「${detail.name}」中移出吗？用例本身不会被删除。`}
          confirmLabel="移出"
          danger
          busy={removeBusy}
          onConfirm={() => void removeSelected()}
          onCancel={() => !removeBusy && setRemoveConfirm(false)}
        />
      )}

      {deleteConfirm && (
        <ConfirmDialog
          title="删除测试列表"
          message={`确定删除「${detail.name}」吗？删除后无法恢复，列表中的用例仍保留在各自项目里。`}
          confirmLabel="删除"
          danger
          busy={deleteBusy}
          onConfirm={() => void deleteList()}
          onCancel={() => !deleteBusy && setDeleteConfirm(false)}
        />
      )}

      {adding && (
        <div className="modal-backdrop" onClick={() => !addBusy && setAdding(false)}>
          <div
            className="repo-modal add-tests-modal"
            role="dialog"
            aria-label="添加测试"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="add-tests-head">
              <div className="add-tests-head-title">
                <strong>添加测试</strong>
                <span className="muted">{filteredAddable.length} 个项目</span>
              </div>
              <button
                className="icon-button bordered"
                aria-label="关闭"
                onClick={() => !addBusy && setAdding(false)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="add-tests-search-row">
              <div className="search-box add-tests-search">
                <Search size={15} />
                <input
                  placeholder="搜索项目..."
                  value={addQuery}
                  onChange={(event) => {
                    setAddQuery(event.target.value);
                    setAddPage(0);
                  }}
                />
              </div>
              <div className="row-menu-wrap" ref={addFilterRef}>
                <button
                  className={`toolbar-button ${addTypeFilter !== "all" ? "active" : ""}`}
                  title="按类型筛选"
                  aria-label="按类型筛选"
                  aria-expanded={addFilterOpen}
                  onClick={() => setAddFilterOpen((open) => !open)}
                >
                  <Filter size={15} />
                </button>
                {addFilterOpen && (
                  <div className="row-menu tl-menu tl-add-filter-menu" role="menu">
                    <div className="project-menu-label">项目类型</div>
                    <button
                      role="menuitemradio"
                      aria-checked={addTypeFilter === "all"}
                      className={addTypeFilter === "all" ? "active" : ""}
                      onClick={() => {
                        setAddTypeFilter("all");
                        setAddPage(0);
                      }}
                    >
                      全部类型
                    </button>
                    {addTypes.map((type) => (
                      <button
                        key={type}
                        role="menuitemradio"
                        aria-checked={addTypeFilter === type}
                        className={addTypeFilter === type ? "active" : ""}
                        onClick={() => {
                          setAddTypeFilter(type);
                          setAddPage(0);
                        }}
                      >
                        {type}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="add-tests-hint muted">展开项目以选择测试用例。</div>
            <div className="add-tests-body">
              {addLoading ? (
                <div className="empty-panel">正在加载…</div>
              ) : pagedAddable.length ? (
                pagedAddable.map((project) => {
                  const projectCounts = project.counts;
                  const expanded = Boolean(addExpanded[project.projectId]);
                  const selectable = addableCaseSelectable(project);
                  return (
                    <div className="add-project" key={project.projectId}>
                      <div className="add-project-head">
                        <button
                          type="button"
                          className="add-project-toggle"
                          aria-expanded={expanded}
                          onClick={() =>
                            setAddExpanded((prev) => ({
                              ...prev,
                              [project.projectId]: !prev[project.projectId],
                            }))
                          }
                        >
                          <ChevronRight
                            size={14}
                            className={expanded ? "tl-chev-expanded" : ""}
                          />
                          <span className="add-project-title">
                            <strong>{project.name}</strong>
                            <span className="muted">
                              创建于 {formatDateTime(project.createdAt)}
                            </span>
                          </span>
                        </button>
                        <div className="add-project-pills">
                          {projectCounts && projectCounts.passed > 0 && (
                            <span className="tl-pill tl-pill-pass">
                              <Check size={11} strokeWidth={3} /> {projectCounts.passed}
                            </span>
                          )}
                          {projectCounts && projectCounts.failed > 0 && (
                            <span className="tl-pill tl-pill-fail">
                              <X size={11} strokeWidth={3} /> {projectCounts.failed}
                            </span>
                          )}
                          {projectCounts && projectCounts.running > 0 && (
                            <span className="tl-pill tl-pill-running">
                              <span className="tl-dot" /> {projectCounts.running}
                            </span>
                          )}
                          {projectCounts &&
                            projectCounts.passed + projectCounts.failed + projectCounts.running ===
                              0 && <span className="badge badge-muted">未运行</span>}
                        </div>
                        {project.environments &&
                          project.environments.length > 1 && (
                          <select
                            className="tl-env-select add-project-env"
                            value={addPins[project.projectId] ?? ""}
                            title="这个项目在列表里使用的环境"
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) =>
                              setAddPins((prev) => ({
                                ...prev,
                                [project.projectId]: event.target.value,
                              }))
                            }
                          >
                            <option value="">默认环境</option>
                            {project.environments.map((environment) => (
                              <option key={environment.id} value={environment.id}>
                                {environment.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <span className="add-project-tag">{projectTypeLabel(project.type)}</span>
                      </div>
                      {expanded && (
                        <div className="add-tests-cases">
                          {selectable.length > 0 && (
                            <label className="add-case add-case-all">
                              <input
                                type="checkbox"
                                checked={projectAllSelected(project)}
                                onChange={() => toggleProjectSelection(project)}
                              />
                              <span>全选（{selectable.length}）</span>
                            </label>
                          )}
                          {project.cases.map((item) => {
                            const key = `${project.projectId}:${item.caseKey}`;
                            return (
                              <label
                                className={`add-case ${item.added ? "added" : ""}`}
                                key={key}
                              >
                                <input
                                  type="checkbox"
                                  disabled={item.added}
                                  checked={item.added || Boolean(addSelected[key])}
                                  onChange={(event) =>
                                    setAddSelected((prev) => ({
                                      ...prev,
                                      [key]: event.target.checked,
                                    }))
                                  }
                                />
                                <code className="add-case-id">{item.caseKey}</code>
                                <span className="add-case-title">{item.title}</span>
                                {item.added && (
                                  <span className="add-case-added">已添加</span>
                                )}
                                <StatusPill status={item.status} />
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="empty-panel add-tests-empty">
                  {addable.length
                    ? "没有匹配的项目。"
                    : "还没有可添加的用例，先在项目里应用测试计划。"}
                </div>
              )}
            </div>
            <div className="add-tests-foot">
              <div className="add-tests-foot-left">
                <select
                  className="rows-select"
                  value={addPageSize}
                  aria-label="每页项目数"
                  onChange={(event) => {
                    setAddPageSize(Number(event.target.value));
                    setAddPage(0);
                  }}
                >
                  <option value={10}>10 行</option>
                  <option value={25}>25 行</option>
                  <option value={50}>50 行</option>
                </select>
                <div className="pagination add-tests-pagination">
                  <button
                    disabled={safeAddPage === 0}
                    onClick={() => setAddPage((page) => Math.max(0, page - 1))}
                  >
                    <ChevronLeft size={12} /> 上一页
                  </button>
                  {Array.from({ length: addPageCount }, (_, index) => index)
                    .filter(
                      (index) =>
                        addPageCount <= 5 ||
                        index === 0 ||
                        index === addPageCount - 1 ||
                        Math.abs(index - safeAddPage) <= 1,
                    )
                    .map((index, position, list) => (
                      <span className="add-tests-page-group" key={index}>
                        {position > 0 && list[position - 1] !== index - 1 && (
                          <span className="muted">…</span>
                        )}
                        <button
                          className={`page-number ${index === safeAddPage ? "active" : ""}`}
                          onClick={() => setAddPage(index)}
                        >
                          {index + 1}
                        </button>
                      </span>
                    ))}
                  <button
                    disabled={safeAddPage >= addPageCount - 1}
                    onClick={() =>
                      setAddPage((page) => Math.min(addPageCount - 1, page + 1))
                    }
                  >
                    下一页 <ChevronRight size={12} />
                  </button>
                </div>
              </div>
              <div className="add-tests-foot-right">
                <button className="secondary-button" onClick={() => setAdding(false)}>
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={addBusy || addSelectedCount === 0}
                  onClick={() => void addSelectedCases()}
                >
                  {addBusy ? "添加中…" : `添加 ${addSelectedCount} 个用例`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
