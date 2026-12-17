import { useCallback, useEffect, useState } from "react";
import { Check, FileText, Plus, Trash2 } from "lucide-react";
import {
  PROJECT_CONTEXT_CATEGORIES,
  PROJECT_CONTEXT_CATEGORY_HINTS,
  PROJECT_CONTEXT_CATEGORY_LABELS,
  type ProjectContextCategory,
  type ProjectContextEntry,
} from "@reintest/shared";
import { authFetch } from "../keycloak";
import { MarkdownText } from "./MarkdownText";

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
 * Project memory written by agents (and editable by humans). Left column lists
 * the memory files; right column shows the selected file as Markdown and lets
 * the user create, edit, accept or delete entries.
 */
export function ProjectContextPanel({
  projectId,
  refreshKey = 0,
  onChanged,
  onCountChange,
}: {
  projectId?: string;
  refreshKey?: number;
  onChanged?: () => void;
  onCountChange?: (count: number) => void;
}) {
  const [entries, setEntries] = useState<ProjectContextEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!projectId) return;
    const response = await authFetch(`/api/v1/projects/${projectId}/context`);
    if (!response.ok) return;
    const body = (await response.json()) as { entries: ProjectContextEntry[] };
    const next = body.entries ?? [];
    setEntries(next);
    onCountChange?.(next.length);
    setSelectedId((current) => {
      if (current && next.some((entry) => entry.id === current)) return current;
      return (
        next.find((entry) => entry.status === "active")?.id ??
        next[0]?.id ??
        null
      );
    });
  }, [projectId, onCountChange]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // Agents write project context through tools without emitting UI events; poll
  // while visible and react to focus/visibility so the panel stays fresh.
  useEffect(() => {
    if (!projectId) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 5000);
    const onEvent = () => void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("reintest:project-updated", onEvent);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("reintest:project-updated", onEvent);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [projectId, load]);

  const selected =
    entries.find((entry) => entry.id === selectedId) ?? null;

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
      const saved = (await response.json()) as ProjectContextEntry;
      setDraft(null);
      if (saved.id) setSelectedId(saved.id);
      await load();
      onChanged?.();
    } finally {
      setSaving(false);
    }
  };

  const remove = async (entry: ProjectContextEntry) => {
    if (!projectId) return;
    if (!window.confirm(`确定删除「${entry.title}」吗？`)) return;
    await authFetch(`/api/v1/projects/${projectId}/context/${entry.id}`, {
      method: "DELETE",
    });
    await load();
    onChanged?.();
  };

  const accept = async (entry: ProjectContextEntry) => {
    if (!projectId) return;
    await authFetch(
      `/api/v1/projects/${projectId}/context/${entry.id}/accept`,
      { method: "POST" },
    );
    await load();
    onChanged?.();
  };

  if (!projectId) {
    return <div className="explore-empty">先选择一个项目。</div>;
  }

  const activeId = draft?.id ?? (draft ? null : selectedId);

  return (
    <div className="project-memory">
      <aside className="project-memory-sidebar">
        <div className="project-memory-sidebar-head">
          <div className="project-memory-count">
            <strong>项目记忆</strong>
            <span className="muted small">{entries.length} 个文件</span>
          </div>
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setError(null);
              setDraft({ ...EMPTY_DRAFT });
            }}
          >
            <Plus size={13} /> 新建
          </button>
        </div>
        <div className="project-memory-file-list">
          {entries.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`project-memory-file ${
                activeId === entry.id ? "active" : ""
              }`}
              onClick={() => {
                setDraft(null);
                setError(null);
                setSelectedId(entry.id);
              }}
            >
              <FileText size={14} />
              <span className="project-memory-file-text">
                <strong>{entry.title}</strong>
                <span>
                  {PROJECT_CONTEXT_CATEGORY_LABELS[entry.category]}
                  {entry.status === "proposed" ? " · 待确认" : ""}
                </span>
              </span>
            </button>
          ))}
          {!entries.length && (
            <div className="project-memory-empty">
              Agent 在探索中写入，或点击“新建”手动添加。
            </div>
          )}
        </div>
      </aside>

      <section
        className={`project-memory-detail ${draft ? "editing" : ""}`}
      >
        {draft ? (
          <div className="project-memory-editor">
            <div className="project-memory-detail-head">
              <strong>{draft.id ? "编辑记忆" : "新建记忆"}</strong>
              <span className="muted small">Markdown</span>
            </div>
            <div className="project-memory-editor-meta">
              <label className="settings-field project-memory-category-field">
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
                <span className="muted small project-memory-hint">
                  {PROJECT_CONTEXT_CATEGORY_HINTS[draft.category]}
                </span>
              </label>
              <label className="settings-field">
                <span>标题</span>
                <input
                  className="setup-input"
                  value={draft.title}
                  maxLength={120}
                  placeholder="例如：登录入口与测试账号用途"
                  onChange={(event) =>
                    setDraft({ ...draft, title: event.target.value })
                  }
                />
              </label>
            </div>
            <label className="settings-field project-memory-content-field">
              <span className="project-memory-content-label">
                <span>内容（Markdown）</span>
                <span className="muted small">{draft.content.length}/8000</span>
              </span>
              <textarea
                className="setup-input project-memory-textarea"
                value={draft.content}
                maxLength={8000}
                placeholder="记录已验证的路由、账号、业务规则、测试数据或已知问题，支持 Markdown 格式。"
                onChange={(event) =>
                  setDraft({ ...draft, content: event.target.value })
                }
              />
            </label>
            {error && <p className="settings-error">{error}</p>}
            <div className="project-context-actions project-memory-editor-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setDraft(null);
                  setError(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        ) : selected ? (
          <div className="project-memory-viewer">
            <div className="project-memory-detail-head">
              <div className="project-memory-title">
                <span className="badge badge-outline">
                  {PROJECT_CONTEXT_CATEGORY_LABELS[selected.category]}
                </span>
                <strong>{selected.title}</strong>
                {selected.status === "proposed" && (
                  <span className="badge badge-warn">待确认</span>
                )}
                <span className="muted small">
                  {selected.source === "user"
                    ? "手动"
                    : selected.agentKey ?? "Agent"}{" "}
                  · v{selected.version}
                </span>
              </div>
              <div className="project-context-actions">
                {selected.status === "proposed" && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => void accept(selected)}
                  >
                    <Check size={13} /> 接受
                  </button>
                )}
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setError(null);
                    setDraft({
                      id: selected.id,
                      category: selected.category,
                      title: selected.title,
                      content: selected.content,
                      status: "active",
                    });
                  }}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className="text-button danger-text"
                  onClick={() => void remove(selected)}
                >
                  <Trash2 size={13} /> 删除
                </button>
              </div>
            </div>
            {error && <p className="settings-error">{error}</p>}
            <div className="project-memory-content">
              <MarkdownText text={selected.content} />
            </div>
          </div>
        ) : (
          <div className="project-memory-empty-detail">
            <strong>还没有项目记忆</strong>
            <p className="muted">
              主 Agent 和 Discovery 会写入已验证的事实；Healer
              的修复经验以提案形式出现，确认后才会进入记忆。不要存放密码或密钥。
            </p>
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
        )}
      </section>
    </div>
  );
}
