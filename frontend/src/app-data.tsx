import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { MeResponse, PendingKind, ProjectSummary } from "@reintest/shared";
import { authFetch } from "./keycloak";
import { mockProjects, mockSessions, toProjectRow, type ProjectRow, type SessionRow } from "./data/mock";

const WORKSPACE_KEY = "reintest:workspace";

export interface AppDataValue {
  me: MeResponse | null;
  workspaces: Array<{ workspaceId: string; name: string; role: string }>;
  activeWorkspaceId: string | null;
  setActiveWorkspace: (workspaceId: string) => void;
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
  const [me, setMe] = useState<MeResponse | null>(initial?.me ?? null);
  const [projects, setProjects] = useState<ProjectSummary[]>(initial?.projects ?? []);
  const [projectSessions, setProjectSessions] = useState<SessionRow[]>([]);
  const [pendingBySession, setPendingBySession] = useState<
    Record<string, { projectId?: string; kind: PendingKind }>
  >({});
  const [loading, setLoading] = useState(!initial);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(WORKSPACE_KEY);
    } catch {
      return null;
    }
  });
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
    const stored = workspaces.find((workspace) => workspace.workspaceId === activeWorkspaceId);
    return stored?.workspaceId ?? workspaces[0]?.workspaceId;
  }, [workspaces, activeWorkspaceId]);

  const setActiveWorkspace = useCallback((next: string) => {
    setActiveWorkspaceId(next);
    try {
      localStorage.setItem(WORKSPACE_KEY, next);
    } catch {
      // ignore storage failures
    }
  }, []);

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
        if (response.status === 502) {
          setError("无法连接团队服务，请稍后重试");
          return;
        }
        if (!response.ok) throw new Error(`加载用户失败: ${response.status}`);
        const data = (await response.json()) as MeResponse;
        setMe(data);

        const stored = (() => {
          try {
            return localStorage.getItem(WORKSPACE_KEY);
          } catch {
            return null;
          }
        })();
        const matched = data.workspaces.find(
          (workspace) => workspace.workspaceId === stored,
        );
        if (stored && !matched) {
          try {
            localStorage.removeItem(WORKSPACE_KEY);
          } catch {
            // ignore storage failures
          }
        }
        if (!data.workspaces.length) {
          setActiveWorkspaceId(null);
          setError("你还没有加入任何 team 工作区，请联系管理员");
          return;
        }
        const wsId = matched?.workspaceId ?? data.workspaces[0]?.workspaceId;
        if (wsId) {
          setActiveWorkspaceId(wsId);
          const projectResponse = await authFetch(
            `/api/v1/projects?workspaceId=${encodeURIComponent(wsId)}`,
          );
          if (projectResponse.status === 502) {
            setError("无法连接团队服务，请稍后重试");
            return;
          }
          if (!projectResponse.ok) {
            throw new Error(`加载项目失败: ${projectResponse.status}`);
          }
          setProjects((await projectResponse.json()) as ProjectSummary[]);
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
    setActiveWorkspace,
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
