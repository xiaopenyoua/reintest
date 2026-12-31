import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  BookOpen,
  Bot,
  Check,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type {
  AgentCatalogResponse,
  AgentSubagentRef,
  AgentSummary,
  AgentToolInfo,
} from "@reintest/shared";
import { AGENT_SKILL_CATALOG, AGENT_TOOL_CATALOG, DEFAULT_AGENTS, skillsForAgentKey } from "@reintest/shared";
import { authFetch } from "../keycloak";
import "./agent-settings.css";

const CATEGORY_LABELS: Record<AgentToolInfo["category"], string> = {
  platform: "平台",
  web: "网页",
  code: "代码",
  system: "系统",
};

const ERROR_LABELS: Record<string, string> = {
  forbidden: "只有工作区 owner / admin 可以修改 Agent。",
  not_found: "Agent 不存在或已被删除。",
  agent_key_exists: "这个 Key 已被使用。",
  reserved_key: "orchestrator 是保留 Key。",
  invalid_key: "Key 格式无效，请使用小写字母、数字和连字符。",
  invalid_soul: "Soul（系统提示词）不能为空。",
  subagent_cycle: "子 Agent 关系形成了循环。",
  version_conflict: "这个 Agent 已被其他人修改，请重新加载后再保存。",
  builtin_agent: "内置 Agent 不能删除。",
  not_builtin: "只有内置 Agent 可以恢复默认。",
};

function errorMessage(
  body: { message?: string; error?: string },
  fallback: string,
): string {
  if (body.error && ERROR_LABELS[body.error]) return ERROR_LABELS[body.error]!;
  return body.message ?? body.error ?? fallback;
}

interface AgentNodeData extends Record<string, unknown> {
  label: string;
  role: string;
  active: boolean;
  builtin: boolean;
}

function AgentGraphNode({ data }: NodeProps<Node<AgentNodeData>>) {
  return (
    <div className={`agent-graph-node ${data.active ? "active" : ""}`}>
      <Handle type="target" position={Position.Top} className="agent-handle" />
      <span className="agent-graph-icon">
        <Bot size={13} />
      </span>
      <span className="agent-graph-body">
        <strong>{data.label}</strong>
        <span>{data.role}</span>
      </span>
      {data.builtin && <span className="agent-graph-badge">内置</span>}
      <Handle type="source" position={Position.Bottom} className="agent-handle" />
    </div>
  );
}

const nodeTypes = { agent: AgentGraphNode };

function orchestrationGraph(
  agents: AgentSummary[],
  selectedKey: string,
): { nodes: Node<AgentNodeData>[]; edges: Edge[] } {
  const selectedAgent = agents.find((agent) => agent.key === selectedKey);
  const system = selectedAgent?.system ?? "generation";
  const systemAgents = agents.filter((agent) => agent.system === system);
  const orchestrator =
    systemAgents.find((agent) => agent.isOrchestrator) ??
    systemAgents.find(
      (agent) =>
        agent.key === (system === "execution" ? "executor" : "orchestrator"),
    );
  const children = systemAgents.filter((agent) => agent.id !== orchestrator?.id);
  const nodes: Node<AgentNodeData>[] = [];
  if (orchestrator) {
    nodes.push({
      id: orchestrator.id,
      type: "agent",
      position: { x: 240, y: 0 },
      data: {
        label: orchestrator.name,
        role: orchestrator.key,
        active: orchestrator.key === selectedKey,
        builtin: orchestrator.isBuiltin,
      },
    });
  }
  const columns = Math.max(1, children.length);
  const width = 190;
  const totalWidth = columns * width;
  children.forEach((agent, index) => {
    nodes.push({
      id: agent.id,
      type: "agent",
      position: {
        x: 240 + totalWidth / 2 - width / 2 - index * width,
        y: 150,
      },
      data: {
        label: agent.name,
        role: agent.key,
        active: agent.key === selectedKey,
        builtin: agent.isBuiltin,
      },
    });
  });

  const edges: Edge[] = [];
  for (const agent of agents) {
    for (const ref of agent.subagents) {
      const target = agents.find((item) => item.key === ref.key);
      if (!target) continue;
      edges.push({
        id: `${agent.id}->${target.id}`,
        source: agent.id,
        target: target.id,
        animated: false,
        style: {
          stroke:
            ref.key === selectedKey || agent.key === selectedKey
              ? "var(--blue)"
              : "var(--border-strong)",
          strokeWidth: 1.4,
        },
      });
    }
  }
  return { nodes, edges };
}

