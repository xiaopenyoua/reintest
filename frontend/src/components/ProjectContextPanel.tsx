import { useCallback, useEffect, useState } from "react";
import { Archive, Check, FileText, Plus, X } from "lucide-react";
import {
  PROJECT_CONFIDENCE_LABELS,
  PROJECT_CONTEXT_CATEGORIES,
  PROJECT_CONTEXT_CATEGORY_HINTS,
  PROJECT_CONTEXT_CATEGORY_LABELS,
  type ProjectConfidence,
  type ProjectContextCategory,
  type ProjectContextEntry,
  type ProjectContextStatus,
} from "@reintest/shared";
import { authFetch } from "../keycloak";
import { MarkdownText } from "./MarkdownText";

interface Draft {
  id?: string;
  category: ProjectContextCategory;
  title: string;
  content: string;
  summary: string;
  confidence: ProjectConfidence;
  sourceRef: string;
  status: ProjectContextStatus;
}

const EMPTY_DRAFT: Draft = {
  category: "app_structure",
  title: "",
  content: "",
  summary: "",
  confidence: "observed",
  sourceRef: "",
  status: "active",
};

const STATUS_LABELS: Record<ProjectContextStatus, string> = {
  active: "生效中",
  proposed: "待确认",
  rejected: "已拒绝",
  stale: "可能过期",
  archived: "已归档",
};

const DEFAULT_VISIBLE = (entry: ProjectContextEntry) =>
  entry.status !== "archived" && entry.status !== "rejected";

