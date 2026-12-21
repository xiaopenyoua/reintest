import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, Play, Plus, Search, Trash2 } from "lucide-react";
import { authFetch } from "../keycloak";
import { useAppNavigate } from "../useAppNavigate";

interface ListItem {
  id: string;
  projectId: string;
  projectName: string;
  caseKey: string;
  title: string;
  priority: string | null;
  categorySlug: string | null;
  status: string;
}

interface ListDetail {
  id: string;
  name: string;
  lastRunAt: string | null;
  projects?: Array<{
    projectId: string;
    projectName: string;
    environmentId: string | null;
    environmentName: string | null;
    environments: Array<{ id: string; name: string }>;
  }>;
  items: ListItem[];
}

interface AddableProject {
  projectId: string;
  name: string;
  pinnedEnvironmentId?: string | null;
  environments?: Array<{ id: string; name: string }>;
  cases: Array<{
    caseKey: string;
    title: string;
    priority: string | null;
    added: boolean;
  }>;
}

interface RunHistoryRow {
  executionId: string;
  projectId: string;
  projectName: string;
  status: string;
  passed: number;
  failed: number;
  total: number;
  createdAt: string;
}

const RUN_STATUS_LABEL: Record<string, { label: string; className: string }> = {
  dispatching: { label: "排队中", className: "badge badge-outline" },
  running: { label: "运行中", className: "badge badge-outline" },
  completed: { label: "已完成", className: "badge badge-pass" },
  failed: { label: "失败", className: "badge badge-fail" },
  cancelled: { label: "已取消", className: "badge badge-muted" },
};

const STATUS_LABEL: Record<string, string> = {
  passed: "通过",
  failed: "失败",
  pending: "待运行",
  running: "运行中",
  skipped: "阻塞",
  blocked: "阻塞",
  not_run: "未运行",
};

function statusBadge(status: string): string {
  if (status === "passed") return "badge badge-pass";
  if (status === "failed") return "badge badge-fail";
  if (status === "skipped" || status === "blocked") return "badge badge-warn";
  if (status === "not_run") return "badge badge-muted";
  return "badge badge-outline";
}

