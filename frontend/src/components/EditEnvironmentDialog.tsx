import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { roleDisplayName } from "@reintest/shared";
import { authFetch } from "../keycloak";
import { ConfirmDialog } from "./ConfirmDialog";

export interface EnvironmentRoleRecord {
  name: string;
  description?: string;
  hasAccount?: boolean;
  passwordLast4?: string | null;
}

export interface EnvironmentRecord {
  id: string;
  name: string;
  baseUrl: string;
  variables?: Record<string, unknown>;
  authType?: string;
  hasAccount?: boolean;
  passwordLast4?: string | null;
  roles?: Array<EnvironmentRoleRecord | string>;
}

interface VariableRow {
  key: string;
  value: string;
}

interface RoleRow {
  name: string;
  description: string;
  hasAccount: boolean;
  passwordLast4: string | null;
}

interface RoleAccountForm {
  username: string;
  password: string;
  last4: string | null;
  hasAccount: boolean;
  loading: boolean;
  saving: boolean;
  removing: boolean;
  error: string | null;
}

/** Normalize the roles array returned by the environments API. */
export function getEnvironmentRoles(
  record: { roles?: unknown } | null | undefined,
): EnvironmentRoleRecord[] {
  const raw = record?.roles;
  if (!Array.isArray(raw)) return [];
  const rows: EnvironmentRoleRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string") {
      const name = item.trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      rows.push({ name, hasAccount: false, passwordLast4: null });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name ?? obj.role ?? "").trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const description =
      typeof obj.description === "string" && obj.description.trim()
        ? obj.description.trim()
        : undefined;
    rows.push({
      name,
      ...(description ? { description } : {}),
      hasAccount: obj.hasAccount === true,
      passwordLast4: typeof obj.passwordLast4 === "string" ? obj.passwordLast4 : null,
    });
  }
  return rows;
}

function initialRoleRows(environment: EnvironmentRecord | null): RoleRow[] {
  const explicit = getEnvironmentRoles(environment);
  if (explicit.length) {
    return explicit.map((role) => ({
      name: role.name,
      description: role.description ?? "",
      hasAccount: Boolean(role.hasAccount),
      passwordLast4: role.passwordLast4 ?? null,
    }));
  }
  return [
    {
      name: "default",
      description: "",
      hasAccount: Boolean(environment?.hasAccount),
      passwordLast4: environment?.passwordLast4 ?? null,
    },
  ];
}

function emptyAccountForm(loading = false): RoleAccountForm {
  return {
    username: "",
    password: "",
    last4: null,
    hasAccount: false,
    loading,
    saving: false,
    removing: false,
    error: null,
  };
}