function toDraft(agent: AgentSummary): AgentSummary {
  return {
    ...agent,
    tools: [...agent.tools],
    subagents: agent.subagents.map((ref) => ({ ...ref })),
  };
}

function normalize(agent: AgentSummary): string {
  return JSON.stringify({
    name: agent.name.trim(),
    description: agent.description.trim(),
    runtime: agent.runtime,
    model: agent.model?.trim() || null,
    soul: agent.soul,
    tools: [...agent.tools].sort(),
    subagents: agent.subagents
      .map((ref) => ({ key: ref.key, description: ref.description.trim() }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    enabled: agent.enabled,
  });
}

function previewCatalog(workspaceId: string): AgentCatalogResponse {
  const now = new Date().toISOString();
  return {
    agents: DEFAULT_AGENTS.map((agent) => ({
      id: `preview:${agent.key}`,
      workspaceId,
      key: agent.key,
      system: agent.system,
      name: agent.name,
      description: agent.description,
      runtime: agent.runtime,
      model: null,
      soul: agent.soul,
      tools: [...agent.tools],
      skills: skillsForAgentKey(agent.key),
      subagents: agent.subagents.map((ref) => ({ ...ref })),
      isOrchestrator: agent.isOrchestrator,
      isBuiltin: true,
      enabled: true,
      version: 1,
      createdAt: now,
      updatedAt: now,
    })),
    tools: AGENT_TOOL_CATALOG,
    skills: AGENT_SKILL_CATALOG,
    models: {
      defaultModel: "DeepSeek-V4.1-Flash-1017",
      discovery: "ok",
      discoveryDetail: "已从配置的地址获取 1 个模型",
      models: [
        { value: "", label: "默认模型（DeepSeek-V4.1-Flash-1017）" },
        { value: "DeepSeek-V4.1-Flash-1017", label: "DeepSeek-V4.1-Flash-1017" },
      ],
    },
  };
}

export function AgentSettingsPanel({
  workspaceId,
  canEdit,
  preview = false,
  onDirtyChange,
}: {
  workspaceId: string;
  canEdit: boolean;
  preview?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [catalog, setCatalog] = useState<AgentCatalogResponse | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("agent");
  const setSelectedId = useCallback((agentId: string | null) => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (agentId) next.set("agent", agentId);
        else next.delete("agent");
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);
  const selectedIdRef = useRef<string | null>(selectedId);
  const dirtyRef = useRef(false);
  const busyRef = useRef(false);
  const loadingRef = useRef(false);
  const [draft, setDraft] = useState<AgentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [customModel, setCustomModel] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [lastSyncedAt, setLastSyncedAt] = useState<string>("");

  useEffect(() => {
    if (!createOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCreateOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [createOpen]);

  const load = useCallback(async (refreshModels = false, silent = false) => {
    if (!workspaceId || loadingRef.current) return;
    if (preview) {
      const body = previewCatalog(workspaceId);
      setCatalog(body);
      const current =
        body.agents.find((agent) => agent.isOrchestrator) ?? body.agents[0];
      if (current) {
        setSelectedId(current.id);
        setDraft(toDraft(current));
      }
      setLoading(false);
      return;
    }
    loadingRef.current = true;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const response = await authFetch(
        `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/agents${
          refreshModels ? "?refreshModels=1" : ""
        }`,
      );
      if (!response.ok) throw new Error(`加载 Agent 失败：${response.status}`);
      const body = (await response.json()) as AgentCatalogResponse;
      setCatalog(body);
      setLastSyncedAt(
        new Date().toLocaleTimeString("zh-CN", { hour12: false }),
      );
      const currentId = selectedIdRef.current;
      const current =
        body.agents.find((agent) => agent.id === currentId) ??
        body.agents.find((agent) => agent.isOrchestrator) ??
        body.agents[0];
      if (current) {
        if (current.id !== currentId) {
          setSelectedId(current.id);
          if (!silent || !dirtyRef.current) {
            setDraft(toDraft(current));
          }
        } else if (!silent || (!dirtyRef.current && !busyRef.current)) {
          setDraft((previous) =>
            previous && normalize(previous) === normalize(current)
              ? previous
              : toDraft(current),
          );
        }
      } else {
        setSelectedId(null);
        setDraft(null);
      }
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : String(err));
    } finally {
      loadingRef.current = false;
      if (!silent) setLoading(false);
    }
  }, [workspaceId, preview, setSelectedId]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  // Keep workspace Settings → Agent in sync with backend registry roll-forward
  // and edits made by other admins. Never clobber an active edit or request.
  useEffect(() => {
    if (!workspaceId || preview) return;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      if (dirtyRef.current || busyRef.current || loadingRef.current || createOpen) return;
      void load(false, true);
    };
    const timer = window.setInterval(tick, 15_000);
    const onFocus = () => {
      if (document.visibilityState === "visible") tick();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [workspaceId, preview, createOpen, load]);

  const updateCatalogAgent = (next: AgentSummary) => {
    setCatalog((previous) =>
      previous
        ? {
            ...previous,
            agents: previous.agents.map((agent) =>
              agent.id === next.id ? next : agent,
            ),
          }
        : previous,
    );
  };

  const original = catalog?.agents.find((agent) => agent.id === selectedId);
  const dirty = Boolean(
    draft && original && normalize(draft) !== normalize(original),
  );

  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  const confirmDiscard = () =>
    !dirty || window.confirm("有未保存的修改，放弃并继续？");

  const select = (agent: AgentSummary) => {
    if (agent.id === selectedId) return;
    if (!confirmDiscard()) return;
    setSelectedId(agent.id);
    setDraft(toDraft(agent));
    setCustomModel(false);
    setError(null);
    setNotice(null);
  };

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const modelOptions = catalog?.models.models ?? [];
  const modelIsKnown =
    !draft?.model || modelOptions.some((model) => model.value === draft.model);
  const showCustomModel = customModel || (!modelIsKnown && Boolean(draft?.model));

  const save = async () => {
    if (!draft || busy) return;
    if (!draft.name.trim()) {
      setError("名称不能为空");
      return;
    }
    if (!draft.soul.trim()) {
      setError("Soul（系统提示词）不能为空");
      return;
    }
    setBusy(true);
    setError(null);
    const sent = normalize(draft);
    try {
      const response = await authFetch(
        `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(draft.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: draft.name.trim(),
            description: draft.description.trim(),
            model: draft.model?.trim() || null,
            soul: draft.soul,
            tools: draft.tools,
            subagents: draft.subagents,
            enabled: draft.enabled,
            ...(original ? { expectedVersion: original.version } : {}),
          }),
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          message?: string;
          error?: string;
        };
        throw new Error(errorMessage(body, `保存失败：${response.status}`));
      }
      const updated = (await response.json()) as AgentSummary;
      updateCatalogAgent(updated);
      setDraft((previous) =>
        previous && normalize(previous) === sent ? toDraft(updated) : previous,
      );
      setNotice("已保存");
      window.setTimeout(() => setNotice(null), 1800);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!draft || busy || !draft.isBuiltin) return;
    if (!window.confirm(`恢复「${draft.name}」的内置默认配置？`)) return;
    setBusy(true);
    setError(null);
    try {
      const response = await authFetch(
        `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(draft.id)}/reset`,
        { method: "POST" },
      );
      if (!response.ok) throw new Error(`恢复失败：${response.status}`);
      const updated = (await response.json()) as AgentSummary;
      updateCatalogAgent(updated);
      setDraft(toDraft(updated));
      setNotice("已恢复默认");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!draft || busy || draft.isBuiltin) return;
    if (!window.confirm(`删除 Agent「${draft.name}」？引用它的编排会同步移除。`)) return;
    setBusy(true);
    setError(null);
    try {
      const response = await authFetch(
        `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(draft.id)}`,
        { method: "DELETE" },
      );
      if (!response.ok) throw new Error(`删除失败：${response.status}`);
      setSelectedId(null);
      setDraft(null);
      await load();
      setNotice("已删除");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!canEdit || busy || !newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const response = await authFetch(
        `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/agents`,
        {
          method: "POST",
          body: JSON.stringify({
            name: newName.trim(),
            tools: ["get_project_info", "list_project_memory", "read_project_memory"],
          }),
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          message?: string;
          error?: string;
        };
        throw new Error(errorMessage(body, `创建失败：${response.status}`));
      }
      const created = (await response.json()) as AgentSummary;
      setCreateOpen(false);
      setNewName("");
      await load();
      setSelectedId(created.id);
      setDraft(toDraft(created));
      setNotice("已创建");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleTool = (name: string) => {
    if (!draft || !canEdit) return;
    setDraft({
      ...draft,
      tools: draft.tools.includes(name)
        ? draft.tools.filter((tool) => tool !== name)
        : [...draft.tools, name],
    });
  };

  const setSubagent = (index: number, patch: Partial<AgentSubagentRef>) => {
    if (!draft) return;
    const next = draft.subagents.map((ref, i) =>
      i === index ? { ...ref, ...patch } : ref,
    );
    setDraft({ ...draft, subagents: next });
  };

  const addSubagent = () => {
    if (!draft || !catalog) return;
    const used = new Set(draft.subagents.map((ref) => ref.key));
    const candidate = catalog.agents.find(
      (agent) =>
        agent.key !== draft.key &&
        agent.enabled &&
        !agent.isOrchestrator &&
        !used.has(agent.key),
    );
    if (!candidate) return;
    setDraft({
      ...draft,
      subagents: [
        ...draft.subagents,
        { key: candidate.key, description: candidate.description },
      ],
    });
  };

  const removeSubagent = (index: number) => {
    if (!draft) return;
    setDraft({
      ...draft,
      subagents: draft.subagents.filter((_, i) => i !== index),
    });
  };

  const toolsByCategory = useMemo(() => {
    const groups = new Map<AgentToolInfo["category"], AgentToolInfo[]>();
    for (const tool of catalog?.tools ?? []) {
      const list = groups.get(tool.category) ?? [];
      list.push(tool);
      groups.set(tool.category, list);
    }
    return groups;
  }, [catalog?.tools]);

  const draftSkills = useMemo(() => {
    const wanted = new Set(draft?.skills ?? []);
    return (catalog?.skills ?? AGENT_SKILL_CATALOG).filter((skill) =>
      wanted.has(skill.key),
    );
  }, [catalog?.skills, draft?.skills]);

  const liveAgents = useMemo(
    () =>
      (catalog?.agents ?? []).map((agent) =>
        agent.id === draft?.id && draft ? draft : agent,
      ),
    [catalog?.agents, draft],
  );
  const graph = useMemo(
    () => orchestrationGraph(liveAgents, draft?.key ?? ""),
    [liveAgents, draft?.key],
  );

  if (loading && !catalog) {
    return (
      <section className="settings-card">
        <div className="agent-loading">
          <Loader2 size={15} className="spin" /> 正在加载 Agent……
        </div>
      </section>
    );
  }

  return (
    <div className="agent-settings">
      <aside className="agent-list">
        <div className="agent-list-head">
          <div>
            <strong>当前工作区 Agent</strong>
            <span>{catalog?.agents.length ?? 0} 个定义</span>
          </div>
          {canEdit && (
            <button
              className="icon-button bordered"
              title="新建 Agent"
              onClick={() => {
                setCreateOpen(true);
                setError(null);
              }}
            >
              <Plus size={14} />
            </button>
          )}
        </div>
        <div className="agent-list-items">
          {catalog?.agents.map((agent) => (
            <button
              key={agent.id}
              className={`agent-list-item ${agent.id === selectedId ? "active" : ""}`}
              onClick={() => select(agent)}
            >
              <span className="agent-list-icon">
                <Bot size={14} />
              </span>
              <span className="agent-list-body">
                <span className="agent-list-name">{agent.name}</span>
                <span className="agent-list-meta">{agent.key}</span>
              </span>
              <span className="agent-list-badges">
                <span className="badge badge-muted">
                  {agent.system === "execution" ? "执行" : "编排"}
                </span>
                {agent.isOrchestrator && <span className="badge badge-outline">主</span>}
                {agent.skills.length > 0 && (
                  <span className="badge badge-outline">Skill</span>
                )}
                {!agent.enabled && <span className="badge badge-muted">停用</span>}
              </span>
            </button>
          ))}
        </div>
        <p className="agent-list-hint">
          这些定义属于当前工作区，工作区内所有项目的会话共用。修改只影响下一次运行。
          {!preview && (
            <span className="agent-sync-hint">
              每 15 秒自动同步{lastSyncedAt ? ` · 上次 ${lastSyncedAt}` : ""}
            </span>
          )}
        </p>
      </aside>

      <section className="agent-editor">
        {!draft ? (
          <div className="agent-empty">
            {error ? (
              <>
                <div className="global-error">{error}</div>
                <button className="secondary-button" onClick={() => void load()}>
                  重新加载
                </button>
              </>
            ) : (
              "选择左侧的 Agent 查看和编辑。"
            )}
          </div>
        ) : (
          <>
            <div className="agent-editor-head">
              <div className="agent-title-row">
                <input
                  className="agent-name-input"
                  aria-label="Agent 名称"
                  value={draft.name}
                  disabled={!canEdit}
                  onChange={(event) =>
                    setDraft({ ...draft, name: event.target.value })
                  }
                />
                <code className="agent-key">{draft.key}</code>
                <span className="badge badge-muted">
                  {draft.system === "execution" ? "执行平面" : "编排平面"}
                </span>
                {draft.isBuiltin && <span className="badge badge-outline">内置</span>}
                {draft.version > 0 && (
                  <span className="badge badge-muted" title="内置 Agent 定义版本">
                    v{draft.version}
                  </span>
                )}
              </div>
              <div className="agent-head-actions">
                <label className="agent-switch agent-head-switch" title="启用或停用该 Agent">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    disabled={!canEdit || draft.isOrchestrator}
                    onChange={(event) =>
                      setDraft({ ...draft, enabled: event.target.checked })
                    }
                  />
                  <span>{draft.enabled ? "已启用" : "已停用"}</span>
                </label>
                {draft.isBuiltin && canEdit && (
                  <button
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => void reset()}
                  >
                    <RotateCcw size={13} /> 恢复默认
                  </button>
                )}
                {!draft.isBuiltin && canEdit && (
                  <button
                    className="secondary-button danger"
                    disabled={busy}
                    onClick={() => void remove()}
                  >
                    <Trash2 size={13} /> 删除
                  </button>
                )}
                <button
                  className="primary-button"
                  disabled={!canEdit || busy || !dirty}
                  onClick={() => void save()}
                >
                  {busy ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
                  {busy ? "保存中…" : "保存"}
                </button>
              </div>
            </div>

            {!canEdit && (
              <div className="agent-inline-note">
                {preview
                  ? "预览模式：只读展示内置 Agent 配置。"
                  : "只有工作区 owner / admin 可以修改 Agent 配置。"}
              </div>
            )}
            {error && <div className="global-error">{error}</div>}
            {notice && (
              <div className="agent-inline-note ok" role="status" aria-live="polite">
                <Check size={13} /> {notice}
              </div>
            )}

            <div className="agent-meta-grid">
              <label className="settings-field agent-description-field">
                <span>用途描述（用于编排时告诉主 Agent 何时调用）</span>
                <input
                  className="setup-input"
                  aria-label="用途描述"
                  value={draft.description}
                  disabled={!canEdit}
                  onChange={(event) =>
                    setDraft({ ...draft, description: event.target.value })
                  }
                />
              </label>
              <label className="settings-field agent-model-field">
                <span>模型</span>
                <div className="agent-model-row">
                  <select
                    className="setup-input"
                    aria-label="模型"
                    value={showCustomModel ? "__custom__" : (draft.model ?? "")}
                    disabled={!canEdit}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === "__custom__") {
                        setCustomModel(true);
                        setDraft({ ...draft, model: "" });
                      } else {
                        setCustomModel(false);
                        setDraft({ ...draft, model: value || null });
                      }
                    }}
                  >
                    {modelOptions.map((model) => (
                      <option key={model.value || "default"} value={model.value}>
                        {model.label}
                      </option>
                    ))}
                    <option value="__custom__">自定义模型 ID…</option>
                  </select>
                  <button
                    className="secondary-button"
                    onClick={() => {
                      if (confirmDiscard()) void load(true);
                    }}
                    disabled={busy}
                  >
                    刷新
                  </button>
                </div>
                {showCustomModel && (
                  <input
                    className="setup-input agent-custom-model"
                    aria-label="自定义模型 ID"
                    placeholder="输入模型 ID"
                    value={draft.model ?? ""}
                    disabled={!canEdit}
                    onChange={(event) =>
                      setDraft({ ...draft, model: event.target.value || null })
                    }
                  />
                )}
                {catalog?.models.discoveryDetail && (
                  <span
                    className={`agent-model-status ${
                      catalog.models.discovery === "ok" ? "" : "warn"
                    }`}
                  >
                    {catalog.models.discoveryDetail}
                  </span>
                )}
              </label>
            </div>

            <div className="agent-section">
              <div className="agent-section-head">
                <div>
                  <strong>Soul · Agent 定义</strong>
                  <span>这是该 Agent 的系统提示词，决定它的角色、边界与工作方式。</span>
                </div>
                <span className="agent-char-count">{draft.soul.length} 字符</span>
              </div>
              <textarea
                className="agent-soul"
                aria-label="Soul 系统提示词"
                value={draft.soul}
                disabled={!canEdit}
                spellCheck={false}
                onChange={(event) =>
                  setDraft({ ...draft, soul: event.target.value })
                }
              />
            </div>

            <div className="agent-section">
              <div className="agent-section-head">
                <div>
                  <strong>
                    <Wrench size={13} /> 工具
                  </strong>
                  <span>
                    选中的平台工具会注入该 Agent 的运行时。子 Agent 派生不占用这份白名单：
                    生成主 Agent 通过 Codex 原生 multi_agent 按需派生只读子 Agent。
                  </span>
                </div>
                <span className="agent-char-count">{draft.tools.length} 个工具</span>
              </div>
              <div className="agent-tools">
                {[...toolsByCategory.entries()].map(([category, tools]) => (
                  <div className="agent-tool-group" key={category}>
                    <span className="agent-tool-group-label">
                      {CATEGORY_LABELS[category]}
                    </span>
                    <div className="agent-tool-items">
                      {tools.map((tool) => (
                        <label
                          className={`agent-tool-item ${draft.tools.includes(tool.name) ? "checked" : ""}`}
                          key={tool.name}
                        >
                          <input
                            type="checkbox"
                            checked={draft.tools.includes(tool.name)}
                            disabled={!canEdit}
                            onChange={() => toggleTool(tool.name)}
                          />
                          <span>
                            <strong>{tool.label}</strong>
                            <em>{tool.name}</em>
                            <small>{tool.description}</small>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="agent-section">
              <div className="agent-section-head">
                <div>
                  <strong>
                    <BookOpen size={13} /> Skill
                  </strong>
                  <span>
                    Skill 是独立于 Agent 的任务规范，按需加载：系统提示词只列出名称、描述与路径，Agent 需要时用 read 读取 SKILL.md。
                  </span>
                </div>
                <span className="agent-char-count">{draftSkills.length} 个 Skill</span>
              </div>
              {draftSkills.length ? (
                <div className="agent-skills">
                  {draftSkills.map((skill) => (
                    <div className="agent-skill-card" key={skill.key}>
                      <div className="agent-skill-head">
                        <strong>{skill.name}</strong>
                        <code>{skill.key}</code>
                      </div>
                      <p>{skill.description}</p>
                      <small>{skill.location}</small>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="agent-inline-note">
                  该 Agent 没有绑定 Skill；只有工具会注入运行时。
                </div>
              )}
            </div>

            <div className="agent-section">
              <div className="agent-section-head">
                <div>
                  <strong>子 Agent · 编排</strong>
                  <span>
                    这里的条目把同一系统内已启用的非主 Agent 列为子 Agent 引用，
                    用于补充调用说明（何时调用）与展示顺序；平台已不提供自动委派工具，
                    生成主 Agent 通过 Codex 原生 multi_agent 按需派生只读子 Agent，子 Agent 不再继续委派。
                    内置构成：生成主 Agent 不预设子 Agent，执行主 Agent 预设 page-scout 与 code-exporter。
                  </span>
                </div>
                {canEdit && draft.isOrchestrator && (
                  <button
                    className="secondary-button"
                    onClick={addSubagent}
                    disabled={draft.subagents.length >= (catalog?.agents.length ?? 1) - 1}
                  >
                    <Plus size={13} /> 添加子 Agent
                  </button>
                )}
              </div>
              {!draft.isOrchestrator && (
                <div className="agent-inline-note">
                  只有主 Agent 派生与编排子 Agent；子 Agent 本身作为专项能力被主 Agent 按需选择。
                </div>
              )}
              <div className="agent-subagents">
                {draft.subagents.map((ref, index) => (
                  <div className="agent-subagent-row" key={`${ref.key}-${index}`}>
                    <select
                      className="setup-input"
                      aria-label="子 Agent"
                      value={ref.key}
                      disabled={!canEdit}
                      onChange={(event) =>
                        setSubagent(index, { key: event.target.value })
                      }
                    >
                      {(catalog?.agents ?? [])
                        .filter(
                          (agent) =>
                            agent.key !== draft.key &&
                            agent.enabled &&
                            agent.system === draft.system &&
                            !agent.isOrchestrator &&
                            (agent.key === ref.key ||
                              !draft.subagents.some((item) => item.key === agent.key)),
                        )
                        .map((agent) => (
                          <option key={agent.id} value={agent.key}>
                            {agent.name} · {agent.key}
                          </option>
                        ))}
                    </select>
                    <input
                      className="setup-input"
                      aria-label="子 Agent 调用说明"
                      value={ref.description}
                      disabled={!canEdit}
                      placeholder="何时调用它"
                      onChange={(event) =>
                        setSubagent(index, { description: event.target.value })
                      }
                    />
                    {canEdit && (
                      <button
                        className="icon-button bordered"
                        title="移除"
                        onClick={() => removeSubagent(index)}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                ))}
                {!draft.subagents.length && (
                  <div className="muted small">还没有子 Agent。</div>
                )}
              </div>
            </div>

            <div className="agent-section">
              <div className="agent-section-head">
                <div>
                  <strong>编排预览</strong>
                  <span>连线表示委派关系。蓝色为当前选中的 Agent。</span>
                </div>
              </div>
              <div className="agent-graph">
                <ReactFlow
                  key={graph.nodes.map((node) => node.id).join("|")}
                  nodes={graph.nodes}
                  edges={graph.edges}
                  nodeTypes={nodeTypes}
                  fitView
                  minZoom={0.4}
                  maxZoom={1.2}
                  nodesDraggable={false}
                  nodesConnectable={false}
                  elementsSelectable={false}
                  onNodeClick={(_, node) => {
                    const agent = catalog?.agents.find((item) => item.id === node.id);
                    if (agent) select(agent);
                  }}
                  proOptions={{ hideAttribution: true }}
                >
                  <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
                  <Controls showInteractive={false} position="top-left" />
                </ReactFlow>
              </div>
            </div>

            {dirty && <div className="agent-dirty">有未保存的修改</div>}
          </>
        )}
      </section>

      {createOpen && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (newName.trim() && !window.confirm("放弃已输入的新 Agent 信息？")) {
              return;
            }
            setCreateOpen(false);
          }}
        >
          <div
            className="repo-modal workspace-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="agent-create-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <strong id="agent-create-title">新建 Agent</strong>
              <button className="icon-button" onClick={() => setCreateOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>名称</span>
                <input
                  className="setup-input"
                  aria-label="新建 Agent 名称"
                  autoFocus
                  placeholder="例如：安全检查 Agent"
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                />
              </label>
              {error && <div className="global-error">{error}</div>}
              <div className="modal-actions">
                <button
                  className="secondary-button"
                  onClick={() => setCreateOpen(false)}
                >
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
