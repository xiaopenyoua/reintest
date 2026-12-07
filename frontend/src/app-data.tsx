import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { MeResponse, ProjectSummary } from "@reintest/shared";
import { authFetch } from "./keycloak";
import { mockProjects, mockSessions, toProjectRow, type ProjectRow, type SessionRow } from "./data/mock";

export interface AppDataValue {
  me: MeResponse | null;
  projects: ProjectSummary[];
  projectRows: ProjectRow[];
  sessions: SessionRow[];
  loading: boolean;
  error: string | null;
  isPreview: boolean;
  reloadProjects: () => Promise<void>;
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
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState<string | null>(null);

  const workspaceId = me?.workspaces[0]?.workspaceId;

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
        const wsId = data.workspaces[0]?.workspaceId;
        if (wsId) {
          const projectResponse = await authFetch(
            `/api/v1/projects?workspaceId=${encodeURIComponent(wsId)}`,
          );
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

  const projectRows = useMemo(
    () =>
      initial
        ? mockProjects
        : projects.map((project) => toProjectRow(project, me?.user.name ?? "—")),
    [initial, projects, me?.user.name],
  );

  const value: AppDataValue = {
    me,
    projects,
    projectRows,
    sessions: initial ? mockSessions : [],
    loading,
    error,
    isPreview: Boolean(initial),
    reloadProjects,
  };

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}
