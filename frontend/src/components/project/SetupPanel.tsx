import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import {
  AlertCircle, ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  ClipboardList, Code2, Compass, FileText, Filter, Flag, GitBranch, Globe2, ImageOff, Info, LayoutGrid, Link2,
  ListTree, Loader2, Maximize2, MonitorPlay, MoreHorizontal, MousePointer2, PanelRightClose,
  PanelRightOpen, Pause, Pencil, SlidersHorizontal, Play, Plus, Search, SkipBack, SkipForward,
  Sparkles, Trash2, Video, X,
} from "lucide-react";
import type {
  A2UIActionEvent, GiteaRepoSummary, PendingActionSummary, ProjectDocumentRef, ProjectSummary, SessionEvent,
} from "@reintest/shared";
import { roleDisplayName } from "@reintest/shared";
import { authFetch } from "../../keycloak";
import {
  parseProjectPath, projectViewPath, type ProjectCaseTab, type ProjectPanelTab, type ProjectView,
} from "../../project-route";
import { useAppData } from "../../app-data";
import { useAppNavigate } from "../../useAppNavigate";
import { useGiteaRepos } from "../../useGiteaRepos";
import { Composer } from "../Composer";
import { ConfirmDialog } from "../ConfirmDialog";
import { SLASH_COMMANDS } from "../../commands";
import { PendingCard } from "../PendingCard";
import { MarkdownText } from "../MarkdownText";
import { PdfPagesPreview } from "../PdfPagesPreview";
import { A2UIView } from "../A2UI";
import { RunDispatchView } from "../RunDispatchView";
import { ProjectContextPanel } from "../ProjectContextPanel";
import { EnvironmentDialog } from "../EnvironmentDialog";
import {
  EditEnvironmentDialog,
  getEnvironmentRoles,
  type EnvironmentRecord,
} from "../EditEnvironmentDialog";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { usePendingAction } from "../../usePendingAction";
import {
  RunListView, RunMap, RunTestsPanel, RunPageInspector, RunElementInspector,
  type ExecutionDetail, type ExecutionTouch,
} from "../../pages/RunsPage";
import {
  readQuestions, readQuestionsFromArgs, toOverrides, type AnswerPayload, type ConfirmOverrides,
  type PendingQuestion, type SecretPayload,
} from "../../pending";
import { looksLikeSecretInput, SECRET_CHAT_WARNING } from "../../secret-guard";
import { mockQuestionPending, type PlanGroup, type SessionRow } from "../../data/mock";
import type { EnvironmentOption } from "./shared";

export interface SetupPanelProps {
  projectId?: string;
  projectName: string;
  project?: ProjectSummary;
  pending: PendingActionSummary | null;
  overrides: ConfirmOverrides;
  onOverrideChange: (field: keyof ConfirmOverrides, value: string) => void;
  onTestAccountChange: (field: "username" | "loginUrl", value: string) => void;
  environment: { id?: string; name: string; baseUrl: string } | null;
  environments?: EnvironmentOption[];
  environmentCount?: number;
  refreshKey?: number;
  onManageSettings?: (tab: "general" | "environment" | "context") => void;
  onManageRepo?: () => void;
  onConfirm: () => void;
  onReject: () => void;
  busy: boolean;
  onEnvironmentsChanged?: () => void;
}

