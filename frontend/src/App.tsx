import { useEffect, useMemo, useRef, useState } from "react";
import {
  BrowserRouter,
  MemoryRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import type { MeResponse, SessionSummary } from "@reintest/shared";
import { X } from "lucide-react";
import { Sidebar, type ProjectMenuAction } from "./components/Sidebar";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { AppDataProvider, useAppData } from "./app-data";
import { authFetch, keycloak } from "./keycloak";
import { useSessionEvents } from "./useSessionEvents";
import { mockMe, mockPlan, mockSessions } from "./data/mock";
import { ProjectsPage } from "./pages/ProjectsPage";
import { NewProjectPage } from "./pages/NewProjectPage";
import { ProjectPage } from "./pages/ProjectPage";
import { RunsPage } from "./pages/RunsPage";
import { HomePage } from "./pages/HomePage";
import { GetStartedPage } from "./pages/GetStartedPage";
import { TestListsPage } from "./pages/TestListsPage";
import { TestListDetailPage } from "./pages/TestListDetailPage";
import { TestSchedulesPage } from "./pages/TestSchedulesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { ActivityPage } from "./pages/ActivityPage";
import { applyTheme, readTheme, type Theme } from "./theme";

function Layout() {
  const data = useAppData();
  const navigate = useNavigate();
  const location = useLocation();

  const projectId = useMemo(() => {
    const match = location.pathname.match(/^\/projects\/([^/]+)/);
    return match?.[1] === "new" ? undefined : match?.[1];
  }, [location.pathname]);
  const sessionId = useMemo(() => {
    const match = location.pathname.match(/\/sessions\/([^/]+)/);
    return match?.[1];
  }, [location.pathname]);
  const project = data.projectRows.find((row) => row.id === projectId);
  const [statsRefresh, setStatsRefresh] = useState(0);
  useEffect(() => {
    const refresh = () => setStatsRefresh((value) => value + 1);
    window.addEventListener("reintest:project-updated", refresh);
    return () => window.removeEventListener("reintest:project-updated", refresh);
  }, []);
  useEffect(() => {
    if (!projectId) {
      setProjectStats({ cases: 0, runs: 0 });
      return;
    }
    let cancelled = false;
    void (async () => {
      const [caseResponse, runResponse] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/test-cases`),
        authFetch(`/api/v1/projects/${projectId}/executions`),
      ]);
      if (cancelled) return;
      let cases = 0;
      let runs = 0;
      if (caseResponse.ok) {
        const body = (await caseResponse.json()) as { cases?: unknown[] };
        cases = body.cases?.length ?? 0;
      }
      if (runResponse.ok) {
        const body = (await runResponse.json()) as unknown[];
        runs = Array.isArray(body) ? body.length : 0;
      }
      setProjectStats({ cases, runs });
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, statsRefresh]);

  const navKey = (() => {
    const page = new URLSearchParams(location.search).get("page");
    if (projectId) {
      if (page === "sources") return "sources";
      if (page === "runs" || page === "run") return "testRuns";
      if (page === "testCases") return "testCases";
      if (page === "insights") return "insights";
      if (page === "activity") return "activity";
      return undefined;
    }
    if (location.pathname === "/projects/new") return undefined;
    if (location.pathname.startsWith("/home")) return "home";
    if (location.pathname.startsWith("/get-started")) return "getStarted";
    if (location.pathname.startsWith("/test-lists")) return "testLists";
    if (location.pathname.startsWith("/test-schedules")) return "testSchedules";
    if (location.pathname.startsWith("/settings")) return "settings";
    if (location.pathname.startsWith("/activity")) return "activity";
    return "allProjects";
  })();
  const [toast, setToast] = useState<string | null>(null);
  const [sessionToDelete, setSessionToDelete] = useState<string | null>(null);
  const [sessionDeleting, setSessionDeleting] = useState(false);
  const [runNotice, setRunNotice] = useState<{
    id: string;
    projectId: string;
    projectName: string;
    passed: number;
    failed: number;
  } | null>(null);
  const lastRunSeen = useRef<string | null>(null);
  const [projectStats, setProjectStats] = useState<{ cases: number; runs: number }>({
    cases: 0,
    runs: 0,
  });
  const [theme, setTheme] = useState<Theme>(() => readTheme());
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const [shareProject, setShareProject] = useState<{ id: string; name: string } | null>(null);
  const [shareMembers, setShareMembers] = useState<
    Array<{ userId: string; name: string | null; email: string | null; role: string }>
  >([]);
  const [copiedLink, setCopiedLink] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("");
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const createWorkspace = async () => {
    const name = workspaceName.trim();
    if (!name || creatingWorkspace) return;
    setCreatingWorkspace(true);
    try {
      const response = await authFetch("/api/v1/workspaces", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        setToast(`创建工作区失败：${response.status}`);
        return;
      }
      const created = (await response.json()) as { workspaceId: string; name: string };
      await data.reloadMe();
      data.setActiveWorkspace(created.workspaceId);
      setCreateWorkspaceOpen(false);
      setWorkspaceName("");
      navigate("/");
    } finally {
      setCreatingWorkspace(false);
    }
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!runNotice) return;
    const timer = window.setTimeout(() => setRunNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [runNotice]);

  useEffect(() => {
    const workspaceId = data.activeWorkspaceId;
    if (!workspaceId) return;
    let cancelled = false;
    const check = async () => {
      try {
        const response = await authFetch(
          `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/latest-run`,
        );
        if (!response.ok || cancelled) return;
        const body = (await response.json()) as {
          run: {
            id: string;
            projectId: string;
            projectName: string;
            status: string;
            passed?: number;
            failed?: number;
          } | null;
        };
        const run = body.run;
        if (!run) return;
        if (!lastRunSeen.current) {
          lastRunSeen.current = run.id;
          return;
        }
        if (run.id === lastRunSeen.current) return;
        lastRunSeen.current = run.id;
        if (run.status === "completed" || run.status === "failed") {
          setRunNotice({
            id: run.id,
            projectId: run.projectId,
            projectName: run.projectName,
            passed: run.passed ?? 0,
            failed: run.failed ?? 0,
          });
        }
      } catch {
        /* polling failure is non-fatal */
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [data.activeWorkspaceId]);

  useEffect(() => {
    if (!createWorkspaceOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCreateWorkspaceOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createWorkspaceOpen]);

  const handleProjectAction = async (id: string, action: ProjectMenuAction) => {
    if (action === "testRuns") {
      navigate(`/projects/${id}?page=runs`);
      return;
    }
    if (action === "insights") {
      navigate(`/projects/${id}?page=insights`);
      return;
    }
    if (action === "share") {
      const target = data.projectRows.find((row) => row.id === id);
      setShareProject({ id, name: target?.name ?? "项目" });
      setCopiedLink(false);
      const workspaceId = data.activeWorkspaceId;
      if (workspaceId) {
        const response = await authFetch(
          `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`,
        );
        if (response.ok) {
          setShareMembers(
            (await response.json()) as Array<{
              userId: string;
              name: string | null;
              email: string | null;
              role: string;
            }>,
          );
        }
      }
      return;
    }
    if (action === "sources") {
      navigate(`/projects/${id}?page=sources`);
      return;
    }
    if (action === "testCases") {
      navigate(`/projects/${id}?page=testCases`);
      return;
    }
    if (action === "settings") {
      navigate(`/projects/${id}?page=settings`);
      return;
    }
    if (action === "activity") {
      navigate(`/projects/${id}?page=activity`);
      return;
    }
    if (action === "delete") {
      if (!window.confirm("确定删除这个项目吗？此操作不可撤销。")) return;
      const response = await authFetch(`/api/v1/projects/${id}`, { method: "DELETE" });
      if (response.ok) {
        await data.reloadProjects().catch(() => {});
        if (projectId === id) navigate("/projects");
      }
      return;
    }
    navigate(`/projects/${id}`);
  };

  const deleteSession = (id: string) => {
    if (!projectId || data.isPreview) return;
    setSessionToDelete(id);
  };

  const confirmDeleteSession = async () => {
    if (!projectId || !sessionToDelete) return;
    const id = sessionToDelete;
    setSessionDeleting(true);
    try {
      const response = await authFetch(`/api/v1/sessions/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        setToast(`删除会话失败：${response.status}`);
        return;
      }
      data.setSessions(data.sessions.filter((session) => session.id !== id));
      setSessionToDelete(null);
      if (sessionId === id) navigate(`/projects/${projectId}`);
    } finally {
      setSessionDeleting(false);
    }
  };

  return (
    <div className="app-shell">
      <Sidebar
        mode={projectId ? "project" : "projects"}
        projectName={project?.name ?? "项目"}
        recentProjects={data.projectRows.map((row) => {
          const pending = data.pendingByProject[row.id];
          const waiting = Object.values(data.pendingBySession).filter(
            (entry) => entry.projectId === row.id,
          ).length;
          const status =
            pending === "confirm"
              ? "有变更待审阅"
              : waiting > 0
                ? `${waiting} 个会话等待你`
                : row.status === "draft"
                  ? "草稿"
                  : "";
          return {
            id: row.id,
            name: row.name,
            status,
            tone: pending ? "review" : undefined,
          };
        })}
        sessions={data.isPreview ? mockSessions : data.sessions}
        activeSessionId={sessionId}
        onProjects={() => navigate("/projects")}
        onProject={(id) => navigate(`/projects/${id}`)}
        onProjectAction={(id, action) => void handleProjectAction(id, action)}
        onNewProject={() => navigate("/projects/new")}
        onNewSession={() => projectId && navigate(`/projects/${projectId}`)}
        onTestRuns={() => projectId && navigate(`/projects/${projectId}?page=runs`)}
        onNav={(key) => {
          if (!projectId) return;
          if (key === "sources") {
            navigate(`/projects/${projectId}?page=sources`);
            return;
          }
          if (key === "testRuns") {
            navigate(`/projects/${projectId}?page=runs`);
            return;
          }
          if (key === "insights") {
            navigate(`/projects/${projectId}?page=insights`);
            return;
          }
          if (key === "testCases") {
            navigate(`/projects/${projectId}?page=testCases`);
            return;
          }
          if (key === "activity") {
            navigate(`/projects/${projectId}?page=activity`);
            return;
          }
          if (key === "settings") {
            navigate(`/projects/${projectId}?page=settings`);
            return;
          }
          if (key === "share") {
            void navigator.clipboard
              ?.writeText(`${window.location.origin}/projects/${projectId}`)
              .catch(() => undefined);
          }
        }}
        onSession={(id) => projectId && navigate(`/projects/${projectId}/sessions/${id}`)}
        onSessionDelete={(id) => void deleteSession(id)}
        activeNav={navKey}
        caseCount={projectStats.cases}
        runCount={projectStats.runs}
        userName={data.me?.user.name ?? data.me?.user.email ?? "用户"}
        userWorkspace={
          data.workspaces.find((workspace) => workspace.workspaceId === data.activeWorkspaceId)
            ?.name ?? "工作区"
        }
        userEmail={data.me?.user.email ?? ""}
        onLogout={() => void keycloak.logout({ redirectUri: window.location.origin })}
        onProfile={() => navigate("/profile")}
        onUnavailable={(label) => setToast(`${label} 暂未开放`)}
        workspaces={data.workspaces}
        activeWorkspaceId={data.activeWorkspaceId}
        onSwitchWorkspace={(workspaceId) => {
          data.setActiveWorkspace(workspaceId);
          navigate("/projects");
        }}
        onCreateWorkspace={() => {
          setWorkspaceName("");
          setCreateWorkspaceOpen(true);
        }}
        onActivity={() => navigate("/activity")}
        theme={theme}
        onThemeChange={setTheme}
        onNavTop={(key) => {
          if (key === "home") {
            navigate("/");
            return;
          }
          if (key === "getStarted") {
            navigate("/get-started");
            return;
          }
          if (key === "testLists") {
            navigate("/test-lists");
            return;
          }
          if (key === "testSchedules") {
            navigate("/test-schedules");
            return;
          }
          if (key === "settings") {
            navigate("/settings");
            return;
          }
        }}
      />
      <main className="app-main">
        {data.error && <div className="global-error">{data.error}</div>}
        <Outlet />
      </main>
      {shareProject && (
        <div className="modal-backdrop" onClick={() => setShareProject(null)}>
          <div className="repo-modal share-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>分享「{shareProject.name}」</strong>
              <button className="icon-button" onClick={() => setShareProject(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="share-body">
              <button
                className="secondary-button"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(`${window.location.origin}/projects/${shareProject.id}`)
                    .catch(() => undefined);
                  setCopiedLink(true);
                }}
              >
                {copiedLink ? "已复制链接" : "复制此页链接"}
              </button>
              <p className="muted">拥有工作区访问权限的人可以查看这个项目。</p>
              <strong className="share-title">有访问权限的人</strong>
              <div className="share-members">
                {shareMembers.map((member) => (
                  <div className="share-member" key={member.userId}>
                    <span className="avatar small">
                      {(member.name ?? member.email ?? "U").slice(0, 2).toUpperCase()}
                    </span>
                    <span className="share-member-name">
                      <strong>{member.name ?? "未命名"}</strong>
                      <span>{member.email ?? ""}</span>
                    </span>
                    <span className="text-faint">{member.role}</span>
                  </div>
                ))}
                {!shareMembers.length && <div className="muted">还没有成员。</div>}
              </div>
            </div>
          </div>
        </div>
      )}

      {createWorkspaceOpen && (
        <div className="modal-backdrop" onClick={() => setCreateWorkspaceOpen(false)}>
          <div className="repo-modal workspace-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>创建工作区</strong>
              <button className="icon-button" onClick={() => setCreateWorkspaceOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="workspace-modal-body">
              <label className="settings-field">
                <span>工作区名称</span>
                <input
                  className="setup-input"
                  placeholder="例如：我的团队"
                  maxLength={80}
                  value={workspaceName}
                  onChange={(event) => setWorkspaceName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void createWorkspace();
                  }}
                />
              </label>
              <div className="modal-actions">
                <button className="secondary-button" onClick={() => setCreateWorkspaceOpen(false)}>
                  取消
                </button>
                <button
                  className="primary-button"
                  disabled={creatingWorkspace || !workspaceName.trim()}
                  onClick={() => void createWorkspace()}
                >
                  {creatingWorkspace ? "创建中…" : "创建"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {sessionToDelete && (
        <ConfirmDialog
          title="删除会话"
          message="会话记录、事件、待确认操作和本地记录都会删除，且不可恢复。"
          confirmLabel="删除会话"
          danger
          busy={sessionDeleting}
          onCancel={() => setSessionToDelete(null)}
          onConfirm={() => void confirmDeleteSession()}
        />
      )}
      {toast && (
        <div className="app-toast" role="status">
          <span className="app-toast-text">{toast}</span>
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
      {runNotice && (
        <div
          className={`app-toast app-toast--notification ${runNotice.failed ? "app-toast--fail" : ""}`}
          role="status"
        >
          <div className="app-toast-body">
            <strong>运行完成 · {runNotice.projectName}</strong>
            <span>
              {runNotice.passed} 通过
              {runNotice.failed ? ` · ${runNotice.failed} 失败` : ""}
            </span>
          </div>
          <button
            type="button"
            className="app-toast-action"
            onClick={() => {
              navigate(
                `/projects/${runNotice.projectId}?page=run&runId=${runNotice.id}`,
              );
              setRunNotice(null);
            }}
          >
            查看
          </button>
          <button
            type="button"
            className="icon-button ghost"
            aria-label="关闭提醒"
            onClick={() => setRunNotice(null)}
          >
            <X size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

function ProjectsRoute() {
  const data = useAppData();
  const navigate = useNavigate();
  return (
    <ProjectsPage
      projects={data.projectRows}
      onNew={() => navigate("/projects/new")}
      onOpen={(id) => navigate(`/projects/${id}`)}
      onAction={(id, action) => {
        if (action === "openNewTab") {
          window.open(`${window.location.origin}/projects/${id}`, "_blank");
          return;
        }
        if (action === "share") {
          void navigator.clipboard
            ?.writeText(`${window.location.origin}/projects/${id}`)
            .catch(() => undefined);
          return;
        }
        if (action === "runAll") {
          navigate(`/projects/${id}/runs`);
          return;
        }
        navigate(`/projects/${id}`);
      }}
    />
  );
}

function NewProjectRoute() {
  const data = useAppData();
  const navigate = useNavigate();

  const create = async (text: string): Promise<boolean> => {
    if (data.isPreview) {
      navigate("/projects/example");
      return true;
    }
    const workspaceId =
      data.activeWorkspaceId ?? data.me?.workspaces[0]?.workspaceId;
    if (!workspaceId) return false;

    // Session-first New Project: the API creates the session plus a visible
    // draft projection in one transaction. Nothing is status='created' yet.
    const response = await authFetch("/api/v1/sessions", {
      method: "POST",
      body: JSON.stringify({ workspaceId, title: text.slice(0, 200) }),
    });
    if (!response.ok) return false;
    const created = (await response.json()) as {
      session: SessionSummary;
      projectId: string;
      draft?: boolean;
    };

    const messageResponse = await authFetch(
      `/api/v1/sessions/${created.session.id}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ text }),
      },
    );
    if (!messageResponse.ok) return false;
    await data.reloadProjects().catch(() => {});
    navigate(`/projects/${created.projectId}/sessions/${created.session.id}`);
    return true;
  };

  return <NewProjectPage onCreate={create} />;
}

function ProjectRoute() {
  const data = useAppData();
  const navigate = useNavigate();
  const { projectId, sessionId } = useParams();
  const project = data.projectRows.find((row) => row.id === projectId);
  useEffect(() => {
    if (!projectId) {
      setProjectStats({ cases: 0, runs: 0 });
      return;
    }
    let cancelled = false;
    void (async () => {
      const [caseResponse, runResponse] = await Promise.all([
        authFetch(`/api/v1/projects/${projectId}/test-cases`),
        authFetch(`/api/v1/projects/${projectId}/executions`),
      ]);
      if (cancelled) return;
      let cases = 0;
      let runs = 0;
      if (caseResponse.ok) {
        const body = (await caseResponse.json()) as { cases?: unknown[] };
        cases = body.cases?.length ?? 0;
      }
      if (runResponse.ok) {
        const body = (await runResponse.json()) as unknown[];
        runs = Array.isArray(body) ? body.length : 0;
      }
      setProjectStats({ cases, runs });
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const navKey = (() => {
    const page = new URLSearchParams(location.search).get("page");
    if (projectId) {
      if (page === "sources") return "sources";
      if (page === "runs" || page === "run") return "testRuns";
      if (page === "testCases") return "testCases";
      if (page === "insights") return "insights";
      if (page === "activity") return "activity";
      return undefined;
    }
    if (location.pathname === "/projects/new") return undefined;
    if (location.pathname.startsWith("/home")) return "home";
    if (location.pathname.startsWith("/get-started")) return "getStarted";
    if (location.pathname.startsWith("/test-lists")) return "testLists";
    if (location.pathname.startsWith("/test-schedules")) return "testSchedules";
    if (location.pathname.startsWith("/settings")) return "settings";
    if (location.pathname.startsWith("/activity")) return "activity";
    return "allProjects";
  })();
  const [toast, setToast] = useState<string | null>(null);
  const [projectStats, setProjectStats] = useState<{ cases: number; runs: number }>({
    cases: 0,
    runs: 0,
  });
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const [shareProject, setShareProject] = useState<{ id: string; name: string } | null>(null);
  const [shareMembers, setShareMembers] = useState<
    Array<{ userId: string; name: string | null; email: string | null; role: string }>
  >([]);
  const [copiedLink, setCopiedLink] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("");
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  const createWorkspace = async () => {
    const name = workspaceName.trim();
    if (!name || creatingWorkspace) return;
    setCreatingWorkspace(true);
    try {
      const response = await authFetch("/api/v1/workspaces", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        setToast(`创建工作区失败：${response.status}`);
        return;
      }
      const created = (await response.json()) as { workspaceId: string; name: string };
      await data.reloadMe();
      data.setActiveWorkspace(created.workspaceId);
      setCreateWorkspaceOpen(false);
      setWorkspaceName("");
      navigate("/");
    } finally {
      setCreatingWorkspace(false);
    }
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);



  useEffect(() => {
    if (!createWorkspaceOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCreateWorkspaceOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createWorkspaceOpen]);
  const isSession = Boolean(sessionId);
  const events = useSessionEvents(data.isPreview ? undefined : sessionId);

  useEffect(() => {
    if (data.isPreview || !projectId) return;
    let cancelled = false;
    void (async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/sessions`);
      if (!response.ok || cancelled) return;
      const sessions = (await response.json()) as SessionSummary[];
      if (cancelled) return;
      data.setSessions(
        sessions.map((session) => {
          const pending = data.pendingBySession[session.id];
          return {
            id: session.id,
            title: session.title ?? "新建会话",
            subtitle: pending ? "等待你的回答" : "未开始",
            tone: pending ? ("review" as const) : undefined,
          };
        }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, data.isPreview, data.setSessions, data.pendingBySession]);

  const send = async (text: string): Promise<boolean> => {
    if (!projectId) return false;
    if (data.isPreview) {
      if (!sessionId) navigate(`/projects/${projectId}/sessions/session-example`);
      return true;
    }
    if (sessionId) {
      const response = await authFetch(`/api/v1/sessions/${sessionId}/messages`, {
        method: "POST",
        body: JSON.stringify({ text }),
      });
      return response.ok;
    }

    const response = await authFetch(`/api/v1/projects/${projectId}/sessions`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    if (!response.ok) return false;
    const session = (await response.json()) as SessionSummary;
    const messageResponse = await authFetch(`/api/v1/sessions/${session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
    if (!messageResponse.ok) return false;
    navigate(`/projects/${projectId}/sessions/${session.id}`);
    return true;
  };

  return (
    <ProjectPage
      projectId={projectId}
      sessionId={sessionId}
      project={data.isPreview ? undefined : data.projects.find((item) => item.id === projectId)}
      projectName={project?.name ?? "项目"}
      mode={isSession ? "session" : "new"}
      isPreview={data.isPreview}
      session={isSession && data.isPreview ? mockSessions[0] : undefined}
      events={events}
      plan={data.isPreview ? mockPlan : []}
      onSend={(text) => send(text)}
    />
  );
}

function RunRedirect() {
  const { projectId, runId } = useParams();
  if (!projectId || !runId) return null;
  return <Navigate to={`/projects/${projectId}?page=run&runId=${runId}`} replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="projects" element={<ProjectsRoute />} />
        <Route path="home" element={<HomePage />} />
        <Route path="get-started" element={<GetStartedPage />} />
        <Route path="test-lists" element={<TestListsPage />} />
        <Route path="test-lists/:listId" element={<TestListDetailPage />} />
        <Route path="test-schedules" element={<TestSchedulesPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="activity" element={<ActivityPage />} />
        <Route path="projects/new" element={<NewProjectRoute />} />
        <Route path="projects/:projectId" element={<ProjectRoute />} />
        <Route path="projects/:projectId/sessions/:sessionId" element={<ProjectRoute />} />
        <Route path="projects/:projectId/runs" element={<RunsPage />} />
        <Route path="projects/:projectId/runs/:runId" element={<RunRedirect />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppDataProvider>
        <AppRoutes />
      </AppDataProvider>
    </BrowserRouter>
  );
}

export function PreviewApp() {
  return (
    <MemoryRouter initialEntries={["/"]}>
      <AppDataProvider initial={{ me: mockMe as MeResponse, projects: [] }}>
        <AppRoutes />
      </AppDataProvider>
    </MemoryRouter>
  );
}
