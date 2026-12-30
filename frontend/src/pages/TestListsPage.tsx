import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Filter,
  Info,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";
import { useAppNavigate } from "../useAppNavigate";
import { ConfirmDialog } from "../components/ConfirmDialog";

interface StatusCounts {
  passed: number;
  failed: number;
  blocked: number;
  running: number;
  notRun: number;
  total: number;
}

interface TestListRow {
  id: string;
  name: string;
  itemCount: number;
  projectCount?: number;
  status: string;
  counts?: StatusCounts;
  lastRunAt: string | null;
  createdAt: string;
}

const STATUS_FILTERS = [
  { key: "all", label: "全部状态" },
  { key: "passed", label: "已通过" },
  { key: "failed", label: "有失败" },
  { key: "running", label: "运行中" },
  { key: "not_run", label: "未运行" },
  { key: "empty", label: "空列表" },
] as const;

const SORT_FIELDS = [
  { key: "lastRun", label: "最近运行" },
  { key: "name", label: "名称" },
  { key: "created", label: "创建时间" },
] as const;

type SortKey = (typeof SORT_FIELDS)[number]["key"];
type SortDir = "asc" | "desc";

function formatRunTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function listCounts(row: TestListRow): StatusCounts {
  if (row.counts) return row.counts;
  const total = row.itemCount;
  return { passed: 0, failed: 0, blocked: 0, running: 0, notRun: total, total };
}