export function TestListDetailPage() {
  const { listId } = useParams();
  const navigate = useAppNavigate();
  const [searchParams] = useSearchParams();
  const [detail, setDetail] = useState<ListDetail | null>(null);
  const [runs, setRuns] = useState<RunHistoryRow[]>([]);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [addable, setAddable] = useState<AddableProject[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [addPins, setAddPins] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!listId) return;
    const [response, runsResponse] = await Promise.all([
      authFetch(`/api/v1/test-lists/${listId}`),
      authFetch(`/api/v1/test-lists/${listId}/runs`),
    ]);
    if (!response.ok) {
      setError(`加载列表失败：${response.status}`);
      return;
    }
    setDetail((await response.json()) as ListDetail);
    if (runsResponse.ok) {
      const body = (await runsResponse.json()) as { runs?: RunHistoryRow[] };
      setRuns(body.runs ?? []);
    } else {
      setRuns([]);
    }
    setError(null);
  }, [listId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (searchParams.get("add") === "1") void openAdd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listId]);

  const openAdd = async () => {
    if (!listId) return;
    const response = await authFetch(`/api/v1/test-lists/${listId}/addable-tests`);
    if (response.ok) {
      const projects = (await response.json()) as AddableProject[];
      setAddable(projects);
      setExpanded(Object.fromEntries(projects.map((project) => [project.projectId, true])));
      setSelected({});
      setAddPins(
        Object.fromEntries(
          projects.map((project) => [
            project.projectId,
            project.pinnedEnvironmentId ?? "",
          ]),
        ),
      );
      setAdding(true);
    } else {
      setError(`加载可添加的用例失败：${response.status}`);
    }
  };

  const addSelected = async () => {
    if (!listId) return;
    const items = Object.entries(selected)
      .filter(([, value]) => value)
      .map(([key]) => {
        const [projectId, ...rest] = key.split(":");
        return { projectId: projectId!, caseKey: rest.join(":") };
      });
    if (!items.length) return;
    const selectedProjects = [...new Set(items.map((item) => item.projectId))];
    const pins = selectedProjects.map((projectId) => ({
      projectId,
      environmentId: addPins[projectId] || null,
    }));
    setBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${listId}/items`, {
        method: "POST",
        body: JSON.stringify({ items, pins }),
      });
      if (!response.ok) {
        setError(`添加失败：${response.status}`);
        return;
      }
      setAdding(false);
      setError(null);
      await load();
    } finally {
      setBusy(false);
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
  };

  const removeItem = async (itemId: string) => {
    if (!listId) return;
    const response = await authFetch(`/api/v1/test-lists/${listId}/items/${itemId}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      setError(`移除失败：${response.status}`);
      return;
    }
    await load();
  };

  const runAll = async () => {
    if (!listId || busy) return;
    setBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${listId}/run`, {
        method: "POST",
      });
      if (!response.ok) {
        setError(`运行失败：${response.status}`);
        return;
      }
      const body = (await response.json()) as {
        executions: Array<{ projectId: string; executionId: string; cases: number }>;
      };
      const first = body.executions[0];
      if (first && body.executions.length === 1) {
        navigate(`/projects/${first.projectId}/runs/${first.executionId}`);
        return;
      }
      if (body.executions.length > 1) {
        setNotice(`已创建 ${body.executions.length} 个项目的运行，可到各项目的测试运行里查看。`);
        await load();
      }
    } finally {
      setBusy(false);
    }
  };

  const groups = useMemo(() => {
    const text = query.trim().toLowerCase();
    const map = new Map<string, { projectName: string; items: ListItem[] }>();
    for (const item of detail?.items ?? []) {
      if (statusFilter !== "all" && item.status !== statusFilter) continue;
      if (text && !item.title.toLowerCase().includes(text) && !item.caseKey.toLowerCase().includes(text)) {
        continue;
      }
      const group = map.get(item.projectId) ?? { projectName: item.projectName, items: [] };
      group.items.push(item);
      map.set(item.projectId, group);
    }
    return [...map.entries()];
  }, [detail, query, statusFilter]);

  const selectedCount = Object.values(selected).filter(Boolean).length;

  return (
    <div className="projects-main">
      <button className="text-button run-back" onClick={() => navigate("/test-lists")}>
        <ChevronLeft size={14} /> 测试列表
      </button>
      <div className="page-heading">
        <div>
          <h1>{detail?.name ?? "测试列表"}</h1>
          <p>从各个项目里挑出来的用例，可以放在一起运行。每条用例仍属于它自己的项目。</p>
        </div>
        <div className="page-heading-actions">
          <button className="secondary-button" onClick={() => void openAdd()}>
            <Plus size={14} /> 添加测试
          </button>
          <button
            className="primary-button"
            disabled={busy || !detail?.items.length}
            onClick={() => void runAll()}
          >
            <Play size={14} /> 全部运行
          </button>
        </div>
      </div>
      {error && <div className="global-error">{error}</div>}
      {notice && <div className="inline-notice">{notice}</div>}

      <div className="toolbar">
        <div className="search-box">
          <Search size={15} />
          <input
            placeholder="搜索用例"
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
          <option value="passed">通过</option>
          <option value="failed">失败</option>
          <option value="running">运行中</option>
          <option value="skipped">阻塞</option>
          <option value="not_run">未运行</option>
        </select>
      </div>

      {runs.length > 0 && (
        <section className="test-list-group test-list-runs">
          <div className="test-list-group-head">
            <strong>最近运行</strong>
            <span className="muted">{runs.length} 次</span>
          </div>
          <div className="test-list-rows">
            {runs.map((run) => {
              const status = RUN_STATUS_LABEL[run.status] ?? {
                label: run.status,
                className: "badge badge-outline",
              };
              return (
                <div className="test-list-row" key={run.executionId}>
                  <button
                    className="test-list-main"
                    title="查看运行详情"
                    onClick={() =>
                      navigate(`/projects/${run.projectId}/runs/${run.executionId}`)
                    }
                  >
                    <strong>{run.projectName}</strong>
                    <span className="muted">
                      通过 {run.passed}/{run.total}
                      {run.failed > 0 ? ` · 失败 ${run.failed}` : ""} ·{" "}
                      {new Date(run.createdAt).toLocaleString("zh-CN", {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </button>
                  <span className={status.className}>{status.label}</span>
                  <ChevronRight size={13} className="muted" />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {groups.length ? (
        groups.map(([projectId, group]) => {
          const meta = detail?.projects?.find((item) => item.projectId === projectId);
          return (
          <section className="test-list-group" key={projectId}>
            <div className="test-list-group-head">
              <span className="project-glyph">◈</span>
              <strong>{group.projectName}</strong>
              {meta?.environments?.length ? (
                <select
                  className="setup-input test-list-env"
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
              ) : null}
              <span className="muted">{group.items.length} 条用例</span>
            </div>
            <table className="projects-table test-list-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>状态</th>
                  <th>名称</th>
                  <th>分类</th>
                  <th>优先级</th>
                  <th>环境</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {group.items.map((item) => (
                  <tr key={item.id}>
                    <td><code>{item.caseKey}</code></td>
                    <td>
                      <span className={statusBadge(item.status)}>
                        {STATUS_LABEL[item.status] ?? item.status}
                      </span>
                    </td>
                    <td>{item.title}</td>
                    <td>{item.categorySlug ?? "—"}</td>
                    <td>{item.priority ?? "—"}</td>
                    <td>{meta?.environmentName ?? "默认环境"}</td>
                    <td>
                      <button
                        className="icon-button ghost"
                        title="从列表移除"
                        onClick={() => void removeItem(item.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          );
        })
      ) : (
        <div className="empty-panel">
          <strong>这个列表还没有用例</strong>
          <p className="muted">点「添加测试」从各个项目的计划里挑选用例。</p>
        </div>
      )}

      {adding && (
        <div className="modal-backdrop" onClick={() => setAdding(false)}>
          <div className="repo-modal add-tests-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>添加测试</strong>
              <span className="muted">{addable.length} 个项目</span>
            </div>
            <div className="add-tests-body">
              {addable.map((project) => (
                <div className="add-tests-project" key={project.projectId}>
                  <div className="add-tests-project-head">
                    <button
                      className="add-tests-project-toggle"
                      onClick={() =>
                        setExpanded((prev) => ({
                          ...prev,
                          [project.projectId]: !prev[project.projectId],
                        }))
                      }
                    >
                      <span className="project-glyph">◈</span>
                      <strong>{project.name}</strong>
                      <span className="muted">{project.cases.length} 条用例</span>
                    </button>
                    {project.environments && project.environments.length > 0 && (
                      <select
                        className="setup-input test-list-env"
                        value={addPins[project.projectId] ?? ""}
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
                  </div>
                  {expanded[project.projectId] && (
                    <div className="add-tests-cases">
                      {project.cases.map((item) => {
                        const key = `${project.projectId}:${item.caseKey}`;
                        return (
                          <label className={`add-tests-case ${item.added ? "added" : ""}`} key={key}>
                            <input
                              type="checkbox"
                              disabled={item.added}
                              checked={item.added || Boolean(selected[key])}
                              onChange={(event) =>
                                setSelected((prev) => ({ ...prev, [key]: event.target.checked }))
                              }
                            />
                            <code>{item.caseKey}</code>
                            <span>{item.title}</span>
                            {item.added && <span className="badge badge-muted">已添加</span>}
                          </label>
                        );
                      })}
                      {!project.cases.length && (
                        <div className="muted add-tests-empty">这个项目还没有用例。</div>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {!addable.length && (
                <div className="empty-panel">还没有可添加的用例，先在项目里应用测试计划。</div>
              )}
            </div>
            <div className="modal-actions add-tests-actions">
              <button className="secondary-button" onClick={() => setAdding(false)}>
                取消
              </button>
              <button
                className="primary-button"
                disabled={busy || selectedCount === 0}
                onClick={() => void addSelected()}
              >
                添加 {selectedCount} 个用例
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
