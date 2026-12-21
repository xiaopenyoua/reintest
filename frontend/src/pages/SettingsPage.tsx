import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, GitBranch, KeyRound, Plus, Users } from "lucide-react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";
import { useAppNavigate } from "../useAppNavigate";
import { stripWorkspacePrefix } from "../workspace-url";
import { AgentSettingsPanel } from "../components/AgentSettingsPanel";
import { ConfirmDialog } from "../components/ConfirmDialog";

type SettingsTab =
  | "general"
  | "members"
  | "usage"
  | "integrations"
  | "apiKeys"
  | "agents";

interface MemberRow {
  userId: string;
  name: string | null;
  email: string | null;
  role: string;
}

interface Usage {
  projects: number;
  sessions: number;
  runs: number;
  testCases: number;
  caseResults: number;
}

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  owner: string;
}

const TABS: Array<{ key: SettingsTab; label: string }> = [
  { key: "general", label: "常规" },
  { key: "agents", label: "Agent" },
  { key: "members", label: "成员" },
  { key: "usage", label: "使用量" },
  { key: "integrations", label: "集成" },
  { key: "apiKeys", label: "API 密钥" },
];

function formatTime(value: string | null): string {
  return value ? new Date(value).toLocaleString("zh-CN") : "—";
}

const SETTINGS_TABS: SettingsTab[] = [
  "general",
  "agents",
  "members",
  "usage",
  "integrations",
  "apiKeys",
];

