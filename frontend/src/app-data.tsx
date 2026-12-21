import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { MeResponse, PendingKind, ProjectSummary } from "@reintest/shared";
import { authFetch } from "./keycloak";
import { mockProjects, mockSessions, toProjectRow, type ProjectRow, type SessionRow } from "./data/mock";
import { workspaceIdFromPath, workspacePrefixedPath } from "./workspace-url";

export interface AppDataValue {
  me: MeResponse | null;
  workspaces: Array<{ workspaceId: string; name: string; role: string }>;
  activeWorkspaceId: string | null;
  reloadMe: () => Promise<void>;
  projects: ProjectSummary[];
  projectRows: ProjectRow[];
  sessions: SessionRow[];
  pendingBySession: Record<string, { projectId?: string; kind: PendingKind }>;
  pendingByProject: Record<string, PendingKind>;
  loading: boolean;
  error: string | null;
  isPreview: boolean;
  reloadProjects: () => Promise<void>;
  setSessions: (sessions: SessionRow[]) => void;
  setSessionPending: (
    sessionId: string,
    projectId: string | undefined,
    kind: PendingKind | null,
  ) => void;
}

const AppDataContext = createContext<AppDataValue | null>(null);

export function useAppData(): AppDataValue {
  const value = useContext(AppDataContext);
  if (!value) throw new Error("useAppData must be used inside AppDataProvider");
  return value;
}

export function AppDataProvider({
  children,
  initial,
}: {
  children: ReactNode;
  initial?: { me: MeResponse; projects: ProjectSummary[] };
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [me, setMe] = useState<MeResponse | null>(initial?.me ?? null);
  const [projects, setProjects] = useState<ProjectSummary[]>(initial?.projects ?? []);
  const [projectSessions, setProjectSessions] = useState<SessionRow[]>([]);
  const [pendingBySession, setPendingBySession] = useState<
    Record<string, { projectId?: string; kind: PendingKind }>
  >({});
  const [loading, setLoading] = useState(!initial);
  const pathWorkspaceId = workspaceIdFromPath(location.pathname);
  const queryWorkspaceId = new URLSearchParams(location.search).get("workspace");
  const urlWorkspaceId = pathWorkspaceId ?? queryWorkspaceId;
  const [error, setError] = useState<string | null>(null);

  const setSessionPending = useCallback(
    (sessionId: string, projectId: string | undefined, kind: PendingKind | null) => {
      setPendingBySession((previous) => {
        const next = { ...previous };
        if (!kind) delete next[sessionId];
        else next[sessionId] = { projectId, kind };
        return next;
      });
    },
    [],
  );

  const pendingByProject = useMemo(() => {
    const map: Record<string, PendingKind> = {};
    for (const entry of Object.values(pendingBySession)) {
      if (entry.projectId) map[entry.projectId] = entry.kind;
    }
    return map;
  }, [pendingBySession]);

  const workspaces = useMemo(
    () =>
      (me?.workspaces ?? []).map((workspace) => ({
        workspaceId: workspace.workspaceId,
        name: workspace.name,
        role: String(workspace.role ?? "member"),
      })),
    [me],
  );

  const workspaceId = useMemo(() => {
    const matched = workspaces.find((workspace) => workspace.workspaceId === urlWorkspaceId);
    return matched?.workspaceId ?? workspaces[0]?.workspaceId;
  }, [workspaces, urlWorkspaceId]);

  // 工作区以路径前缀为准：缺失、无效或旧的 ?workspace= 链接重定向到 /{workspaceId}/...
  useEffect(() => {
    if (initial || loading || !workspaceId) return;
    const prefixed = workspaceIdFromPath(location.pathname) === workspaceId;
    const params = new URLSearchParams(location.search);
    const hasLegacyQuery = params.has("workspace");
    if (prefixed && !hasLegacyQuery) return;
    params.delete("workspace");
    const search = params.toString();
    navigate(
      workspacePrefixedPath(
        workspaceId,
        location.pathname,
        search ? `?${search}` : "",
      ),
      { replace: true },
    );
  }, [initial, loading, workspaceId, location.pathname, location.search, navigate]);

  const reloadMe = useCallback(async () => {
    const response = await authFetch("/api/v1/me");
    if (!response.ok) return;
    setMe((await response.json()) as MeResponse);
  }, []);

  const reloadProjects = useCallback(async () => {
    if (!workspaceId) return;
    const response = await authFetch(
      `/api/v1/projects?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
    if (!response.ok) throw new Error(`加载项目失败: ${response.status}`);
    setProjects((await response.json()) as ProjectSummary[]);
  }, [workspaceId]);

  useEffect(() => {
    if (initial) return;
    void (async () => {
      try {
        const response = await authFetch("/api/v1/me");
        if (!response.ok) throw new Error(`加载用户失败: ${response.status}`);
        const data = (await response.json()) as MeResponse;
        setMe(data);
        if (!data.workspaces.length) {
          setError("你还没有工作空间，请先创建工作区");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    })();
  }, [initial]);

  useEffect(() => {
    if (initial || !workspaceId) return;
    void reloadProjects().catch((err) => {
      setError(err instanceof Error ? err.message : String(err));
    });
  }, [initial, workspaceId, reloadProjects]);

  const projectRows = useMemo(
    () =>
      initial
        ? mockProjects
        : projects.map((project) => toProjectRow(project, me?.user.name ?? "—")),
    [initial, projects, me?.user.name],
  );

  const value: AppDataValue = {
    me,
    workspaces,
    activeWorkspaceId: workspaceId ?? null,
    reloadMe,
    projects,
    projectRows,
    sessions: initial ? mockSessions : projectSessions,
    pendingBySession,
    pendingByProject,
    loading,
    error,
    isPreview: Boolean(initial),
    reloadProjects,
    setSessions: setProjectSessions,
    setSessionPending,
  };

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}
