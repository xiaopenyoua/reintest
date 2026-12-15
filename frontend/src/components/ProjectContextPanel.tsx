import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Check, X } from "lucide-react";
import {
  PROJECT_CONTEXT_CATEGORIES,
  PROJECT_CONTEXT_CATEGORY_HINTS,
  PROJECT_CONTEXT_CATEGORY_LABELS,
  type ProjectContextCategory,
  type ProjectContextEntry,
} from "@reintest/shared";
import { authFetch } from "../keycloak";

interface Draft {
  id?: string;
  category: ProjectContextCategory;
  title: string;
  content: string;
  status: "active" | "proposed";
}

const EMPTY_DRAFT: Draft = {
  category: "app_structure",
  title: "",
  content: "",
  status: "active",
};

/**
 * Project settings → 上下文. Humans read and edit the same memory the agents
 * use; healer proposals stay in a separate section until accepted.
 */
export function ProjectContextPanel({ projectId }: { projectId?: string }) {
  const [entries, setEntries] = useState<ProjectContextEntry[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!projectId) return;
    const response = await authFetch(`/api/v1/projects/${projectId}/context`);
    if (!response.ok) return;
    const body = (await response.json()) as { entries: ProjectContextEntry[] };
    setEntries(body.entries ?? []);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const grouped = useMemo(() => {
    const active = new Map<ProjectContextCategory, ProjectContextEntry[]>();
    const proposed: ProjectContextEntry[] = [];
    const rejected: ProjectContextEntry[] = [];
    for (const entry of entries) {
      if (entry.status === "proposed") {
        proposed.push(entry);
        continue;
      }
      if (entry.status === "rejected") {
        rejected.push(entry);
        continue;
      }
      const list = active.get(entry.category) ?? [];
      list.push(entry);
      active.set(entry.category, list);
    }
    return { active, proposed, rejected };
  }, [entries]);

  const save = async () => {
    if (!projectId || !draft || saving) return;
    const title = draft.title.trim();
    const content = draft.content.trim();
    if (!title || !content) {
      setError("标题和内容都不能为空");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = draft.id
        ? await authFetch(`/api/v1/projects/${projectId}/context/${draft.id}`, {
            method: "PATCH",
            body: JSON.stringify({
              category: draft.category,
              title,
              content,
            }),
          })
        : await authFetch(`/api/v1/projects/${projectId}/context`, {
            method: "POST",
            body: JSON.stringify({
              category: draft.category,
              title,
              content,
              status: draft.status,
            }),
          });
      if (!response.ok) {
        setError(
          response.status === 409
            ? "这条记忆已被其他修改更新，请刷新后再试。"
            : "保存失败，请稍后重试。",
        );
        return;
      }
      setDraft(null);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const act = async (entry: ProjectContextEntry, action: "accept" | "drop") => {
    if (!projectId) return;
    if (action === "accept") {
      await authFetch(
        `/api/v1/projects/${projectId}/context/${entry.id}/accept`,
        { method: "POST" },
      );
    } else {
      await authFetch(`/api/v1/projects/${projectId}/context/${entry.id}`, {
        method: "DELETE",
      });
    }
    await load();
  };

  if (!projectId) {
    return <div className="explore-empty">先选择一个项目。</div>;
  }

  return (
    <div className="project-context">
      <section className="settings-card">
        <div className="settings-card-head">
          <strong>项目上下文（Agent 记忆）</strong>
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setError(null);
              setDraft({ ...EMPTY_DRAFT });
            }}
          >
            <Plus size={13} /> 新增记忆
          </button>
        </div>
        <p className="muted">
          主 Agent 和 Discovery 会写入已验证的事实；Generator/Healer 只读，Healer
          的修复经验以提案形式出现在下方，确认后才会进入记忆。不要存放密码或密钥。
        </p>
        {draft && (
          <div className="project-context-editor">
            <label className="settings-field">
              <span>分类</span>
              <select
                className="setup-input"
                value={draft.category}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    category: event.target.value as ProjectContextCategory,
                  })
                }
              >
                {PROJECT_CONTEXT_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {PROJECT_CONTEXT_CATEGORY_LABELS[category]}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted">{PROJECT_CONTEXT_CATEGORY_HINTS[draft.category]}</p>
            <label className="settings-field">
              <span>标题</span>
              <input
                className="setup-input"
                value={draft.title}
                maxLength={120}
                placeholder="例如：登录入口与测试账号用途"
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
            </label>
            <label className="settings-field">
              <span>内容</span>
              <textarea
                className="setup-input project-context-textarea"
                value={draft.content}
                maxLength={8000}
                placeholder="记录已验证的路由、账号、业务规则、测试数据或已知问题。"
                onChange={(event) =>
                  setDraft({ ...draft, content: event.target.value })
                }
              />
            </label>
            {error && <p className="settings-error">{error}</p>}
            <div className="project-context-actions">
              <button
                type="button"
                className="primary-button"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? "保存中…" : "保存"}
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setDraft(null)}
              >
                取消
              </button>
            </div>
          </div>
        )}
      </section>

      {grouped.proposed.length > 0 && (
        <section className="settings-card">
          <div className="settings-card-head">
            <strong>待确认的修复提案（{grouped.proposed.length}）</strong>
            <span className="muted small">来自 Healer；确认后成为项目记忆。</span>
          </div>
          {grouped.proposed.map((entry) => (
            <div className="project-context-entry proposed" key={entry.id}>
              <div className="project-context-entry-head">
                <span className="badge badge-outline">
                  {PROJECT_CONTEXT_CATEGORY_LABELS[entry.category]}
                </span>
                <strong>{entry.title}</strong>
                <span className="muted small">{entry.agentKey ?? "agent"}</span>
              </div>
              <p className="project-context-content">{entry.content}</p>
              <div className="project-context-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void act(entry, "accept")}
                >
                  <Check size={13} /> 接受
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void act(entry, "drop")}
                >
                  <X size={13} /> 丢弃
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {PROJECT_CONTEXT_CATEGORIES.map((category) => {
        const list = grouped.active.get(category) ?? [];
        if (!list.length) return null;
        return (
          <section className="settings-card" key={category}>
            <div className="settings-card-head">
              <strong>{PROJECT_CONTEXT_CATEGORY_LABELS[category]}</strong>
              <span className="muted small">
                {PROJECT_CONTEXT_CATEGORY_HINTS[category]}
              </span>
            </div>
            {list.map((entry) => (
              <div className="project-context-entry" key={entry.id}>
                <div className="project-context-entry-head">
                  <strong>{entry.title}</strong>
                  <span className="muted small">
                    {entry.source === "user" ? "手动" : entry.agentKey ?? "Agent"} · v
                    {entry.version}
                  </span>
                </div>
                <p className="project-context-content">{entry.content}</p>
                <div className="project-context-actions">
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setError(null);
                      setDraft({
                        id: entry.id,
                        category: entry.category,
                        title: entry.title,
                        content: entry.content,
                        status: "active",
                      });
                    }}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void act(entry, "drop")}
                  >
                    <Trash2 size={13} /> 删除
                  </button>
                </div>
              </div>
            ))}
          </section>
        );
      })}

      {!grouped.active.size && !grouped.proposed.length && !draft && (
        <div className="explore-empty">
          还没有项目记忆。Agent 在探索中会写入，或在这里手动添加。
        </div>
      )}
    </div>
  );
}
