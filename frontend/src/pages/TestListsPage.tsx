import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Info, Play, Plus, Search, Trash2 } from "lucide-react";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";
import { useAppNavigate } from "../useAppNavigate";

interface TestListRow {
  id: string;
  name: string;
  itemCount: number;
  status: string;
  lastRunAt: string | null;
  createdAt: string;
}

const LIST_STATUS: Record<string, { label: string; className: string }> = {
  passed: { label: "已通过", className: "badge badge-pass" },
  warning: { label: "有失败", className: "badge badge-warn" },
  failed: { label: "失败", className: "badge badge-fail" },
  running: { label: "运行中", className: "badge badge-outline" },
  not_run: { label: "未运行", className: "badge badge-muted" },
  empty: { label: "空列表", className: "badge badge-muted" },
};

function timeAgo(value: string | null): string {
  if (!value) return "—";
  const diff = Date.now() - new Date(value).getTime();
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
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
  const [sortKey, setSortKey] = useState<"lastRun" | "name" | "created">("lastRun");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [statusFilter, setStatusFilter] = useState("all");
  const workspaceId = data.activeWorkspaceId;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    const response = await authFetch(
      `/api/v1/test-lists?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
    if (!response.ok) {
      setError(`加载测试列表失败：${response.status}`);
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
      setCreating(false);
      setNewName("");
      await load();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm("确定删除这个测试列表吗？")) return;
    await authFetch(`/api/v1/test-lists/${id}`, { method: "DELETE" });
    await load();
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
        <select
          className="setup-input run-filter"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
        >
          <option value="all">全部状态</option>
          <option value="passed">已通过</option>
          <option value="failed">有失败</option>
          <option value="running">运行中</option>
          <option value="not_run">未运行</option>
          <option value="empty">空列表</option>
        </select>
        <select
          className="setup-input run-filter"
          value={sortKey}
          onChange={(event) => setSortKey(event.target.value as typeof sortKey)}
        >
          <option value="lastRun">最近运行</option>
          <option value="name">名称</option>
          <option value="created">创建时间</option>
        </select>
        <button
          className="toolbar-button"
          title={sortDir === "desc" ? "降序" : "升序"}
          onClick={() => setSortDir((value) => (value === "desc" ? "asc" : "desc"))}
        >
          {sortDir === "desc" ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
        </button>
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
              {new Date(latestRun.createdAt).toLocaleString("zh-CN", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
              ）可以直接变成一个列表，之后可以按排期自动运行。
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
        <div className="test-list-rows">
          {visible.map((row) => {
            const status = LIST_STATUS[row.status] ?? LIST_STATUS.not_run!;
            return (
              <div className="test-list-row" key={row.id}>
                <button className="test-list-main" onClick={() => navigate(`/test-lists/${row.id}`)}>
                  <strong>{row.name}</strong>
                  <span className="muted">
                    {row.itemCount} 条用例 · 最近运行 {timeAgo(row.lastRunAt)}
                  </span>
                </button>
                <span className={status.className}>{status.label}</span>
                <button
                  className="icon-button ghost"
                  title="添加测试"
                  onClick={() => navigate(`/test-lists/${row.id}?add=1`)}
                >
                  <Plus size={14} />
                </button>
                <button
                  className="icon-button ghost"
                  title="运行这个列表"
                  disabled={busy || row.itemCount === 0}
                  onClick={() => void runList(row.id)}
                >
                  <Play size={14} />
                </button>
                <button
                  className="icon-button ghost"
                  title="删除列表"
                  onClick={() => void remove(row.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="empty-panel">
          <strong>还没有测试列表</strong>
          <p className="muted">
            测试列表是一组可以一起运行的测试，可以来自任意项目。点「新建列表」开始，
            或到某个项目的计划里应用用例后再挑选。
          </p>
        </div>
      )}

      {creating && (
        <div className="modal-backdrop" onClick={() => setCreating(false)}>
          <div className="repo-modal workspace-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>新建列表</strong>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>列表名称</span>
                <input
                  className="setup-input"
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
    </div>
  );
}
