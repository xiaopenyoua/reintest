import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";
import { useNavigate } from "react-router-dom";

interface ScheduleRow {
  id: string;
  name: string;
  targetType: "list" | "project";
  targetId: string;
  targetName: string | null;
  caseCount: number;
  cadence: "hourly" | "daily" | "weekly";
  hour: number;
  minute: number;
  weekday: number;
  timezone: string;
  autoPauseAfter: number;
  consecutiveZeroPass: number;
  recipients: string[];
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

interface TestListRow {
  id: string;
  name: string;
  itemCount: number;
}

const CADENCE_LABEL: Record<string, string> = {
  hourly: "每小时",
  daily: "每天",
  weekly: "每周",
};

const WEEKDAY_LABEL = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function timeText(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function cadenceText(row: ScheduleRow): string {
  const time = `${String(row.hour).padStart(2, "0")}:${String(row.minute).padStart(2, "0")}`;
  if (row.cadence === "hourly") return `每小时 · 第 ${row.minute} 分`;
  if (row.cadence === "weekly") return `每周 ${WEEKDAY_LABEL[row.weekday]} ${time}`;
  return `每天 ${time}`;
}

export function TestSchedulesPage() {
  const data = useAppData();
  const navigate = useNavigate();
  const [rows, setRows] = useState<ScheduleRow[]>([]);
  const [lists, setLists] = useState<TestListRow[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [members, setMembers] = useState<
    Array<{ userId: string; name: string | null; email: string | null; role: string }>
  >([]);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    targetType: "list" as "list" | "project",
    targetId: "",
    cadence: "daily" as "hourly" | "daily" | "weekly",
    hour: 9,
    minute: 0,
    weekday: 1,
    timezone: "Asia/Shanghai",
    autoPauseAfter: 0,
    recipients: [] as string[],
  });
  const [historyFor, setHistoryFor] = useState<ScheduleRow | null>(null);
  const [history, setHistory] = useState<
    Array<{
      id: string;
      projectId: string;
      projectName: string;
      status: string;
      passed: number;
      failed: number;
      total: number;
      createdAt: string;
    }>
  >([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const workspaceId = data.activeWorkspaceId;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    const [scheduleResponse, listResponse, memberResponse] = await Promise.all([
      authFetch(`/api/v1/schedules?workspaceId=${encodeURIComponent(workspaceId)}`),
      authFetch(`/api/v1/test-lists?workspaceId=${encodeURIComponent(workspaceId)}`),
      authFetch(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`),
    ]);
    if (scheduleResponse.ok) setRows((await scheduleResponse.json()) as ScheduleRow[]);
    if (listResponse.ok) setLists((await listResponse.json()) as TestListRow[]);
    if (memberResponse.ok) {
      setMembers(
        (await memberResponse.json()) as Array<{
          userId: string;
          name: string | null;
          email: string | null;
          role: string;
        }>,
      );
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditingId(null);
    const firstList = lists[0]?.id;
    const firstProject = data.projectRows[0]?.id;
    setForm({
      name: "",
      targetType: firstList ? "list" : "project",
      targetId: firstList ?? firstProject ?? "",
      cadence: "daily",
      hour: 9,
      minute: 0,
      weekday: 1,
      timezone: "Asia/Shanghai",
      autoPauseAfter: 0,
      recipients: [],
    });
    setCreating(true);
  };

  const openEdit = (row: ScheduleRow) => {
    setEditingId(row.id);
    setForm({
      name: row.name,
      targetType: row.targetType,
      targetId: row.targetId,
      cadence: row.cadence,
      hour: row.hour,
      minute: row.minute,
      weekday: row.weekday,
      timezone: row.timezone,
      autoPauseAfter: row.autoPauseAfter,
      recipients: row.recipients ?? [],
    });
    setCreating(true);
  };

  const create = async () => {
    if (!workspaceId || !form.targetId || !form.name.trim() || busy) return;
    setBusy(true);
    try {
      const response = editingId
        ? await authFetch(`/api/v1/schedules/${editingId}`, {
            method: "PATCH",
            body: JSON.stringify({
              name: form.name.trim(),
              cadence: form.cadence,
              hour: form.hour,
              minute: form.minute,
              weekday: form.weekday,
              timezone: form.timezone,
              autoPauseAfter: form.autoPauseAfter,
              recipients: form.recipients,
            }),
          })
        : await authFetch("/api/v1/schedules", {
            method: "POST",
            body: JSON.stringify({
              workspaceId,
              name: form.name.trim(),
              targetType: form.targetType,
              targetId: form.targetId,
              cadence: form.cadence,
              hour: form.hour,
              minute: form.minute,
              weekday: form.weekday,
              timezone: form.timezone,
              autoPauseAfter: form.autoPauseAfter,
              recipients: form.recipients,
            }),
          });
      if (!response.ok) {
        setError(`${editingId ? "保存" : "创建"}排期失败：${response.status}`);
        return;
      }
      setCreating(false);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (row: ScheduleRow) => {
    await authFetch(`/api/v1/schedules/${row.id}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled: !row.enabled }),
    });
    await load();
  };

  const runNow = async (row: ScheduleRow) => {
    const response = await authFetch(`/api/v1/schedules/${row.id}/run`, { method: "POST" });
    if (!response.ok) {
      setError(`运行失败：${response.status}`);
      return;
    }
    const body = (await response.json()) as {
      executions: Array<{ projectId: string; executionId: string }>;
    };
    const first = body.executions[0];
    if (first) navigate(`/projects/${first.projectId}/runs/${first.executionId}`);
  };

  const remove = async (row: ScheduleRow) => {
    if (!window.confirm(`确定删除排期「${row.name}」吗？`)) return;
    await authFetch(`/api/v1/schedules/${row.id}`, { method: "DELETE" });
    await load();
  };

  const openHistory = async (row: ScheduleRow) => {
    setHistoryFor(row);
    setHistoryLoading(true);
    const response = await authFetch(`/api/v1/schedules/${row.id}/history`);
    if (response.ok) setHistory((await response.json()) as typeof history);
    else setHistory([]);
    setHistoryLoading(false);
  };

  const targets =
    form.targetType === "list"
      ? lists.map((list) => ({ id: list.id, label: `${list.name}（${list.itemCount} 条用例）` }))
      : data.projectRows.map((project) => ({ id: project.id, label: project.name }));

  return (
    <div className="projects-main">
      <div className="breadcrumb">测试排期</div>
      <div className="page-heading">
        <div>
          <h1>测试排期</h1>
          <p>按小时、每天或每周自动运行测试列表或整个项目。</p>
        </div>
        <button className="primary-button" onClick={openCreate}>
          <Plus size={16} /> 新建排期
        </button>
      </div>
      {error && <div className="global-error">{error}</div>}

      {rows.length ? (
        <div className="projects-table-wrap">
          <table className="projects-table">
            <thead>
              <tr>
                <th>排期</th>
                <th>目标</th>
                <th>频率</th>
                <th>下次运行</th>
                <th>最近运行</th>
                <th>状态</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td><strong>{row.name}</strong></td>
                  <td>
                    {row.targetName ?? "—"}
                    <span className="muted"> · {row.caseCount} 条用例</span>
                  </td>
                  <td>
                    {cadenceText(row)}
                    <span className="muted"> · {row.timezone}</span>
                  </td>
                  <td>{timeText(row.nextRunAt)}</td>
                  <td>{timeText(row.lastRunAt)}</td>
                  <td>
                    <button
                      className={`badge ${row.enabled ? "badge-pass" : "badge-muted"}`}
                      onClick={() => void toggle(row)}
                      title={
                        row.autoPauseAfter
                          ? `连续零通过 ${row.consecutiveZeroPass}/${row.autoPauseAfter} 次${
                              row.enabled ? "，点击暂停" : "，已自动暂停"
                            }`
                          : row.enabled
                            ? "点击暂停"
                            : "点击启用"
                      }
                    >
                      {row.enabled ? "已启用" : "已暂停"}
                    </button>
                  </td>
                  <td className="run-row-actions">
                    <button className="text-button" onClick={() => openEdit(row)}>
                      <Pencil size={13} /> 编辑
                    </button>
                    <button className="text-button" onClick={() => void openHistory(row)}>
                      <CalendarClock size={13} /> 历史
                    </button>
                    <button className="text-button" onClick={() => void runNow(row)}>
                      <Play size={13} /> 立即运行
                    </button>
                    <button
                      className="icon-button ghost"
                      title="删除排期"
                      onClick={() => void remove(row)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="schedules-empty">
          <CalendarClock size={40} className="schedules-art" />
          <h2>让测试自动按排期运行</h2>
          <p>测试自己跑起来，回归在没人盯着的时候也会被发现。可以针对一个测试列表，也可以针对整个项目。</p>
          <button className="primary-button" onClick={openCreate}>
            新建排期
          </button>
          <div className="schedules-features">
            <div>
              <strong>无需手动触发</strong>
              <span>按小时、每天或每周自动运行。</span>
            </div>
            <div>
              <strong>质量随时间变化</strong>
              <span>通过率会逐次对比，缓慢下滑能在发版前被发现。</span>
            </div>
            <div>
              <strong>过夜发现回归</strong>
              <span>昨天通过、今天失败的用例，早上就在等你了。</span>
            </div>
          </div>
        </div>
      )}

      {creating && (
        <div className="modal-backdrop" onClick={() => setCreating(false)}>
          <div className="repo-modal workspace-modal schedule-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>{editingId ? "编辑排期" : "新建排期"}</strong>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>名称</span>
                <input
                  className="setup-input"
                  placeholder="例如：每日回归"
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </label>
              <label className="settings-field">
                <span>目标</span>
                <div className="schedule-target">
                  <select
                    className="setup-input"
                    disabled={Boolean(editingId)}
                    value={form.targetType}
                    onChange={(event) => {
                      const targetType = event.target.value as "list" | "project";
                      const nextTarget =
                        targetType === "list"
                          ? lists[0]?.id ?? ""
                          : data.projectRows[0]?.id ?? "";
                      setForm({ ...form, targetType, targetId: nextTarget });
                    }}
                  >
                    <option value="list">测试列表</option>
                    <option value="project">整个项目</option>
                  </select>
                  <select
                    className="setup-input"
                    disabled={Boolean(editingId)}
                    value={form.targetId}
                    onChange={(event) => setForm({ ...form, targetId: event.target.value })}
                  >
                    {targets.map((target) => (
                      <option key={target.id} value={target.id}>
                        {target.label}
                      </option>
                    ))}
                    {!targets.length && <option value="">暂无可选目标</option>}
                  </select>
                </div>
              </label>
              <label className="settings-field">
                <span>频率</span>
                <select
                  className="setup-input"
                  value={form.cadence}
                  onChange={(event) =>
                    setForm({ ...form, cadence: event.target.value as typeof form.cadence })
                  }
                >
                  <option value="hourly">每小时</option>
                  <option value="daily">每天</option>
                  <option value="weekly">每周</option>
                </select>
              </label>
              <label className="settings-field">
                <span>连续零通过自动暂停</span>
                <select
                  className="setup-input"
                  value={form.autoPauseAfter}
                  onChange={(event) =>
                    setForm({ ...form, autoPauseAfter: Number(event.target.value) })
                  }
                >
                  <option value={0}>不自动暂停</option>
                  <option value={2}>连续 2 次后暂停</option>
                  <option value={3}>连续 3 次后暂停</option>
                  <option value={5}>连续 5 次后暂停</option>
                </select>
              </label>
              <label className="settings-field">
                <span>通知收件人（站内）</span>
                <div className="schedule-recipients">
                  {members.map((member) => (
                    <label className="schedule-recipient-option" key={member.userId}>
                      <input
                        type="checkbox"
                        checked={form.recipients.includes(member.userId)}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            recipients: event.target.checked
                              ? [...current.recipients, member.userId]
                              : current.recipients.filter((id) => id !== member.userId),
                          }))
                        }
                      />
                      <span>{member.name ?? member.email ?? member.userId}</span>
                      <span className="muted">{member.role}</span>
                    </label>
                  ))}
                  {!members.length && <span className="muted">还没有工作区成员。</span>}
                </div>
                <span className="muted" style={{ fontSize: 11 }}>
                  只影响站内通知；不选表示工作区所有成员可见，不会发送邮件。
                </span>
              </label>
              <label className="settings-field">
                <span>时区</span>
                <select
                  className="setup-input"
                  value={form.timezone}
                  onChange={(event) => setForm({ ...form, timezone: event.target.value })}
                >
                  <option value="Asia/Shanghai">Asia/Shanghai（UTC+8）</option>
                  <option value="Asia/Hong_Kong">Asia/Hong_Kong（UTC+8）</option>
                  <option value="Asia/Tokyo">Asia/Tokyo（UTC+9）</option>
                  <option value="UTC">UTC</option>
                  <option value="Europe/London">Europe/London</option>
                  <option value="America/Los_Angeles">America/Los_Angeles</option>
                  <option value="America/New_York">America/New_York</option>
                </select>
              </label>
              {form.cadence !== "hourly" && (
                <label className="settings-field">
                  <span>时间</span>
                  <div className="schedule-target">
                    {form.cadence === "weekly" && (
                      <select
                        className="setup-input"
                        value={form.weekday}
                        onChange={(event) =>
                          setForm({ ...form, weekday: Number(event.target.value) })
                        }
                      >
                        {WEEKDAY_LABEL.map((label, index) => (
                          <option key={label} value={index}>
                            {label}
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      className="setup-input"
                      type="time"
                      value={`${String(form.hour).padStart(2, "0")}:${String(form.minute).padStart(2, "0")}`}
                      onChange={(event) => {
                        const [hour, minute] = event.target.value.split(":").map(Number);
                        setForm({ ...form, hour: hour ?? 9, minute: minute ?? 0 });
                      }}
                    />
                  </div>
                </label>
              )}
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setCreating(false)}>
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={busy || !form.name.trim() || !form.targetId}
                  onClick={() => void create()}
                >
                  {busy ? "保存中…" : editingId ? "保存" : "创建"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {historyFor && (
        <div className="modal-backdrop" onClick={() => setHistoryFor(null)}>
          <div className="repo-modal workspace-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>{historyFor.name} 的运行历史</strong>
              <span className="muted">最近 20 次</span>
            </div>
            <div className="workspace-modal-body">
              {historyLoading ? (
                <div className="empty-panel">正在加载…</div>
              ) : history.length ? (
                <table className="projects-table history-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>项目</th>
                      <th>结果</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((item) => (
                      <tr key={item.id}>
                        <td>{timeText(item.createdAt)}</td>
                        <td>{item.projectName}</td>
                        <td>
                          <button
                            className="text-button"
                            onClick={() => {
                              setHistoryFor(null);
                              navigate(`/projects/${item.projectId}/runs/${item.id}`);
                            }}
                          >
                            {item.failed
                              ? `${item.passed} 通过 · ${item.failed} 失败`
                              : item.total
                                ? `${item.passed} 通过`
                                : item.status}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="empty-panel">这个排期还没有运行记录。</div>
              )}
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setHistoryFor(null)}>
                  关闭
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
