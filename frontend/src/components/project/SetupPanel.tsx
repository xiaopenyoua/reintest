import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import {
  AlertCircle, ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  ClipboardList, Code2, Compass, Filter, Flag, Globe2, ImageOff, Info, LayoutGrid, Link2,
  ListTree, Loader2, Maximize2, MonitorPlay, MoreHorizontal, MousePointer2, PanelRightClose,
  PanelRightOpen, Pause, Pencil, SlidersHorizontal, Play, Plus, Search, SkipBack, SkipForward,
  Sparkles, Trash2, Video, X,
} from "lucide-react";
import type {
  A2UIActionEvent, GiteaRepoSummary, PendingActionSummary, ProjectDocumentRef, ProjectSummary, SessionEvent,
} from "@reintest/shared";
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
import { A2UIView } from "../A2UI";
import { RunDispatchView } from "../RunDispatchView";
import { ProjectContextPanel } from "../ProjectContextPanel";
import { EnvironmentDialog } from "../EnvironmentDialog";
import { EditEnvironmentDialog, type EnvironmentRecord } from "../EditEnvironmentDialog";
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
  onConfirm: () => void;
  onReject: () => void;
  busy: boolean;
  onEnvironmentsChanged?: () => void;
}

export function SetupPanel({
  projectId,
  projectName,
  onManageSettings,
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
              const openEdit = () => {
                if (!item.id) return;
                setEditingEnv({
                  id: item.id,
                  name: item.name,
                  baseUrl: item.baseUrl,
                  variables: (item as EnvironmentRecord).variables,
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
                      {environmentAccount
                        ? `${environmentAccount.username} · ••••${environmentAccount.last4 ?? ""}`
                        : "No test account"}
                    </span>
                  </div>
                  <button
                    className="secondary-button"
                    disabled={!projectId || !item.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      setAccountEnvId(item.id ?? null);
                      setAccountUser(environmentAccount?.username ?? "");
                      setAccountPass("");
                      setAccountError(null);
                    }}
                  >
                    {environmentAccount ? "更新测试账号" : "添加测试账号"}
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
          <div className="context-tab active">
            项目记忆 <span>{memoryCount}</span>
          </div>
        </div>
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
      </section>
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