export function SettingsPage() {
  const data = useAppData();
  const navigate = useAppNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const tab = useMemo<SettingsTab>(() => {
    const match = stripWorkspacePrefix(location.pathname).match(
      /^\/settings(?:\/([^/]+))?\/?$/,
    );
    const requested = match?.[1] as SettingsTab | undefined;
    return requested && SETTINGS_TABS.includes(requested) ? requested : "general";
  }, [location.pathname]);

  // 旧链接 /settings?tab=xxx 迁移到 /settings/xxx。
  useEffect(() => {
    const requested = searchParams.get("tab") as SettingsTab | null;
    if (requested && SETTINGS_TABS.includes(requested)) {
      navigate(`/settings/${requested}`, { replace: true });
    }
  }, [searchParams, navigate]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [creatingKey, setCreatingKey] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [keyExpiry, setKeyExpiry] = useState<"never" | "30" | "90" | "365">("never");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [agentDirty, setAgentDirty] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [deleteWorkspaceOpen, setDeleteWorkspaceOpen] = useState(false);
  const [workspaceDeleting, setWorkspaceDeleting] = useState(false);
  const [workspaceDeleteError, setWorkspaceDeleteError] = useState<string | null>(null);
  const workspaceId = data.activeWorkspaceId;
  const workspace = data.workspaces.find((item) => item.workspaceId === workspaceId);

  useEffect(() => {
    setName(workspace?.name ?? "");
  }, [workspace?.name]);

  const changeTab = (next: SettingsTab) => {
    if (next === tab) return;
    if (
      tab === "agents" &&
      agentDirty &&
      !window.confirm("Agent 有未保存的修改，放弃并切换到其他设置？")
    ) {
      return;
    }
    navigate(`/settings/${next}`);
    if (tab === "agents") setAgentDirty(false);
  };

  const loadKeys = useCallback(async () => {
    if (!workspaceId || data.isPreview) return;
    const response = await authFetch(
      `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/api-keys`,
    );
    if (response.ok) setKeys((await response.json()) as ApiKeyRow[]);
  }, [workspaceId, data.isPreview]);

  useEffect(() => {
    if (!workspaceId || data.isPreview) return;
    let cancelled = false;
    void (async () => {
      const [memberResponse, usageResponse] = await Promise.all([
        authFetch(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`),
        authFetch(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/usage`),
      ]);
      if (cancelled) return;
      if (memberResponse.ok) setMembers((await memberResponse.json()) as MemberRow[]);
      if (usageResponse.ok) setUsage((await usageResponse.json()) as Usage);
    })();
    void loadKeys();
    return () => {
      cancelled = true;
    };
  }, [workspaceId, loadKeys]);

  const saveName = async () => {
    if (!workspaceId || !name.trim() || saving) return;
    setSaving(true);
    try {
      const response = await authFetch(`/api/v1/workspaces/${workspaceId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim() }),
      });
      if (response.ok) {
        setSaved(true);
        await data.reloadMe();
        window.setTimeout(() => setSaved(false), 2000);
      }
    } finally {
      setSaving(false);
    }
  };

  const deleteWorkspace = async () => {
    if (!workspaceId || workspaceDeleting) return;
    setWorkspaceDeleting(true);
    setWorkspaceDeleteError(null);
    try {
      const response = await authFetch(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setWorkspaceDeleteError(
          body.error === "forbidden" ? "没有权限删除这个工作区。" : `删除失败：${response.status}`,
        );
        setDeleteWorkspaceOpen(false);
        return;
      }
      setDeleteWorkspaceOpen(false);
      await data.reloadMe();
      navigate("/projects");
    } finally {
      setWorkspaceDeleting(false);
    }
  };

  const createKey = async () => {
    if (!workspaceId || !keyName.trim() || keyBusy) return;
    setKeyBusy(true);
    try {
      const body: Record<string, unknown> = { name: keyName.trim() };
      if (keyExpiry !== "never") body.expiresInDays = Number(keyExpiry);
      const response = await authFetch(
        `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/api-keys`,
        { method: "POST", body: JSON.stringify(body) },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        setKeyError(body.message ?? `创建失败：${response.status}`);
        return;
      }
      const created = (await response.json()) as { key: string };
      setNewKey(created.key);
      setCreatingKey(false);
      setKeyName("");
      setKeyError(null);
      await loadKeys();
    } finally {
      setKeyBusy(false);
    }
  };

  const revokeKey = async (keyId: string) => {
    if (!workspaceId) return;
    if (!window.confirm("确定吊销这个密钥吗？使用它的调用会立即失效。")) return;
    await authFetch(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/api-keys/${keyId}`, {
      method: "DELETE",
    });
    await loadKeys();
  };

  return (
    <div className="settings-shell">
      <aside className="settings-nav">
        <button className="text-button settings-back" onClick={() => window.history.back()}>
          ← 返回
        </button>
        <strong className="settings-nav-title">设置</strong>
        {TABS.map((item) => (
          <button
            key={item.key}
            className={`settings-nav-item ${tab === item.key ? "active" : ""}`}
            onClick={() => changeTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </aside>

      <div className="settings-content">
        <h1>{TABS.find((item) => item.key === tab)?.label}</h1>

        {tab === "general" && (
          <>
          <section className="settings-card">
            <label className="settings-field">
              <span>工作区名称</span>
              <div className="settings-inline">
                <input
                  className="setup-input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <button
                  className="primary-button"
                  disabled={saving || !name.trim() || name === workspace?.name}
                  onClick={() => void saveName()}
                >
                  {saving ? "保存中…" : "保存"}
                </button>
              </div>
              {saved && <span className="settings-saved">已保存</span>}
            </label>
            <div className="settings-field">
              <span>工作区 ID</span>
              <code>{workspaceId ?? "—"}</code>
            </div>
            <div className="settings-field">
              <span>你的角色</span>
              <span>{workspace?.role ?? "—"}</span>
            </div>
          </section>
          {!data.isPreview && workspace && (
            <section className="settings-card danger-card">
              <div className="settings-card-head">
                <strong>删除工作区</strong>
                <span className="badge badge-fail">危险操作</span>
              </div>
              <p className="muted">
                删除后，该工作区下的所有项目、会话、测试计划、用例、运行记录、产物和设置都会一并删除，且不可恢复。
              </p>
              {["owner", "admin"].includes(String(workspace.role ?? "")) ? (
                <button
                  className="danger-button"
                  onClick={() => {
                    setWorkspaceDeleteError(null);
                    setDeleteWorkspaceOpen(true);
                  }}
                >
                  删除工作区
                </button>
              ) : (
                <p className="muted">只有所有者或管理员可以删除工作区。</p>
              )}
              {workspaceDeleteError && <div className="global-error">{workspaceDeleteError}</div>}
            </section>
          )}
          </>
        )}

        {tab === "agents" && (
          <section className="settings-card agent-settings-card">
            <div className="settings-card-head">
              <strong>Agent 管理</strong>
              <span className="muted small">
                编辑 Soul、工具与子 Agent 编排；修改在下一次会话运行时生效。
              </span>
            </div>
            {workspaceId ? (
              <AgentSettingsPanel
                workspaceId={workspaceId}
                preview={data.isPreview}
                canEdit={
                  !data.isPreview &&
                  ["owner", "admin"].includes(String(workspace?.role ?? ""))
                }
                onDirtyChange={setAgentDirty}
              />
            ) : (
              <p className="muted">请先选择一个工作区。</p>
            )}
          </section>
        )}

        {tab === "members" && (
          <section className="settings-card">
            <div className="settings-card-head">
              <Users size={15} />
              <strong>{members.length} 位成员</strong>
            </div>
            <table className="projects-table settings-table">
              <thead>
                <tr>
                  <th>成员</th>
                  <th>邮箱</th>
                  <th>角色</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.userId}>
                    <td>
                      <span className="avatar small">
                        {(member.name ?? member.email ?? "U").slice(0, 2).toUpperCase()}
                      </span>{" "}
                      {member.name ?? "未命名"}
                    </td>
                    <td>{member.email ?? "—"}</td>
                    <td>{member.role}</td>
                  </tr>
                ))}
                {!members.length && (
                  <tr>
                    <td colSpan={3} className="muted">还没有成员。</td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        )}

        {tab === "usage" && (
          <section className="settings-card">
            <div className="settings-usage">
              {[
                { label: "项目", value: usage?.projects ?? 0 },
                { label: "会话", value: usage?.sessions ?? 0 },
                { label: "运行", value: usage?.runs ?? 0 },
                { label: "测试用例", value: usage?.testCases ?? 0 },
                { label: "用例结果", value: usage?.caseResults ?? 0 },
              ].map((item) => (
                <div className="settings-usage-tile" key={item.label}>
                  <strong>{item.value}</strong>
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {tab === "integrations" && (
          <section className="settings-card">
            <div className="settings-card-head">
              <GitBranch size={15} />
              <strong>Gitea 代码仓</strong>
              <span className="badge badge-pass">已支持</span>
            </div>
            <p className="muted">
              在项目的「设置 → 代码」里关联 Gitea 仓库，Agent 会读取代码来写更准确的用例。
              关联是逐个项目进行的。
            </p>
          </section>
        )}

        {tab === "apiKeys" && (
          <section className="settings-card">
            <div className="settings-card-head">
              <KeyRound size={15} />
              <strong>API 密钥</strong>
              <div className="toolbar-spacer" />
              <button className="primary-button" onClick={() => { setKeyError(null); setCreatingKey(true); }}>
                <Plus size={14} /> 新建密钥
              </button>
            </div>
            <p className="muted">
              密钥让你以本人的身份调用 API；它创建的内容属于这个工作区。
              不要在浏览器或客户端代码里暴露密钥。
            </p>
            <table className="projects-table settings-table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>所有者</th>
                  <th>密钥</th>
                  <th>最近使用</th>
                  <th>创建时间</th>
                  <th>过期时间</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {keys.map((key) => (
                  <tr key={key.id} className={key.revokedAt ? "muted" : undefined}>
                    <td>{key.name}</td>
                    <td>{key.owner}</td>
                    <td><code>{key.prefix}…</code></td>
                    <td>{formatTime(key.lastUsedAt)}</td>
                    <td>{formatTime(key.createdAt)}</td>
                    <td>{key.expiresAt ? formatTime(key.expiresAt) : "永不过期"}</td>
                    <td>
                      {key.revokedAt ? (
                        <span className="badge badge-muted">已吊销</span>
                      ) : (
                        <button className="text-button" onClick={() => void revokeKey(key.id)}>
                          吊销
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!keys.length && (
                  <tr>
                    <td colSpan={7} className="muted">
                      还没有 API 密钥。为每个使用场景单独创建一个，方便单独吊销。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        )}
      </div>

      {creatingKey && (
        <div className="modal-backdrop" onClick={() => setCreatingKey(false)}>
          <div className="repo-modal workspace-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>创建 API 密钥</strong>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>名称</span>
                <input
                  className="setup-input"
                  placeholder="例如：CI 流水线"
                  value={keyName}
                  onChange={(event) => setKeyName(event.target.value)}
                />
              </label>
              <label className="settings-field">
                <span>有效期</span>
                <select
                  className="setup-input"
                  value={keyExpiry}
                  onChange={(event) => setKeyExpiry(event.target.value as typeof keyExpiry)}
                >
                  <option value="never">永不过期</option>
                  <option value="30">30 天</option>
                  <option value="90">90 天</option>
                  <option value="365">365 天</option>
                </select>
              </label>
              {keyError && <div className="global-error">{keyError}</div>}
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setCreatingKey(false)}>
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={keyBusy || !keyName.trim()}
                  onClick={() => void createKey()}
                >
                  {keyBusy ? "创建中…" : "创建"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteWorkspaceOpen && workspace && (
        <ConfirmDialog
          title="删除工作区"
          message={`确定删除工作区「${workspace.name}」吗？该工作区下的所有项目、会话、测试计划、用例、运行记录、产物和设置都会删除，且不可恢复。`}
          confirmLabel="删除工作区"
          danger
          busy={workspaceDeleting}
          onCancel={() => !workspaceDeleting && setDeleteWorkspaceOpen(false)}
          onConfirm={() => void deleteWorkspace()}
        />
      )}

      {newKey && (
        <div className="modal-backdrop" onClick={() => setNewKey(null)}>
          <div className="repo-modal workspace-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>复制你的 API 密钥</strong>
            </div>
            <div className="workspace-modal-body">
              <p className="muted">这个密钥只会显示一次，请现在复制并妥善保存。</p>
              <div className="api-key-reveal">
                <code>{newKey}</code>
                <button
                  className="secondary-button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(newKey).catch(() => undefined);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "已复制" : "复制"}
                </button>
              </div>
              <div className="modal-actions">
                <button className="primary-button" onClick={() => setNewKey(null)}>
                  完成
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
