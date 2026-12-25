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
import { InfoTip } from "./ProjectContextPanels";

export function PlanPanel({
  plan,
  planVersionId,
  onApply,
  onPlan,
  status,
  diff,
  onChanged,
  onNotify,
  onGroupRemoved,
  editorRequest,
  onEditorRequestHandled,
  projectId,
  environments = [],
  environmentId,
  onEnvironmentChange,
}: {
  plan: PlanGroup[];
  projectId?: string;
  planVersionId: string | null;
  onApply?: (run: boolean, caseKeys?: string[]) => void;
  onPlan?: () => void;
  status?: string | null;
  diff?: { added: number; changed: number; removed: number; unchanged: number } | null;
  onChanged?: () => void;
  onNotify?: (message: string) => void;
  onGroupRemoved?: (groupKey: string) => void;
  editorRequest?: number;
  onEditorRequestHandled?: () => void;
  environments?: Array<{ id?: string; name: string; baseUrl: string }>;
  environmentId?: string;
  onEnvironmentChange?: (id: string) => void;
}) {
  const showSelection = status === "proposed" || status == null;
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const group of plan) {
      initial[group.title] = true;
      for (const item of group.cases) initial[item.key] = true;
    }
    return initial;
  });
  const [openCases, setOpenCases] = useState<Record<string, boolean>>({});
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<"form" | "yaml">("form");
  const [draft, setDraft] = useState<PlanGroup[]>([]);
  const [yamlText, setYamlText] = useState("");
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [removedCaseKeys, setRemovedCaseKeys] = useState<string[]>([]);
  const [editorBaseline, setEditorBaseline] = useState("");
  const [expandedCases, setExpandedCases] = useState<Record<string, boolean>>({});
  const [openEditorMenu, setOpenEditorMenu] = useState<number | null>(null);
  const [groupMenuKey, setGroupMenuKey] = useState<string | null>(null);
  const [pendingDeleteGroup, setPendingDeleteGroup] = useState<PlanGroup | null>(null);
  const [pendingDeleteEditorGroup, setPendingDeleteEditorGroup] = useState<{
    index: number;
    title: string;
    count: number;
  } | null>(null);
  const [discardEditorConfirm, setDiscardEditorConfirm] = useState(false);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);
  const editorRequestRef = useRef(0);
  const openEditorRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!groupMenuKey) return;
    const onPointerDown = (event: PointerEvent) => {
      if (groupMenuRef.current && !groupMenuRef.current.contains(event.target as Node)) {
        setGroupMenuKey(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [groupMenuKey]);

  useEffect(() => {
    setChecked((previous) => {
      const next = { ...previous };
      for (const group of plan) {
        if (next[group.title] === undefined) next[group.title] = true;
        for (const item of group.cases) {
          if (next[item.key] === undefined) next[item.key] = true;
        }
      }
      return next;
    });
  }, [plan]);

  // /cases 的“编辑测试计划”会请求 /plan 打开编辑态；/plan 默认仍是列表态。
  // 请求只消费一次：打开后通知父组件清零，避免面板重新挂载时再次进入编辑态。
  useEffect(() => {
    if (!editorRequest) {
      editorRequestRef.current = 0;
      return;
    }
    if (editorRequest === editorRequestRef.current) return;
    if (status !== "applied" || !planVersionId || plan.length === 0) return;
    editorRequestRef.current = editorRequest;
    openEditorRef.current();
    onEditorRequestHandled?.();
  }, [editorRequest, status, planVersionId, plan.length, onEditorRequestHandled]);

  const total = plan.reduce((sum, group) => sum + group.cases.length, 0);
  const selectedKeys = plan
    .flatMap((group) => group.cases)
    .filter((item) => checked[item.key])
    .map((item) => item.key);
  const selectedTotal = selectedKeys.length;

  if (total === 0) {
    return (
      <div className="panel-body plan-body">
        <div className="panel-summary">
          <span>未编写</span>
          <InfoTip title="关于测试计划">
            测试计划在应用前只是提案；应用后才会写入项目并参与运行。每条用例包含目标与步骤，
            可以展开查看，也可以在编辑器中用 Form 或 YAML 批量修改。
          </InfoTip>
        </div>
        <div className="plan-empty">
          <ClipboardList size={44} className="plan-empty-art" />
          <strong>还没有测试计划</strong>
          <p>
            Agent 读取应用后会把计划写在这里。
            <br />
            在你应用之前，Reintest 上不会有任何变化。
          </p>
          <button
            type="button"
            className="secondary-button"
            disabled={!onPlan}
            onClick={onPlan}
          >
            规划测试
          </button>
        </div>
      </div>
    );
  }

  const planToYaml = (groups: PlanGroup[]) => {
    const header = [
      "# Reintest test plan",
      "#",
      "# How to edit:",
      '# - Change a test case by editing its "name", "description", "priority" or "steps".',
      '# - Add a test case anywhere; leave out "id" (or use a new one).',
      '# - Move a test case by placing it under another use case.',
      '# - Add a use case with a new "useCase" block; "slug" is optional.',
      '# - Remove a test case or a whole use case by deleting it from this file.',
      '# - Steps: a plain line is an action, "assert: ..." checks the expected result.',
      "#",
      "# Save when you are done to apply your changes.",
      "# ----------------------------------------------------------------------------",
      "",
    ].join("\n");
    const body = stringifyYaml(
      {
        useCases: groups.map((group) => ({
        useCase: group.title,
        slug: group.slug,
        testCases: group.cases.map((item) => ({
          id: item.key,
          priority:
            ({
              P0: "High",
              P1: "Medium",
              P2: "Low",
              高: "High",
              中: "Medium",
              低: "Low",
            } as Record<string, string>)[item.priority] ?? item.priority,
          name: item.title,
          description: item.goal ?? "",
          steps: (item.stepList ?? []).map((step) =>
            step.type === "assertion"
              ? `assert: ${step.description}`
              : step.description,
          ),
        })),
        })),
      },
      { lineWidth: 0 },
    );
    return `${header}${body}`;
  };

  const yamlToPlan = (text: string): PlanGroup[] => {
    const parsed = parseYaml(text) as unknown;
    const asList = (value: unknown): unknown[] => {
      if (Array.isArray(value)) return value;
      if (value && typeof value === "object") return [value];
      return [];
    };
    const rawGroups = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>).useCases !== undefined
          ? asList((parsed as Record<string, unknown>).useCases)
          : (parsed as Record<string, unknown>).useCase !== undefined
            ? asList((parsed as Record<string, unknown>).useCase)
            : (parsed as Record<string, unknown>).testCases !== undefined
              ? [
                  {
                    name: (parsed as Record<string, unknown>).name,
                    id: (parsed as Record<string, unknown>).id,
                    cases: (parsed as Record<string, unknown>).testCases,
                  },
                ]
              : []
        : [];
    if (!rawGroups.length) {
      throw new Error("YAML 里至少需要一个 useCases 或 useCase");
    }

    const parseStep = (raw: unknown): { type: "action" | "assertion"; description: string } => {
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        const assertion = /^(assert|assertion|断言)\s*[:：]\s*(.*)$/i.exec(trimmed);
        if (assertion) {
          return {
            type: "assertion",
            description: assertion[2] || trimmed,
          };
        }
        return { type: "action", description: trimmed };
      }
      if (raw && typeof raw === "object") {
        const step = raw as Record<string, unknown>;
        const type = String(step.type ?? (step.assert ? "assertion" : "action"));
        return {
          type: type === "assertion" ? "assertion" : "action",
          description: String(step.description ?? step.text ?? step.assert ?? ""),
        };
      }
      return { type: "action", description: "" };
    };

    return rawGroups.map((rawGroup, groupIndex) => {
      const useCase = (rawGroup ?? {}) as Record<string, unknown>;
      const rawCases = asList(useCase.cases ?? useCase.testCases);
      return {
        title: String(useCase.title ?? useCase.name ?? `用例集 ${groupIndex + 1}`),
        slug: String(
          useCase.slug ??
            useCase.id ??
            `usecase-${crypto.randomUUID().slice(0, 8)}`,
        ),
        isNew: true,
        cases: rawCases.map((rawCase, caseIndex) => {
          const item = (rawCase ?? {}) as Record<string, unknown>;
          const rawPriority = String(item.priority ?? item.severity ?? "Medium");
          const aliases: Record<string, "High" | "Medium" | "Low"> = {
            P0: "High",
            P1: "Medium",
            P2: "Low",
            high: "High",
            medium: "Medium",
            low: "Low",
            高: "High",
            中: "Medium",
            低: "Low",
          };
          const priority = aliases[rawPriority] ?? "Medium";
          const rawSteps = item.steps;
          const stepList = (
            typeof rawSteps === "string"
              ? rawSteps.split(/\r?\n/)
              : asList(rawSteps)
          )
            .map(parseStep)
            .filter((step) => step.description);
          return {
            key: String(
              item.key ??
                item.id ??
                `case-${crypto.randomUUID().slice(0, 8)}`,
            ),
            title: String(item.title ?? item.name ?? `测试 ${caseIndex + 1}`),
            priority,
            steps: stepList.length,
            isNew: true,
            goal:
              (item.goal ?? item.description)
                ? String(item.goal ?? item.description)
                : undefined,
            stepList,
          };
        }),
      };
    });
  };

  const openEditor = () => {
    const copy = plan.map((group) => ({
      ...group,
      cases: group.cases.map((item) => ({
        ...item,
        stepList: (item.stepList ?? []).map((step) => ({ ...step })),
      })),
    }));
    setDraft(copy);
    setYamlText(planToYaml(copy));
    setEditorTab("form");
    setEditorError(null);
    setRemovedCaseKeys([]);
    setEditorBaseline(planToYaml(copy));
    const firstKey = copy[0]?.cases[0]?.key;
    setExpandedCases(firstKey ? { [firstKey]: true } : {});
    setEditorOpen(true);
  };
  openEditorRef.current = openEditor;

  const patchCase = (groupIndex: number, caseIndex: number, patch: Partial<PlanGroup["cases"][number]>) => {
    setDraft((previous) =>
      previous.map((group, gIndex) =>
        gIndex === groupIndex
          ? {
              ...group,
              cases: group.cases.map((item, cIndex) =>
                cIndex === caseIndex ? { ...item, ...patch } : item,
              ),
            }
          : group,
      ),
    );
  };

  const addTestCase = (groupIndex: number) => {
    const key = `case-${crypto.randomUUID().slice(0, 8)}`;
    setExpandedCases((previous) => ({ ...previous, [key]: true }));
    setDraft((previous) =>
      previous.map((group, gIndex) =>
        gIndex === groupIndex
          ? {
              ...group,
              cases: [
                ...group.cases,
                {
                  key,
                  title: "新测试",
                  priority: "Medium" as const,
                  steps: 0,
                  isNew: true,
                  goal: "",
                  stepList: [],
                },
              ],
            }
          : group,
      ),
    );
  };

  const removeTestCase = (groupIndex: number, caseIndex: number) => {
    setDraft((previous) =>
      previous.map((group, gIndex) =>
        gIndex === groupIndex
          ? { ...group, cases: group.cases.filter((_, cIndex) => cIndex !== caseIndex) }
          : group,
      ),
    );
    const removed = draft[groupIndex]?.cases[caseIndex];
    if (removed) setRemovedCaseKeys((keys) => [...keys, removed.key]);
  };

  const addUseCaseGroup = () => {
    setDraft((previous) => [
      ...previous,
      {
        title: "新用例集",
        slug: `usecase-${crypto.randomUUID().slice(0, 8)}`,
        isNew: true,
        cases: [],
      },
    ]);
  };

  const persistGroups = async (groups: PlanGroup[], removed: string[] = []) => {
    if (!projectId || !planVersionId || groupBusy) return false;
    setGroupBusy(true);
    setGroupError(null);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}/plan/edits`, {
        method: "POST",
        body: JSON.stringify({
          planVersionId,
          categories: groups.map((group) => ({
            slug: group.slug ?? `usecase-${group.title}`,
            name: group.title,
          })),
          cases: groups.flatMap((group) =>
            group.cases.map((item) => ({
              caseKey: item.key,
              title: item.title,
              priority: item.priority,
              description: item.goal ?? "",
              categorySlug: group.slug ?? null,
              steps: (item.stepList ?? []).map((step) => ({
                type: step.type,
                description: step.description,
              })),
            })),
          ),
          removedCaseKeys: removed,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setGroupError(body.error ?? `操作失败：${response.status}`);
        return false;
      }
      onChanged?.();
      return true;
    } finally {
      setGroupBusy(false);
    }
  };

  const renameGroup = async (group: PlanGroup) => {
    const value = renameValue.trim();
    if (!value || value === group.title) {
      setRenamingKey(null);
      return;
    }
    const groupKey = group.slug ?? group.title;
    const next = plan.map((item) =>
      (item.slug ?? item.title) === groupKey ? { ...item, title: value } : item,
    );
    if (await persistGroups(next)) {
      setRenamingKey(null);
    }
  };

  const deleteGroup = (group: PlanGroup) => {
    setGroupMenuKey(null);
    setPendingDeleteGroup(group);
  };

  const confirmDeleteGroup = async () => {
    const group = pendingDeleteGroup;
    if (!group) return;
    const groupKey = group.slug ?? group.title;
    const next = plan.filter((item) => (item.slug ?? item.title) !== groupKey);
    const removed = group.cases.map((item) => item.key);
    if (!(await persistGroups(next, removed))) {
      setPendingDeleteGroup(null);
      setGroupError("删除用例集失败，请重试");
      onNotify?.("删除用例集失败，请重试");
      return;
    }
    setPendingDeleteGroup(null);
    onGroupRemoved?.(groupKey);
    onNotify?.(
      removed.length > 0
        ? `已删除用例集「${group.title}」及 ${removed.length} 条测试`
        : `已删除用例集「${group.title}」`,
    );
  };

  const saveEditor = async () => {
    if (!projectId || editorSaving) return;
    let groups = draft;
    if (editorTab === "yaml") {
      try {
        groups = yamlToPlan(yamlText);
        setDraft(groups);
      } catch (error) {
        setEditorError(error instanceof Error ? error.message : "YAML 解析失败");
        return;
      }
    }
    if (groups.some((group) => !group.title.trim())) {
      setEditorError("用例集名称不能为空");
      return;
    }
    if (groups.some((group) => group.cases.some((item) => !item.title.trim()))) {
      setEditorError("测试名称不能为空");
      return;
    }
    const keys = groups.flatMap((group) => group.cases.map((item) => item.key));
    if (new Set(keys).size !== keys.length) {
      setEditorError("测试 key 重复，请检查 YAML");
      return;
    }
    if (!planVersionId) {
      setEditorError("当前计划版本不可编辑，请刷新后重试");
      return;
    }
    setEditorSaving(true);
    setEditorError(null);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}/plan/edits`, {
        method: "POST",
        body: JSON.stringify({
          planVersionId,
          categories: groups.map((group) => ({
            slug: group.slug ?? `usecase-${group.title}`,
            name: group.title,
          })),
          cases: groups.flatMap((group) =>
            group.cases.map((item) => ({
              caseKey: item.key,
              title: item.title,
              priority: item.priority,
              description: item.goal ?? "",
              categorySlug: group.slug ?? null,
              steps: (item.stepList ?? []).map((step) => ({
                type: step.type,
                description: step.description,
              })),
            })),
          ),
          removedCaseKeys,
        }),
      });
      if (!response.ok) {
        if (response.status === 409) {
          setEditorError("计划已被更新，请刷新后重试");
          onChanged?.();
          return;
        }
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setEditorError(body.error ?? `保存失败：${response.status}`);
        return;
      }
      setEditorOpen(false);
      onChanged?.();
      onNotify?.("测试计划已保存");
    } finally {
      setEditorSaving(false);
    }
  };

  if (editorOpen) {
    return (
      <div className="panel-body plan-editor">
        <div className="plan-editor-summary">
          <span>
            {draft.reduce((sum, group) => sum + group.cases.length, 0)} 条测试 ·{" "}
            {draft.length} 个用例集
          </span>
          <InfoTip title="关于测试计划">
            编辑后点击保存才会写入项目；Form 和 YAML 是同一份计划数据的两种视图。
            步骤中普通行是操作，`assert:` 开头是断言。
          </InfoTip>
        </div>
        <div className="plan-editor-bar">
          <div className="run-view-tabs" role="tablist" aria-label="编辑方式">
            <button
              role="tab"
              aria-selected={editorTab === "form"}
              className={`run-view-tab ${editorTab === "form" ? "active" : ""}`}
              onClick={() => {
                if (editorTab === "yaml") {
                  try {
                    setDraft(yamlToPlan(yamlText));
                  } catch (error) {
                    setEditorError(
                      error instanceof Error ? error.message : "YAML 解析失败",
                    );
                    return;
                  }
                }
                setEditorError(null);
                setEditorTab("form");
              }}
            >
              Form
            </button>
            <button
              role="tab"
              aria-selected={editorTab === "yaml"}
              className={`run-view-tab ${editorTab === "yaml" ? "active" : ""}`}
              onClick={() => {
                setYamlText(planToYaml(draft));
                setEditorTab("yaml");
              }}
            >
              YAML
            </button>
          </div>
          <div className="plan-editor-actions">
            <button
              className="secondary-button"
              disabled={editorSaving}
              onClick={() => {
                const current = editorTab === "yaml" ? yamlText : planToYaml(draft);
                if (current !== editorBaseline) {
                  setDiscardEditorConfirm(true);
                  return;
                }
                setEditorOpen(false);
              }}
            >
              取消
            </button>
            <button
              className="primary-button"
              disabled={
                editorSaving ||
                (editorTab === "yaml" ? yamlText : planToYaml(draft)) === editorBaseline
              }
              onClick={() => void saveEditor()}
            >
              {editorSaving ? "保存中…" : "保存"}
            </button>
          </div>
        </div>

        {editorError && <div className="global-error">{editorError}</div>}

        {editorTab === "yaml" ? (
          <textarea
            className="setup-input plan-yaml"
            value={yamlText}
            spellCheck={false}
            onChange={(event) => setYamlText(event.target.value)}
          />
        ) : (
          <div className="plan-editor-groups">
            {draft.map((group, groupIndex) => (
              <section className="plan-editor-group" key={group.slug ?? groupIndex}>
                <div className="plan-editor-group-head">
                  <input
                    className="setup-input plan-editor-group-name"
                    value={group.title}
                    onChange={(event) =>
                      setDraft((previous) =>
                        previous.map((item, index) =>
                          index === groupIndex
                            ? { ...item, title: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                  <span className="muted">
                    {group.cases.length} 条测试 · {group.isNew ? "新增" : "已有"}
                  </span>
                  <div className="row-menu-wrap">
                    <button
                      className="icon-button ghost"
                      title="用例集操作"
                      onClick={() =>
                        setOpenEditorMenu(openEditorMenu === groupIndex ? null : groupIndex)
                      }
                    >
                      <MoreHorizontal size={15} />
                    </button>
                    {openEditorMenu === groupIndex && (
                      <div className="row-menu" role="menu">
                        <button
                          role="menuitem"
                          onClick={() => {
                            setOpenEditorMenu(null);
                            addTestCase(groupIndex);
                          }}
                        >
                          <Plus size={13} /> 添加测试
                        </button>
                        <button
                          role="menuitem"
                          onClick={() => {
                            setOpenEditorMenu(null);
                            document
                              .querySelectorAll<HTMLInputElement>(".plan-editor-group-name")
                              [groupIndex]?.focus();
                          }}
                        >
                          重命名用例集
                        </button>
                        <button
                          className="danger"
                          role="menuitem"
                          onClick={() => {
                            setOpenEditorMenu(null);
                            setPendingDeleteEditorGroup({
                              index: groupIndex,
                              title: group.title,
                              count: group.cases.length,
                            });
                          }}
                        >
                          <Trash2 size={13} /> 删除用例集
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="plan-editor-cases">
                  {group.cases.map((item, caseIndex) => {
                    const expanded = expandedCases[item.key] === true;
                    const stepList = item.stepList ?? [];
                    return (
                      <div className={`plan-editor-case ${expanded ? "expanded" : ""}`} key={item.key}>
                        <button
                          type="button"
                          className="plan-editor-case-head"
                          onClick={() =>
                            setExpandedCases((previous) => ({
                              ...previous,
                              [item.key]: !expanded,
                            }))
                          }
                        >
                          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          <span className={`priority priority-${item.priority.toLowerCase()}`} />
                          <strong className="plan-editor-case-title">
                            {item.title || "未命名测试"}
                          </strong>
                          <span className="muted">{stepList.length || item.steps || 0} 步</span>
                        </button>
                        {expanded && (
                          <div className="plan-editor-case-body">
                            <label className="plan-editor-field">
                              <span>Priority</span>
                              <select
                                className="setup-input"
                                value={item.priority}
                                onChange={(event) =>
                                  patchCase(groupIndex, caseIndex, {
                                    priority: event.target.value as "High" | "Medium" | "Low",
                                  })
                                }
                              >
                                <option value="High">High</option>
                                <option value="Medium">Medium</option>
                                <option value="Low">Low</option>
                              </select>
                            </label>
                            <label className="plan-editor-field">
                              <span>Name</span>
                              <input
                                className="setup-input"
                                value={item.title}
                                placeholder="测试名称"
                                onChange={(event) =>
                                  patchCase(groupIndex, caseIndex, { title: event.target.value })
                                }
                              />
                            </label>
                            <label className="plan-editor-field plan-editor-field-block">
                              <span>Goal</span>
                              <textarea
                                className="setup-input plan-editor-goal"
                                rows={3}
                                placeholder="这个测试通过时必须为真"
                                value={item.goal ?? ""}
                                onChange={(event) =>
                                  patchCase(groupIndex, caseIndex, { goal: event.target.value })
                                }
                              />
                            </label>
                            <div className="plan-editor-steps">
                              {stepList.map((step, stepIndex) => (
                                <div className="plan-editor-step" key={stepIndex}>
                                  <button
                                    type="button"
                                    className={`plan-step-icon ${step.type === "assertion" ? "assert" : "action"}`}
                                    title={
                                      step.type === "assertion"
                                        ? "断言（点击改为操作）"
                                        : "操作（点击改为断言）"
                                    }
                                    onClick={() => {
                                      const next = [...stepList];
                                      next[stepIndex] = {
                                        ...step,
                                        type:
                                          step.type === "assertion" ? "action" : "assertion",
                                      };
                                      patchCase(groupIndex, caseIndex, {
                                        stepList: next,
                                        steps: next.length,
                                      });
                                    }}
                                  >
                                    {step.type === "assertion" ? "⚑" : "✻"}
                                  </button>
                                  <input
                                    className="setup-input plan-editor-step-input"
                                    value={step.description}
                                    placeholder="步骤描述"
                                    onChange={(event) => {
                                      const next = [...stepList];
                                      next[stepIndex] = {
                                        ...step,
                                        description: event.target.value,
                                      };
                                      patchCase(groupIndex, caseIndex, {
                                        stepList: next,
                                        steps: next.length,
                                      });
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="icon-button ghost"
                                    title="删除步骤"
                                    onClick={() => {
                                      const next = stepList.filter(
                                        (_, index) => index !== stepIndex,
                                      );
                                      patchCase(groupIndex, caseIndex, {
                                        stepList: next,
                                        steps: next.length,
                                      });
                                    }}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              ))}
                              <button
                                type="button"
                                className="text-button plan-editor-add-step"
                                onClick={() => {
                                  const next = [
                                    ...stepList,
                                    { type: "action" as const, description: "" },
                                  ];
                                  patchCase(groupIndex, caseIndex, {
                                    stepList: next,
                                    steps: next.length,
                                  });
                                }}
                              >
                                <Plus size={12} /> Add Step
                              </button>
                            </div>
                            <button
                              type="button"
                              className="text-button danger-text plan-editor-delete-test"
                              onClick={() => removeTestCase(groupIndex, caseIndex)}
                            >
                              <Trash2 size={12} /> Delete Test
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <button
                  className="secondary-button plan-editor-add"
                  onClick={() => addTestCase(groupIndex)}
                >
                  <Plus size={13} /> 添加测试
                </button>
              </section>
            ))}
            <button className="secondary-button plan-editor-add" onClick={addUseCaseGroup}>
              <Plus size={13} /> 添加用例集
            </button>
          </div>
        )}

        {pendingDeleteEditorGroup && (
          <ConfirmDialog
            title="删除用例集"
            message={
              pendingDeleteEditorGroup.count > 0
                ? `将删除用例集「${pendingDeleteEditorGroup.title}」及其中的 ${pendingDeleteEditorGroup.count} 条测试，保存后生效。`
                : `将删除用例集「${pendingDeleteEditorGroup.title}」，保存后生效。`
            }
            confirmLabel="删除"
            danger
            onConfirm={() => {
              const target = pendingDeleteEditorGroup;
              setDraft((previous) =>
                previous.filter((_, index) => index !== target.index),
              );
              setPendingDeleteEditorGroup(null);
              onNotify?.(`已从计划中移除用例集「${target.title}」，保存后生效`);
            }}
            onCancel={() => setPendingDeleteEditorGroup(null)}
          />
        )}

        {discardEditorConfirm && (
          <ConfirmDialog
            title="放弃修改"
            message="还有未保存的修改，确定离开编辑吗？"
            confirmLabel="放弃"
            danger
            onConfirm={() => {
              setDiscardEditorConfirm(false);
              setEditorOpen(false);
            }}
            onCancel={() => setDiscardEditorConfirm(false)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="panel-body plan-body">
      <div className="plan-toolbar">
        <span className="plan-count">
          {total} 条测试
          {showSelection ? (
            <span className="blue"> · +{total} 条来自本次会话</span>
          ) : (
            <span className="muted"> · {plan.length} 个用例集</span>
          )}
        </span>
        {diff && showSelection && (
          <span className="plan-diff-summary">
            <span className="diff-added">+{diff.added} 新增</span>
            <span className="diff-changed">~{diff.changed} 修改</span>
            <span className="diff-removed">−{diff.removed} 删除</span>
            <span className="muted">{diff.unchanged} 未变</span>
          </span>
        )}
        <div className="plan-actions">
          {showSelection && environments.length > 1 && (
            <label className="plan-environment-picker">
              <span>环境</span>
              <select
                className="setup-input"
                value={environmentId ?? ""}
                onChange={(event) => onEnvironmentChange?.(event.target.value)}
              >
                {environments.map((item) => (
                  <option key={item.id ?? item.name} value={item.id ?? ""}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <InfoTip title="关于测试计划">
            应用前这里是提案，勾选后才会写入项目。应用后每条用例都带有目标与步骤；
            用例集右上角的菜单可以重命名或删除。
          </InfoTip>
          {showSelection ? (
            <>
              <button
                className="secondary-button"
                disabled={!planVersionId || selectedTotal === 0}
                onClick={() => onApply?.(false, selectedKeys)}
              >
                仅应用
              </button>
              <button
                className="primary-button"
                disabled={!planVersionId || selectedTotal === 0}
                onClick={() => onApply?.(true, selectedKeys)}
              >
                应用并运行 {selectedTotal} 条测试 <ChevronDown size={14} />
              </button>
            </>
          ) : (
            <>
              {status === "applied" && (
                <button className="secondary-button" onClick={openEditor}>
                  编辑测试计划
                </button>
              )}
              <button
                className="primary-button"
                disabled={!planVersionId}
                onClick={() => onApply?.(true)}
              >
                运行 {total} 条测试
              </button>
            </>
          )}
        </div>
      </div>

      {groupError && <div className="global-error">{groupError}</div>}

      <div className="plan-tree">
        {plan.map((group) => {
          const groupChecked = group.cases.every((item) => checked[item.key]);
          const groupKey = group.slug ?? group.title;
          const canManage = status === "applied" && !showSelection;
          return (
            <div className="plan-group" key={groupKey}>
              <div className="plan-group-head">
                {showSelection && (
                  <input
                    type="checkbox"
                    checked={groupChecked}
                    onChange={(event) => {
                      const value = event.target.checked;
                      setChecked((previous) => {
                        const next = { ...previous, [group.title]: value };
                        for (const item of group.cases) next[item.key] = value;
                        return next;
                      });
                    }}
                  />
                )}
                {renamingKey === groupKey ? (
                  <>
                    <input
                      className="setup-input plan-editor-group-name"
                      autoFocus
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void renameGroup(group);
                        if (event.key === "Escape") setRenamingKey(null);
                      }}
                    />
                    <button
                      type="button"
                      className="text-button"
                      disabled={groupBusy}
                      onClick={() => void renameGroup(group)}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setRenamingKey(null)}
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    <span className="plan-group-name">{group.title}</span>
                    <span className="muted">{group.cases.length} 条测试</span>
                    {showSelection && group.cases.filter((item) => item.isNew).length > 0 && (
                      <span className="plan-group-delta">
                        · +{group.cases.filter((item) => item.isNew).length}
                      </span>
                    )}
                    {showSelection && group.isNew && <span className="new-pill">新用例</span>}
                  </>
                )}
                {canManage && (
                  <div
                    ref={groupMenuKey === groupKey ? groupMenuRef : undefined}
                    style={{ position: "relative", marginLeft: "auto" }}
                  >
                    <button
                      type="button"
                      className="icon-button ghost"
                      title="用例集操作"
                      aria-expanded={groupMenuKey === groupKey}
                      onClick={() =>
                        setGroupMenuKey((value) => (value === groupKey ? null : groupKey))
                      }
                    >
                      ⋯
                    </button>
                    {groupMenuKey === groupKey && (
                      <div className="page-menu page-menu-right" style={{ width: 150 }}>
                        <button
                          type="button"
                          className="page-menu-item"
                          onClick={() => {
                            setRenamingKey(groupKey);
                            setRenameValue(group.title);
                            setGroupMenuKey(null);
                          }}
                        >
                          <strong>重命名</strong>
                        </button>
                        <button
                          type="button"
                          className="page-menu-item"
                          disabled={groupBusy}
                          onClick={() => void deleteGroup(group)}
                        >
                          <strong>删除用例集</strong>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="plan-cases">
                {group.cases.map((item) => {
                  const expanded = Boolean(openCases[item.key]);
                  const hasDetail = Boolean(item.goal || item.stepList?.length);
                  return (
                    <div key={item.key} className="plan-case-block">
                      <div className={`plan-case ${showSelection && checked[item.key] ? "selected" : ""}`}>
                        {showSelection && (
                          <input
                            type="checkbox"
                            checked={!!checked[item.key]}
                            onChange={(event) =>
                              setChecked((prev) => ({ ...prev, [item.key]: event.target.checked }))
                            }
                          />
                        )}
                        <button
                          type="button"
                          className="plan-case-main"
                          aria-expanded={expanded}
                          disabled={!hasDetail}
                          onClick={() =>
                            setOpenCases((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                          }
                        >
                          <span className={`priority priority-${item.priority.toLowerCase()}`} />
                          <span className="case-title">{item.title}</span>
                          {showSelection && item.isNew && <span className="new-pill">新</span>}
                          {item.change === "added" && <span className="plan-change added">新增</span>}
                          {item.change === "changed" && <span className="plan-change changed">修改</span>}
                          <span className="case-steps">{item.steps} 步</span>
                          {hasDetail && (
                            <ChevronDown
                              size={14}
                              className={`muted-icon ${expanded ? "case-chevron-open" : ""}`}
                            />
                          )}
                        </button>
                      </div>
                      {expanded && hasDetail && (
                        <div className="plan-case-detail">
                          {item.goal && (
                            <div className="plan-detail-row">
                              <span className="plan-detail-label">目标</span>
                              <p className="plan-detail-text">{item.goal}</p>
                            </div>
                          )}
                          {item.stepList && item.stepList.length > 0 && (
                            <div className="plan-detail-row">
                              <span className="plan-detail-label">步骤</span>
                              <ol className="plan-detail-steps">
                                {item.stepList.map((step, index) => (
                                  <li key={`${item.key}-${index}`}>
                                    <span className="plan-step-index">{index + 1}</span>
                                    <span
                                      className={`plan-step-icon ${step.type === "assertion" ? "assert" : "action"}`}
                                      aria-hidden="true"
                                    >
                                      {step.type === "assertion" ? "⚑" : "✻"}
                                    </span>
                                    <span className="plan-step-text">{step.description}</span>
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {pendingDeleteGroup && (
        <ConfirmDialog
          title="删除用例集"
          message={
            pendingDeleteGroup.cases.length > 0
              ? `将删除用例集「${pendingDeleteGroup.title}」及其中的 ${pendingDeleteGroup.cases.length} 条测试，此操作不可撤销。`
              : `将删除用例集「${pendingDeleteGroup.title}」。`
          }
          confirmLabel="删除"
          danger
          busy={groupBusy}
          onConfirm={() => void confirmDeleteGroup()}
          onCancel={() => {
            if (!groupBusy) setPendingDeleteGroup(null);
          }}
        />
      )}
    </div>
  );
}


