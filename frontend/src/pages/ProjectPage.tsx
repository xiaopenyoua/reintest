import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Code2,
  Compass,
  Filter,
  Flag,
  Globe2,
  ImageOff,
  Info,
  LayoutGrid,
  Link2,
  ListTree,
  Loader2,
  MonitorPlay,
  MoreHorizontal,
  MousePointer2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pencil,
  SlidersHorizontal,
  Play,
  Plus,
  Search,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Video,
  X,
} from "lucide-react";
import type {
  A2UIActionEvent,
  GiteaRepoSummary,
  PendingActionSummary,
  ProjectDocumentRef,
  ProjectSummary,
  SessionEvent,
} from "@reintest/shared";
import { authFetch } from "../keycloak";
import {
  parseProjectPath,
  projectViewPath,
  type ProjectCaseTab,
  type ProjectPanelTab,
  type ProjectView,
} from "../project-route";
import { useAppData } from "../app-data";
import { useAppNavigate } from "../useAppNavigate";
import { useGiteaRepos } from "../useGiteaRepos";
import { Composer, type SlashCommand } from "../components/Composer";
import { ConfirmDialog } from "../components/ConfirmDialog";
import {
  SLASH_COMMANDS,
  buildSlashCommandPrompt,
  parseSlashCommand,
  slashCommandArgs,
} from "../commands";
import { PendingCard } from "../components/PendingCard";
import { MarkdownText } from "../components/MarkdownText";
import {
  ExplorationPanel,
  RealTranscript,
  SessionTranscript,
  SuggestedCards,
  hostOf,
  pathOf,
  textFromEvent,
  visibleOptimisticMessages,
  type ComposerAttachment,
  type OptimisticSend,
  type TranscriptNotice,
} from "../components/ChatTranscript";
import { RunsPanel, RunPanel } from "../components/project/RunsPanels";
import RunErrorBoundary from "../components/RunErrorBoundary";
import {
  InsightsPanel,
  ProjectActivityPanel,
  ProjectSettingsPanel,
  caseBadge,
  failureFactsFromRun,
  InfoTip,
  PanelPageSummary,
  type ProjectCaseRow,
} from "../components/project/ProjectContextPanels";
import { TestCasePanel } from "../components/project/TestCasePanel";
import { TestCasesPanel } from "../components/project/TestCasesPanel";
import { SetupPanel } from "../components/project/SetupPanel";
import { PlanPanel } from "../components/project/PlanPanel";
import {
  useViewParam,
  CASE_STATUS_TABS,
  RUN_STATUS_FILTERS,
  RUN_SOURCE_FILTERS,
  RUN_SORT_DIRS,
  INSIGHT_TABS,
  RUN_VIEWS,
  CASE_RESULT_TABS,
  CASE_VIEWS,
  type EnvironmentOption,
  useProjectSessionId,
} from "../components/project/shared";
import { A2UIView } from "../components/A2UI";
import { RunDispatchView } from "../components/RunDispatchView";
import { ProjectContextPanel } from "../components/ProjectContextPanel";
import { EnvironmentDialog } from "../components/EnvironmentDialog";
import {
  EditEnvironmentDialog,
  type EnvironmentRecord,
} from "../components/EditEnvironmentDialog";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { usePendingAction } from "../usePendingAction";
import {
  RunListView,
  RunMap,
  RunTestsPanel,
  RunPageInspector,
  RunElementInspector,
  type ExecutionDetail,
  type ExecutionTouch,
} from "./RunsPage";
import {
  readQuestions,
  readQuestionsFromArgs,
  toOverrides,
  type AnswerPayload,
  type ConfirmOverrides,
  type PendingQuestion,
  type SecretPayload,
} from "../pending";
import { looksLikeSecretInput, SECRET_CHAT_WARNING } from "../secret-guard";
import { mockQuestionPending, type PlanGroup, type SessionRow } from "../data/mock";

interface ProjectPageProps {
  projectId?: string;
  sessionId?: string;
  project?: ProjectSummary;
  projectName: string;
  mode: "new" | "session";
  isPreview?: boolean;
  session?: SessionRow;
  events?: SessionEvent[];
  plan: PlanGroup[];
  onSend: (
    text: string,
    meta?: {
      documents?: ProjectDocumentRef[];
      repoFullName?: string;
      command?: string;
      commandArgs?: string;
    },
  ) => Promise<boolean> | boolean | void;
}