export function SetupPanel({
  projectId,
  projectName,
  onManageSettings,
  onManageRepo,
  project,
  pending,
  overrides,
  onOverrideChange,
  onTestAccountChange,
  environment,
  environments,
  environmentCount,
  refreshKey,
  onConfirm,
  onReject,
  busy,
  onEnvironmentsChanged,
}: SetupPanelProps) {
  const proposed = pending?.kind === "confirm" && pending.status === "proposed";
  const draft = project?.status === "draft" && !proposed;
  const [memoryCount, setMemoryCount] = useState(0);
  const [accounts, setAccounts] = useState<
    Record<string, { username: string; last4: string | null } | null>
  >({});
  const [accountEnvId, setAccountEnvId] = useState<string | null>(null);
  const [accountUser, setAccountUser] = useState("");
  const [accountPass, setAccountPass] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [editingEnv, setEditingEnv] = useState<EnvironmentRecord | null | undefined>(
    undefined,
  );
  const [envRefresh, setEnvRefresh] = useState(0);

  const environmentList = useMemo(() => {
    if (proposed) return [];
    if (environments && environments.length) return environments;
    return environment ? [environment] : [];
  }, [proposed, environments, environment]);
  const [repoInfo, setRepoInfo] = useState<{
    repoFullName: string;
    defaultBranch?: string;
    commitSha?: string;
  } | null>(null);
  const [projectDocs, setProjectDocs] = useState<
    Array<{ name: string; path: string }>
  >([]);
  const [docsBusy, setDocsBusy] = useState(false);
  const [docsDeleting, setDocsDeleting] = useState(false);
  const [docDeleteTarget, setDocDeleteTarget] = useState<{
    name: string;
    path: string;
  } | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [docPreview, setDocPreview] = useState<{
    doc: { name: string; path: string };
    state: "loading" | "ready" | "error";
    kind?: "text" | "image" | "pdf-pages" | "unsupported";
    content?: string;
    dataUrl?: string;
    mimeType?: string;
    pageCount?: number;
    error?: string;
  } | null>(null);
  const [contextTab, setContextTab] = useState<"repo" | "docs" | "memory">("repo");
  const docsInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!projectId) {
      setRepoInfo(null);
      setProjectDocs([]);
      return;
    }
    let cancelled = false;
    const load = async () => {
      const [repoResponse, docsResponse] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/repo`),
        authFetch(`/api/v1/projects/${projectId}/documents`),
      ]);
      if (cancelled) return;
      if (repoResponse.ok) {
        const data = (await repoResponse.json()) as {
          repoFullName?: string;
          defaultBranch?: string;
          commitSha?: string;
          summary?: Record<string, unknown> | null;
        };
        setRepoInfo(
          data.repoFullName
            ? {
                repoFullName: data.repoFullName,
                defaultBranch: data.defaultBranch,
                commitSha: data.commitSha,
              }
            : null,
        );
      }
      if (docsResponse.ok) {
        const data = (await docsResponse.json()) as {
          documents?: Array<{ name: string; path: string }>;
        };
        setProjectDocs(data.documents ?? []);
      }
    };
    void load();
    const onEvent = () => void load();
    window.addEventListener("reintest:project-updated", onEvent);
    return () => {
      cancelled = true;
      window.removeEventListener("reintest:project-updated", onEvent);
    };
  }, [projectId, refreshKey, envRefresh]);

  const uploadProjectDocs = async (files: File[]) => {
    if (!projectId || !files.length || docsBusy) return;
    setDocsBusy(true);
    setDocsError(null);
    try {
      const uploaded: Array<{ name: string; path: string }> = [];
      for (const file of files) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] ?? "" : dataUrl;
        const response = await authFetch("/api/v1/uploads", {
          method: "POST",
          body: JSON.stringify({
            name: file.name,
            mimeType: file.type,
            data: base64,
            scope: "project",
            projectId,
          }),
        });
        if (!response.ok) throw new Error(`上传失败：${response.status}`);
        uploaded.push((await response.json()) as { name: string; path: string });
      }
      if (uploaded.length) {
        const attachResponse = await authFetch(
          `/api/v1/projects/${projectId}/documents`,
          {
            method: "POST",
            body: JSON.stringify({ documents: uploaded }),
          },
        );
        if (!attachResponse.ok) {
          throw new Error(`保存项目文档失败：${attachResponse.status}`);
        }
        const body = (await attachResponse.json()) as {
          documents?: Array<{ name: string; path: string }>;
        };
        setProjectDocs(body.documents ?? uploaded);
        window.dispatchEvent(new Event("reintest:project-updated"));
      }
    } catch (error) {
      setDocsError(error instanceof Error ? error.message : "上传失败，请重试");
    } finally {
      setDocsBusy(false);
    }
  };

  const openDocPreview = async (doc: { name: string; path: string }) => {
    if (!projectId) return;
    setDocPreview({ doc, state: "loading" });
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/documents/preview?path=${encodeURIComponent(doc.path)}`,
      );
      if (!response.ok) throw new Error(`预览失败：${response.status}`);
      const body = (await response.json()) as {
        kind: "text" | "image" | "pdf-pages" | "unsupported";
        content?: string;
        dataUrl?: string;
        mimeType?: string;
        pageCount?: number;
      };
      setDocPreview({ doc, state: "ready", ...body });
    } catch (error) {
      setDocPreview({
        doc,
        state: "error",
        error: error instanceof Error ? error.message : "预览失败",
      });
    }
  };

  useEffect(() => {
    if (!projectDocs.length) {
      if (docPreview) setDocPreview(null);
      return;
    }
    if (docPreview && projectDocs.some((doc) => doc.path === docPreview.doc.path)) {
      return;
    }
    const first = projectDocs[0];
    if (first) void openDocPreview(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectDocs, docPreview]);

  const deleteProjectDoc = async (doc: { name: string; path: string }) => {
    if (!projectId || docsDeleting) return;
    setDocsDeleting(true);
    setDocsError(null);
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/documents?path=${encodeURIComponent(doc.path)}`,
        { method: "DELETE" },
      );
      if (!response.ok) throw new Error(`删除失败：${response.status}`);
      const body = (await response.json()) as {
        documents?: Array<{ name: string; path: string }>;
      };
      setProjectDocs(body.documents ?? []);
      if (docPreview?.doc.path === doc.path) setDocPreview(null);
      window.dispatchEvent(new Event("reintest:project-updated"));
    } catch (error) {
      setDocsError(error instanceof Error ? error.message : "删除失败，请重试");
    } finally {
      setDocsDeleting(false);
    }
  };

  useEffect(() => {
    if (!projectId) {
      setMemoryCount(0);
      return;
    }
    let cancelled = false;
    const loadCount = async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/context`);
      if (!response.ok || cancelled) return;
      const body = (await response.json()) as { entries?: unknown[] };
      if (!cancelled) setMemoryCount(body.entries?.length ?? 0);
    };
    void loadCount();
    const onEvent = () => void loadCount();
    window.addEventListener("reintest:project-updated", onEvent);
    return () => {
      cancelled = true;
      window.removeEventListener("reintest:project-updated", onEvent);
    };
  }, [projectId, refreshKey, envRefresh]);

  useEffect(() => {
    if (!projectId) {
      setAccounts({});
      return;
    }
    const ids = environmentList
      .map((item) => item.id)
      .filter((id): id is string => Boolean(id));
    if (!ids.length) {
      setAccounts({});
      return;
    }
    let cancelled = false;
    void Promise.all(
      ids.map(async (environmentId) => {
        const response = await authFetch(
          `/api/v1/projects/${projectId}/environments/${environmentId}/account`,
        );
        if (!response.ok) return [environmentId, null] as const;
        const body = (await response.json()) as {
          username: string | null;
          last4: string | null;
        };
        return [
          environmentId,
          body.username ? { username: body.username, last4: body.last4 } : null,
        ] as const;
      }),
    ).then((entries) => {
      if (!cancelled) setAccounts(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, environmentList, envRefresh, refreshKey]);

  const saveAccount = async () => {
    if (!projectId || !accountEnvId || accountBusy) return;
    if (!accountUser.trim() || !accountPass) {
      setAccountError("请填写用户名和密码");
      return;
    }
    setAccountBusy(true);
    setAccountError(null);
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/environments/${accountEnvId}/account`,
        {
          method: "PUT",
          body: JSON.stringify({ username: accountUser, password: accountPass }),
        },
      );
      if (!response.ok) {
        setAccountError(`保存失败：${response.status}`);
        return;
      }
      const body = (await response.json()) as {
        username: string;
        last4: string | null;
      };
      setAccounts((previous) => ({ ...previous, [accountEnvId]: body }));
      setAccountEnvId(null);
      setAccountPass("");
    } finally {
      setAccountBusy(false);
    }
  };

  if (draft) {
    return (
      <div className="panel-body">
        <div className="panel-summary">
          <span>暂无项目</span>
          <Info size={14} />
        </div>
        <div className="empty-panel">
          Agent 会在对话里提出项目；确认前，名称、类型和环境会显示在这里。
        </div>
      </div>
    );
  }

  const name = proposed ? (overrides.name ?? "") : (project?.name ?? projectName);
  const type = proposed ? (overrides.type ?? "frontend") : (project?.type ?? "frontend");
  const environmentName = proposed
    ? (overrides.environmentName ?? "Default")
    : (environment?.name ?? "Default");
  const baseUrl = proposed ? (overrides.baseUrl ?? "") : (environment?.baseUrl ?? "");
  const pendingAccount = (proposed ? pending?.args?.testAccount : null) as
    | {
        username?: string;
        loginUrl?: string;
        requiresPassword?: boolean;
      }
    | null
    | undefined;
  const accountUsername =
    overrides.testAccount?.username ?? pendingAccount?.username ?? "";
  const accountLoginUrl =
    overrides.testAccount?.loginUrl ?? pendingAccount?.loginUrl ?? "";
  const accountEnvironment =
    environmentList.find((item) => item.id === accountEnvId) ?? null;

  return (
    <div className="panel-body setup-body--memory">
      {proposed && (
        <div className="setup-summary-row">
          <div className="setup-summary-text">
            <div className="panel-summary">
              <span>{name || "项目"} · 待创建</span>
            </div>
            <p className="setup-summary-hint">没有测试账号时，只会测试公开页面。</p>
          </div>
          <div className="setup-proposal-actions">
            <button className="secondary-button" disabled={busy} onClick={onReject}>
              暂不
            </button>
            <button className="primary-button" disabled={busy} onClick={onConfirm}>
              创建项目
            </button>
          </div>
        </div>
      )}

      <section className="setup-section">
        <div className="section-head">
          <button className="section-title">属性 <ChevronDown size={14} /></button>
          <button className="text-button" onClick={() => onManageSettings?.("general")}>管理</button>
        </div>
        <div className="setup-card">
          <div className="setup-row">
            <span className="row-icon">◈</span>
            <span className="row-label">名称</span>
            {proposed ? (
              <input
                className="setup-input"
                value={overrides.name ?? ""}
                placeholder="项目名称"
                onChange={(event) => onOverrideChange("name", event.target.value)}
              />
            ) : (
              <span className="row-value">{name}</span>
            )}
          </div>
          <div className="setup-row">
            <span className="row-icon">▣</span>
            <span className="row-label">类型</span>
            {proposed ? (
              <div className="type-tabs" role="tablist" aria-label="类型">
                <button
                  type="button"
                  role="tab"
                  aria-selected={type === "frontend"}
                  className={`type-tab ${type === "frontend" ? "active" : ""}`}
                  onClick={() => onOverrideChange("type", "frontend")}
                >
                  前端
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={type === "backend"}
                  className={`type-tab ${type === "backend" ? "active" : ""}`}
                  onClick={() => onOverrideChange("type", "backend")}
                >
                  后端
                </button>
              </div>
            ) : (
              <span className="row-value">
                {type === "frontend" ? "前端" : "后端"}
              </span>
            )}
          </div>
        </div>
      </section>

      <section className="setup-section">
        <div className="section-head">
          <button className="section-title">
            环境 {environmentList.length || environmentCount || 1} <ChevronDown size={14} />
          </button>
          <button className="text-button" onClick={() => onManageSettings?.("environment")}>管理</button>
        </div>
        <div className="setup-card">
          {proposed ? (
            <div className="env-row">
              <span className="env-icon">◎</span>
              <div className="env-text">
                <span className="env-line">
                  <strong>{environmentName}</strong>
                  <span className="env-pill">本次会话</span>
                </span>
                <span>{baseUrl || "还没有环境地址"}</span>
                <span className="env-account">
                  <i />
                  {accountUsername
                    ? `测试账号：${accountUsername} · 创建后通过安全卡片输入密码`
                    : "未提供测试账号（只测试公开页面）"}
                </span>
                <div className="env-account-fields">
                  <input
                    className="setup-input"
                    placeholder="测试账号用户名（可选）"
                    value={accountUsername}
                    onChange={(event) =>
                      onTestAccountChange("username", event.target.value)
                    }
                  />
                  {accountLoginUrl && (
                    <input
                      className="setup-input"
                      placeholder="登录页 URL（可选）"
                      value={accountLoginUrl}
                      onChange={(event) =>
                        onTestAccountChange("loginUrl", event.target.value)
                      }
                    />
                  )}
                </div>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  密码请创建项目后在安全卡片中输入，服务端用 AES-256-GCM 加密保存，不会写入对话、事件或 Agent 上下文。
                </span>
              </div>
            </div>
          ) : environmentList.length ? (
            environmentList.map((item) => {
              const environmentAccount = item.id ? accounts[item.id] : null;
              const roles = getEnvironmentRoles(item as EnvironmentRecord);
              const openEdit = () => {
                if (!item.id) return;
                setEditingEnv({
                  id: item.id,
                  name: item.name,
                  baseUrl: item.baseUrl,
                  variables: (item as EnvironmentRecord).variables,
                  roles: roles.length ? roles : (item as EnvironmentRecord).roles,
                  hasAccount: Boolean(environmentAccount),
                  passwordLast4: environmentAccount?.last4 ?? null,
                });
              };
              return (
                <div
                  className="env-row env-row-clickable"
                  key={item.id ?? item.name}
                  role="button"
                  tabIndex={item.id ? 0 : -1}
                  onClick={openEdit}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      openEdit();
                    }
                  }}
                >
                  <span className="env-icon">◎</span>
                  <div className="env-text">
                    <span className="env-line">
                      <strong>{item.name}</strong>
                    </span>
                    <span>{item.baseUrl || "还没有环境地址"}</span>
                    <span className="env-account">
                      <i />
                      {roles.length ? (
                        <span className="env-role-chips">
                          {roles.map((role) => (
                            <span
                              className={`env-role-chip ${role.hasAccount ? "ready" : ""}`}
                              key={role.name}
                            >
                              {roleDisplayName(role.name)}
                              {role.hasAccount
                                ? ` · ••••${role.passwordLast4 ?? ""}`
                                : " · 未配置"}
                            </span>
                          ))}
                        </span>
                      ) : environmentAccount ? (
                        `${environmentAccount.username} · ••••${environmentAccount.last4 ?? ""}`
                      ) : (
                        "No test account"
                      )}
                    </span>
                  </div>
                  <button
                    className="secondary-button"
                    disabled={!projectId || !item.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (roles.length > 1) {
                        openEdit();
                        return;
                      }
                      setAccountEnvId(item.id ?? null);
                      setAccountUser(environmentAccount?.username ?? "");
                      setAccountPass("");
                      setAccountError(null);
                    }}
                  >
                    {roles.length > 1
                      ? "管理账号"
                      : environmentAccount
                        ? "更新测试账号"
                        : "添加测试账号"}
                  </button>
                  <ChevronRight size={16} className="muted-icon" />
                </div>
              );
            })
          ) : (
            <div className="context-empty">还没有环境，点击新建环境</div>
          )}
        </div>
      </section>
      {editingEnv !== undefined && projectId && (
        <EditEnvironmentDialog
          projectId={projectId}
          environment={editingEnv}
          onClose={() => setEditingEnv(undefined)}
          onSaved={() => {
            setEditingEnv(undefined);
            setEnvRefresh((value) => value + 1);
            onEnvironmentsChanged?.();
          }}
          onDeleted={() => {
            setEditingEnv(undefined);
            setEnvRefresh((value) => value + 1);
            onEnvironmentsChanged?.();
          }}
        />
      )}

      <section className="setup-section">
        <div className="section-head">
          <button className="section-title">上下文 <ChevronDown size={14} /></button>
          <button
            className="text-button"
            onClick={() => onManageSettings?.("context")}
          >
            管理
          </button>
        </div>
        <div className="context-tabs">
          <button
            type="button"
            className={`context-tab ${contextTab === "repo" ? "active" : ""}`}
            onClick={() => setContextTab("repo")}
          >
            代码仓库 <span>{repoInfo ? 1 : 0}</span>
          </button>
          <button
            type="button"
            className={`context-tab ${contextTab === "docs" ? "active" : ""}`}
            onClick={() => setContextTab("docs")}
          >
            项目文档 <span>{projectDocs.length}</span>
          </button>
          <button
            type="button"
            className={`context-tab ${contextTab === "memory" ? "active" : ""}`}
            onClick={() => setContextTab("memory")}
          >
            项目记忆 <span>{memoryCount}</span>
          </button>
        </div>
        {contextTab === "memory" && (
          <div className="setup-card setup-memory">
            <ProjectContextPanel
              projectId={projectId}
              refreshKey={refreshKey}
              onCountChange={setMemoryCount}
              onChanged={() => {
                setEnvRefresh((value) => value + 1);
                window.dispatchEvent(new Event("reintest:project-updated"));
              }}
            />
          </div>
        )}
        {contextTab === "repo" && (
          <div className="setup-card">
            {proposed ? (
              <div className="context-empty">创建项目后可关联代码仓库</div>
            ) : repoInfo?.repoFullName ? (
              <>
                <div className="setup-row">
                  <span className="row-icon">
                    <GitBranch size={14} />
                  </span>
                  <span className="row-label">仓库</span>
                  <span className="row-value" title={repoInfo.repoFullName}>
                    {repoInfo.repoFullName}
                    {repoInfo.defaultBranch
                      ? ` · ${repoInfo.defaultBranch}`
                      : ""}
                  </span>
                </div>
                <div className="context-tab-actions">
                  <button
                    className="secondary-button"
                    onClick={() => onManageRepo?.()}
                  >
                    更换代码仓库
                  </button>
                </div>
              </>
            ) : (
              <div className="context-empty context-empty-action">
                <span>尚未关联代码仓库</span>
                <button
                  className="secondary-button"
                  onClick={() => onManageRepo?.()}
                >
                  添加代码仓库
                </button>
              </div>
            )}
          </div>
        )}
        {contextTab === "docs" && (
          <div className="setup-card setup-memory">
            <div className="project-memory">
              <div className="project-memory-sidebar">
                <div className="project-memory-sidebar-head">
                  <div className="project-memory-count">
                    <strong>项目文档</strong>
                    <span>{projectDocs.length} 个文件</span>
                  </div>
                  {!proposed && (
                    <button
                      className="secondary-button"
                      disabled={docsBusy}
                      onClick={() => docsInputRef.current?.click()}
                    >
                      {docsBusy ? "上传中…" : "上传"}
                    </button>
                  )}
                </div>
                {!proposed && (
                  <input
                    ref={docsInputRef}
                    type="file"
                    multiple
                    accept=".md,.txt,.pdf,.doc,.docx,.json,.yml,.yaml,.csv,.png,.jpg,.jpeg,.gif,.webp,.svg"
                    style={{ display: "none" }}
                    onChange={(event) => {
                      const files = Array.from(event.target.files ?? []);
                      event.target.value = "";
                      void uploadProjectDocs(files);
                    }}
                  />
                )}
                <div className="project-memory-file-list">
                  {projectDocs.length ? (
                    projectDocs.map((doc) => (
                      <button
                        type="button"
                        className={`project-memory-file ${
                          docPreview?.doc.path === doc.path ? "active" : ""
                        }`}
                        key={doc.path}
                        title={doc.name}
                        onClick={() => void openDocPreview(doc)}
                      >
                        <FileText size={14} />
                        <span className="project-memory-file-text">
                          <strong>{doc.name}</strong>
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="project-memory-empty">
                      {proposed
                        ? "创建项目后可上传项目文档"
                        : "尚未上传项目文档。对话框中的临时附件不计入。"}
                    </div>
                  )}
                </div>
              </div>
              <div className="project-memory-detail">
                {!docPreview ? (
                  <div className="project-memory-empty-detail">
                    <p>
                      {projectDocs.length
                        ? "选择左侧文档查看预览"
                        : "上传项目文档后可在此预览"}
                    </p>
                  </div>
                ) : (
                  <div className="project-memory-viewer">
                    <div className="project-memory-detail-head">
                      <div className="project-memory-title">
                        <strong title={docPreview.doc.path}>
                          {docPreview.doc.name}
                        </strong>
                      </div>
                      <button
                        className="secondary-button"
                        disabled={docsDeleting}
                        onClick={() => setDocDeleteTarget(docPreview.doc)}
                      >
                        删除
                      </button>
                    </div>
                    {docPreview.state === "loading" && (
                      <div className="context-empty">正在加载预览…</div>
                    )}
                    {docPreview.state === "error" && (
                      <div className="global-error">{docPreview.error}</div>
                    )}
                    {docPreview.state === "ready" &&
                      docPreview.kind === "text" &&
                      (docPreview.doc.name.toLowerCase().endsWith(".md") ? (
                        <div className="doc-preview-markdown">
                          <MarkdownText text={docPreview.content ?? ""} />
                        </div>
                      ) : (
                        <pre className="doc-preview-text">
                          {docPreview.content ?? ""}
                        </pre>
                      ))}
                    {docPreview.state === "ready" &&
                      docPreview.kind === "image" && (
                        <img
                          className="doc-preview-image"
                          src={docPreview.dataUrl}
                          alt={docPreview.doc.name}
                        />
                      )}
                    {docPreview.state === "ready" &&
                      docPreview.kind === "pdf-pages" && (
                        <PdfPagesPreview
                          projectId={projectId ?? ""}
                          docPath={docPreview.doc.path}
                          pageCount={docPreview.pageCount ?? 1}
                          title={docPreview.doc.name}
                        />
                      )}
                    {docPreview.state === "ready" &&
                      docPreview.kind === "unsupported" && (
                        <div className="context-empty">
                          该文件类型暂不支持在线预览。
                        </div>
                      )}
                  </div>
                )}
              </div>
            </div>
            {docsError && <div className="global-error">{docsError}</div>}
          </div>
        )}
      </section>
      {docDeleteTarget && (
        <ConfirmDialog
          title="删除项目文档"
          message={`确定删除项目文档「${docDeleteTarget.name}」吗？删除后项目上下文将不再包含此文档。`}
          confirmLabel="删除"
          danger
          busy={docsDeleting}
          onCancel={() => {
            if (!docsDeleting) setDocDeleteTarget(null);
          }}
          onConfirm={() => {
            const target = docDeleteTarget;
            void deleteProjectDoc(target).finally(() => setDocDeleteTarget(null));
          }}
        />
      )}
      {accountEnvId && (
        <div className="modal-backdrop" onClick={() => setAccountEnvId(null)}>
          <div
            className="repo-modal workspace-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <strong>
                测试账号
                {accountEnvironment ? ` · ${accountEnvironment.name}` : ""}
              </strong>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>用户名</span>
                <input
                  className="setup-input"
                  value={accountUser}
                  onChange={(event) => setAccountUser(event.target.value)}
                />
              </label>
              <label className="settings-field">
                <span>密码</span>
                <input
                  className="setup-input"
                  type="password"
                  value={accountPass}
                  autoComplete="new-password"
                  onChange={(event) => setAccountPass(event.target.value)}
                />
              </label>
              <p className="muted" style={{ fontSize: 11.5 }}>
                凭据只保存在服务端，使用 AES-256-GCM 加密；页面只显示用户名和密码后四位。
              </p>
              {accountError && <div className="global-error">{accountError}</div>}
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setAccountEnvId(null)}>
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={accountBusy}
                  onClick={() => void saveAccount()}
                >
                  {accountBusy ? "保存中…" : "保存"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