/**
 * Project memory written by agents (and editable by humans). Left column lists
 * the memory files; right column shows the selected file as Markdown and lets
 * the user create, edit, accept, reject or archive entries.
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
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    if (!projectId) return;
    const response = await authFetch(`/api/v1/projects/${projectId}/context`);
    if (!response.ok) return;
    const body = (await response.json()) as { entries: ProjectContextEntry[] };
    const next = body.entries ?? [];
    setEntries(next);
    const visible = next.filter(DEFAULT_VISIBLE);
    onCountChange?.(visible.length);
    setSelectedId((current) => {
      if (current && visible.some((entry) => entry.id === current)) return current;
      return (
        visible.find((entry) => entry.status === "active")?.id ??
        visible.find((entry) => entry.status === "proposed")?.id ??
        visible[0]?.id ??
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

  const visibleEntries = entries.filter(
    (entry) => showAll || DEFAULT_VISIBLE(entry),
  );
  const selected = entries.find((entry) => entry.id === selectedId) ?? null;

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
      const payload = {
        category: draft.category,
        title,
        content,
        summary: draft.summary.trim() || undefined,
        confidence: draft.confidence,
        sourceRef: draft.sourceRef.trim() || undefined,
      };
      const response = draft.id
        ? await authFetch(`/api/v1/projects/${projectId}/context/${draft.id}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await authFetch(`/api/v1/projects/${projectId}/context`, {
            method: "POST",
            body: JSON.stringify({ ...payload, status: draft.status }),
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

  const archive = async (entry: ProjectContextEntry) => {
    if (!projectId) return;
    if (
      !window.confirm(
        `确定归档「${entry.title}」吗？归档后不再注入模型，可在“显示全部状态”中查看。`,
      )
    ) {
      return;
    }
    await authFetch(`/api/v1/projects/${projectId}/context/${entry.id}`, {
      method: "DELETE",
    });
    setSelectedId(null);
    await load();
    onChanged?.();
  };

  const accept = async (entry: ProjectContextEntry) => {
    if (!projectId) return;
    setError(null);
    const response = await authFetch(
      `/api/v1/projects/${projectId}/context/${entry.id}/accept`,
      { method: "POST" },
    );
    if (!response.ok) {
      setError(
        response.status === 409
          ? "这条提案已处理过，请刷新后再试。"
          : "接受失败，请稍后重试。",
      );
      return;
    }
    await load();
    onChanged?.();
  };

  const reject = async (entry: ProjectContextEntry) => {
    if (!projectId) return;
    setError(null);
    const response = await authFetch(
      `/api/v1/projects/${projectId}/context/${entry.id}/reject`,
      { method: "POST" },
    );
    if (!response.ok) {
      setError(
        response.status === 409
          ? "这条提案已处理过，请刷新后再试。"
          : "拒绝失败，请稍后重试。",
      );
      return;
    }
    setSelectedId(null);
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
            <span className="muted small">{visibleEntries.length} 个文件</span>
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
          {visibleEntries.map((entry) => (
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
                  {entry.status !== "active"
                    ? ` · ${STATUS_LABELS[entry.status]}`
                    : ""}
                  {entry.confidence === "hypothesis"
                    ? ` · ${PROJECT_CONFIDENCE_LABELS.hypothesis}`
                    : ""}
                </span>
                {entry.summary && (
                  <span className="muted small project-memory-file-summary">
                    {entry.summary}
                  </span>
                )}
              </span>
            </button>
          ))}
          {!visibleEntries.length && (
            <div className="project-memory-empty">
              Agent 在探索中写入，或点击“新建”手动添加。
            </div>
          )}
        </div>
        <div className="project-memory-sidebar-foot">
          <button
            type="button"
            className="text-button"
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? "隐藏已归档/已拒绝" : "显示全部状态"}
          </button>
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
              <label className="settings-field">
                <span>置信度</span>
                <select
                  className="setup-input"
                  value={draft.confidence}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      confidence: event.target.value as ProjectConfidence,
                    })
                  }
                >
                  <option value="verified">已验证</option>
                  <option value="observed">观察</option>
                  <option value="hypothesis">待验证</option>
                </select>
              </label>
              <label className="settings-field">
                <span>来源引用</span>
                <input
                  className="setup-input"
                  value={draft.sourceRef}
                  maxLength={500}
                  placeholder="URL 或仓库文件路径（可选）"
                  onChange={(event) =>
                    setDraft({ ...draft, sourceRef: event.target.value })
                  }
                />
              </label>
            </div>
            <label className="settings-field">
              <span>
                摘要 <span className="muted small">（目录索引用，留空自动取正文首句）</span>
              </span>
              <input
                className="setup-input"
                value={draft.summary}
                maxLength={200}
                placeholder="一句话摘要，80 字内最佳"
                onChange={(event) =>
                  setDraft({ ...draft, summary: event.target.value })
                }
              />
            </label>
            <label className="settings-field project-memory-content-field">
              <span className="project-memory-content-label">
                <span>内容（Markdown）</span>
                <span className="muted small">{draft.content.length}/4000</span>
              </span>
              <textarea
                className="setup-input project-memory-textarea"
                value={draft.content}
                maxLength={4000}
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
                {selected.status !== "active" && (
                  <span
                    className={`badge ${
                      selected.status === "proposed" ? "badge-warn" : "badge-outline"
                    }`}
                  >
                    {STATUS_LABELS[selected.status]}
                  </span>
                )}
                <span
                  className={`badge ${
                    selected.confidence === "verified"
                      ? "badge-pass"
                      : selected.confidence === "hypothesis"
                        ? "badge-warn"
                        : "badge-outline"
                  }`}
                >
                  {PROJECT_CONFIDENCE_LABELS[selected.confidence]}
                </span>
                <span className="muted small">
                  {selected.source === "user"
                    ? "手动"
                    : selected.source === "system"
                      ? "系统"
                      : selected.agentKey ?? "Agent"}{" "}
                  · v{selected.version}
                  {selected.lastVerifiedAt
                    ? ` · 验证于 ${new Date(selected.lastVerifiedAt).toLocaleDateString(
                        "zh-CN",
                      )}`
                    : ""}
                </span>
              </div>
              <div className="project-context-actions">
                {selected.status === "proposed" && (
                  <>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void accept(selected)}
                    >
                      <Check size={13} /> 接受
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void reject(selected)}
                    >
                      <X size={13} /> 拒绝
                    </button>
                  </>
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
                      summary: selected.summary,
                      confidence: selected.confidence,
                      sourceRef: selected.sourceRef ?? "",
                      status: selected.status,
                    });
                  }}
                >
                  编辑
                </button>
                {selected.status !== "archived" && (
                  <button
                    type="button"
                    className="text-button danger-text project-memory-archive"
                    onClick={() => void archive(selected)}
                  >
                    <Archive size={13} /> 归档
                  </button>
                )}
              </div>
            </div>
            {error && <p className="settings-error">{error}</p>}
            <div className="project-memory-meta-row muted small">
              {selected.summary && <span>摘要：{selected.summary}</span>}
              {selected.sourceRef && <span>来源：{selected.sourceRef}</span>}
            </div>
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