export function TestListsPage() {
  const data = useAppData();
  const navigate = useAppNavigate();
  const [rows, setRows] = useState<TestListRow[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [latestRun, setLatestRun] = useState<{
    id: string;
    projectName: string;
    caseCount: number;
    createdAt: string;
  } | null>(null);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("lastRun");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [openMenu, setOpenMenu] = useState<"sort" | "filter" | null>(null);
  const [deleting, setDeleting] = useState<TestListRow | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const workspaceId = data.activeWorkspaceId;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    const response = await authFetch(
      `/api/v1/test-lists?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
    if (!response.ok) {
      setError(`加载测试列表失败：${response.status}`);
      setLoading(false);
      return;
    }
    setRows((await response.json()) as TestListRow[]);
    const runResponse = await authFetch(
      `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/latest-run`,
    );
    if (runResponse.ok) {
      const body = (await runResponse.json()) as {
        run: { id: string; projectName: string; caseCount: number; createdAt: string } | null;
      };
      setLatestRun(body.run ?? null);
    }
    setError(null);
    setLoading(false);
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  const create = async () => {
    const name = newName.trim();
    if (!workspaceId || !name || busy) return;
    setBusy(true);
    try {
      const response = await authFetch("/api/v1/test-lists", {
        method: "POST",
        body: JSON.stringify({ workspaceId, name }),
      });
      if (!response.ok) {
        setError(`创建失败：${response.status}`);
        return;
      }
      const body = (await response.json()) as { id: string };
      setCreating(false);
      setNewName("");
      setError(null);
      await load();
      if (body.id) navigate(`/test-lists/${body.id}?add=1`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting || busy) return;
    setBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${deleting.id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        setError(`删除失败：${response.status}`);
        return;
      }
      setDeleting(null);
      setError(null);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const runList = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${id}/run`, { method: "POST" });
      if (!response.ok) {
        setError(`运行失败：${response.status}`);
        return;
      }
      const body = (await response.json()) as {
        executions: Array<{ projectId: string; executionId: string }>;
      };
      const first = body.executions?.[0];
      if (first) navigate(`/projects/${first.projectId}/runs/${first.executionId}`);
      else await load();
    } finally {
      setBusy(false);
    }
  };

  const visible = useMemo(() => {
    const text = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (text && !row.name.toLowerCase().includes(text)) return false;
      if (statusFilter === "passed") return row.status === "passed";
      if (statusFilter === "failed") return row.status === "failed" || row.status === "warning";
      if (statusFilter === "running") return row.status === "running";
      if (statusFilter === "not_run") return row.status === "not_run";
      if (statusFilter === "empty") return row.status === "empty";
      return true;
    });
    const value = (row: TestListRow) => {
      if (sortKey === "name") return row.name.toLowerCase();
      if (sortKey === "created") return row.createdAt;
      return row.lastRunAt ?? "";
    };
    return [...filtered].sort((a, b) => {
      const left = value(a);
      const right = value(b);
      return sortDir === "asc" ? left.localeCompare(right) : right.localeCompare(left);
    });
  }, [rows, query, sortKey, sortDir, statusFilter]);

  const sortLabel = `${SORT_FIELDS.find((item) => item.key === sortKey)?.label ?? "最近运行"}，${
    sortDir === "desc" ? "降序" : "升序"
  }`;
  const activeFilter = STATUS_FILTERS.find((item) => item.key === statusFilter);

  return (
    <div className="projects-main">
      <div className="breadcrumb">测试列表</div>
      <div className="page-heading">
        <div>
          <h1>测试列表</h1>
          <p>从各个项目里挑出来的测试，可以放在一起运行。</p>
        </div>
      </div>

      <div className="toolbar">
        <div className="search-box">
          <Search size={15} />
          <input
            placeholder="搜索"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="row-menu-wrap" ref={openMenu === "filter" ? menuRef : undefined}>
          <button
            className={`toolbar-button ${statusFilter !== "all" ? "active" : ""}`}
            title={statusFilter === "all" ? "筛选" : `筛选：${activeFilter?.label}`}
            aria-label="筛选"
            aria-expanded={openMenu === "filter"}
            onClick={() => setOpenMenu((open) => (open === "filter" ? null : "filter"))}
          >
            <Filter size={15} />
          </button>
          {openMenu === "filter" && (
            <div className="row-menu tl-menu" role="menu">
              {STATUS_FILTERS.map((item) => (
                <button
                  key={item.key}
                  role="menuitemradio"
                  aria-checked={statusFilter === item.key}
                  className={statusFilter === item.key ? "active" : ""}
                  onClick={() => {
                    setStatusFilter(item.key);
                    setOpenMenu(null);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="row-menu-wrap" ref={openMenu === "sort" ? menuRef : undefined}>
          <button
            className="toolbar-button"
            title={`排序：${sortLabel}`}
            aria-label={`排序：${sortLabel}`}
            aria-expanded={openMenu === "sort"}
            onClick={() => setOpenMenu((open) => (open === "sort" ? null : "sort"))}
          >
            <ArrowUpDown size={15} />
          </button>
          {openMenu === "sort" && (
            <div className="row-menu tl-menu" role="menu">
              <div className="project-menu-label">排序字段</div>
              {SORT_FIELDS.map((item) => (
                <button
                  key={item.key}
                  role="menuitemradio"
                  aria-checked={sortKey === item.key}
                  className={sortKey === item.key ? "active" : ""}
                  onClick={() => {
                    setSortKey(item.key);
                    setOpenMenu(null);
                  }}
                >
                  {item.label}
                </button>
              ))}
              <div className="project-menu-label">方向</div>
              <button
                role="menuitemradio"
                aria-checked={sortDir === "desc"}
                className={sortDir === "desc" ? "active" : ""}
                onClick={() => {
                  setSortDir("desc");
                  setOpenMenu(null);
                }}
              >
                <ArrowDown size={13} /> 降序
              </button>
              <button
                role="menuitemradio"
                aria-checked={sortDir === "asc"}
                className={sortDir === "asc" ? "active" : ""}
                onClick={() => {
                  setSortDir("asc");
                  setOpenMenu(null);
                }}
              >
                <ArrowUp size={13} /> 升序
              </button>
            </div>
          )}
        </div>
        <div className="toolbar-spacer" />
        <button className="primary-button" onClick={() => setCreating(true)}>
          <Plus size={16} /> 新建列表
        </button>
      </div>

      {error && <div className="global-error">{error}</div>}

      {latestRun && (
        <div className="list-from-run">
          <div>
            <strong>
              <Info size={14} /> 从上次运行创建列表
            </strong>
            <span>
              {latestRun.projectName} 的 {latestRun.caseCount} 条用例（
              {formatRunTime(latestRun.createdAt)}）可以直接变成一个列表，之后可以按排期自动运行。
            </span>
          </div>
          <button
            className="secondary-button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const created = await authFetch("/api/v1/test-lists/from-execution", {
                  method: "POST",
                  body: JSON.stringify({ executionId: latestRun.id }),
                });
                if (created.ok) {
                  const body = (await created.json()) as { id: string };
                  await load();
                  navigate(`/test-lists/${body.id}`);
                }
              } finally {
                setBusy(false);
              }
            }}
          >
            用这 {latestRun.caseCount} 条用例创建
          </button>
        </div>
      )}

      {loading ? (
        <div className="empty-panel">正在加载…</div>
      ) : visible.length ? (
        <div className="tl-grid">
          {visible.map((row) => {
            const counts = listCounts(row);
            const noData =
              counts.total === 0 ||
              counts.passed + counts.failed + counts.blocked + counts.running === 0;
            return (
              <article
                className="tl-card"
                key={row.id}
                role="button"
                tabIndex={0}
                onClick={() => navigate(`/test-lists/${row.id}`)}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    navigate(`/test-lists/${row.id}`);
                  }
                }}
              >
                <div className="tl-card-body">
                  <div className="tl-card-head">
                    <strong className="tl-card-name" title={row.name}>
                      {row.name}
                    </strong>
                    <div
                      className="tl-card-actions"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <button
                        className="icon-button bordered"
                        title="添加测试"
                        aria-label="添加测试"
                        onClick={() => navigate(`/test-lists/${row.id}?add=1`)}
                      >
                        <Plus size={13} />
                      </button>
                      <button
                        className="icon-button bordered"
                        title="运行这个列表"
                        aria-label="运行这个列表"
                        disabled={busy || row.itemCount === 0}
                        onClick={() => void runList(row.id)}
                      >
                        <Play size={13} />
                      </button>
                      <button
                        className="icon-button bordered danger"
                        title="删除测试列表"
                        aria-label="删除测试列表"
                        onClick={() => setDeleting(row)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  <span className="tl-card-meta">
                    {row.itemCount} 条用例
                    {row.projectCount ? ` · ${row.projectCount} 个项目` : ""}
                  </span>
                  <div className="tl-card-badges">
                    {counts.total === 0 ? (
                      <span className="badge badge-muted">空列表</span>
                    ) : noData ? (
                      <span className="badge badge-muted">未运行</span>
                    ) : (
                      <>
                        {counts.passed > 0 && (
                          <span className="tl-pill tl-pill-pass">
                            <Check size={11} strokeWidth={3} /> {counts.passed}
                          </span>
                        )}
                        {counts.failed > 0 && (
                          <span className="tl-pill tl-pill-fail">
                            <X size={11} strokeWidth={3} /> {counts.failed}
                          </span>
                        )}
                        {counts.blocked > 0 && (
                          <span className="tl-pill tl-pill-warn">{counts.blocked} 阻塞</span>
                        )}
                        {counts.running > 0 && (
                          <span className="tl-pill tl-pill-running">
                            <span className="tl-dot" /> {counts.running}
                          </span>
                        )}
                        {counts.notRun > 0 && counts.passed + counts.failed > 0 && (
                          <span className="tl-pill tl-pill-muted">
                            {counts.notRun} 未运行
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <div className="tl-card-foot">
                  上次运行：{row.lastRunAt ? formatRunTime(row.lastRunAt) : "从未运行"}
                </div>
              </article>
            );
          })}
        </div>
      ) : rows.length ? (
        <div className="empty-panel tl-empty-inline">没有匹配的测试列表。</div>
      ) : (
        <div className="tl-empty">
          <strong>还没有测试列表</strong>
          <p className="muted">
            测试列表是一组可以一起运行的测试，可以来自任意项目。点「新建列表」开始，
            或到某个项目的计划里应用用例后再挑选。
          </p>
        </div>
      )}

      {creating && (
        <div className="modal-backdrop" onClick={() => !busy && setCreating(false)}>
          <div className="repo-modal workspace-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>新建列表</strong>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>列表名称</span>
                <input
                  className="setup-input"
                  autoFocus
                  placeholder="例如：回归列表"
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void create();
                  }}
                />
              </label>
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setCreating(false)}>
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={busy || !newName.trim()}
                  onClick={() => void create()}
                >
                  {busy ? "创建中…" : "创建"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleting && (
        <ConfirmDialog
          title="删除测试列表"
          message={`确定删除「${deleting.name}」吗？列表中的用例仍保留在各自项目里。`}
          confirmLabel="删除"
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => !busy && setDeleting(null)}
        />
      )}
    </div>
  );
}
