import { useEffect, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { authFetch } from "../keycloak";
import { ConfirmDialog } from "./ConfirmDialog";

export interface EnvironmentRecord {
  id: string;
  name: string;
  baseUrl: string;
  variables?: Record<string, unknown>;
  hasAccount?: boolean;
  passwordLast4?: string | null;
}

interface VariableRow {
  key: string;
  value: string;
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
  const [username, setUsername] = useState("");
  const [initialUsername, setInitialUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordLast4, setPasswordLast4] = useState(
    environment?.passwordLast4 ?? null,
  );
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
  const [loading, setLoading] = useState(Boolean(environment?.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!environment?.id) return;
    let cancelled = false;
    void (async () => {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/environments/${environment.id}/account`,
      );
      if (cancelled) return;
      if (response.ok) {
        const body = (await response.json()) as {
          username?: string | null;
          last4?: string | null;
        };
        setUsername(body.username ?? "");
        setInitialUsername(body.username ?? "");
        setPasswordLast4(body.last4 ?? null);
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [environment?.id, projectId]);

  const setVariable = (index: number, patch: Partial<VariableRow>) => {
    setVariables((previous) =>
      previous.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    );
  };

  const save = async () => {
    if (!name.trim() || busy) return;
    if (!environment && username.trim() && !password) {
      setError("新建环境时填写用户名需要同时填写密码");
      return;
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

      if (username.trim() && password) {
        const account = await authFetch(
          `/api/v1/projects/${projectId}/environments/${saved.id}/account`,
          {
            method: "PUT",
            body: JSON.stringify({ username: username.trim(), password }),
          },
        );
        if (!account.ok) {
          setError("环境已保存，但测试账号保存失败");
          return;
        }
        saved.hasAccount = true;
        saved.passwordLast4 = password.slice(-4);
      } else if (username.trim() && !environment?.hasAccount) {
        setError("请填写测试账号密码，或清空用户名");
        return;
      } else if (
        username.trim() &&
        environment?.hasAccount &&
        username.trim() !== initialUsername &&
        !password
      ) {
        setError("修改用户名需要同时填写密码");
        return;
      } else if (!username.trim() && environment?.hasAccount) {
        await authFetch(
          `/api/v1/projects/${projectId}/environments/${saved.id}/account`,
          { method: "DELETE" },
        );
        saved.hasAccount = false;
        saved.passwordLast4 = null;
      }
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
            <strong>Test Account</strong>
            <span className="muted">
              {loading
                ? "读取中…"
                : username
                  ? passwordLast4
                    ? `已设置 · 末四位 ${passwordLast4}`
                    : "已设置"
                  : "Not set"}
            </span>
          </div>
          <p className="edit-environment-hint">
            Agent 的浏览器和项目的测试运行会用它登录。请使用专门的测试账号。
          </p>
          <label className="edit-environment-field">
            <span>Username</span>
            <input
              className="setup-input"
              value={username}
              placeholder="e.g. test@example.com"
              autoComplete="off"
              onChange={(event) => setUsername(event.target.value)}
            />
          </label>
          <label className="edit-environment-field">
            <span>Password</span>
            <input
              className="setup-input"
              type="password"
              value={password}
              placeholder={
                passwordLast4 ? `已设置（末四位 ${passwordLast4}），留空不修改` : "Not set"
              }
              autoComplete="new-password"
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>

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