export function EditEnvironmentDialog({
  projectId,
  environment,
  onClose,
  onSaved,
  onDeleted,
}: {
  projectId: string;
  environment: EnvironmentRecord | null;
  onClose: () => void;
  onSaved: (environment: EnvironmentRecord) => void;
  onDeleted: (environmentId: string) => void;
}) {
  const [name, setName] = useState(environment?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(environment?.baseUrl ?? "");
  const [roles, setRoles] = useState<RoleRow[]>(() => initialRoleRows(environment));
  const [newRoleName, setNewRoleName] = useState("");
  const [roleError, setRoleError] = useState<string | null>(null);
  const [roleAccounts, setRoleAccounts] = useState<Record<string, RoleAccountForm>>({});
  const [variables, setVariables] = useState<VariableRow[]>(() =>
    Object.entries(environment?.variables ?? {}).map(([key, value]) => ({
      key,
      value:
        typeof value === "string"
          ? value
          : typeof value === "number" || typeof value === "boolean"
            ? String(value)
            : JSON.stringify(value),
    })),
  );
  const [persistedRoleNames] = useState<string[]>(() => {
    const explicit = getEnvironmentRoles(environment).map((role) => role.name);
    return explicit.length ? explicit : ["default"];
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const loadedRolesRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    loadedRolesRef.current = new Set();
  }, [environment?.id]);

  const roleNamesKey = roles.map((role) => role.name).join("\u0001");

  useEffect(() => {
    if (!environment?.id) return;
    const names = roles.map((role) => role.name).filter(Boolean);
    const missing = names.filter((roleName) => !loadedRolesRef.current.has(roleName));
    if (!missing.length) return;
    for (const roleName of missing) loadedRolesRef.current.add(roleName);
    setRoleAccounts((previous) => {
      const next = { ...previous };
      for (const roleName of missing) {
        if (!next[roleName]) next[roleName] = emptyAccountForm(true);
      }
      return next;
    });
    void Promise.all(
      missing.map(async (roleName) => {
        const response = await authFetch(
          `/api/v1/projects/${projectId}/environments/${environment.id}/account?role=${encodeURIComponent(roleName)}`,
        );
        if (!response.ok) return [roleName, null] as const;
        const body = (await response.json()) as {
          username?: string | null;
          last4?: string | null;
        };
        return [roleName, body] as const;
      }),
    ).then((entries) => {
      if (!mountedRef.current) return;
      setRoleAccounts((previous) => {
        const next = { ...previous };
        for (const [roleName, body] of entries) {
          const existing = next[roleName] ?? emptyAccountForm(false);
          next[roleName] = {
            ...existing,
            username: body?.username ?? existing.username,
            last4: body?.last4 ?? existing.last4,
            hasAccount: Boolean(body?.username) || existing.hasAccount,
            loading: false,
          };
        }
        return next;
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, environment?.id, roleNamesKey]);

  const accountForm = (roleName: string): RoleAccountForm =>
    roleAccounts[roleName] ?? emptyAccountForm(false);

  const updateAccount = (roleName: string, patch: Partial<RoleAccountForm>) => {
    setRoleAccounts((previous) => ({
      ...previous,
      [roleName]: { ...(previous[roleName] ?? emptyAccountForm(false)), ...patch },
    }));
  };

  const updateRoleMeta = (roleName: string, patch: Partial<RoleRow>) => {
    setRoles((previous) =>
      previous.map((role) => (role.name === roleName ? { ...role, ...patch } : role)),
    );
  };

  const addRole = () => {
    const trimmed = newRoleName.trim();
    if (!trimmed) return;
    if (roles.some((role) => role.name.toLowerCase() === trimmed.toLowerCase())) {
      setRoleError(`角色「${trimmed}」已存在`);
      return;
    }
    setRoles((previous) => [
      ...previous,
      { name: trimmed, description: "", hasAccount: false, passwordLast4: null },
    ]);
    setNewRoleName("");
    setRoleError(null);
  };

  const removeRole = (roleName: string) => {
    setRoles((previous) =>
      previous.length > 1 ? previous.filter((role) => role.name !== roleName) : previous,
    );
    setRoleError(null);
  };

  const setVariable = (index: number, patch: Partial<VariableRow>) => {
    setVariables((previous) =>
      previous.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    );
  };

  const saveRoleAccount = async (roleName: string) => {
    if (!environment?.id) return;
    const form = accountForm(roleName);
    if (form.saving || form.removing) return;
    if (!form.username.trim() || !form.password) {
      updateAccount(roleName, { error: "请填写用户名和密码" });
      return;
    }
    updateAccount(roleName, { saving: true, error: null });
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/environments/${environment.id}/account`,
        {
          method: "PUT",
          body: JSON.stringify({
            role: roleName,
            username: form.username.trim(),
            password: form.password,
          }),
        },
      );
      if (!response.ok) {
        updateAccount(roleName, {
          saving: false,
          error: `保存失败（${response.status}）`,
        });
        return;
      }
      const body = (await response.json().catch(() => ({}))) as {
        last4?: string | null;
      };
      const last4 = body.last4 ?? form.password.slice(-4);
      updateAccount(roleName, {
        saving: false,
        password: "",
        username: form.username.trim(),
        last4,
        hasAccount: true,
        error: null,
      });
      updateRoleMeta(roleName, { hasAccount: true, passwordLast4: last4 });
    } finally {
      setRoleAccounts((previous) => ({
        ...previous,
        [roleName]: {
          ...(previous[roleName] ?? emptyAccountForm(false)),
          saving: false,
        },
      }));
    }
  };

  const removeRoleAccount = async (roleName: string) => {
    if (!environment?.id) return;
    const form = accountForm(roleName);
    if (form.removing || form.saving) return;
    updateAccount(roleName, { removing: true, error: null });
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/environments/${environment.id}/account?role=${encodeURIComponent(roleName)}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        updateAccount(roleName, {
          removing: false,
          error: `移除失败（${response.status}）`,
        });
        return;
      }
      updateAccount(roleName, {
        removing: false,
        username: "",
        password: "",
        last4: null,
        hasAccount: false,
        error: null,
      });
      updateRoleMeta(roleName, { hasAccount: false, passwordLast4: null });
    } finally {
      setRoleAccounts((previous) => ({
        ...previous,
        [roleName]: {
          ...(previous[roleName] ?? emptyAccountForm(false)),
          removing: false,
        },
      }));
    }
  };

  const save = async () => {
    if (!name.trim() || busy) return;
    const cleanedRoles = roles
      .map((role) => ({
        name: role.name.trim(),
        ...(role.description.trim() ? { description: role.description.trim() } : {}),
      }))
      .filter((role) => role.name);
    if (!cleanedRoles.length) {
      setError("至少需要一个角色");
      return;
    }
    const seen = new Set<string>();
    for (const role of cleanedRoles) {
      const key = role.name.toLowerCase();
      if (seen.has(key)) {
        setError(`角色「${role.name}」重复`);
        return;
      }
      seen.add(key);
    }
    const pendingAccounts: Array<{ role: string; username: string; password: string }> = [];
    for (const role of cleanedRoles) {
      const form = accountForm(role.name);
      const username = form.username.trim();
      if (form.password && !username) {
        setError(`角色「${roleDisplayName(role.name)}」填写密码时需同时填写用户名`);
        return;
      }
      if (!environment && username && !form.password) {
        setError(`角色「${roleDisplayName(role.name)}」填写用户名时需同时填写密码`);
        return;
      }
      if (username && form.password) {
        pendingAccounts.push({ role: role.name, username, password: form.password });
      }
    }
    setBusy(true);
    setError(null);
    try {
      const variableObject: Record<string, unknown> = {};
      for (const row of variables) {
        if (!row.key.trim()) continue;
        const raw = row.value;
        try {
          variableObject[row.key.trim()] = JSON.parse(raw);
        } catch {
          variableObject[row.key.trim()] = raw;
        }
      }
      const payload = {
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        variables: variableObject,
        roles: cleanedRoles,
      };
      const response = environment
        ? await authFetch(
            `/api/v1/projects/${projectId}/environments/${environment.id}`,
            { method: "PATCH", body: JSON.stringify(payload) },
          )
        : await authFetch(`/api/v1/projects/${projectId}/environments`, {
            method: "POST",
            body: JSON.stringify(payload),
          });
      if (!response.ok) {
        setError(`保存环境失败（${response.status}）`);
        return;
      }
      const saved = (await response.json()) as EnvironmentRecord;
      const mergedRoles: EnvironmentRoleRecord[] = cleanedRoles.map((role) => {
        const local = roles.find((row) => row.name === role.name);
        return {
          ...role,
          hasAccount: Boolean(local?.hasAccount),
          passwordLast4: local?.passwordLast4 ?? null,
        };
      });

      for (const account of pendingAccounts) {
        const accountResponse = await authFetch(
          `/api/v1/projects/${projectId}/environments/${saved.id}/account`,
          {
            method: "PUT",
            body: JSON.stringify(account),
          },
        );
        if (!accountResponse.ok) {
          setError(
            `环境已保存，但角色「${roleDisplayName(account.role)}」账号保存失败（${accountResponse.status}）`,
          );
          return;
        }
        const last4 = account.password.slice(-4);
        const merged = mergedRoles.find((role) => role.name === account.role);
        if (merged) {
          merged.hasAccount = true;
          merged.passwordLast4 = last4;
        }
        updateRoleMeta(account.role, { hasAccount: true, passwordLast4: last4 });
        updateAccount(account.role, { hasAccount: true, last4, password: "" });
      }
      saved.roles = mergedRoles;
      saved.hasAccount = mergedRoles.some((role) => role.hasAccount);
      saved.passwordLast4 =
        mergedRoles.find((role) => role.hasAccount)?.passwordLast4 ?? null;
      onSaved(saved);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!environment || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/environments/${environment.id}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        setError("删除环境失败");
        return;
      }
      onDeleted(environment.id);
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop" onClick={() => !busy && onClose()}>
        <div
          className="edit-environment-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-environment-title"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="edit-environment-head">
            <strong id="edit-environment-title">
              {environment ? "Edit Environment" : "New Environment"}
            </strong>
            <button
              type="button"
              className="icon-button ghost"
              aria-label="关闭"
              onClick={onClose}
              disabled={busy}
            >
              <X size={15} />
            </button>
          </div>
          <div className="edit-environment-body">
            <label className="edit-environment-field">
              <span>Name</span>
              <input
                className="setup-input"
                value={name}
                placeholder="default"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="edit-environment-field">
              <span>Website URL</span>
              <input
                className="setup-input"
                value={baseUrl}
                placeholder="https://example.com/"
                onChange={(event) => setBaseUrl(event.target.value)}
              />
            </label>

            <div className="edit-environment-divider" />
            <div className="edit-environment-section-head">
              <strong>Roles</strong>
              <span className="muted">{roles.length} 个角色</span>
            </div>
            <p className="edit-environment-hint">
              为同一环境下的不同账号角色命名（例如 admin、member）。用例可按角色使用对应账号运行；不设置角色时使用默认角色。
            </p>
            <div className="edit-environment-role-list">
              {roles.map((role) => (
                <div className="edit-environment-role-row" key={role.name}>
                  <span className="edit-environment-role-name" title={role.name}>
                    {roleDisplayName(role.name)}
                  </span>
                  <input
                    className="setup-input"
                    placeholder="角色说明（可选）"
                    value={role.description}
                    onChange={(event) =>
                      updateRoleMeta(role.name, { description: event.target.value })
                    }
                  />
                  <button
                    type="button"
                    className="icon-button ghost"
                    aria-label={`删除角色 ${role.name}`}
                    disabled={roles.length <= 1}
                    onClick={() => removeRole(role.name)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
            <div className="edit-environment-role-add">
              <input
                className="setup-input"
                placeholder="新角色名称，例如 admin"
                value={newRoleName}
                onChange={(event) => {
                  setNewRoleName(event.target.value);
                  setRoleError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addRole();
                  }
                }}
              />
              <button
                type="button"
                className="secondary-button"
                disabled={!newRoleName.trim()}
                onClick={addRole}
              >
                <Plus size={13} /> 添加角色
              </button>
            </div>
            {roleError && <div className="global-error">{roleError}</div>}

            <div className="edit-environment-divider" />
            <div className="edit-environment-section-head">
              <strong>Test Accounts</strong>
              <span className="muted">按角色分别保存，凭据仅存服务端</span>
            </div>
            <p className="edit-environment-hint">
              Agent 的浏览器和项目的测试运行会按角色用对应账号登录。请使用专门的测试账号。
            </p>
            {roles.map((role) => {
              const form = accountForm(role.name);
              const stored = form.hasAccount || role.hasAccount;
              const last4 = form.last4 ?? role.passwordLast4;
              const rolePersisted =
                Boolean(environment) && persistedRoleNames.includes(role.name);
              return (
                <div className="edit-environment-account-card" key={role.name}>
                  <div className="edit-environment-account-head">
                    <strong>{roleDisplayName(role.name)}</strong>
                    <span className="muted">
                      {form.loading
                        ? "读取中…"
                        : stored
                          ? `已保存账号${form.username ? ` · ${form.username}` : ""}${
                              last4 ? ` · 末四位 ${last4}` : ""
                            }`
                          : "未配置"}
                    </span>
                  </div>
                  <label className="edit-environment-field">
                    <span>Username</span>
                    <input
                      className="setup-input"
                      value={form.username}
                      placeholder="e.g. test@example.com"
                      autoComplete="off"
                      disabled={form.loading}
                      onChange={(event) =>
                        updateAccount(role.name, {
                          username: event.target.value,
                          error: null,
                        })
                      }
                    />
                  </label>
                  <label className="edit-environment-field">
                    <span>Password</span>
                    <input
                      className="setup-input"
                      type="password"
                      value={form.password}
                      placeholder={
                        stored && last4
                          ? `已设置（末四位 ${last4}），输入新密码以更新`
                          : "Not set"
                      }
                      autoComplete="new-password"
                      onChange={(event) =>
                        updateAccount(role.name, {
                          password: event.target.value,
                          error: null,
                        })
                      }
                    />
                  </label>
                  {form.error && <div className="global-error">{form.error}</div>}
                  {environment ? (
                    <div className="edit-environment-account-actions">
                      {stored && (
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={form.removing || form.saving || !rolePersisted}
                          onClick={() => void removeRoleAccount(role.name)}
                        >
                          {form.removing ? "移除中…" : "移除账号"}
                        </button>
                      )}
                      <span className="muted edit-environment-account-note">
                        {!rolePersisted
                          ? "先保存环境以应用新增角色，再配置账号"
                          : ""}
                      </span>
                      <button
                        type="button"
                        className="primary-button"
                        disabled={
                          form.saving ||
                          form.loading ||
                          !rolePersisted ||
                          !form.username.trim() ||
                          !form.password
                        }
                        onClick={() => void saveRoleAccount(role.name)}
                      >
                        {form.saving ? "保存中…" : "保存账号"}
                      </button>
                    </div>
                  ) : (
                    <p className="edit-environment-hint">
                      保存环境时会一并保存已填写的角色账号。
                    </p>
                  )}
                </div>
              );
            })}

            <div className="edit-environment-divider" />
            <div className="edit-environment-section-head">
              <strong>Custom Variables</strong>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setVariables((prev) => [...prev, { key: "", value: "" }])}
              >
                <Plus size={13} /> Add Variable
              </button>
            </div>
            {!variables.length && (
              <p className="edit-environment-hint">No custom variables yet.</p>
            )}
            {variables.map((row, index) => (
              <div className="edit-environment-variable" key={index}>
                <input
                  className="setup-input"
                  placeholder="KEY"
                  value={row.key}
                  onChange={(event) => setVariable(index, { key: event.target.value })}
                />
                <input
                  className="setup-input"
                  placeholder="value"
                  value={row.value}
                  onChange={(event) => setVariable(index, { value: event.target.value })}
                />
                <button
                  type="button"
                  className="icon-button ghost"
                  aria-label="删除变量"
                  onClick={() =>
                    setVariables((prev) => prev.filter((_, rowIndex) => rowIndex !== index))
                  }
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            {error && <div className="global-error">{error}</div>}
          </div>
          <div className="edit-environment-actions">
            {environment ? (
              <button
                type="button"
                className="danger-button edit-environment-delete"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={13} /> Delete
              </button>
            ) : (
              <span />
            )}
            <div className="edit-environment-actions-right">
              <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={busy || !name.trim()}
                onClick={() => void save()}
              >
                {busy ? "保存中…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      </div>
      {confirmDelete && environment && (
        <ConfirmDialog
          title="删除环境"
          message={`确定删除「${environment.name}」吗？该环境的测试账号和变量会一并删除。`}
          confirmLabel="删除"
          danger
          busy={busy}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void remove()}
        />
      )}
    </>
  );
}
