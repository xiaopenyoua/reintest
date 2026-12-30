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
import { useViewParam, CASE_RESULT_TABS, CASE_VIEWS } from "./shared";
import {
  ProjectCaseRow,
  caseBadge,
  CASE_STATUS_LABEL,
  failureFactsFromRun,
} from "./ProjectContextPanels";
import { hostOf } from "../ChatTranscript";

function caseRole(item: ProjectCaseRow | null): string | null {
  if (!item) return null;
  const raw = item as ProjectCaseRow & {
    role?: unknown;
    runSettings?: { role?: unknown } | null;
  };
  if (typeof raw.role === "string" && raw.role.trim()) return raw.role.trim();
  if (typeof raw.runSettings?.role === "string" && raw.runSettings.role.trim()) {
    return raw.runSettings.role.trim();
  }
  return null;
}

export function TestCasePanel({
  projectId,
  caseKey,
  caseTab,
  runId: scopedRunId,
  onCaseTabChange,
  onDeleted,
  onOpenRun,
  environmentId: activeEnvironmentId,
}: {
  projectId?: string;
  caseKey: string;
  caseTab?: ProjectCaseTab;
  runId?: string;
  onCaseTabChange?: (tab: ProjectCaseTab) => void;
  onDeleted: () => void;
  onOpenRun: (runId: string, createdAt: string) => void;
  environmentId?: string;
}) {
  const navigate = useAppNavigate();
  const data = useAppData();
  const [item, setItem] = useState<ProjectCaseRow | null>(null);
  const [environments, setEnvironments] = useState<
    Array<{ id: string; name: string; baseUrl?: string }>
  >([]);
  const [envId, setEnvId] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lists, setLists] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedListId, setSelectedListId] = useState("");
  const [newListName, setNewListName] = useState("");
  const [pickerBusy, setPickerBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState("Medium");
  const [goal, setGoal] = useState("");
  const [steps, setSteps] = useState<
    Array<{ type: "action" | "assertion"; description: string }>
  >([]);
  const [editingStep, setEditingStep] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [runSettings, setRunSettings] = useState<{
    stepTimeoutMs?: number | null;
    device?: string | null;
  } | null>(null);
  const [runSettingsOpen, setRunSettingsOpen] = useState(false);
  const [stepTimeout, setStepTimeout] = useState("");
  const [device, setDevice] = useState("inherit");
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [codeSource, setCodeSource] = useState<"generated_script" | "runtime_trace" | null>(null);
  const [codeGeneratedAt, setCodeGeneratedAt] = useState<string | null>(null);
  const [codeLoading, setCodeLoading] = useState(false);
  const [tab, setTab] = useState<ProjectCaseTab>(caseTab ?? "preview");
  useEffect(() => {
    if (caseTab) setTab(caseTab);
  }, [caseTab]);
  const [resultTab, setResultTab] = useViewParam("result", "analysis", CASE_RESULT_TABS);
  const [view, setView] = useViewParam("view", "replay", CASE_VIEWS);
  const [speed, setSpeed] = useState(1);
  const [latest, setLatest] = useState<{
    runId: string;
    createdAt: string;
    resultId: string;
    status: string;
    failureSignature: string | null;
    failureError: string | null;
    failureCause: string | null;
    failureFixPrompt: string | null;
    steps: Array<{
      id?: string;
      stepIndex?: number;
      plannedType: string | null;
      actualAction: string | null;
      status: string;
      durationMs: number | null;
      pageUrl?: string | null;
      pageTitle?: string | null;
      screenshotPath?: string | null;
    }>;
    touches?: ExecutionTouch[];
    artifacts: Array<{ id: string; kind: string; resultId?: string | null }>;
  } | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoError, setVideoError] = useState(false);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [activeTouchId, setActiveTouchId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [replayImage, setReplayImage] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<HTMLDivElement | null>(null);
  const replayImageCache = useRef(new Map<string, string>());
  const autoplayedResult = useRef<string | null>(null);
  const [history, setHistory] = useState<
    Array<{
      id: string;
      status: string;
      passed: number;
      failed: number;
      total: number;
      createdAt: string;
      caseStatus: string | null;
    }>
  >([]);

  const load = useCallback(async () => {
    if (!projectId) return;
    const [caseResponse, runResponse, envResponse] = await Promise.all([
      authFetch(`/api/v1/projects/${projectId}/test-cases`),
      authFetch(`/api/v1/projects/${projectId}/executions?limit=3`),
      authFetch(`/api/v1/projects/${projectId}/environments`),
    ]);
    if (envResponse.ok) {
      const rows = (await envResponse.json()) as Array<{
        id: string;
        name: string;
        baseUrl?: string;
      }>;
      setEnvironments(rows);
      setEnvId((current) =>
        current && rows.some((row) => row.id === current)
          ? current
          : activeEnvironmentId && rows.some((row) => row.id === activeEnvironmentId)
            ? activeEnvironmentId
            : (rows[0]?.id ?? ""),
      );
    }
    let found: ProjectCaseRow | null = null;
    if (caseResponse.ok) {
      const body = (await caseResponse.json()) as { cases: ProjectCaseRow[] };
      found = (body.cases ?? []).find((row) => row.caseKey === caseKey) ?? null;
      if (found) {
        setItem(found);
        setTitle(found.title);
        setPriority(found.priority ?? "Medium");
        setGoal(found.description ?? "");
        setRunSettings(found.runSettings ?? null);
        setStepTimeout(
          found.runSettings?.stepTimeoutMs ? String(found.runSettings.stepTimeoutMs) : "",
        );
        setDevice(found.runSettings?.device ?? "inherit");
        setCodeGeneratedAt(found.codeGeneratedAt ?? null);
        setSteps(
          (found.steps ?? []).map((step) => ({
            type: step.type === "assertion" ? "assertion" : "action",
            description: step.description,
          })),
        );
        setEditingStep(null);
      }
    }
    if (scopedRunId) {
      const response = await authFetch(`/api/v1/executions/${scopedRunId}`);
      if (response.ok) {
        const detail = (await response.json()) as {
          execution: { id: string; status: string; createdAt: string };
          cases: Array<{
            id: string;
            caseKey: string;
            status: string;
            failureSignature: string | null;
            failureError?: string | null;
            failureCause?: string | null;
            failureFixPrompt?: string | null;
            steps?: Array<{
              id?: string;
              stepIndex?: number;
              plannedType: string | null;
              actualAction: string | null;
              status: string;
              durationMs: number | null;
              pageUrl?: string | null;
              pageTitle?: string | null;
              screenshotPath?: string | null;
            }>;
            touches?: ExecutionTouch[];
          }>;
          artifacts?: Array<{ id: string; kind: string; resultId?: string | null }>;
        };
        const matched = detail.cases?.find((row) => row.caseKey === caseKey);
        const passedCount = detail.cases?.filter((row) => row.status === "passed").length ?? 0;
        const failedCount = detail.cases?.filter((row) => row.status === "failed").length ?? 0;
        setHistory([
          {
            id: scopedRunId,
            status: detail.execution?.status ?? "",
            passed: passedCount,
            failed: failedCount,
            total: detail.cases?.length ?? 0,
            createdAt: detail.execution?.createdAt ?? new Date().toISOString(),
            caseStatus: matched?.status ?? null,
          },
        ]);
        setLatest(
          matched
            ? {
                runId: scopedRunId,
                createdAt: detail.execution?.createdAt ?? new Date().toISOString(),
                resultId: matched.id,
                status: matched.status,
                failureSignature: matched.failureSignature,
                failureError: matched.failureError ?? null,
                failureCause: matched.failureCause ?? null,
                failureFixPrompt: matched.failureFixPrompt ?? null,
                steps: matched.steps ?? [],
                touches: matched.touches ?? [],
                artifacts: detail.artifacts ?? [],
              }
            : null,
        );
      } else {
        setLatest(null);
      }
      return;
    }
    if (runResponse.ok) {
      const runRows = (await runResponse.json()) as Array<{
        id: string;
        status: string;
        passed?: number;
        failed?: number;
        total?: number;
        createdAt: string;
      }>;
      const details = await Promise.all(
        runRows.slice(0, 3).map(async (run) => {
          const response = await authFetch(`/api/v1/executions/${run.id}`);
          if (!response.ok) return { run, detail: null };
          return {
            run,
            detail: (await response.json()) as {
              cases: Array<{
                id: string;
                caseKey: string;
                status: string;
                failureSignature: string | null;
                failureError?: string | null;
                failureCause?: string | null;
                failureFixPrompt?: string | null;
                steps: Array<{
                  id?: string;
                  stepIndex?: number;
                  plannedType: string | null;
                  actualAction: string | null;
                  status: string;
                  durationMs: number | null;
                  pageUrl?: string | null;
                  pageTitle?: string | null;
                  screenshotPath?: string | null;
                }>;
                touches?: ExecutionTouch[];
              }>;
              artifacts?: Array<{
                id: string;
                kind: string;
                resultId?: string | null;
              }>;
            },
          };
        }),
      );
      setHistory(
        details.map(({ run, detail }) => {
          const matched = detail?.cases.find((row) => row.caseKey === caseKey);
          return {
            id: run.id,
            status: run.status,
            passed: run.passed ?? 0,
            failed: run.failed ?? 0,
            total: run.total ?? 0,
            createdAt: run.createdAt,
            caseStatus: matched?.status ?? null,
          };
        }),
      );
      const candidates = details.filter(({ detail }) =>
        detail?.cases.some((row) => row.caseKey === caseKey),
      );
      // Prefer the newest run where this case actually finished. A freshly
      // started run can contain the case as pending/running with no steps yet;
      // selecting it would hide the previous run's log and evidence.
      const latestEntry =
        candidates.find(({ detail }) => {
          const matchedCase = detail?.cases.find((row) => row.caseKey === caseKey);
          return (
            (matchedCase?.status === "passed" ||
              matchedCase?.status === "failed" ||
              matchedCase?.status === "skipped") &&
            (matchedCase.steps?.length ?? 0) > 0
          );
        }) ??
        candidates.find(({ detail }) => {
          const status = detail?.cases.find((row) => row.caseKey === caseKey)?.status;
          return status === "passed" || status === "failed" || status === "skipped";
        }) ??
        candidates[0];
      const latestDetail = latestEntry?.detail;
      const matched = latestDetail?.cases.find((row) => row.caseKey === caseKey);
      setLatest(
        matched && latestEntry
          ? {
              runId: latestEntry.run.id,
              createdAt: latestEntry.run.createdAt,
              resultId: matched.id,
              status: matched.status,
              failureSignature: matched.failureSignature,
              failureError: matched.failureError ?? null,
              failureCause: matched.failureCause ?? null,
              failureFixPrompt: matched.failureFixPrompt ?? null,
              steps: matched.steps,
              touches: matched.touches ?? [],
              artifacts: latestDetail?.artifacts ?? [],
            }
          : null,
      );
    }
  }, [projectId, caseKey, activeEnvironmentId, scopedRunId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Hydrate the existing generated script when the Code tab is opened, so a
  // passed case does not show an empty code tab even though the runner used a script.
  const codeHydrated = useRef(false);
  useEffect(() => {
    codeHydrated.current = false;
    setGeneratedCode(null);
    setCodeSource(null);
    setCodeGeneratedAt(null);
  }, [caseKey, scopedRunId]);
  useEffect(() => {
    if (tab !== "code") codeHydrated.current = false;
  }, [tab]);
  useEffect(() => {
    if (
      tab !== "code" ||
      !projectId ||
      generatedCode ||
      codeLoading ||
      codeHydrated.current
    ) {
      return;
    }
    codeHydrated.current = true;
    setCodeLoading(true);
    void (async () => {
      try {
        const params = new URLSearchParams();
        if (activeEnvironmentId) params.set("environmentId", activeEnvironmentId);
        if (scopedRunId) params.set("runId", scopedRunId);
        const query = params.toString();
        const response = await authFetch(
          `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}/code${
            query ? `?${query}` : ""
          }`,
        );
        if (!response.ok) return;
        const body = (await response.json()) as {
          code: string | null;
          generatedAt: string | null;
          source?: "generated_script" | "runtime_trace" | null;
        };
        setGeneratedCode(body.code);
        setCodeSource(body.source ?? null);
        setCodeGeneratedAt(body.generatedAt);
      } finally {
        setCodeLoading(false);
      }
    })();
  }, [tab, projectId, caseKey, activeEnvironmentId, scopedRunId, generatedCode, codeLoading]);

  useEffect(() => {
    const artifact = latest?.artifacts.find(
      (entry) => entry.kind === "video" && entry.resultId === latest.resultId,
    );
    if (!artifact || !latest) {
      setVideoUrl(null);
      setVideoError(false);
      return;
    }
    let objectUrl: string | null = null;
    let cancelled = false;
    setVideoError(false);
    void (async () => {
      const response = await authFetch(
        `/api/v1/executions/${latest.runId}/artifacts/${artifact.id}`,
      );
      if (cancelled) return;
      if (!response.ok) {
        setVideoError(true);
        return;
      }
      objectUrl = URL.createObjectURL(await response.blob());
      setVideoUrl(objectUrl);
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [latest]);

  const save = async () => {
    if (!projectId || !item || saving) return;
    setSaving(true);
    try {
      const response = await authFetch(
        `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            title: title.trim() || item.title,
            priority,
            description: goal,
            steps: steps
              .map((step) => ({
                type: step.type,
                description: step.description.trim(),
              }))
              .filter((step) => step.description),
          }),
        },
      );
      if (response.ok) await load();
    } finally {
      setSaving(false);
    }
  };

  const run = async () => {
    if (!projectId) return;
    const selectedEnvironmentId = envId || environments[0]?.id;
    if (!selectedEnvironmentId) return;
    const response = await authFetch(
      `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}/run`,
      {
        method: "POST",
        body: JSON.stringify({ environmentId: selectedEnvironmentId }),
      },
    );
    if (!response.ok) return;
    const body = (await response.json()) as {
      execution: { executionId: string } | null;
    };
    if (body.execution) onOpenRun(body.execution.executionId, new Date().toISOString());
  };

  const remove = async () => {
    if (!projectId) return;
    if (!window.confirm(`确定删除用例「${item?.title ?? caseKey}」吗？`)) return;
    const response = await authFetch(
      `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}`,
      { method: "DELETE" },
    );
    if (response.ok) onDeleted();
  };

  const openPicker = async () => {
    const workspaceId = data.activeWorkspaceId;
    if (!workspaceId) return;
    const response = await authFetch(
      `/api/v1/test-lists?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
    if (!response.ok) return;
    const rows = (await response.json()) as Array<{ id: string; name: string }>;
    setLists(rows);
    setSelectedListId(rows[0]?.id ?? "");
    setNewListName("");
    setPickerOpen(true);
  };

  const addToExistingList = async () => {
    if (!projectId || !selectedListId || pickerBusy) return;
    setPickerBusy(true);
    try {
      const response = await authFetch(`/api/v1/test-lists/${selectedListId}/items`, {
        method: "POST",
        body: JSON.stringify({ items: [{ projectId, caseKey }] }),
      });
      if (response.ok) {
        setMessage("已加入测试列表");
        setPickerOpen(false);
      }
    } finally {
      setPickerBusy(false);
    }
  };

  const createListWithCase = async () => {
    const workspaceId = data.activeWorkspaceId;
    const name = newListName.trim();
    if (!workspaceId || !projectId || !name || pickerBusy) return;
    setPickerBusy(true);
    try {
      const response = await authFetch("/api/v1/test-lists", {
        method: "POST",
        body: JSON.stringify({
          workspaceId,
          name,
          items: [{ projectId, caseKey }],
        }),
      });
      if (response.ok) {
        setMessage(`已创建列表「${name}」并加入该用例`);
        setPickerOpen(false);
      }
    } finally {
      setPickerBusy(false);
    }
  };

  const saveRunSettings = async () => {
    if (!projectId || settingsSaving) return;
    setSettingsSaving(true);
    try {
      const existingRunSettings = (item?.runSettings ?? null) as
        | { role?: string | null }
        | null;
      const settings = {
        stepTimeoutMs: stepTimeout.trim() ? Number(stepTimeout) : null,
        device,
        ...(typeof existingRunSettings?.role === "string" && existingRunSettings.role.trim()
          ? { role: existingRunSettings.role.trim() }
          : {}),
      };
      const response = await authFetch(
        `/api/v1/projects/${projectId}/test-cases/${encodeURIComponent(caseKey)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ runSettings: settings }),
        },
      );
      if (!response.ok) return;
      setRunSettings(settings);
      setRunSettingsOpen(false);
    } finally {
      setSettingsSaving(false);
    }
  };

  // Playback steps follow the recorded runtime action trace (like the
  // reference run detail), not the natural-language plan step count: one
  // preview/log entry per observed browser action/assertion.
  const playbackSteps = (() => {
    const touches = [...(latest?.touches ?? [])].sort((a, b) => a.seq - b.seq);
    if (touches.length) {
      return touches.map((touch) => {
        const meta = touch.elementMeta ?? {};
        const plannedType =
          meta.actionType === "assert" || meta.stepType === "assertion"
            ? "assertion"
            : "action";
        const failed = meta.status === "failed";
        return {
          id: touch.id,
          touch,
          stepIndex: typeof meta.stepIndex === "number" ? meta.stepIndex : null,
          plannedType,
          actualAction: touch.action ?? "",
          description:
            meta.stepDescription ||
            touch.action ||
            (typeof meta.stepIndex === "number"
              ? steps[meta.stepIndex]?.description ?? ""
              : ""),
          status: failed ? "failed" : "passed",
          durationMs: null as number | null,
          pageUrl: touch.pageUrl,
          pageTitle: touch.pageTitle,
          screenshotPath: touch.screenshotPath,
        };
      });
    }
    return (latest?.steps ?? []).map((step) => ({
      id: step.id,
      touch: null as ExecutionTouch | null,
      stepIndex: step.stepIndex ?? null,
      plannedType: step.plannedType,
      actualAction: step.actualAction ?? "",
      description:
        (typeof step.stepIndex === "number"
          ? steps[step.stepIndex]?.description
          : "") ??
        step.actualAction ??
        "",
      status: step.status,
      durationMs: step.durationMs,
      pageUrl: step.pageUrl ?? null,
      pageTitle: step.pageTitle ?? null,
      screenshotPath: step.screenshotPath ?? null,
    }));
  })();
  const actionSteps = playbackSteps;
  const actionCount = actionSteps.length;
  const currentAction = actionSteps[Math.min(activeStepIndex, Math.max(actionCount - 1, 0))];
  const activeStepNumber = currentAction?.stepIndex ?? null;
  const stepTouches = (latest?.touches ?? []).filter((touch) =>
    activeStepNumber === null
      ? touch.id === currentAction?.touch?.id
      : touch.elementMeta?.stepIndex === activeStepNumber &&
        Boolean(touch.elementMeta?.actionType),
  );
  const activeTouch =
    currentAction?.touch ??
    stepTouches.find((touch) => touch.id === activeTouchId) ??
    [...stepTouches].reverse().find((touch) => touch.screenshotPath) ??
    stepTouches[stepTouches.length - 1] ??
    null;
  const currentStepDescription =
    activeTouch?.action ??
    currentAction?.actualAction ??
    (activeStepNumber !== null ? steps[activeStepNumber]?.description : "") ??
    "";
  const actionTypeLabel = (value?: string | null) => {
    switch (value) {
      case "click":
        return "点击";
      case "double_click":
        return "双击";
      case "fill":
        return "输入";
      case "type":
        return "输入";
      case "select":
        return "选择";
      case "press":
        return "按键";
      case "check":
        return "勾选";
      case "uncheck":
        return "取消勾选";
      case "upload":
        return "上传";
      case "goto":
        return "打开页面";
      case "assert":
        return "断言";
      default:
        return value || "操作";
    }
  };
  const touchBoxStyle = (touch: ExecutionTouch | null) => {
    const box = touch?.elementMeta?.box;
    if (!box) return null;
    const viewport = touch?.elementMeta?.viewport;
    const vw = Number(viewport?.width) > 0 ? Number(viewport?.width) : 1280;
    const vh = Number(viewport?.height) > 0 ? Number(viewport?.height) : 800;
    const left = Math.max(0, Math.min(100, (box.x / vw) * 100));
    const top = Math.max(0, Math.min(100, (box.y / vh) * 100));
    const width = Math.max(0, Math.min(100 - left, (box.width / vw) * 100));
    const height = Math.max(0, Math.min(100 - top, (box.height / vh) * 100));
    return {
      left: `${left}%`,
      top: `${top}%`,
      width: `${width}%`,
      height: `${height}%`,
    };
  };
  const activeTouchBox = touchBoxStyle(activeTouch);
  const activeTouchCaption = (() => {
    if (!activeTouch) return "";
    const meta = activeTouch.elementMeta;
    const label = meta?.label || meta?.locator || "";
    return `${actionTypeLabel(meta?.actionType)}${label ? ` · ${String(label).slice(0, 100)}` : ""}`;
  })();
  const actionTypeAt = (index: number) => actionSteps[index]?.plannedType ?? null;
  const overallFailed = latest?.status === "failed";
  const failedResultStep = overallFailed
    ? (latest?.steps ?? []).find((step) => step.status === "failed")
    : undefined;
  const failedActionIndex = (() => {
    if (!overallFailed) return -1;
    const failedStepIndex =
      typeof failedResultStep?.stepIndex === "number"
        ? failedResultStep.stepIndex
        : null;
    if (failedStepIndex !== null) {
      const candidates = actionSteps
        .map((step, index) => ({ step, index }))
        .filter(
          ({ step }) =>
            step.stepIndex === failedStepIndex &&
            (failedResultStep?.plannedType === "assertion"
              ? step.plannedType === "assertion"
              : true),
        );
      const failedCandidate = [...candidates]
        .reverse()
        .find(({ step }) => step.status === "failed");
      if (failedCandidate) return failedCandidate.index;
      if (candidates.length) return candidates[candidates.length - 1]!.index;
    }
    return actionSteps.findIndex((step) => step.status === "failed");
  })();
  const isActualFailureIndex = (index: number) =>
    overallFailed && index === failedActionIndex;
  const hasRecording = Boolean(videoUrl);
  const projectTitle = data.projectRows.find((row) => row.id === projectId)?.name;
  const currentPageTitle =
    activeTouch?.pageTitle ?? currentAction?.pageTitle ?? null;
  const currentHost =
    (activeTouch?.pageUrl ? hostOf(activeTouch.pageUrl) : "") ||
    (currentAction?.pageUrl ? hostOf(currentAction.pageUrl) : "") ||
    hostOf(environments.find((environment) => environment.id === envId)?.baseUrl ?? "");
  const deviceLabel =
    runSettings?.device === "desktop"
      ? "Desktop 1920 × 1080"
      : runSettings?.device === "laptop"
        ? "Laptop 1440 × 900"
        : runSettings?.device === "mobile"
          ? "Mobile 390 × 844"
          : "项目默认";
  const environmentLabel =
    environments.find((environment) => environment.id === envId)?.name ?? "default";

  const videoTimeForStep = (index: number) => {
    const durations = actionSteps.map((step) => Math.max(0, step.durationMs ?? 0));
    const totalMs = durations.reduce((sum, value) => sum + value, 0);
    if (totalMs > 0) {
      return durations.slice(0, index).reduce((sum, value) => sum + value, 0) / 1000;
    }
    const video = videoRef.current;
    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      return (video.duration * index) / Math.max(actionCount, 1);
    }
    return 0;
  };

  const selectActionStep = (index: number) => {
    if (!actionCount) return;
    setActiveStepIndex(Math.min(Math.max(index, 0), actionCount - 1));
    setView("replay");
    setPlaying(false);
    if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
  };

  const switchToReplay = () => {
    if (!actionCount) return;
    setView("replay");
    if (activeStepIndex >= actionCount - 1) setActiveStepIndex(0);
    setPlaying(true);
  };

  const goToAdjacentAction = (delta: number) => {
    if (!actionCount) return;
    const next = Math.min(Math.max(activeStepIndex + delta, 0), actionCount - 1);
    const wasRecording = view === "recording";
    setActiveStepIndex(next);
    if (wasRecording) {
      setView("replay");
      setPlaying(true);
      if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
    } else if (next >= actionCount - 1) {
      setPlaying(false);
    }
  };

  const togglePlayback = () => {
    if (view === "recording") {
      switchToReplay();
      return;
    }
    if (playing) {
      setPlaying(false);
      return;
    }
    if (activeStepIndex >= actionCount - 1) setActiveStepIndex(0);
    setPlaying(true);
  };

  const toggleFullscreen = () => {
    const node = playerRef.current;
    if (!node) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void node.requestFullscreen?.().catch(() => undefined);
    }
  };

  useEffect(() => {
    if (!hasRecording && view === "recording") setView("replay");
  }, [hasRecording, view]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = speed;
  }, [speed, view, videoUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (view !== "recording") {
      if (video && !video.paused) video.pause();
      return;
    }
    setPlaying(false);
    if (!video) return;
    video.currentTime = videoTimeForStep(activeStepIndex);
    video.playbackRate = speed;
    void video.play().catch(() => undefined);
    // Only react to view/video changes; step changes in recording mode are driven by the video.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, videoUrl]);

  useEffect(() => {
    if (tab !== "preview" || view !== "replay" || !latest) return;
    const playback = actionSteps[Math.min(activeStepIndex, Math.max(actionCount - 1, 0))];
    setActiveTouchId(playback?.touch?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest?.resultId, latest?.runId, latest?.touches?.length, activeStepIndex]);

  useEffect(() => {
    if (tab !== "preview" || view !== "replay" || !latest) return;
    // 1) Prefer the action-time screenshot with its target element box. This
    //    keeps the camera frame aligned with the exact click/fill/select.
    if (activeTouch?.id && activeTouch.screenshotPath) {
      const key = `${latest.runId}:touch:${activeTouch.id}`;
      const cached = replayImageCache.current.get(key);
      if (cached) {
        setReplayImage(cached);
        return;
      }
      let cancelled = false;
      void (async () => {
        const response = await authFetch(
          `/api/v1/executions/${latest.runId}/touches/${activeTouch.id}/asset`,
        );
        if (!response.ok || cancelled) return;
        const url = URL.createObjectURL(await response.blob());
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        replayImageCache.current.set(key, url);
        setReplayImage(url);
      })();
      return () => {
        cancelled = true;
      };
    }
    // 2) Fall back to the latest recorded screenshot (touch or result step).
    let source: (typeof actionSteps)[number] | null = null;
    for (let index = Math.min(activeStepIndex, actionCount - 1); index >= 0; index -= 1) {
      const step = actionSteps[index];
      if (step?.screenshotPath && step.id) {
        source = step;
        break;
      }
    }
    if (!source?.id) return;
    const key = `${latest.runId}:${source.touch ? "touch" : "step"}:${source.id}`;
    const cached = replayImageCache.current.get(key);
    if (cached) {
      setReplayImage(cached);
      return;
    }
    let cancelled = false;
    void (async () => {
      const response = await authFetch(
        source.touch
          ? `/api/v1/executions/${latest.runId}/touches/${source.touch.id}/asset`
          : `/api/v1/executions/${latest.runId}/steps/${source.id}/asset?kind=screenshot`,
      );
      if (!response.ok || cancelled) return;
      const url = URL.createObjectURL(await response.blob());
      if (cancelled) {
        URL.revokeObjectURL(url);
        return;
      }
      replayImageCache.current.set(key, url);
      setReplayImage(url);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    tab,
    view,
    latest,
    activeStepIndex,
    actionSteps,
    activeTouch?.id,
    activeTouch?.screenshotPath,
  ]);

  useEffect(() => {
    const cache = replayImageCache.current;
    return () => {
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
      setReplayImage(null);
    };
  }, [latest?.runId]);

  useEffect(() => {
    if (tab !== "preview" || view !== "replay" || !playing || !actionCount) return;
    if (activeStepIndex >= actionCount - 1) return;
    const step = actionSteps[activeStepIndex];
    const dwellMs =
      (step?.durationMs && step.durationMs > 200 ? Math.min(step.durationMs, 5000) : 1000) / speed;
    const timer = window.setTimeout(() => {
      setActiveStepIndex((previous) => Math.min(previous + 1, actionCount - 1));
    }, dwellMs);
    return () => window.clearTimeout(timer);
  }, [tab, view, playing, activeStepIndex, speed, latest, actionCount, actionSteps]);

  useEffect(() => {
    if (playing && actionCount > 0 && activeStepIndex >= actionCount - 1) setPlaying(false);
  }, [playing, activeStepIndex, actionCount]);

  useEffect(() => {
    setPlaying(false);
    setActiveStepIndex(0);
    setView("replay");
  }, [latest?.resultId]);

  useEffect(() => {
    if (!latest || latest.steps.length < 2) return;
    if (autoplayedResult.current === latest.resultId) return;
    autoplayedResult.current = latest.resultId;
    setPlaying(true);
  }, [latest]);

  return (
    <div className="panel-body test-case-page">
      <div className="test-case-page-head">
        <div>
          <div className="test-case-page-meta">
            <code className="muted">{caseKey}</code>
            <span className={caseBadge(latest?.status ?? item?.status ?? "not_run")}>
              {CASE_STATUS_LABEL[latest?.status ?? item?.status ?? "not_run"] ??
                latest?.status ??
                item?.status ??
                "未运行"}
            </span>
            {caseRole(item) && (
              <span className="test-case-role-chip" title="运行该用例使用的环境角色">
                角色: {roleDisplayName(caseRole(item))}
              </span>
            )}
          </div>
          <input
            className="setup-input test-case-page-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        <div className="test-case-page-actions">
          <button className="secondary-button" onClick={() => void openPicker()}>
            加入测试列表
          </button>
          <div className="panel-page-menu run-settings-menu">
            <button
              type="button"
              className="icon-button ghost"
              title="运行设置"
              aria-label="运行设置"
              aria-expanded={runSettingsOpen}
              onClick={() => setRunSettingsOpen((value) => !value)}
            >
              <SlidersHorizontal size={15} />
            </button>
            {runSettingsOpen && (
              <div className="page-menu page-menu-right run-settings-popover">
                <div className="run-settings-head">
                  <strong>运行设置</strong>
                  <span className="muted">这次运行如何执行。保存在这里，与测试计划分开。</span>
                </div>
                <label className="run-settings-row">
                  <span>Step timeout</span>
                  <div className="run-settings-input">
                    <input
                      className="setup-input"
                      inputMode="numeric"
                      placeholder="Default"
                      value={stepTimeout}
                      onChange={(event) => setStepTimeout(event.target.value)}
                    />
                    <span className="muted">ms</span>
                  </div>
                </label>
                <label className="run-settings-row">
                  <span>Device</span>
                  <select
                    className="setup-input"
                    value={device}
                    onChange={(event) => setDevice(event.target.value)}
                  >
                    <option value="inherit">Inherit from project (默认 1280 × 800)</option>
                    <option value="desktop">Desktop (1920 × 1080)</option>
                    <option value="laptop">Laptop (1440 × 900)</option>
                    <option value="mobile">Mobile (390 × 844)</option>
                  </select>
                </label>
                <div className="run-settings-actions">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setRunSettingsOpen(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={settingsSaving}
                    onClick={() => void saveRunSettings()}
                  >
                    {settingsSaving ? "保存中…" : "保存"}
                  </button>
                </div>
              </div>
            )}
          </div>
          <button className="primary-button" onClick={() => void run()}>
            运行此用例
          </button>
          <button className="secondary-button" disabled={saving} onClick={() => void save()}>
            {saving ? "保存中…" : "保存"}
          </button>
        </div>
      </div>

      {message && <div className="inline-notice">{message}</div>}

      <div className="test-case-detail-layout">
        <aside className="test-case-plan-pane">
          <div className="test-case-plan-head">
            <strong>测试计划</strong>
            <span className="muted">{steps.length} 步 · 点击一行编辑</span>
            <select
              className="setup-input test-case-plan-priority"
              value={priority}
              title="优先级"
              onChange={(event) => setPriority(event.target.value)}
            >
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
      <label className="settings-field">
        <span>目标</span>
        <textarea
          className="setup-input test-case-goal"
          rows={3}
          placeholder="这个用例通过时，什么必须为真？"
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
        />
      </label>

      <div className="test-case-steps-head">
        <span>步骤</span>
        <button
          className="secondary-button"
          onClick={() => {
            setSteps((prev) => [...prev, { type: "action", description: "" }]);
            setEditingStep(steps.length);
          }}
        >
          <Plus size={13} /> 添加步骤
        </button>
      </div>
      <div className="test-case-steps">
        {steps.map((step, index) => {
          const editing = editingStep === index;
          return (
            <div
              className={`test-case-step-row ${editing ? "is-editing" : "is-readonly"}`}
              key={`${index}-${step.type}`}
              onClick={editing ? undefined : () => setEditingStep(index)}
            >
              <span className="plan-step-index">{index + 1}</span>
              {editing ? (
                <>
                  <select
                    className="setup-input test-case-step-type"
                    value={step.type}
                    onChange={(event) =>
                      setSteps((prev) =>
                        prev.map((entry, entryIndex) =>
                          entryIndex === index
                            ? {
                                ...entry,
                                type: event.target.value as "action" | "assertion",
                              }
                            : entry,
                        ),
                      )
                    }
                  >
                    <option value="action">操作</option>
                    <option value="assertion">断言</option>
                  </select>
                  <textarea
                    className="setup-input test-case-step-text"
                    rows={2}
                    value={step.description}
                    onChange={(event) =>
                      setSteps((prev) =>
                        prev.map((entry, entryIndex) =>
                          entryIndex === index
                            ? { ...entry, description: event.target.value }
                            : entry,
                        ),
                      )
                    }
                  />
                  <div className="test-case-step-actions">
                    <button
                      className="icon-button ghost"
                      title="上移步骤"
                      disabled={index === 0}
                      onClick={() => {
                        setSteps((prev) => {
                          if (index === 0) return prev;
                          const next = [...prev];
                          [next[index - 1], next[index]] = [
                            next[index]!,
                            next[index - 1]!,
                          ];
                          return next;
                        });
                        setEditingStep(null);
                      }}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      className="icon-button ghost"
                      title="下移步骤"
                      disabled={index === steps.length - 1}
                      onClick={() => {
                        setSteps((prev) => {
                          if (index >= prev.length - 1) return prev;
                          const next = [...prev];
                          [next[index], next[index + 1]] = [
                            next[index + 1]!,
                            next[index]!,
                          ];
                          return next;
                        });
                        setEditingStep(null);
                      }}
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      className="icon-button ghost"
                      title="删除步骤"
                      onClick={() => {
                        setSteps((prev) => prev.filter((_, i) => i !== index));
                        setEditingStep(null);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setEditingStep(null)}
                    >
                      完成
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span
                    className={`plan-step-icon ${step.type === "assertion" ? "assert" : "action"}`}
                    aria-hidden="true"
                  >
                    {step.type === "assertion" ? "⚑" : "✻"}
                  </span>
                  <span className="test-case-step-text-read">
                    {step.description || "未填写步骤内容"}
                  </span>
                  <button
                    type="button"
                    className="icon-button ghost"
                    title="编辑步骤"
                    onClick={(event) => {
                      event.stopPropagation();
                      setEditingStep(index);
                    }}
                  >
                    <Pencil size={13} />
                  </button>
                </>
              )}
            </div>
          );
        })}
        {!steps.length && <div className="muted test-case-steps-empty">还没有步骤。</div>}
      </div>
        </aside>

        <section className="test-case-run-pane">
      <div className="run-view-tabs test-case-page-tabs" role="tablist">
        {[
          { key: "preview", label: "预览" },
          ...(latest ? [{ key: "code", label: "代码" }] : []),
          { key: "history", label: `历史 ${history.length}` },
        ].map((entry) => (
          <button
            key={entry.key}
            role="tab"
            aria-selected={tab === entry.key}
            className={`run-view-tab ${tab === entry.key ? "active" : ""}`}
            onClick={() => {
              const next = entry.key as ProjectCaseTab;
              setTab(next);
              onCaseTabChange?.(next);
            }}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {tab === "preview" && (
        <div className="test-case-preview">
          {latest ? (
            <>
              <div className="test-case-player" ref={playerRef}>
                <div className="test-case-player-head">
                  <span className="test-case-player-title">
                    {projectTitle ?? "用例"}
                    {currentPageTitle ? `: ${currentPageTitle}` : ""}
                  </span>
                  {view === "replay" && stepTouches.length > 0 && (
                    <span className="test-case-player-camera">运镜 · 元素框选</span>
                  )}
                  {view === "recording" && videoUrl && (
                    <span className="test-case-player-camera">录屏回放</span>
                  )}
                  {currentHost && <span className="test-case-player-host">{currentHost}</span>}
                </div>
                <div className="test-case-player-stage">
                  {view === "recording" && videoUrl ? (
                    <video
                      ref={videoRef}
                      src={videoUrl}
                      className="test-case-player-video"
                      controls
                    />
                  ) : replayImage ? (
                    <span className="test-case-player-media">
                      <img src={replayImage} alt="" className="test-case-player-image" />
                      {view === "replay" && activeTouchBox ? (
                        <>
                          <span
                            className="test-case-action-box"
                            style={activeTouchBox}
                          >
                            <i />
                          </span>
                          <span
                            className="test-case-action-box-label"
                            style={{
                              left: activeTouchBox.left,
                              top: activeTouchBox.top,
                            }}
                          >
                            {actionTypeLabel(activeTouch?.elementMeta?.actionType)}
                            {activeTouch?.elementMeta?.label
                              ? `「${String(activeTouch.elementMeta.label).slice(0, 40)}」`
                              : ""}
                          </span>
                        </>
                      ) : null}
                    </span>
                  ) : (
                    <div className="test-case-player-blank">
                      {videoError ? "运行录像加载失败。" : "这一步没有页面截图。"}
                    </div>
                  )}
                  {view === "replay" && (
                    <>
                      {isActualFailureIndex(activeStepIndex) && (
                        <div className="test-case-player-wash" />
                      )}
                      {currentAction && (
                        <div
                          className={`test-case-player-caption ${
                            isActualFailureIndex(activeStepIndex) ? "failed" : ""
                          }`}
                        >
                          <span className={`test-case-caption-icon ${currentAction.status}`}>
                            {actionTypeAt(activeStepIndex) === "assertion" ? (
                              <Flag size={12} />
                            ) : (
                              <MousePointer2 size={12} />
                            )}
                          </span>
                          <span className="test-case-caption-step">#{activeStepIndex + 1}</span>
                          <span className="test-case-caption-text">
                            {currentStepDescription || "（没有记录实际动作）"}
                            {activeTouch && activeTouchCaption ? (
                              <span className="test-case-caption-action">
                                {" "}
                                · Agent 操作：{activeTouchCaption}
                              </span>
                            ) : null}
                          </span>
                          {isActualFailureIndex(activeStepIndex) && latest.failureError && (
                            <span className="test-case-caption-error">{latest.failureError}</span>
                          )}
                        </div>
                      )}
                      {isActualFailureIndex(activeStepIndex) ? (
                        <span className="test-case-player-badge failed" title="失败">
                          <X size={12} />
                        </span>
                      ) : (
                        actionCount > 0 &&
                        !playing &&
                        activeStepIndex >= actionCount - 1 &&
                        latest.status === "passed" && (
                          <span className="test-case-player-badge">
                            <CheckCircle2 size={12} /> 通过 · {actionCount} 个动作
                          </span>
                        )
                      )}
                      <button
                        type="button"
                        className="test-case-player-fullscreen"
                        title="全屏"
                        aria-label="全屏"
                        onClick={toggleFullscreen}
                      >
                        <Maximize2 size={13} />
                      </button>
                    </>
                  )}
                </div>
                {view === "replay" && stepTouches.length > 0 && (
                  <div className="test-case-action-strip" aria-label="本步骤的 Agent 操作">
                    {stepTouches.map((touch, index) => {
                      const meta = touch.elementMeta;
                      const selected = touch.id === activeTouch?.id;
                      return (
                        <button
                          key={touch.id}
                          type="button"
                          className={`test-case-action-chip ${selected ? "active" : ""} ${
                            meta?.status === "failed" ? "failed" : ""
                          }`}
                          onClick={() => {
                            const playbackIndex = actionSteps.findIndex(
                              (entry) => entry.touch?.id === touch.id,
                            );
                            if (playbackIndex >= 0) setActiveStepIndex(playbackIndex);
                            setActiveTouchId(touch.id);
                            setPlaying(false);
                          }}
                          title={meta?.locator ?? touch.action ?? undefined}
                        >
                          <span className="test-case-action-chip-index">{index + 1}</span>
                          <span className="test-case-action-chip-op">
                            {actionTypeLabel(meta?.actionType)}
                          </span>
                          <span className="test-case-action-chip-label">
                            {meta?.label || meta?.locator || touch.action || "页面操作"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="test-case-player-controls">
                  <div className="test-case-controls-left">
                    <button
                      type="button"
                      className="test-case-control-button"
                      title="上一步"
                      aria-label="上一步"
                      disabled={activeStepIndex <= 0}
                      onClick={() => goToAdjacentAction(-1)}
                    >
                      <SkipBack size={15} />
                    </button>
                    <button
                      type="button"
                      className="test-case-control-button primary"
                      title={
                        view === "recording" ? "切换到步骤回放" : playing ? "暂停" : "播放"
                      }
                      aria-label={
                        view === "recording" ? "切换到步骤回放" : playing ? "暂停" : "播放"
                      }
                      onClick={togglePlayback}
                    >
                      {view === "recording" ? (
                        <Play size={15} />
                      ) : playing ? (
                        <Pause size={15} />
                      ) : (
                        <Play size={15} />
                      )}
                    </button>
                    <button
                      type="button"
                      className="test-case-control-button"
                      title="下一步"
                      aria-label="下一步"
                      disabled={activeStepIndex >= actionCount - 1}
                      onClick={() => goToAdjacentAction(1)}
                    >
                      <SkipForward size={15} />
                    </button>
                    <span className="test-case-controls-count">
                      {actionCount ? `${activeStepIndex + 1} / ${actionCount}` : "0 / 0"}
                    </span>
                  </div>
                  <div className="test-case-controls-right">
                    <button
                      type="button"
                      className="test-case-speed"
                      title="播放速度"
                      onClick={() => setSpeed((value) => (value === 1 ? 2 : value === 2 ? 4 : 1))}
                    >
                      {speed}×
                    </button>
                    {hasRecording && (
                      <div className="test-case-view-toggle" role="group" aria-label="视图">
                        <button
                          type="button"
                          className={view === "replay" ? "active" : ""}
                          title="步骤回放与元素框选"
                          aria-label="步骤回放"
                          aria-pressed={view === "replay"}
                          onClick={switchToReplay}
                        >
                          <MonitorPlay size={13} />
                          <span>步骤回放</span>
                        </button>
                        <button
                          type="button"
                          className={view === "recording" ? "active" : ""}
                          title="录屏回放"
                          aria-label="录屏回放"
                          aria-pressed={view === "recording"}
                          onClick={() => setView("recording")}
                        >
                          <Video size={13} />
                          <span>录屏回放</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="test-case-timeline" role="listbox" aria-label="步骤">
                  {actionSteps.map((step, index) => {
                    const state = isActualFailureIndex(index)
                      ? "failed"
                      : step.status === "skipped"
                        ? "skipped"
                        : "passed";
                    return (
                      <button
                        key={`${index}-${step.status}`}
                        type="button"
                        role="option"
                        aria-selected={index === activeStepIndex}
                        aria-label={`#${index + 1} ${step.actualAction || step.description || ""}`}
                        data-tip={`#${index + 1} ${step.actualAction || step.description || ""}`}
                        className={`test-case-timeline-segment ${state} ${
                          index === activeStepIndex ? "current" : ""
                        }`}
                        onClick={() => selectActionStep(index)}
                      >
                        {index === activeStepIndex ? index + 1 : ""}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="test-case-result-tabs" role="tablist">
                {[
                  { key: "analysis", label: "分析" },
                  { key: "runlog", label: `运行日志 ${actionCount}` },
                  { key: "console", label: "控制台" },
                ].map((entry) => (
                  <button
                    key={entry.key}
                    role="tab"
                    aria-selected={resultTab === entry.key}
                    className={`test-case-result-tab ${resultTab === entry.key ? "active" : ""}`}
                    onClick={() => setResultTab(entry.key as typeof resultTab)}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>

              {resultTab === "analysis" && (
                <div className="test-case-analysis">
                  {latest.status === "passed" ? (
                    <>
                      <div className="test-case-analysis-banner pass">
                        <CheckCircle2 size={14} />
                        <strong>测试通过</strong>
                        <span className="test-case-analysis-meta">
                          {new Date(latest.createdAt).toLocaleString("zh-CN")} · {environmentLabel}
                        </span>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => navigate(`/projects/${projectId}/runs/${latest.runId}`)}
                        >
                          查看完整运行
                        </button>
                      </div>
                      <p className="test-case-analysis-note">没有检测到错误。</p>
                    </>
                  ) : latest.status !== "failed" ? (
                    <>
                      <div className="test-case-analysis-banner">
                        <span className="run-live-dot" />
                        <strong>测试运行中</strong>
                        <span className="test-case-analysis-meta">
                          {new Date(latest.createdAt).toLocaleString("zh-CN")} · {environmentLabel}
                        </span>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => navigate(`/projects/${projectId}/runs/${latest.runId}`)}
                        >
                          查看完整运行
                        </button>
                      </div>
                      <p className="test-case-analysis-note">
                        用例仍在执行，完成后会在这里给出最终结果。
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="test-case-analysis-banner fail">
                        <X size={14} />
                        <strong>测试失败</strong>
                        <span className="test-case-analysis-meta">
                          {new Date(latest.createdAt).toLocaleString("zh-CN")} · {environmentLabel}
                        </span>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => navigate(`/projects/${projectId}/runs/${latest.runId}`)}
                        >
                          查看完整运行
                        </button>
                      </div>
                      {(() => {
                        const facts = failureFactsFromRun(latest, steps);
                        return (
                          <div className="test-case-analysis-facts">
                            <div className="test-case-fact">
                              <h4>Expected</h4>
                              <p>{facts.expected}</p>
                              {failedActionIndex >= 0 && (
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => selectActionStep(failedActionIndex)}
                                >
                                  查看第 {failedActionIndex + 1} 步
                                </button>
                              )}
                            </div>
                            <div className="test-case-fact actual">
                              <h4>Actual</h4>
                              <p>{facts.actual}</p>
                            </div>
                            {facts.observations.length > 0 && (
                              <div className="test-case-fact wide">
                                <h4>Observations</h4>
                                <ul>
                                  {facts.observations.map((entry, index) => (
                                    <li key={index}>{entry}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {(latest.failureSignature || latest.failureError) && (
                              <section className="test-case-fact wide">
                                <h4>Error</h4>
                                <p>{latest.failureError || latest.failureSignature}</p>
                              </section>
                            )}
                            {latest.failureCause && (
                              <section className="test-case-fact wide">
                                <h4>Cause</h4>
                                <p>{latest.failureCause}</p>
                              </section>
                            )}
                            {latest.failureFixPrompt && (
                              <section className="test-case-fact wide">
                                <h4>Fix</h4>
                                <p>{latest.failureFixPrompt}</p>
                                <button
                                  type="button"
                                  className="secondary-button"
                                  onClick={() =>
                                    void navigator.clipboard
                                      ?.writeText(latest.failureFixPrompt ?? "")
                                      .catch(() => undefined)
                                  }
                                >
                                  复制修复提示
                                </button>
                              </section>
                            )}
                          </div>
                        );
                      })()}
                    </>
                  )}
                  <div className="test-case-run-details">
                    <span>运行详情</span>
                    <span className="muted">
                      {environmentLabel} · {deviceLabel}
                    </span>
                  </div>
                </div>
              )}

              {resultTab === "runlog" && (
                <div className="test-case-runlog">
                  {actionCount ? (
                    <>
                      <div className="test-case-runlog-head">
                        {failedActionIndex >= 0
                          ? `第 ${failedActionIndex + 1} 个动作失败 · 计划 ${steps.length} 步 · 共执行 ${actionCount} 个动作`
                          : `计划 ${steps.length} 步 · 执行 ${actionCount} 个动作`}
                      </div>
                      {actionSteps.map((step, index) => {
                        const type = actionTypeAt(index);
                        const rowFailed = isActualFailureIndex(index);
                        const recovered = step.status === "failed" && !rowFailed;
                        return (
                          <button
                            type="button"
                            key={`${index}-${step.status}`}
                            className={`test-case-runlog-row ${
                              rowFailed ? "failed" : ""
                            } ${recovered ? "recovered" : ""} ${
                              index === activeStepIndex ? "selected" : ""
                            }`}
                            onClick={() => selectActionStep(index)}
                          >
                            <span className={`test-case-runlog-status ${rowFailed ? "failed" : "passed"}`}>
                              {rowFailed ? (
                                <X size={11} />
                              ) : (
                                <CheckCircle2 size={11} />
                              )}
                            </span>
                            <span className="test-case-runlog-index">#{index + 1}</span>
                            <span className="test-case-runlog-text">
                              {step.actualAction || step.description || "（没有记录实际动作）"}
                              {recovered ? (
                                <em className="test-case-runlog-actual">重试后已恢复</em>
                              ) : null}
                              {step.description &&
                              step.actualAction &&
                              step.description !== step.actualAction ? (
                                <em className="test-case-runlog-actual">
                                  计划步骤：{step.description}
                                </em>
                              ) : null}
                            </span>
                            {type && (
                              <span className="test-case-runlog-type">
                                {type === "assertion" ? (
                                  <Flag size={11} />
                                ) : (
                                  <MousePointer2 size={11} />
                                )}
                                {type === "assertion" ? "断言" : "操作"}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </>
                  ) : (
                    <div className="explore-empty">还没有运行日志。</div>
                  )}
                </div>
              )}

              {resultTab === "console" && (
                <div className="explore-empty test-case-console">
                  本次运行没有记录控制台日志。
                </div>
              )}
            </>
          ) : (
            <div className="test-case-preview-empty">
              <span className="test-case-preview-art">▶</span>
              <strong>还没有运行</strong>
              <p>运行这个测试后，这里会逐步展示执行过程。</p>
            </div>
          )}
        </div>
      )}

      {tab === "code" && (
        <>
          <div className="test-case-code-bar">
            <p className="muted test-case-code-note">
              {generatedCode
                ? codeSource === "runtime_trace"
                  ? `由本次运行时动作轨迹导出的 Playwright Python 复现代码（只读审计）${
                      codeGeneratedAt
                        ? ` · ${new Date(codeGeneratedAt).toLocaleString("zh-CN")}`
                        : ""
                    }`
                  : codeGeneratedAt
                    ? `旧 script 模式生成的历史脚本（默认运行时 Agent 直接执行自然语言步骤）· ${new Date(codeGeneratedAt).toLocaleString("zh-CN")}`
                    : "旧 script 模式生成的历史脚本（默认运行时 Agent 直接执行自然语言步骤）"
                : "还没有生成脚本。运行测试后会根据实际动作轨迹导出 Playwright Python 代码。"}
            </p>
          </div>
          {codeLoading ? (
            <div className="test-case-code-loading">
              <span className="run-live-dot" /> 正在加载脚本…
            </div>
          ) : generatedCode ? (
            <pre className="test-case-code">{generatedCode}</pre>
          ) : (
            <div className="test-case-preview-empty">
              <strong>还没有生成脚本</strong>
              <p>默认运行时 Agent 直接执行自然语言步骤；运行后会根据实际动作轨迹导出 Playwright Python 复现代码。</p>
            </div>
          )}
        </>
      )}

      {tab === "history" && (
        <div className="test-case-history">
          {history.length ? (
            history.map((entry) => (
              <div className="panel-list-row static" key={entry.id}>
                <span className="panel-list-main">
                  <span className={caseBadge(entry.caseStatus ?? "not_run")}>
                    {CASE_STATUS_LABEL[entry.caseStatus ?? "not_run"] ??
                      entry.caseStatus ??
                      "未运行"}
                  </span>
                  <span className="panel-list-title">
                    {new Date(entry.createdAt).toLocaleString("zh-CN")}
                  </span>
                </span>
                <span className="panel-list-meta">
                  {entry.passed} 通过 · {entry.failed} 失败 · {entry.total} 条
                  <button
                    className="text-button"
                    onClick={() => navigate(`/projects/${projectId}/runs/${entry.id}`)}
                  >
                    查看
                  </button>
                </span>
              </div>
            ))
          ) : (
            <div className="explore-empty">这个用例还没有运行历史。</div>
          )}
        </div>
      )}

        </section>
      </div>

      <div className="test-case-page-footer">
        <button className="text-button danger-text" onClick={() => void remove()}>
          删除用例
        </button>
      </div>

      {pickerOpen && (
        <div className="modal-backdrop" onClick={() => setPickerOpen(false)}>
          <div
            className="repo-modal workspace-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <strong>加入测试列表</strong>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>现有列表</span>
                <select
                  className="setup-input"
                  value={selectedListId}
                  onChange={(event) => setSelectedListId(event.target.value)}
                >
                  {lists.map((list) => (
                    <option key={list.id} value={list.id}>
                      {list.name}
                    </option>
                  ))}
                  {!lists.length && <option value="">还没有测试列表</option>}
                </select>
              </label>
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setPickerOpen(false)}>
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={pickerBusy || !selectedListId}
                  onClick={() => void addToExistingList()}
                >
                  加入
                </button>
              </div>
              <div className="settings-field">
                <span>或新建一个列表</span>
                <div className="settings-inline">
                  <input
                    className="setup-input"
                    placeholder="列表名称"
                    value={newListName}
                    onChange={(event) => setNewListName(event.target.value)}
                  />
                  <button
                    className="secondary-button"
                    disabled={pickerBusy || !newListName.trim()}
                    onClick={() => void createListWithCase()}
                  >
                    新建并加入
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

