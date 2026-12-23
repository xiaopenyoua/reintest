export type ProjectPanelTab = "setup" | "exploration" | "plan" | "agents";

export type ProjectCaseTab = "preview" | "code" | "history";

export type ProjectSettingsTab = "general" | "environment" | "context";

interface ProjectScope {
  sessionId?: string;
}

export type ProjectView =
  | ({ kind: "panel"; panel: ProjectPanelTab } & ProjectScope)
  | ({ kind: "testCases" } & ProjectScope)
  | ({
      kind: "testCase";
      caseKey: string;
      caseTab?: ProjectCaseTab;
      runId?: string;
    } & ProjectScope)
  | ({ kind: "runs" } & ProjectScope)
  | ({ kind: "run"; runId: string } & ProjectScope)
  | ({ kind: "insights" } & ProjectScope)
  | ({ kind: "activity" } & ProjectScope)
  | ({ kind: "settings"; settingsTab?: ProjectSettingsTab } & ProjectScope);

export interface ParsedProjectPath {
  projectId: string;
  sessionId?: string;
  view: ProjectView;
}

const PANEL_TABS: ProjectPanelTab[] = ["setup", "exploration", "plan", "agents"];
const CASE_TABS: ProjectCaseTab[] = ["preview", "code", "history"];
const SETTINGS_TABS: ProjectSettingsTab[] = [
  "general",
  "environment",
  "context",
];

export function parseProjectPath(pathname: string): ParsedProjectPath | null {
  let segments = pathname
    .split("/")
    .filter(Boolean)
    .map(decodeURIComponent);
  // 支持 /{workspaceId}/projects/:projectId/... 以及旧的无前缀 /projects/:projectId/...
  if (segments[0] !== "projects") {
    if (segments[1] !== "projects") return null;
    segments = segments.slice(1);
  }
  const projectId = segments[1];
  if (!projectId || projectId === "new") return null;
  const remaining = segments.slice(2);
  let sessionId: string | undefined;
  let viewSegments = remaining;
  if (remaining[0] === "sessions" && remaining[1]) {
    sessionId = remaining[1];
    viewSegments = remaining.slice(2);
  }
  if (!viewSegments.length) {
    return { projectId, sessionId, view: { kind: "panel", panel: "setup", sessionId } };
  }

  const [head, ...rest] = viewSegments;

  if (PANEL_TABS.includes(head as ProjectPanelTab)) {
    return {
      projectId,
      sessionId,
      view: { kind: "panel", panel: head as ProjectPanelTab, sessionId },
    };
  }
  if (head === "cases") {
    if (!rest.length) return { projectId, sessionId, view: { kind: "testCases", sessionId } };
    if (rest[1] === "runs" && rest[2]) {
      return {
        projectId,
        sessionId,
        view: {
          kind: "testCase",
          caseKey: rest[0]!,
          runId: rest[2],
          sessionId,
        },
      };
    }
    const caseTab = CASE_TABS.includes(rest[1] as ProjectCaseTab)
      ? (rest[1] as ProjectCaseTab)
      : undefined;
    return {
      projectId,
      sessionId,
      view: { kind: "testCase", caseKey: rest[0]!, caseTab, sessionId },
    };
  }
  if (head === "runs") {
    if (!rest.length) return { projectId, sessionId, view: { kind: "runs", sessionId } };
    return { projectId, sessionId, view: { kind: "run", runId: rest[0]!, sessionId } };
  }
  if (head === "insights" && !rest.length) {
    return { projectId, sessionId, view: { kind: "insights", sessionId } };
  }
  if (head === "activity" && !rest.length) {
    return { projectId, sessionId, view: { kind: "activity", sessionId } };
  }
  if (head === "settings") {
    const settingsTab = SETTINGS_TABS.includes(rest[0] as ProjectSettingsTab)
      ? (rest[0] as ProjectSettingsTab)
      : undefined;
    return { projectId, sessionId, view: { kind: "settings", settingsTab, sessionId } };
  }

  return { projectId, sessionId, view: { kind: "panel", panel: "setup", sessionId } };
}

export function projectBasePath(projectId: string, sessionId?: string): string {
  const base = `/projects/${encodeURIComponent(projectId)}`;
  return sessionId ? `${base}/sessions/${encodeURIComponent(sessionId)}` : base;
}

export function projectViewPath(projectId: string, view: ProjectView): string {
  const base = projectBasePath(projectId, view.sessionId);
  switch (view.kind) {
    case "panel":
      return view.panel === "setup" ? base : `${base}/${view.panel}`;
    case "testCases":
      return `${base}/cases`;
    case "testCase": {
      if (view.runId) {
        return `${base}/cases/${encodeURIComponent(view.caseKey)}/runs/${encodeURIComponent(view.runId)}`;
      }
      const tabSuffix =
        view.caseTab && view.caseTab !== "preview" ? `/${view.caseTab}` : "";
      return `${base}/cases/${encodeURIComponent(view.caseKey)}${tabSuffix}`;
    }
    case "runs":
      return `${base}/runs`;
    case "run":
      return `${base}/runs/${encodeURIComponent(view.runId)}`;
    case "insights":
      return `${base}/insights`;
    case "activity":
      return `${base}/activity`;
    case "settings":
      return view.settingsTab ? `${base}/settings/${view.settingsTab}` : `${base}/settings`;
  }
}

/** 旧链接 (?page=…&runId=…&tab=…) 到新 path 的映射，返回 null 表示无需迁移。 */
export function legacyViewFromQuery(
  page: string | null,
  runId: string | null,
  tab: string | null,
  sessionId?: string,
): ProjectView | null {
  if (page === "runs") return { kind: "runs", sessionId };
  if (page === "testCases") return { kind: "testCases", sessionId };
  if (page === "insights") return { kind: "insights", sessionId };
  if (page === "activity") return { kind: "activity", sessionId };
  if (page === "settings") return { kind: "settings", sessionId };
  if (page === "run" && runId) return { kind: "run", runId, sessionId };
  if (
    tab === "setup" ||
    tab === "exploration" ||
    tab === "plan" ||
    tab === "agents"
  ) {
    return { kind: "panel", panel: tab, sessionId };
  }
  return null;
}
