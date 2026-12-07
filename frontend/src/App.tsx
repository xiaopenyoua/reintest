import { useMemo } from "react";
import {
  BrowserRouter,
  MemoryRouter,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import type { CreateProjectRequest, MeResponse, SessionSummary } from "@reintest/shared";
import { Sidebar } from "./components/Sidebar";
import { AppDataProvider, useAppData } from "./app-data";
import { authFetch, keycloak } from "./keycloak";
import { useSessionEvents } from "./useSessionEvents";
import { mockMe, mockPlan, mockSessions } from "./data/mock";
import { ProjectsPage } from "./pages/ProjectsPage";
import { NewProjectPage } from "./pages/NewProjectPage";
import { ProjectPage } from "./pages/ProjectPage";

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

  return (
    <div className="app-shell">
      <Sidebar
        mode={projectId ? "project" : "projects"}
        projectName={project?.name ?? "Project"}
        recentProjects={data.projectRows.map((row) => ({
          id: row.id,
          name: row.name,
          status:
            row.status === "draft"
              ? "Draft"
              : row.latestResults === "Not Run"
                ? "Changes ready to review"
                : row.latestResults,
          tone: row.latestResults === "Not Run" ? "review" : undefined,
        }))}
        sessions={data.isPreview ? mockSessions : data.sessions}
        activeSessionId={sessionId}
        onProjects={() => navigate("/")}
        onProject={(id) => navigate(`/projects/${id}`)}
        onNewProject={() => navigate("/projects/new")}
        onNewSession={() => projectId && navigate(`/projects/${projectId}`)}
        onSession={(id) => projectId && navigate(`/projects/${projectId}/sessions/${id}`)}
        userName={data.me?.user.name ?? data.me?.user.email ?? "User"}
        userWorkspace={data.me?.workspaces[0]?.name ?? "Workspace"}
        userEmail={data.me?.user.email ?? ""}
        onLogout={() => void keycloak.logout({ redirectUri: window.location.origin })}
      />
      <main className="app-main">
        {data.error && <div className="global-error">{data.error}</div>}
        <Outlet />
      </main>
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
    />
  );
}

function NewProjectRoute() {
  const data = useAppData();
  const navigate = useNavigate();

  const create = async (text: string) => {
    if (data.isPreview) {
      navigate("/projects/example");
      return;
    }
    const workspaceId = data.me?.workspaces[0]?.workspaceId;
    if (!workspaceId) return;

    let baseUrl: string | undefined;
    let name = text.slice(0, 80);
    try {
      const url = new URL(text);
      baseUrl = url.toString();
      name = url.hostname;
    } catch {
      // Treat plain text as the project name.
    }

    const body: CreateProjectRequest = { workspaceId, name, baseUrl };
    const response = await authFetch("/api/v1/projects", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!response.ok) return;
    const project = (await response.json()) as { id: string };
    await data.reloadProjects();
    navigate(`/projects/${project.id}`);
  };

  return <NewProjectPage onCreate={(text) => void create(text)} />;
}

function ProjectRoute() {
  const data = useAppData();
  const navigate = useNavigate();
  const { projectId, sessionId } = useParams();
  const project = data.projectRows.find((row) => row.id === projectId);
  const isSession = Boolean(sessionId);
  const events = useSessionEvents(data.isPreview ? undefined : sessionId);

  const send = async (text: string) => {
    if (!projectId) return;
    if (data.isPreview) {
      if (!sessionId) navigate(`/projects/${projectId}/sessions/session-example`);
      return;
    }
    if (sessionId) {
      await authFetch(`/api/v1/sessions/${sessionId}/messages`, {
        method: "POST",
        body: JSON.stringify({ text }),
      });
      return;
    }

    const response = await authFetch(`/api/v1/projects/${projectId}/sessions`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    if (!response.ok) return;
    const session = (await response.json()) as SessionSummary;
    await authFetch(`/api/v1/sessions/${session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
    navigate(`/projects/${projectId}/sessions/${session.id}`);
  };

  return (
    <ProjectPage
      projectId={projectId}
      projectName={project?.name ?? "Project"}
      mode={isSession ? "session" : "new"}
      session={isSession && data.isPreview ? mockSessions[0] : undefined}
      events={events}
      plan={data.isPreview ? mockPlan : []}
      onSend={(text) => void send(text)}
    />
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<ProjectsRoute />} />
        <Route path="projects/new" element={<NewProjectRoute />} />
        <Route path="projects/:projectId" element={<ProjectRoute />} />
        <Route path="projects/:projectId/sessions/:sessionId" element={<ProjectRoute />} />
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
