export interface DashboardLiveCase {
  caseKey: string;
  label: string;
  phase: string;
  stepIndex: number | null;
  stepTotal: number | null;
  updatedAt: string | null;
}

export interface DashboardRun {
  id: string;
  projectId: string;
  projectName: string | null;
  environmentName: string;
  status: string;
  active: boolean;
  expectedCount: number;
  completedCount: number;
  progress: {
    passed: number;
    failed: number;
    skipped: number;
    running: number;
    pending: number;
    total: number;
    percent: number;
  };
  failureClasses: Array<{ key: string; count: number }>;
  runSource: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  durationMs: number;
  liveCases: DashboardLiveCase[];
}

export interface DashboardProject {
  id: string;
  name: string;
  status: string;
  workspaceId: string;
  workspaceName: string | null;
  creatorName: string | null;
  createdAt: string;
  updatedAt: string;
  baseUrl: string | null;
  environmentCount: number;
  caseCount: number;
  runCount: number;
  active: boolean;
  activityState: "active" | "recent" | "idle" | string;
  activeReasons: string[];
  sessionCount: number;
  activeSessionCount: number;
  latestRun: DashboardRun | null;
  activeExecution: DashboardRun | null;
  lastActivityAt: string | null;
}

export interface DashboardSession {
  id: string;
  title: string;
  projectId: string | null;
  projectName: string | null;
  workspaceId: string;
  workspaceName: string | null;
  status: string;
  active: boolean;
  stopReason: string | null;
  createdAt: string;
  updatedAt: string;
  lastEventAt: string | null;
  lastEventType: string | null;
  lastActivityAt: string;
  pendingAction: {
    id: string;
    kind: string;
    toolName: string;
    createdAt: string;
  } | null;
}

export interface DashboardActivity {
  id: string;
  at: string;
  kind: string;
  projectId: string | null;
  projectName: string | null;
  title: string;
  detail: string | null;
}

export interface DashboardSummary {
  projects: {
    total: number;
    active: number;
    draft: number;
    created: number;
    archived: number;
  };
  sessions: {
    total: number;
    active: number;
    pendingApproval: number;
  };
  executions: {
    total: number;
    active: number;
    completed: number;
    failed: number;
    cancelled: number;
    dispatching: number;
    running: number;
  };
  last24h: {
    executions: number;
    passed: number;
    failed: number;
    skipped: number;
    passRate: number | null;
  };
}

export interface DashboardTrendPoint {
  date: string;
  passed: number;
  failed: number;
  skipped: number;
  passRate: number | null;
}

export interface DashboardFailure {
  id: string;
  executionId: string;
  projectId: string;
  projectName: string | null;
  caseKey: string;
  title: string | null;
  failureClass: string | null;
  failureError: string | null;
  failureSignature: string | null;
  retryCount: number;
  createdAt: string;
  startedAt: string | null;
  flaky: boolean;
}

export interface DashboardFlakyCase {
  projectId: string;
  projectName: string | null;
  caseKey: string;
  title: string | null;
  passed: number;
  failed: number;
}

export interface DashboardQuality {
  windowDays: number;
  trend: DashboardTrendPoint[];
  previous: { passed: number; failed: number; passRate: number | null };
  current: {
    passed: number;
    failed: number;
    skipped: number;
    passRate: number | null;
    runs: number;
    failedCases: number;
    failedResults: number;
    flakyCount: number;
  };
  failures: DashboardFailure[];
  failureClasses: Array<{ key: string; count: number }>;
  flaky: DashboardFlakyCase[];
}

export interface DashboardData {
  generatedAt: string;
  freshnessWindowMs: number;
  workspaces: Array<{ workspaceId: string; name: string; role: string }>;
  scopeWorkspaceId: string | null;
  summary: DashboardSummary;
  quality: DashboardQuality;
  projects: DashboardProject[];
  activeProjectIds: string[];
  sessions: DashboardSession[];
  executions: DashboardRun[];
  activity: DashboardActivity[];
}

export interface DashboardRunCase {
  id: string;
  caseKey: string;
  title: string | null;
  status: string;
  failureClass: string | null;
  failureError: string | null;
  failureSignature: string | null;
  durationMs: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  retryCount: number;
}

export interface DashboardRunCasesResponse {
  id: string;
  projectId: string;
  projectName: string | null;
  status: string;
  runSource: string;
  expectedCount: number;
  completedCount: number;
  startedAt: string | null;
  finishedAt: string | null;
  cases: DashboardRunCase[];
}