interface SetupPanelProps {
  projectId?: string;
  projectName: string;
  project?: ProjectSummary;
  pending: PendingActionSummary | null;
  overrides: ConfirmOverrides;
  onOverrideChange: (field: keyof ConfirmOverrides, value: string) => void;
  onTestAccountChange: (
    field: "username" | "loginUrl",
    value: string,
  ) => void;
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


interface PanelPageState {
  id: string;
  kind:
    | "runs"
    | "run"
    | "testCases"
    | "testCase"
    | "insights"
    | "activity"
    | "settings";
  runId?: string;
  caseKey?: string;
  caseTab?: ProjectCaseTab;
  settingsTab?: "general" | "environment" | "context";
  label?: string;
}

function panelPageIdFor(view: ProjectView): string | null {
  switch (view.kind) {
    case "panel":
      return null;
    case "runs":
      return "runs";
    case "run":
      return `run:${view.runId}`;
    case "testCases":
      return "testCases";
    case "testCase":
      return view.runId ? `case:${view.caseKey}:${view.runId}` : `case:${view.caseKey}`;
    case "insights":
      return "insights";
    case "activity":
      return "activity";
    case "settings":
      return "settings";
  }
}

function panelPageFromView(view: ProjectView): PanelPageState | null {
  const id = panelPageIdFor(view);
  if (!id) return null;
  if (view.kind === "run") return { id, kind: "run", runId: view.runId };
  if (view.kind === "testCase") {
    return {
      id,
      kind: "testCase",
      caseKey: view.caseKey,
      caseTab: view.caseTab,
      runId: view.runId,
    };
  }
  if (view.kind === "settings") {
    return { id, kind: "settings", settingsTab: view.settingsTab ?? "general" };
  }
  if (view.kind === "runs") return { id, kind: "runs" };
  if (view.kind === "testCases") return { id, kind: "testCases" };
  if (view.kind === "insights") return { id, kind: "insights" };
  if (view.kind === "activity") return { id, kind: "activity" };
  return null;
}

function viewFromPanelPage(
  page: PanelPageState,
  sessionId?: string,
): ProjectView | null {
  switch (page.kind) {
    case "runs":
      return { kind: "runs", sessionId };
    case "run":
      return page.runId ? { kind: "run", runId: page.runId, sessionId } : null;
    case "testCases":
      return { kind: "testCases", sessionId };
    case "testCase":
      return page.caseKey
        ? {
            kind: "testCase",
            caseKey: page.caseKey,
            caseTab: page.caseTab,
            runId: page.runId,
            sessionId,
          }
        : null;
    case "insights":
      return { kind: "insights", sessionId };
    case "activity":
      return { kind: "activity", sessionId };
    case "settings":
      return { kind: "settings", settingsTab: page.settingsTab, sessionId };
  }
}


type PanelNavSource = "user" | "agent" | "system";

export function ProjectPage({
  projectId,
  sessionId,
  project,
  projectName,
  mode,
  isPreview = false,
  session,
  events = [],
  plan,
  onSend,
}: ProjectPageProps) {
  const data = useAppData();
  const navigate = useAppNavigate();
  const location = useLocation();
  const [pages, setPages] = useState<PanelPageState[]>([]);
  const [pagesReady, setPagesReady] = useState(false);
  const parsedView = useMemo(
    () => parseProjectPath(location.pathname)?.view,
    [location.pathname],
  );
  const view: ProjectView = parsedView ?? { kind: "panel", panel: "setup" };
  const activePage = panelPageIdFor(view);
  const lastPanelTabRef = useRef<ProjectPanelTab>("setup");
  const panelTab: ProjectPanelTab = view.kind === "panel" ? view.panel : "setup";
  const [value, setValue] = useState("");
  const [agentModel, setAgentModel] = useState("");
  const [composerAttachments, setComposerAttachments] = useState<ComposerAttachment[]>([]);
  const [composerRepo, setComposerRepo] = useState<string | null>(null);
  const [repoMenuSignal, setRepoMenuSignal] = useState(0);
  const [landingStats, setLandingStats] = useState<{
    passed: number;
    failed: number;
    other: number;
    total: number;
    failedCases: Array<{ caseKey: string; title: string }>;
  }>({ passed: 0, failed: 0, other: 0, total: 0, failedCases: [] });
  const {
    repos: giteaRepos,
    loading: giteaReposLoading,
    error: giteaReposError,
    load: loadGiteaRepos,
  } = useGiteaRepos();
  const [optimisticSends, setOptimisticSends] = useState<OptimisticSend[]>([]);
  const [sendFailure, setSendFailure] = useState<{
    raw: string;
    attachments: ComposerAttachment[];
    repo?: string | null;
    command?: string;
    commandArgs?: string;
  } | null>(null);

  const uploadAttachment = async (file: File): Promise<boolean> => {
    try {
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
          ...(sessionId
            ? { scope: "session", sessionId }
            : { workspaceId: data.activeWorkspaceId }),
        }),
      });
      if (!response.ok) {
        setToast({ id: `upload-${Date.now()}`, text: `上传失败：${response.status}` });
        return false;
      }
      const created = (await response.json()) as { id: string; name: string; path: string };
      setComposerAttachments((prev) => [...prev, created]);
      return true;
    } catch {
      setToast({ id: `upload-${Date.now()}`, text: "上传失败，请重试" });
      return false;
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const workspaceId = data.activeWorkspaceId;
      const query = workspaceId
        ? `?workspaceId=${encodeURIComponent(workspaceId)}`
        : "";
      const response = await authFetch(`/api/v1/agent/model${query}`);
      if (cancelled || !response.ok) return;
      const body = (await response.json()) as { model?: string };
      if (body.model) setAgentModel(body.model);
    })();
    return () => {
      cancelled = true;
    };
  }, [data.activeWorkspaceId]);

  const withAttachments = (
    text: string,
    attachments: ComposerAttachment[],
    repo: string | null = null,
  ) => {
    let out = text;
    if (attachments.length) {
      out += `\n\n附件：\n${attachments
        .map((item) => `- ${item.name}`)
        .join("\n")}`;
    }
    if (repo) out += `\n\n关联代码仓库：${repo}`;
    return out;
  };
  const [collapsed, setCollapsed] = useState(
    () =>
      mode === "session" &&
      view.kind === "panel" &&
      view.panel === "setup" &&
      !/\/setup\/?$/.test(location.pathname),
  );
  const [chatWidth, setChatWidth] = useState(() => {
    const saved = Number(window.localStorage.getItem("reintest:chatWidth"));
    return Number.isFinite(saved) && saved >= 480 ? Math.max(561, saved) : 561;
  });
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const pageMenuRef = useRef<HTMLDivElement | null>(null);
  const [repoPickerOpen, setRepoPickerOpen] = useState(false);
  const [repos, setRepos] = useState<GiteaRepoSummary[]>([]);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoSummary, setRepoSummary] = useState<Record<string, unknown> | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);

  useEffect(() => {
    window.localStorage.setItem("reintest:chatWidth", String(Math.round(chatWidth)));
  }, [chatWidth]);

  const startChatResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = chatWidth;
    const onMove = (move: PointerEvent) => {
      const maxWidth = Math.max(420, window.innerWidth - 480);
      const next = Math.min(Math.max(380, startWidth + move.clientX - startX), maxWidth);
      setChatWidth(next);
    };
    const onUp = () => {
      document.body.classList.remove("resizing-columns");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    document.body.classList.add("resizing-columns");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const [previewPending, setPreviewPending] = useState<PendingActionSummary | null>(
    mockQuestionPending,
  );
  const [notices, setNotices] = useState<TranscriptNotice[]>([]);
  const [overrides, setOverrides] = useState<ConfirmOverrides>({});
  const [environment, setEnvironment] = useState<{
    id?: string;
    name: string;
    baseUrl: string;
  } | null>(isPreview ? { name: "Default", baseUrl: "https://example.com/" } : null);
  const [environments, setEnvironments] = useState<EnvironmentOption[]>(
    isPreview ? [{ name: "Default", baseUrl: "https://example.com/" }] : [],
  );
  const [applyEnvironmentId, setApplyEnvironmentId] = useState("");
  const [environmentRequest, setEnvironmentRequest] = useState<{
    title: string;
    resolve: (environmentId: string | null) => void;
  } | null>(null);
  const [environmentCount, setEnvironmentCount] = useState(0);
  const [environmentRefresh, setEnvironmentRefresh] = useState(0);
  const [confirmedProject, setConfirmedProject] = useState<ProjectSummary | null>(null);
  const [realPlan, setRealPlan] = useState<PlanGroup[]>([]);
  const [realPlanVersionId, setRealPlanVersionId] = useState<string | null>(null);
  const [realPlanStatus, setRealPlanStatus] = useState<string | null>(null);
  const [realPlanDiff, setRealPlanDiff] = useState<{
    added: number;
    changed: number;
    removed: number;
    unchanged: number;
  } | null>(null);
  const [planHasAppliedBaseline, setPlanHasAppliedBaseline] = useState<boolean | null>(null);
  const [applyBusy, setApplyBusy] = useState(false);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    id: string;
    text: string;
    href?: string;
    label?: string;
  } | null>(null);
  const [planRefresh, setPlanRefresh] = useState(0);
  const [planEditorRequest, setPlanEditorRequest] = useState(0);
  const [dismissedPlanVersions, setDismissedPlanVersions] = useState<string[]>([]);
  const panelSeqRef = useRef(0);
  const followStorageKey = sessionId
    ? `reintest:panel-follow:${sessionId}`
    : `reintest:panel-follow:${projectId ?? "none"}`;
  const [panelFollowMode, setPanelFollowMode] = useState<"following" | "user">(
    () => {
      try {
        return sessionStorage.getItem(followStorageKey) === "user"
          ? "user"
          : "following";
      } catch {
        return "following";
      }
    },
  );
  const latestSuggestionRef = useRef<{
    tab: ProjectPanelTab;
    expanded?: boolean;
    seq: number;
  } | null>(null);

  useEffect(() => {
    try {
      setPanelFollowMode(
        sessionStorage.getItem(followStorageKey) === "user"
          ? "user"
          : "following",
      );
    } catch {
      setPanelFollowMode("following");
    }
  }, [followStorageKey]);

  useEffect(() => {
    try {
      sessionStorage.setItem(followStorageKey, panelFollowMode);
    } catch {
      // ignore storage failures
    }
  }, [followStorageKey, panelFollowMode]);

  const clearPlanEditorRequest = useCallback(() => setPlanEditorRequest(0), []);

  const openPage = useCallback(
    (page: PanelPageState, source: PanelNavSource = "user") => {
      if (source === "user") setPanelFollowMode("user");
      setPages((previous) =>
        previous.some((item) => item.id === page.id)
          ? previous.map((item) =>
              item.id === page.id
                ? { ...item, ...page, label: page.label ?? item.label }
                : item,
            )
          : [...previous, page],
      );
      setCollapsed(false);
      if (!projectId) return;
      const target = viewFromPanelPage(page, sessionId);
      if (target) navigate(projectViewPath(projectId, target));
    },
    [projectId, sessionId, navigate],
  );

  const openPanel = useCallback(
    (panel: ProjectPanelTab, replace = false, source: PanelNavSource = "user") => {
      if (source === "user") setPanelFollowMode("user");
      setCollapsed(false);
      if (!projectId) return;
      navigate(projectViewPath(projectId, { kind: "panel", panel, sessionId }), {
        replace,
      });
    },
    [projectId, sessionId, navigate],
  );

  const resumeAgentFollow = useCallback(() => {
    setPanelFollowMode("following");
    const suggestion = latestSuggestionRef.current;
    if (!suggestion) return;
    openPanel(suggestion.tab, true, "agent");
    if (suggestion.expanded === false) setCollapsed(true);
    else setCollapsed(false);
  }, [openPanel]);

  const closePage = (id: string) => {
    setPanelFollowMode("user");
    setPages((previous) => previous.filter((item) => item.id !== id));
    if (id !== activePage || !projectId) return;
    navigate(
      projectViewPath(projectId, {
        kind: "panel",
        panel: lastPanelTabRef.current,
        sessionId,
      }),
      { replace: true },
    );
  };

  const pageLabel = (page: PanelPageState): string => {
    if (page.kind === "runs") return "测试运行";
    if (page.kind === "testCases") return "测试用例";
    if (page.kind === "insights") return "洞察";
    if (page.kind === "activity") return "活动日志";
    if (page.kind === "settings") return "设置";
    return page.label ?? "运行";
  };

  useEffect(() => {
    if (!projectId) {
      setPagesReady(true);
      return;
    }
    try {
      const raw = sessionStorage.getItem(`reintest:pages:${projectId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as PanelPageState[];
        if (Array.isArray(parsed) && parsed.length) setPages(parsed);
      }
    } catch {
      // ignore malformed state
    }
    setPagesReady(true);
  }, [projectId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 9000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!projectId || !pagesReady) return;
    try {
      sessionStorage.setItem(`reintest:pages:${projectId}`, JSON.stringify(pages));
    } catch {
      // ignore storage failures
    }
  }, [pages, projectId, pagesReady]);

  useEffect(() => {
    if (view.kind === "panel") lastPanelTabRef.current = view.panel;
  }, [view]);

  useEffect(() => {
    if (activePage) setCollapsed(false);
  }, [activePage]);

  // 直接访问/刷新某个页面时，把它补进打开的 tab 列表。
  useEffect(() => {
    if (!projectId || !pagesReady) return;
    const page = panelPageFromView(view);
    if (!page) return;
    setPages((previous) =>
      previous.some((item) => item.id === page.id) ? previous : [...previous, page],
    );
  }, [projectId, pagesReady, view]);

  const renderActivePage = () => {
    if (view.kind === "settings") {
      return (
        <ProjectSettingsPanel
          projectId={projectId}
          projectName={projectName}
          tab={view.settingsTab ?? "general"}
          onTabChange={(settingsTab) =>
            openPage({ id: "settings", kind: "settings", settingsTab })
          }
          onEnvironmentsChanged={() => setEnvironmentRefresh((value) => value + 1)}
          onEnvironmentActivated={changeEnvironment}
        />
      );
    }
    if (view.kind === "activity") {
      return <ProjectActivityPanel projectId={projectId} />;
    }
    if (view.kind === "insights") {
      return <InsightsPanel projectId={projectId} />;
    }
    if (view.kind === "testCases") {
      return (
        <TestCasesPanel
          projectId={projectId}
          running={applyBusy}
          environments={environments}
          environmentId={applyEnvironmentId}
          onEnvironmentChange={changeEnvironment}
          onRequestEnvironment={requestRunEnvironment}
          onOpenRun={(runId, createdAt) =>
            openPage({
              id: `run:${runId}`,
              kind: "run",
              runId,
              label: `运行 · ${new Date(createdAt).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}`,
            })
          }
          onEditPlan={() => {
            setPlanEditorRequest((value) => value + 1);
            openPanel("plan");
          }}
          onRunAll={() =>
            void handleApplyPlan(true, realPlanVersionId, undefined, true)
          }
          onAddTests={() =>
            onSend("请为这个项目补充更多测试用例，覆盖还没测到的关键路径和边界情况")
          }
          onOpenCase={(caseKey, title) =>
            openPage({
              id: `case:${caseKey}`,
              kind: "testCase",
              caseKey,
              label: title,
            })
          }
        />
      );
    }
    if (view.kind === "testCase") {
      return (
        <TestCasePanel
          projectId={projectId}
          caseKey={view.caseKey}
          caseTab={view.caseTab}
          runId={view.runId}
          onCaseTabChange={(caseTab) =>
            openPage({
              id: view.runId
                ? `case:${view.caseKey}:${view.runId}`
                : `case:${view.caseKey}`,
              kind: "testCase",
              caseKey: view.caseKey,
              caseTab,
              runId: view.runId,
            })
          }
          environmentId={applyEnvironmentId}
          onDeleted={() => closePage(activePage ?? "")}
          onOpenRun={(runId, createdAt) =>
            openPage({
              id: `run:${runId}`,
              kind: "run",
              runId,
              label: `运行 · ${new Date(createdAt).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}`,
            })
          }
        />
      );
    }
    if (view.kind === "runs") {
      return (
        <RunsPanel
          projectId={projectId}
          onOpenRun={(runId, createdAt) =>
            openPage({
              id: `run:${runId}`,
              kind: "run",
              runId,
              label: `运行 · ${new Date(createdAt).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}`,
            })
          }
        />
      );
    }
    if (view.kind !== "run") return null;
    return (
      <RunErrorBoundary key={view.runId}>
        <RunPanel
          runId={view.runId}
          onOpenCase={(caseKey, title) =>
            openPage({
              id: `case:${caseKey}:${view.runId}`,
              kind: "testCase",
              caseKey,
              runId: view.runId,
              label: title,
            })
          }
        />
      </RunErrorBoundary>
    );
  };

  const isRealSession = !isPreview && mode === "session" && Boolean(sessionId);

  const handleSlashCommand = (command: SlashCommand) => {
    // 与 TestSprite 一致：选中指令后先放入输入框作为指令 token，允许补充
    // 参数（如 /plan 结算页）后再发送，不会在选中菜单项时立即执行。
    setValue(`/${command.name} `);
  };

  const submitMessage = async (
    raw: string,
    attachments: ComposerAttachment[],
    repo: string | null = composerRepo,
    commandMeta?: { command?: string; commandArgs?: string },
  ) => {
    const fullText = withAttachments(raw, attachments, repo);
    const optimisticId = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const baseSeq = events.reduce((max, event) => Math.max(max, event.seq), 0);
    if (isRealSession) {
      setOptimisticSends((previous) => [
        ...previous,
        { id: optimisticId, raw, fullText, attachments, repo, status: "sending", baseSeq },
      ]);
    }
    let ok = false;
    try {
      const result = await onSend(fullText, {
        ...(attachments.length
          ? {
              documents: attachments.map((item) => ({
                name: item.name,
                path: item.path,
              })),
            }
          : {}),
        ...(repo ? { repoFullName: repo } : {}),
        ...(commandMeta?.command ? { command: commandMeta.command } : {}),
        ...(commandMeta?.commandArgs !== undefined
          ? { commandArgs: commandMeta.commandArgs }
          : {}),
      });
      ok = result !== false;
    } catch {
      ok = false;
    }
    if (!ok) {
      if (isRealSession) {
        setOptimisticSends((previous) =>
          previous.map((item) =>
            item.id === optimisticId ? { ...item, status: "failed" } : item,
          ),
        );
      }
      setSendFailure({ raw, attachments, repo, ...commandMeta });
      setValue(raw);
      setComposerAttachments(attachments);
      setComposerRepo(repo);
      return;
    }
    setSendFailure(null);
    if (isRealSession) {
      setOptimisticSends((previous) =>
        previous.map((item) =>
          item.id === optimisticId ? { ...item, status: "sent" } : item,
        ),
      );
    }
  };

  const retrySend = (
    target?: {
      raw: string;
      attachments: ComposerAttachment[];
      repo?: string | null;
      command?: string;
      commandArgs?: string;
    },
  ) => {
    const pending = target ?? sendFailure;
    if (!pending) return;
    const { raw, attachments, repo, command, commandArgs } = pending;
    const fullText = withAttachments(raw, attachments, repo ?? null);
    setOptimisticSends((previous) =>
      previous.filter(
        (item) => !(item.status === "failed" && item.fullText === fullText),
      ),
    );
    setSendFailure(null);
    setValue((current) => (current.trim() === raw ? "" : current));
    setComposerAttachments((current) =>
      current.length === attachments.length &&
      current.every((item, index) => item.id === attachments[index]?.id)
        ? []
        : current,
    );
    setComposerRepo(repo ?? null);
    void submitMessage(
      raw,
      attachments,
      repo ?? null,
      command ? { command, commandArgs } : undefined,
    );
  };

  useEffect(() => {
    if (!optimisticSends.length) return;
    setOptimisticSends((previous) => {
      const next = visibleOptimisticMessages(previous, events);
      if (next.length === previous.length) return previous;
      // Keep still-pending items from matching events that already arrived
      // (including those just consumed by the removed optimistic bubbles).
      const maxSeq = events.reduce((max, event) => Math.max(max, event.seq), 0);
      return next.map((item) =>
        item.status === "failed"
          ? item
          : { ...item, baseSeq: Math.max(item.baseSeq, maxSeq) },
      );
    });
  }, [events, optimisticSends.length]);
  const isRunning = useMemo(() => {
    let running = false;
    for (const event of events) {
      if (event.type === "run_started") running = true;
      else if (event.type === "run_finished") running = false;
    }
    return running;
  }, [events]);

  const stopRun = useCallback(async () => {
    if (!sessionId || isPreview) return;
    await authFetch(`/api/v1/sessions/${sessionId}/abort`, { method: "POST" }).catch(
      () => undefined,
    );
  }, [sessionId, isPreview]);

  useEffect(() => {
    if (!isRunning) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") void stopRun();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isRunning, stopRun]);
  const pendingState = usePendingAction(isRealSession ? sessionId : undefined, events);
  const activePending = isPreview ? previewPending : pendingState.pending;
  const proposed = activePending?.status === "proposed";
  const confirmPending = proposed && activePending?.kind === "confirm" ? activePending : null;
  const secretPending = proposed && activePending?.kind === "secret" ? activePending : null;
  const questionPending = proposed && activePending?.kind === "question" ? activePending : null;

  useEffect(() => {
    if (!pageMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (pageMenuRef.current && !pageMenuRef.current.contains(event.target as Node)) {
        setPageMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPageMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pageMenuOpen]);

  useEffect(() => {
    if (activePending && activePending.kind === "confirm" && activePending.status === "proposed") {
      setOverrides(toOverrides(activePending));
    }
  }, [activePending]);

  useEffect(() => {
    if (isPreview || !sessionId) return;
    data.setSessionPending(
      sessionId,
      projectId,
      activePending?.status === "proposed" ? activePending.kind : null,
    );
    return () => data.setSessionPending(sessionId, projectId, null);
  }, [isPreview, sessionId, projectId, activePending, data.setSessionPending]);

  const planEventSeq =
    events.filter((event) => event.type === "panel_state").at(-1)?.seq ?? 0;

  useEffect(() => {
    if (isPreview || !projectId) return;
    void (async () => {
      const planQuery = sessionId
        ? `?sessionId=${encodeURIComponent(sessionId)}`
        : "";
      const response = await authFetch(
        `/api/v1/projects/${projectId}/plan${planQuery}`,
      );
      if (!response.ok) return;
      const data = (await response.json()) as {
        planVersionId?: string | null;
        status?: string | null;
        strategy?: { categories?: Array<{ slug: string; name: string }> } | null;
        diff?: {
          added: number;
          changed: number;
          removed: number;
          unchanged: number;
        } | null;
        hasAppliedBaseline?: boolean;
        cases?: Array<{
          categorySlug?: string | null;
          caseKey: string;
          title: string;
          priority?: string | null;
          description?: string | null;
          change?: "added" | "changed" | "unchanged" | null;
          steps?: Array<{ type: string; description: string }>;
        }>;
      };
      setRealPlanVersionId(data.planVersionId ?? null);
      setRealPlanStatus(data.status ?? null);
      setRealPlanDiff(data.diff ?? null);
      setPlanHasAppliedBaseline(
        typeof data.hasAppliedBaseline === "boolean"
          ? data.hasAppliedBaseline
          : data.diff != null,
      );
      const names = new Map<string, string>();
      for (const category of data.strategy?.categories ?? []) {
        names.set(category.slug, category.name);
      }
      const groups = new Map<string, PlanGroup>();
      for (const category of data.strategy?.categories ?? []) {
        groups.set(category.slug, {
          title: category.name,
          slug: category.slug,
          cases: [],
          isNew: true,
        });
      }
      for (const testCase of data.cases ?? []) {
        const slug = testCase.categorySlug ?? "plan";
        const group =
          groups.get(slug) ??
          { title: names.get(slug) ?? slug, slug, cases: [], isNew: true };
        const priority = (testCase.priority ?? "Medium") as PlanGroup["cases"][number]["priority"];
        group.cases.push({
          key: testCase.caseKey,
          title: testCase.title,
          priority,
          steps: testCase.steps?.length ?? 0,
          isNew: true,
          goal: testCase.description ?? undefined,
          stepList: testCase.steps,
          change: testCase.change ?? undefined,
        });
        groups.set(slug, group);
      }
      setRealPlan([...groups.values()]);
    })();
  }, [projectId, sessionId, isPreview, planEventSeq, planRefresh]);

  useEffect(() => {
    const last = [...events].reverse().find((event) => event.type === "panel_state");
    if (!last || last.seq <= panelSeqRef.current) return;
    panelSeqRef.current = last.seq;
    const tab = last.payload.tab;
    const expanded =
      typeof last.payload.expanded === "boolean"
        ? last.payload.expanded
        : undefined;
    const validTab =
      tab === "setup" || tab === "exploration" || tab === "plan"
        ? tab
        : null;
    if (validTab) {
      latestSuggestionRef.current = { tab: validTab, expanded, seq: last.seq };
    } else if (expanded !== undefined) {
      latestSuggestionRef.current = {
        tab: latestSuggestionRef.current?.tab ?? panelTab,
        expanded,
        seq: last.seq,
      };
    }
    // Once the user manually controls the panel, Agent suggestions never steal
    // focus; they are kept in latestSuggestionRef for an explicit resume.
    if (panelFollowMode !== "following") return;
    if (validTab) openPanel(validTab, true, "agent");
    if (expanded === false) setCollapsed(true);
    if (expanded === true) setCollapsed(false);
  }, [events, openPanel, panelFollowMode, panelTab]);

  const displayPlan = isPreview ? plan : realPlan;

  const watchExecution = (executionId: string) => {
    const noticeId = `run-${executionId}`;
    setNotices((prev) => [
      ...prev.filter((item) => item.id !== noticeId),
      { id: noticeId, text: "测试运行已开始…" },
    ]);
    const tick = async (): Promise<boolean> => {
      const response = await authFetch(`/api/v1/executions/${executionId}`);
      if (!response.ok) return false;
      const body = (await response.json()) as {
        execution: { status: string };
        cases: Array<{ status: string }>;
      };
      if (body.execution.status !== "completed" && body.execution.status !== "failed") {
        return false;
      }
      const passed = body.cases.filter((item) => item.status === "passed").length;
      const failed = body.cases.filter((item) => item.status === "failed").length;
      setNotices((prev) =>
        prev.map((item) =>
          item.id === noticeId
            ? {
                ...item,
                text: `运行完成 · ${passed} 通过${failed ? ` · ${failed} 失败` : ""}`,
                href: `/projects/${projectId}/runs/${executionId}`,
                label: "查看运行",
              }
            : item,
        ),
      );
      return true;
    };
    void tick();
    const timer = window.setInterval(() => {
      void tick().then((done) => {
        if (done) window.clearInterval(timer);
      });
    }, 4000);
  };

  const handleApplyPlan = async (
    run: boolean,
    versionId = realPlanVersionId,
    caseKeys?: string[],
    chooseEnvironment = false,
    requestedLabel?: string,
  ) => {
    if (!projectId || !versionId || applyBusy) return;
    const requestedKeys =
      requestedLabel ??
      (caseKeys?.length
        ? `${caseKeys.length} selected`
        : `all ${realPlan.reduce((sum, group) => sum + group.cases.length, 0)}`);
    const environmentId =
      run && chooseEnvironment
        ? await requestRunEnvironment(`Run ${requestedKeys}`)
        : applyEnvironmentId || environments[0]?.id || "";
    if (run && !environmentId) {
      setToast({
        id: `apply-environment-${Date.now()}`,
        text: "请先在测试用例或编辑测试计划页面选择测试环境",
      });
      return;
    }
    setApplyBusy(true);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}/plan/apply`, {
        method: "POST",
        body: JSON.stringify({
          planVersionId: versionId,
          run,
          ...(run && environmentId ? { environmentId } : {}),
          ...(caseKeys?.length ? { caseKeys } : {}),
        }),
      });
      if (!response.ok) {
        let detail = String(response.status);
        try {
          const body = (await response.json()) as { error?: string };
          if (body.error) detail = body.error;
        } catch {
          // keep status code
        }
        setToast({
          id: `apply-error-${Date.now()}`,
          text: `应用计划失败：${detail}`,
        });
        return;
      }
      const data = (await response.json()) as {
        executionId?: string | null;
        cases?: Array<{ caseKey: string }>;
      };
      if (environmentId) {
        setApplyEnvironmentId(environmentId);
        if (sessionId && !isPreview) {
          void authFetch(`/api/v1/sessions/${sessionId}/environment`, {
            method: "PATCH",
            body: JSON.stringify({ environmentId }),
          }).catch(() => undefined);
        }
      }
      setToast({
        id: `apply-${Date.now()}`,
        text: data.executionId ? "计划已应用，测试开始运行" : "计划已应用",
        href: data.executionId
          ? `/projects/${projectId}/runs/${data.executionId}`
          : undefined,
        label: "查看运行",
      });
      if (data.executionId) {
        watchExecution(data.executionId);
        openPage({
          id: `run:${data.executionId}`,
          kind: "run",
          runId: data.executionId,
          label: `运行 · ${new Date().toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
          })}`,
        });
      } else {
        const count = data.cases?.length ?? 0;
        setNotices((prev) => [
          ...prev,
          {
            id: `plan-${Date.now()}`,
            text: `已保存 ${count} 条测试用例，Agent 正在总结…`,
            href: projectViewPath(projectId!, {
              kind: "panel",
              panel: "plan",
              sessionId,
            }),
            label: "查看计划",
          },
        ]);
      }
      setDismissedPlanVersions((previous) =>
        previous.includes(versionId) ? previous : [...previous, versionId],
      );
      setPlanRefresh((value) => value + 1);
      window.dispatchEvent(new Event("reintest:project-updated"));
      if (sessionId && !isPreview) {
        void authFetch(`/api/v1/sessions/${sessionId}/internal-message`, {
          method: "POST",
          body: JSON.stringify({
            text: data.executionId
              ? "测试计划已应用并开始运行。运行结束后请根据结果分析失败原因并给出下一步建议。"
              : "测试计划已应用（尚未运行）。请基于本次会话已有的真实探索证据，用中文直接总结，不要重复调用工具：1）你手动验证过的关键事实；2）需要用户确认的注意事项；3）已应用的测试计划（按用例集列出用例名与优先级）；4）按用户要求没有覆盖的内容；5）下一步可以做什么。",
          }),
        }).catch(() => undefined);
      }
    } finally {
      setApplyBusy(false);
    }
  };

  /**
   * Deterministic handlers for /setup, /plan, /run, /failures and /new.
   * /run and /failures reuse the platform's plan-apply/run and heal APIs
   * instead of asking the model to interpret slash text; /setup and /plan
   * send a canonical task prompt plus traceable command metadata.
   */
  const executeSlashCommand = async (
    command: SlashCommand,
    args: string,
    attachments: ComposerAttachment[],
    repo: string | null,
  ) => {
    if (isPreview || !projectId) {
      setToast({ id: `cmd-preview-${Date.now()}`, text: "预览模式不可执行指令" });
      return;
    }

    if (command.name === "new") {
      if (!sessionId) {
        setToast({ id: `cmd-new-${Date.now()}`, text: "当前已经是新会话" });
        return;
      }
      const firstMessage = args.trim();
      if (!firstMessage && !attachments.length && !repo) {
        setComposerAttachments([]);
        setComposerRepo(null);
        setValue("");
        navigate(`/projects/${projectId}`);
        return;
      }
      try {
        const createdResponse = await authFetch(
          `/api/v1/projects/${projectId}/sessions`,
          {
            method: "POST",
            body: JSON.stringify(
              firstMessage ? { title: firstMessage.slice(0, 200) } : {},
            ),
          },
        );
        if (!createdResponse.ok) throw new Error(String(createdResponse.status));
        const created = (await createdResponse.json()) as { id: string };
        const text = withAttachments(firstMessage, attachments, repo);
        const messageResponse = await authFetch(
          `/api/v1/sessions/${created.id}/messages`,
          {
            method: "POST",
            body: JSON.stringify({
              text,
              ...(attachments.length
                ? {
                    documents: attachments.map((item) => ({
                      name: item.name,
                      path: item.path,
                    })),
                  }
                : {}),
              ...(repo ? { repoFullName: repo } : {}),
            }),
          },
        );
        if (!messageResponse.ok) {
          setToast({
            id: `cmd-new-${Date.now()}`,
            text: "新会话已创建，但首条消息发送失败，请重试",
          });
        }
        setComposerAttachments([]);
        setComposerRepo(null);
        navigate(`/projects/${projectId}/sessions/${created.id}`);
      } catch {
        setToast({ id: `cmd-new-${Date.now()}`, text: "创建新会话失败，请稍后重试" });
      }
      return;
    }

    if (command.name === "setup" || command.name === "plan") {
      if (isRunning) {
        setToast({
          id: `cmd-busy-${Date.now()}`,
          text: "Agent 正在运行，请先停止或等待完成后重试",
        });
        return;
      }
      const prompt = buildSlashCommandPrompt(command.name, args);
      await submitMessage(prompt, attachments, repo, {
        command: command.name,
        commandArgs: args,
      });
      return;
    }

    if (command.name === "run") {
      if (applyBusy) {
        setToast({ id: `cmd-run-${Date.now()}`, text: "正在应用测试计划，请稍候" });
        return;
      }
      try {
        const planQuery = sessionId
          ? `?sessionId=${encodeURIComponent(sessionId)}`
          : "";
        const response = await authFetch(
          `/api/v1/projects/${projectId}/plan${planQuery}`,
        );
        if (!response.ok) throw new Error(String(response.status));
        const planData = (await response.json()) as {
          planVersionId?: string | null;
          cases?: Array<{ caseKey: string }>;
        };
        if (
          !planData.planVersionId ||
          !Array.isArray(planData.cases) ||
          planData.cases.length === 0
        ) {
          setToast({
            id: `cmd-run-${Date.now()}`,
            text: "还没有可运行的测试计划，请先使用 /plan 规划测试",
          });
          openPanel("plan", false, "agent");
          return;
        }
        await handleApplyPlan(
          true,
          planData.planVersionId,
          undefined,
          true,
          `all ${planData.cases.length}`,
        );
      } catch {
        setToast({ id: `cmd-run-${Date.now()}`, text: "读取测试计划失败，请稍后重试" });
      }
      return;
    }

    if (command.name === "failures") {
      try {
        const listResponse = await authFetch(
          `/api/v1/projects/${projectId}/executions?limit=20`,
        );
        if (!listResponse.ok) throw new Error(String(listResponse.status));
        const runs = (await listResponse.json()) as Array<{
          id: string;
          status: string;
          failed: number;
        }>;
        const terminal = (status: string) =>
          !["queued", "running", "pending"].includes(status);
        const targetRun =
          runs.find((run) => run.failed > 0 && terminal(run.status)) ??
          runs.find((run) => run.failed > 0);
        if (!targetRun) {
          setToast({
            id: `cmd-failures-${Date.now()}`,
            text: "最近的运行没有失败用例，无需分析",
          });
          openPage({ id: "runs", kind: "runs" }, "agent");
          return;
        }
        const needle = args.trim();
        let caseKeys: string[] | undefined;
        if (needle) {
          const detailResponse = await authFetch(
            `/api/v1/executions/${targetRun.id}`,
          );
          if (!detailResponse.ok) throw new Error(String(detailResponse.status));
          const detail = (await detailResponse.json()) as {
            cases?: Array<{
              caseKey: string;
              title?: string | null;
              status: string;
            }>;
          };
          const lower = needle.toLowerCase();
          const matched = (detail.cases ?? []).filter(
            (item) =>
              item.status === "failed" &&
              (item.caseKey.toLowerCase().includes(lower) ||
                (item.title ?? "").toLowerCase().includes(lower)),
          );
          if (!matched.length) {
            setToast({
              id: `cmd-failures-${Date.now()}`,
              text: `未找到匹配的失败用例：${needle}`,
            });
            return;
          }
          caseKeys = matched.map((item) => item.caseKey);
        }
        const callHeal = (includeSession: boolean) =>
          authFetch(`/api/v1/executions/${targetRun.id}/heal`, {
            method: "POST",
            body: JSON.stringify({
              ...(includeSession && sessionId ? { sessionId } : {}),
              ...(caseKeys?.length ? { caseKeys } : {}),
            }),
          });
        let response = await callHeal(true);
        if (response.status === 404) {
          const errorBody = (await response
            .clone()
            .json()
            .catch(() => null)) as { error?: string } | null;
          if (errorBody?.error === "session_not_found") {
            response = await callHeal(false);
          }
        }
        const body = (await response.json().catch(() => null)) as
          | {
              status?: string;
              sessionId?: string;
              caseKeys?: string[];
              error?: string;
            }
          | null;
        if (!response.ok) {
          const message =
            body?.error === "no_failed_cases"
              ? "这次运行没有可修复的失败用例"
              : body?.error === "forbidden"
                ? "没有权限分析失败用例"
                : "无法启动失败分析，请稍后重试";
          setToast({ id: `cmd-failures-${Date.now()}`, text: message });
          return;
        }
        if (body?.status === "in_progress") {
          setToast({
            id: `cmd-failures-${Date.now()}`,
            text: "这些失败用例已有修复在进行中",
          });
          return;
        }
        const count = body?.caseKeys?.length ?? 0;
        setToast({
          id: `cmd-failures-${Date.now()}`,
          text: count
            ? `已开始分析 ${count} 条失败用例，Agent 正在处理`
            : "已开始分析失败用例，Agent 正在处理",
        });
        if (body?.sessionId && body.sessionId !== sessionId) {
          navigate(`/projects/${projectId}/sessions/${body.sessionId}`);
        }
      } catch {
        setToast({ id: `cmd-failures-${Date.now()}`, text: "分析失败用例失败，请稍后重试" });
      }
      return;
    }
  };

  const updateOverride = (field: keyof ConfirmOverrides, next: string) => {
    setOverrides((previous) => ({ ...previous, [field]: next }));
  };

  const updateTestAccount = (
    field: "username" | "loginUrl",
    next: string,
  ) => {
    setOverrides((previous) => ({
      ...previous,
      testAccount: { ...previous.testAccount, [field]: next },
    }));
  };

  const handleConfirm = async () => {
    if (isPreview) {
      setPreviewPending(null);
      return;
    }
    const response = await pendingState.confirm(overrides);
    if (!response) return;
    setEnvironment(response.environment);
    if (response.environment) {
      const created = response.environment;
      setEnvironments((previous) => {
        const index = previous.findIndex(
          (item) =>
            (created.id && item.id === created.id) || item.name === created.name,
        );
        if (index === -1) return [...previous, created];
        const next = [...previous];
        next[index] = created;
        return next;
      });
    }
    setConfirmedProject(response.project);
    setOverrides({});
    await data.reloadProjects().catch(() => {});
    setToast({
      id: `created-${response.project.id}`,
      text: `项目「${response.project.name}」已创建`,
      href: `/projects/${response.project.id}`,
      label: "打开项目",
    });
  };

  const handleReject = async () => {
    if (isPreview) {
      setPreviewPending(null);
      return;
    }
    const response = await pendingState.reject();
    if (!response) return;
    setNotices((previous) => [
      ...previous,
      { id: `rejected-${response.pendingAction.id}`, text: "项目创建已拒绝" },
    ]);
  };

  const handleAnswer = async (payload: AnswerPayload) => {
    if (isPreview) {
      setPreviewPending(null);
      return;
    }
    const response = await pendingState.answer(payload);
    if (!response) return;
  };

  const handleSecret = async (payload: SecretPayload) => {
    if (isPreview) {
      setPreviewPending(null);
      return;
    }
    const response = await pendingState.submitSecret(payload);
    if (!response) return;
    setEnvironmentRefresh((value) => value + 1);
    setToast({ id: `secret-${Date.now()}`, text: "测试账号凭据已加密保存" });
  };

  useEffect(() => {
    setConfirmedProject(null);
    setEnvironment(isPreview ? { name: "Default", baseUrl: "https://example.com/" } : null);
    setEnvironments(
      isPreview ? [{ name: "Default", baseUrl: "https://example.com/" }] : [],
    );
    setApplyEnvironmentId("");
  }, [projectId, isPreview]);

  useEffect(() => {
    if (!applyEnvironmentId || !sessionId || isPreview) return;
    void authFetch(`/api/v1/sessions/${sessionId}/environment`, {
      method: "PATCH",
      body: JSON.stringify({ environmentId: applyEnvironmentId }),
    }).catch(() => undefined);
  }, [applyEnvironmentId, sessionId, isPreview]);

  useEffect(() => {
    if (!projectId || isPreview) return;
    void (async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/environments`);
      if (!response.ok) return;
      const rows = (await response.json()) as EnvironmentOption[];
      setEnvironmentCount(rows.length);
      setEnvironments(rows);
      setApplyEnvironmentId((current) =>
        current && rows.some((row) => row.id === current)
          ? current
          : (rows[0]?.id ?? ""),
      );
      if (rows[0])
        setEnvironment({ id: rows[0].id, name: rows[0].name, baseUrl: rows[0].baseUrl });
    })();
  }, [projectId, isPreview, environmentRefresh]);

  useEffect(() => {
    if (!projectId || isPreview) return;
    let cancelled = false;
    void (async () => {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/test-cases`,
      );
      if (!response.ok) return;
      const body = (await response.json()) as {
        cases?: Array<{
          caseKey: string;
          title?: string | null;
          status: string;
        }>;
      };
      const cases = body.cases ?? [];
      if (cancelled) return;
      const passed = cases.filter((item) =>
        ["passed", "success", "succeeded"].includes(item.status),
      ).length;
      const failedItems = cases.filter((item) =>
        ["failed", "error"].includes(item.status),
      );
      setLandingStats({
        passed,
        failed: failedItems.length,
        other: Math.max(0, cases.length - passed - failedItems.length),
        total: cases.length,
        failedCases: failedItems.slice(0, 2).map((item) => ({
          caseKey: item.caseKey,
          title: item.title || item.caseKey,
        })),
      });
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId, isPreview]);

  useEffect(() => {
    if (!projectId) return;
    void (async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/repo`);
      if (response.ok) {
        const data = (await response.json()) as {
          repoFullName?: string;
          summary?: Record<string, unknown>;
        };
        setRepoSummary(
          data.summary
            ? { repoFullName: data.repoFullName ?? "", ...data.summary }
            : null,
        );
      }
    })();
  }, [projectId, environmentRefresh]);

  // Agents write environments and project context without emitting dedicated
  // UI events. Refresh on relevant session events, window focus and a slow
  // poll so the setup panel never shows stale data.
  const projectDataEventSeq =
    events
      .filter(
        (event) =>
          event.type === "tool_end" ||
          event.type === "pending_result" ||
          event.type === "run_finished" ||
          event.type === "agent_run_finished",
      )
      .at(-1)?.seq ?? 0;
  useEffect(() => {
    if (!projectId || isPreview || !projectDataEventSeq) return;
    setEnvironmentRefresh((value) => value + 1);
  }, [projectId, isPreview, projectDataEventSeq]);

  useEffect(() => {
    if (!projectId || isPreview) return;
    const refresh = () => setEnvironmentRefresh((value) => value + 1);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 5000);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("reintest:project-updated", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("reintest:project-updated", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [projectId, isPreview]);

  const changeEnvironment = useCallback(
    (environmentId: string) => {
      setApplyEnvironmentId(environmentId);
      if (environmentId && sessionId && !isPreview) {
        void authFetch(`/api/v1/sessions/${sessionId}/environment`, {
          method: "PATCH",
          body: JSON.stringify({ environmentId }),
        }).catch(() => undefined);
      }
    },
    [sessionId, isPreview],
  );

  // Every run entry point goes through here when a project has more than one
  // environment, so the environment is an explicit choice rather than an
  // invisible default. The same selection is written to the agent session so
  // discovery/planner/generator see the URL, variables and test account.
  const requestRunEnvironment = useCallback(
    (title: string): Promise<string | null> => {
      const id = applyEnvironmentId || environments[0]?.id || "";
      if (!isPreview && environments.length > 0) {
        return new Promise<string | null>((resolve) => {
          setEnvironmentRequest({ title, resolve });
        });
      }
      if (!id) {
        setToast({
          id: `environment-missing-${Date.now()}`,
          text: "这个项目还没有测试环境，请先在设置里添加环境",
        });
        return Promise.resolve(null);
      }
      return Promise.resolve(id);
    },
    [applyEnvironmentId, environments, isPreview],
  );

  const openRepoPicker = async () => {
    setRepoPickerOpen(true);
    setRepoBusy(true);
    setRepoError(null);
    try {
      const response = await authFetch("/api/v1/gitea/repos");
      if (!response.ok) throw new Error(`Gitea ${response.status}`);
      setRepos((await response.json()) as GiteaRepoSummary[]);
    } catch (error) {
      setRepoError(error instanceof Error ? error.message : String(error));
    } finally {
      setRepoBusy(false);
    }
  };

  const linkRepo = async (fullName: string) => {
    if (!projectId) return;
    setRepoBusy(true);
    setRepoError(null);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}/repo`, {
        method: "POST",
        body: JSON.stringify({ fullName }),
      });
      if (!response.ok) throw new Error(`关联失败 ${response.status}`);
      const data = (await response.json()) as { summary: Record<string, unknown> };
      setRepoSummary({ repoFullName: fullName, ...data.summary });
      setRepoPickerOpen(false);
      setToast({ id: `repo-${Date.now()}`, text: `已关联代码仓库：${fullName}` });
      window.dispatchEvent(new Event("reintest:project-updated"));
    } catch (error) {
      setRepoError(error instanceof Error ? error.message : String(error));
    } finally {
      setRepoBusy(false);
    }
  };

  const isDraftProject = project?.status === "draft";
  const selectComposerRepo = (fullName: string) => {
    if (isPreview || isDraftProject) {
      setComposerRepo(fullName);
      return;
    }
    void linkRepo(fullName);
  };

  type PlanProposalPayload = {
    planVersionId?: string;
    total?: number;
    version?: number;
    initial?: boolean;
    changes?: number;
    changedCaseKeys?: string[];
  };
  const proposalPayloads = [...events]
    .reverse()
    .filter((event) => event.type === "plan_proposal")
    .map((event) => event.payload as PlanProposalPayload | undefined);
  // Prefer the proposal event for the version the plan API is reporting so
  // changedCaseKeys/version always match that version; preview has no API id.
  const proposalPayload = realPlanVersionId
    ? proposalPayloads.find(
        (payload) => payload?.planVersionId === realPlanVersionId,
      )
    : proposalPayloads[0];
  const planApiTotal = realPlan.reduce(
    (sum, group) => sum + group.cases.length,
    0,
  );
  const planApiChanges = realPlanDiff
    ? realPlanDiff.added + realPlanDiff.changed
    : planApiTotal;
  const activePlanProposal = (() => {
    if (isPreview) {
      const planVersionId = proposalPayload?.planVersionId;
      if (!planVersionId || dismissedPlanVersions.includes(planVersionId)) {
        return null;
      }
      return {
        planVersionId,
        total: Number(proposalPayload?.total ?? 0),
        version: Number(proposalPayload?.version ?? 0),
        changedCaseKeys: Array.isArray(proposalPayload?.changedCaseKeys)
          ? proposalPayload.changedCaseKeys
          : [],
        initial: true,
      };
    }
    // The plan API is the source of truth for whether the current version is
    // still awaiting confirmation. Applied/archived versions must never
    // resurface as pending after a reload just because the transcript still
    // contains an old plan_proposal event.
    if (
      realPlanStatus !== "proposed" ||
      !realPlanVersionId ||
      planApiTotal <= 0 ||
      dismissedPlanVersions.includes(realPlanVersionId)
    ) {
      return null;
    }
    // Initial generation (no applied baseline) confirms the whole new plan;
    // incremental generation confirms only the changed cases.
    const initialPlan =
      planHasAppliedBaseline === false ||
      (planHasAppliedBaseline === null && realPlanDiff === null);
    const total = initialPlan ? planApiTotal : planApiChanges;
    return {
      planVersionId: realPlanVersionId,
      total,
      version: Number(proposalPayload?.version ?? 0),
      changedCaseKeys: Array.isArray(proposalPayload?.changedCaseKeys)
        ? proposalPayload.changedCaseKeys
        : [],
      initial: initialPlan,
    };
  })();

  const rejectPlan = async (planVersionId: string) => {
    if (!projectId) return;
    await authFetch(`/api/v1/projects/${projectId}/plan/reject`, {
      method: "POST",
      body: JSON.stringify({ planVersionId }),
    });
    setDismissedPlanVersions((previous) =>
      previous.includes(planVersionId) ? previous : [...previous, planVersionId],
    );
    setPlanRefresh((value) => value + 1);
    setToast({ id: `reject-${Date.now()}`, text: "已拒绝计划变更" });
    if (sessionId && !isPreview) {
      void authFetch(`/api/v1/sessions/${sessionId}/internal-message`, {
        method: "POST",
        body: JSON.stringify({
          text: "我拒绝了这次计划变更。请说明你打算如何调整计划，等待我的进一步指示。",
        }),
      }).catch(() => undefined);
    }
  };

  const sessionTitle =
    data.sessions.find((item) => item.id === sessionId)?.title ||
    (() => {
      const first = events.find((event) => event.type === "user_message");
      return first ? textFromEvent(first).slice(0, 120) : "新会话";
    })();
  const projectRow = data.projectRows.find((item) => item.id === projectId);
  return (
    <div
      className={`project-main ${collapsed ? "panel-collapsed" : ""} session-mode`}
      style={{ "--chat-width": `${Math.round(chatWidth)}px` } as CSSProperties}
    >
      <div className="chat-column">
        <div className="chat-session-header">
          <span className="chat-session-title">
            {mode === "session" ? sessionTitle : "新建会话"}
          </span>
          <div className="chat-session-actions">
            {collapsed && (
              <button
                type="button"
                className="icon-button ghost"
                title="打开面板"
                aria-label="打开面板"
                onClick={() => setCollapsed(false)}
              >
                <PanelRightOpen size={15} />
              </button>
            )}
          </div>
        </div>
        <div className="project-title">
          <span className="project-glyph large">◈</span>
          <h1>
            {sessionId
              ? data.sessions.find((item) => item.id === sessionId)?.title ?? projectName
              : projectName}
          </h1>
        </div>

        {sendFailure && (
          <div className="global-error" role="alert">
            <span>消息发送失败，请重试。</span>
            <button type="button" className="text-button" onClick={() => retrySend()}>
              重试
            </button>
          </div>
        )}

        {mode === "new" ? (
          <div className="session-landing">
            <div className="session-hero">
              <div className="session-hero-icon">
                <span className="brand-mark">R</span>
              </div>
              <h1 className="session-hero-title">{projectName}</h1>
              <div className="session-hero-stats">
                <span className="hero-stat pass">
                  <CheckCircle2 size={14} /> {landingStats.passed}
                </span>
                <span className="hero-stat fail">
                  <X size={14} /> {landingStats.failed}
                </span>
                <span className="hero-stat skip">
                  <span className="hero-skip-mark" /> {landingStats.other}
                </span>
                <span className="hero-meta">
                  {landingStats.total} 条测试
                  {projectRow?.latestTotal && projectRow?.lastActivity
                    ? ` · 最近运行 ${projectRow.lastActivity}`
                    : ""}
                </span>
              </div>
            </div>
            <Composer
              placeholder="让 Agent 测试一些内容，例如结算流程"
              commands={SLASH_COMMANDS}
              onCommand={handleSlashCommand}
              value={value}
              onChange={setValue}
              model={agentModel || undefined}
              attachments={composerAttachments}
              onUploadFile={(file) => void uploadAttachment(file)}
              onRemoveAttachment={(id) =>
                setComposerAttachments((prev) => prev.filter((item) => item.id !== id))
              }
              repo={composerRepo}
              onRemoveRepo={() => setComposerRepo(null)}
              repos={giteaRepos}
              reposLoading={giteaReposLoading}
              reposError={giteaReposError}
              onLoadRepos={(force) => void loadGiteaRepos(force)}
              onSelectRepo={selectComposerRepo}
              repoMenuSignal={repoMenuSignal}
              onSend={() => {
                if (!value.trim()) return;
                if (looksLikeSecretInput(value)) {
                  setToast({
                    id: `secret-guard-${Date.now()}`,
                    text: SECRET_CHAT_WARNING,
                  });
                  return;
                }
                const text = value.trim();
                const attachments = composerAttachments;
                const repo = composerRepo;
                const command = parseSlashCommand(text);
                if (command) {
                  setComposerAttachments([]);
                  setComposerRepo(null);
                  setValue("");
                  void executeSlashCommand(
                    command,
                    slashCommandArgs(text),
                    attachments,
                    repo,
                  );
                  return;
                }
                setComposerAttachments([]);
                setComposerRepo(null);
                setValue("");
                void submitMessage(text, attachments, repo);
              }}
            />
            <div className="composer-caption">{projectName}</div>
            <SuggestedCards
              passed={landingStats.passed}
              failed={landingStats.failed}
              total={landingStats.total}
              failedCases={landingStats.failedCases}
              lastActivity={
                projectRow?.latestTotal ? projectRow.lastActivity : undefined
              }
              repoName={
                (typeof repoSummary?.repoFullName === "string" &&
                  repoSummary.repoFullName) ||
                composerRepo
              }
              docs={composerAttachments}
              onFailures={() => {
                const command = SLASH_COMMANDS.find(
                  (item) => item.name === "failures",
                );
                if (command) handleSlashCommand(command);
              }}
              onAddRepo={() => setRepoMenuSignal((value) => value + 1)}
              onUploadFile={async (file) => {
                const uploaded = await uploadAttachment(file);
                if (uploaded) {
                  setValue("针对这些描述的内容制定测试计划");
                }
              }}
            />
          </div>
        ) : (
          <>
            {session ? (
              <SessionTranscript session={session} />
            ) : (
              <RealTranscript
                events={events}
                pending={activePending}
                running={isRunning}
                notices={notices}
                optimistic={optimisticSends}
                onRetry={(item) =>
                  retrySend({
                    raw: item.raw,
                    attachments: item.attachments,
                    repo: item.repo ?? null,
                  })
                }
                onViewBrowser={() => openPanel("exploration")}
                onA2UIAction={(action) => {
                  void submitMessage(
                    `[A2UI action] ${JSON.stringify({
                      name: action.name,
                      surfaceId: action.surfaceId,
                      sourceComponentId: action.sourceComponentId,
                      catalogId: action.catalogId,
                      timestamp: action.timestamp ?? new Date().toISOString(),
                      userMessage: action.userMessage,
                      context: action.context ?? {},
                      ...(action.metadata ? { metadata: action.metadata } : {}),
                    })}`,
                    [],
                    null,
                  );
                }}
              />
            )}
            {activePlanProposal && (
              <div className="plan-change-card chat-plan-card">
                <div className="plan-change-title">✳ {activePlanProposal.total} 条测试变更待应用</div>
                <div className="plan-change-sub">
                  来自本次会话的 Agent。应用前现有测试保持不变。
                </div>
                <div className="plan-change-actions">
                  <button
                    className="secondary-button"
                    onClick={() => openPanel("plan")}
                  >
                    查看变更
                  </button>
                  <button
                    className="secondary-button"
                    onClick={() => void rejectPlan(activePlanProposal.planVersionId)}
                  >
                    拒绝
                  </button>
                  <button
                    className="secondary-button"
                    onClick={() => void handleApplyPlan(false, activePlanProposal.planVersionId)}
                  >
                    仅应用
                  </button>
                  <button
                    className="primary-button"
                    onClick={() =>
                      void handleApplyPlan(
                        true,
                        activePlanProposal.planVersionId,
                        activePlanProposal.changedCaseKeys.length
                          ? activePlanProposal.changedCaseKeys
                          : undefined,
                      )
                    }
                  >
                    应用并运行 {activePlanProposal.total} 条测试
                  </button>
                </div>
              </div>
            )}
            {activePending && (
              <div className="pending-dock">
                <PendingCard
                  onActiveQuestion={(questionId) => setActiveQuestionId(questionId)}
                  pending={activePending}
                  busy={isPreview ? false : pendingState.busy}
                  error={isPreview ? null : pendingState.error}
                  overrides={overrides}
                  onReview={() => openPanel("setup")}
                  onConfirm={() => void handleConfirm()}
                  onReject={() => void handleReject()}
                  onAnswer={(payload) => void handleAnswer(payload)}
                  onSubmitSecret={(payload) => void handleSecret(payload)}
                />
              </div>
            )}
            {isRunning && !isPreview && (
              <div className="run-stop-bar">
                <span className="run-stop-hint">Agent 正在运行</span>
                <button type="button" className="text-button run-stop" onClick={() => void stopRun()}>
                  Esc 停止
                </button>
              </div>
            )}
            <div className="composer-disabled-wrap">
              <Composer
                placeholder={
                  activePlanProposal
                    ? "请先处理上方的测试计划变更"
                    : confirmPending
                      ? "请先回答上方卡片"
                      : secretPending
                        ? "请先在安全卡片中保存凭据"
                        : questionPending
                          ? "输入你的回答"
                          : pendingState.resuming
                            ? "Agent 正在继续……"
                            : "让 Agent 继续……"
                }
                running={isRunning}
                onStop={() => void stopRun()}
                commands={SLASH_COMMANDS}
                onCommand={handleSlashCommand}
                disabled={
                  Boolean(confirmPending) ||
                  Boolean(secretPending) ||
                  Boolean(activePlanProposal) ||
                  (!isPreview && pendingState.resuming && !isRunning)
                }
                sendDisabled={!isPreview && (pendingState.busy || pendingState.resuming)}
                value={value}
                onChange={setValue}
                model={agentModel || undefined}
                attachments={composerAttachments}
                onUploadFile={(file) => void uploadAttachment(file)}
                onRemoveAttachment={(id) =>
                  setComposerAttachments((prev) => prev.filter((item) => item.id !== id))
                }
                repo={composerRepo}
                onRemoveRepo={() => setComposerRepo(null)}
                repos={giteaRepos}
                reposLoading={giteaReposLoading}
                reposError={giteaReposError}
                onLoadRepos={(force) => void loadGiteaRepos(force)}
                onSelectRepo={selectComposerRepo}
                onSend={() => {
                  const text = value.trim();
                  if (!text) return;
                  if (looksLikeSecretInput(text)) {
                    setToast({
                      id: `secret-guard-${Date.now()}`,
                      text: SECRET_CHAT_WARNING,
                    });
                    return;
                  }
                  if (questionPending) {
                    const questionId =
                      activeQuestionId ?? readQuestions(questionPending)[0]?.id;
                    if (questionId) {
                      void handleAnswer({ answers: {}, freeText: { [questionId]: text } });
                      setValue("");
                      return;
                    }
                  }
                  const attachments = composerAttachments;
                  const repo = composerRepo;
                  const command = parseSlashCommand(text);
                  if (command) {
                    setComposerAttachments([]);
                    setComposerRepo(null);
                    setValue("");
                    void executeSlashCommand(
                      command,
                      slashCommandArgs(text),
                      attachments,
                      repo,
                    );
                    return;
                  }
                  setComposerAttachments([]);
                  setComposerRepo(null);
                  setValue("");
                  void submitMessage(text, attachments, repo);
                }}
              />
            </div>
            <div className="chat-footer">
              <span>{projectName}</span>
              <span>{agentModel || "Reintest"}</span>
            </div>
          </>
        )}
      </div>

      {!collapsed && (
        <div
          className="panel-splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整对话与右侧面板宽度"
          onPointerDown={startChatResize}
        />
      )}

      <div className="workspace-panel">
        <div className="panel-topbar">
          <div className="panel-tabs">
            <button
              className={`panel-tab icon-only ${panelTab === "setup" && !activePage ? "active" : ""}`}
              title="设置"
              aria-label="设置"
              onClick={() => openPanel("setup")}
            >
              <LayoutGrid size={15} />
            </button>
            <button
              className={`panel-tab icon-only ${panelTab === "exploration" && !activePage ? "active" : ""}`}
              title={isRunning ? "探索，Agent 正在这里工作" : "探索"}
              aria-label="探索"
              onClick={() => openPanel("exploration")}
            >
              <Compass size={15} />
              {isRunning && <span className="tab-live-dot" />}
            </button>
            <button
              className={`panel-tab icon-only ${panelTab === "plan" && !activePage ? "active" : ""}`}
              title="计划"
              aria-label="计划"
              onClick={() => openPanel("plan")}
            >
              <ListTree size={15} />
              {displayPlan.length > 0 && realPlanStatus === "proposed" && (
                <span className="tab-count">
                  +{displayPlan.reduce((n, g) => n + g.cases.length, 0)}
                </span>
              )}
            </button>
            <span className="panel-tabs-divider" />
            <div className="panel-tabs-scroll">
            {pages.map((page, index) => (
              <span
                key={page.id}
                className={`panel-page-tab ${index < 4 ? "panel-page-tab--pinned" : ""} ${activePage === page.id ? "active" : ""}`}
              >
                <button
                  type="button"
                  className="panel-page-label"
                  role="tab"
                  aria-selected={activePage === page.id}
                  onClick={() => openPage(page)}
                >
                  {pageLabel(page)}
                </button>
                <button
                  type="button"
                  className="panel-page-close"
                  aria-label={`关闭 ${pageLabel(page)}`}
                  onClick={() => closePage(page.id)}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            </div>
            <div className="panel-page-menu" ref={pageMenuRef}>
              <button
                className={`panel-tab add-tab ${pageMenuOpen ? "active" : ""}`}
                title="打开页面"
                aria-label="打开页面"
                aria-expanded={pageMenuOpen}
                onClick={() => setPageMenuOpen((open) => !open)}
              >
                <Plus size={14} />
              </button>
              {pageMenuOpen && (
                <div className="page-menu page-menu-right" role="menu">
                  {[
                    {
                      key: "testCases",
                      label: "测试用例",
                      hint: "按使用场景分组的所有测试，以及它们的最新结果。",
                      run: () => openPage({ id: "testCases", kind: "testCases" }),
                    },
                    {
                      key: "testRuns",
                      label: "测试运行",
                      hint: "历史运行。打开一次查看结果或重新运行。",
                      run: () => openPage({ id: "runs", kind: "runs" }),
                    },
                    {
                      key: "insights",
                      label: "洞察",
                      hint: "这个项目的测试进行得如何，以及下一步该做什么。",
                      run: () => openPage({ id: "insights", kind: "insights" }),
                    },
                  ].map((item) => (
                    <button
                      key={item.key}
                      role="menuitem"
                      className="page-menu-item"
                      onClick={() => {
                        item.run();
                        setPageMenuOpen(false);
                      }}
                    >
                      <strong>{item.label}</strong>
                      <span>{item.hint}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="panel-tools">
            {mode === "session" && (
              <button
                type="button"
                className={`panel-follow-toggle ${
                  panelFollowMode === "following" ? "following" : "user"
                }`}
                title={
                  panelFollowMode === "following"
                    ? "正在跟随 Agent 自动切换页签；点击改为由我控制"
                    : "已由我控制页签；点击恢复跟随 Agent"
                }
                aria-pressed={panelFollowMode === "following"}
                onClick={() => {
                  if (panelFollowMode === "following") setPanelFollowMode("user");
                  else resumeAgentFollow();
                }}
              >
                {panelFollowMode === "following" ? (
                  <Sparkles size={13} />
                ) : (
                  <MousePointer2 size={13} />
                )}
                <span>
                  {panelFollowMode === "following" ? "跟随 Agent" : "由我控制"}
                </span>
              </button>
            )}
            <button className="icon-button ghost" title="收起面板" onClick={() => setCollapsed(true)}>
              <PanelRightClose size={15} />
            </button>
          </div>
        </div>

        {activePage &&
          !["runs", "testCases", "insights"].includes(activePage) && (
          <div className="panel-page-chrome">
            <div className="panel-page-nav">
              <button type="button" className="icon-button ghost" disabled title="后退">
                <ChevronLeft size={14} />
              </button>
              <button type="button" className="icon-button ghost" disabled title="前进">
                <ChevronRight size={14} />
              </button>
            </div>
            <button
              type="button"
              className="text-button panel-page-copy"
              onClick={() =>
                void navigator.clipboard?.writeText(window.location.href).catch(() => undefined)
              }
            >
              复制此页链接
            </button>
          </div>
        )}

        <div className="panel-scroll">
        {activePage ? (
          renderActivePage()
        ) : (
        <>
        {panelTab === "setup" && (
          <SetupPanel
            projectId={projectId}
            projectName={projectName}
            project={confirmedProject ?? project}
            pending={activePending}
            overrides={overrides}
            onOverrideChange={updateOverride}
            onTestAccountChange={updateTestAccount}
            environment={environment}
            environments={environments}
            environmentCount={environmentCount}
            refreshKey={environmentRefresh}
            onManageSettings={(tab) =>
              openPage({
                id: "settings",
                kind: "settings",
                settingsTab: tab,
                label: "设置",
              })
            }
            onManageRepo={() => void openRepoPicker()}
            onConfirm={() => void handleConfirm()}
            onReject={() => void handleReject()}
            busy={isPreview ? false : pendingState.busy}
            onEnvironmentsChanged={() => setEnvironmentRefresh((value) => value + 1)}
          />
        )}
        {panelTab === "exploration" && (
          <ExplorationPanel
            events={events}
            sessionId={sessionId}
            repoSummary={repoSummary}
            onAddCode={() => void openRepoPicker()}
            isPreview={isPreview}
          />
        )}
        {panelTab === "plan" && (
          <PlanPanel
            plan={displayPlan}
            planVersionId={isPreview ? null : realPlanVersionId}
            status={isPreview ? "proposed" : realPlanStatus}
            diff={isPreview ? null : realPlanDiff}
            projectId={projectId}
            onChanged={() => setPlanRefresh((value) => value + 1)}
            onNotify={(message) =>
              setToast({ id: `plan-${Date.now()}`, text: message })
            }
            onGroupRemoved={(groupKey) =>
              setRealPlan((previous) =>
                previous.filter(
                  (item) => (item.slug ?? item.title) !== groupKey,
                ),
              )
            }
            editorRequest={planEditorRequest}
            onEditorRequestHandled={clearPlanEditorRequest}
            onApply={(run, keys) =>
              void handleApplyPlan(run, realPlanVersionId, keys, true)
            }
            environments={environments}
            environmentId={applyEnvironmentId}
            onEnvironmentChange={changeEnvironment}
            onPlan={
              activePending
                ? undefined
                : () => {
                    onSend("帮我为这个项目规划测试");
                  }
            }
          />
        )}
        </>
        )}
        </div>
      </div>

      {toast && (
        <div className="app-toast" role="status">
          <span className="app-toast-text">{toast.text}</span>
          {toast.href && (
            <button
              type="button"
              className="text-button app-toast-action"
              onClick={() => navigate(toast.href!)}
            >
              {toast.label ?? "查看"}
            </button>
          )}
          <button
            type="button"
            className="icon-button ghost"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {environmentRequest && (
        <EnvironmentDialog
          title={environmentRequest.title}
          environments={environments}
          initialId={applyEnvironmentId || environments[0]?.id}
          onConfirm={(environmentId) => {
            const request = environmentRequest;
            setEnvironmentRequest(null);
            changeEnvironment(environmentId);
            request.resolve(environmentId);
          }}
          onCancel={() => {
            const request = environmentRequest;
            setEnvironmentRequest(null);
            request.resolve(null);
          }}
        />
      )}

      {repoPickerOpen && (
        <div className="modal-backdrop" onClick={() => setRepoPickerOpen(false)}>
          <div className="repo-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>从 Gitea 添加代码</strong>
              <button className="icon-button" onClick={() => setRepoPickerOpen(false)}>
                <X size={16} />
              </button>
            </div>
            {repoBusy && <div className="modal-empty">正在加载仓库……</div>}
            {repoError && <div className="modal-error">{repoError}</div>}
            {!repoBusy && !repoError && (
              <div className="repo-list">
                {repos.map((repo) => (
                  <button key={repo.fullName} className="repo-option" onClick={() => void linkRepo(repo.fullName)}>
                    <span className="repo-name">{repo.fullName}</span>
                    <span className="repo-meta">{repo.defaultBranch}{repo.private ? " · private" : ""}</span>
                  </button>
                ))}
                {!repos.length && <div className="modal-empty">没有找到仓库。</div>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
