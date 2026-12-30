import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  Bell,
  BookOpen,
  Check,
  ChevronsUpDown,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Home,
  LayoutList,
  LogOut,
  MoreHorizontal,
  RefreshCw,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Share2,
  Sun,
  Trash2,
  User,
} from "lucide-react";
import type { SessionRow } from "../data/mock";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";
import { projectViewPath } from "../project-route";
import { useAppNavigate } from "../useAppNavigate";
import { CaseParticleSphere, type CaseSphereCase } from "./CaseParticleSphere";

export type ProjectMenuAction =
  | "testCases"
  | "testRuns"
  | "insights"
  | "settings"
  | "activity"
  | "share"
  | "delete";

interface SidebarProps {
  mode: "projects" | "project";
  projectId?: string;
  projectName?: string;
  recentProjects?: Array<{ id: string; name: string; status: string; tone?: string }>;
  sessions?: SessionRow[];
  activeSessionId?: string;
  onProjects?: () => void;
  onProject?: (id: string) => void;
  onProjectAction?: (id: string, action: ProjectMenuAction) => void;
  onNewProject?: () => void;
  onNewSession?: () => void;
  onSession?: (id: string) => void;
  onSessionDelete?: (id: string) => void;
  onTestRuns?: () => void;
  onProfile?: () => void;
  activeNav?: string;
  caseCount?: number;
  runCount?: number;
  onNavTop?: (
    key: "home" | "testLists" | "testSchedules" | "settings",
  ) => void;
  workspaces?: Array<{ workspaceId: string; name: string; role: string }>;
  activeWorkspaceId?: string | null;
  onSwitchWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: () => void;
  onActivity?: () => void;
  theme?: "light" | "dark";
  onThemeChange?: (theme: "light" | "dark") => void;
  onNav?: (key: "testCases" | "testRuns" | "insights" | "settings" | "share" | "activity") => void;
  userName?: string;
  userWorkspace?: string;
  onLogout?: () => void;
  userEmail?: string;
}

function NavItem({
  icon,
  label,
  trailing,
  active,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  trailing?: ReactNode;
  disabled?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      className={`nav-item ${active ? "active" : ""} ${disabled ? "disabled" : ""}`}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="nav-icon">{icon}</span>
      <span className="nav-label">{label}</span>
      {trailing}
    </button>
  );
}

function initials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "U";
  const parts = trimmed.split(/\s+/);
  if (parts.length > 1) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

const WORKSPACE_ROLE_LABELS: Record<string, string> = {
  owner: "所有者",
  admin: "管理员",
  member: "成员",
  viewer: "只读",
};

export function Sidebar({
  mode,
  projectId,
  projectName,
  recentProjects = [],
  sessions = [],
  activeSessionId,
  onProjects,
  onProject,
  onProjectAction,
  onNewProject,
  onNewSession,
  onSession,
  onSessionDelete,
  onTestRuns,
  onNav,
  onProfile,
  workspaces = [],
  activeWorkspaceId,
  onSwitchWorkspace,
  onCreateWorkspace,
  onActivity,
  theme = "light",
  onThemeChange,
  onNavTop,
  activeNav,
  caseCount = 0,
  runCount = 0,
  userName = "用户",
  userWorkspace = "工作区",
  onLogout,
  userEmail = "",
}: SidebarProps) {
  const data = useAppData();
  const navigate = useAppNavigate();
  const [caseSpheres, setCaseSpheres] = useState<CaseSphereCase[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<
    Array<{
      id: string;
      kind: "run" | "audit";
      title: string;
      detail: string;
      level: "pass" | "fail" | "info";
      projectId: string | null;
      runId: string | null;
      at: string;
    }>
  >([]);
  const [lastSeenAt, setLastSeenAt] = useState("");
  const [serverNow, setServerNow] = useState("");
  const loadNotifications = async () => {
    const workspaceId = data.activeWorkspaceId;
    if (!workspaceId) return;
    const response = await authFetch(
      `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/notifications`,
    );
    if (!response.ok) return;
    const body = (await response.json()) as {
      items: typeof notifications;
      now: string;
    };
    setNotifications(body.items ?? []);
    setServerNow(body.now);
    const key = `reintest:notifSeen:${workspaceId}`;
    let seen = "";
    try {
      seen = localStorage.getItem(key) ?? "";
    } catch {
      seen = "";
    }
    if (!seen && body.now) {
      seen = body.now;
      try {
        localStorage.setItem(key, seen);
      } catch {
        /* ignore */
      }
    }
    setLastSeenAt(seen);
  };

  useEffect(() => {
    if (mode !== "project" || !projectId) {
      setCaseSpheres([]);
      return;
    }
    setCaseSpheres([]);
    let cancelled = false;
    const load = async () => {
      const response = await authFetch(
        `/api/v1/projects/${encodeURIComponent(projectId)}/test-cases`,
      );
      if (!response.ok || cancelled) return;
      const body = (await response.json()) as {
        cases?: Array<{ caseKey: string; title?: string; priority: string | null }>;
      };
      if (!cancelled) setCaseSpheres(body.cases ?? []);
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 15_000);
    const refresh = () => void load();
    window.addEventListener("reintest:project-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("reintest:project-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [mode, projectId]);

  useEffect(() => {
    const load = () => {
      if (document.visibilityState !== "visible") return;
      void loadNotifications();
    };
    load();
    const timer = window.setInterval(load, 30_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.activeWorkspaceId]);

  const unreadCount = notifications.filter(
    (item) => item.kind === "run" && item.at > lastSeenAt,
  ).length;

  const openNotifications = () => {
    setNotifOpen(true);
    void loadNotifications();
    const workspaceId = data.activeWorkspaceId;
    if (!workspaceId) return;
    const now =
      serverNow ||
      notifications.reduce(
        (latest, item) => (item.at > latest ? item.at : latest),
        "",
      ) ||
      new Date().toISOString();
    setLastSeenAt(now);
    try {
      localStorage.setItem(`reintest:notifSeen:${workspaceId}`, now);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!notifOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNotifOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [notifOpen]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [submenu, setSubmenu] = useState<"workspaces" | "appearance" | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [workspaceQuery, setWorkspaceQuery] = useState("");
  const isActive = (key: string) => activeNav === key;
  const paletteText = paletteQuery.trim().toLowerCase();
  const paletteProjects = recentProjects.filter((project) =>
    project.name.toLowerCase().includes(paletteText),
  );
  const workspaceText = workspaceQuery.trim().toLowerCase();
  const filteredWorkspaces = workspaces.filter((workspace) =>
    workspace.name.toLowerCase().includes(workspaceText),
  );
  const [projectMenuId, setProjectMenuId] = useState<string | null>(null);
  const [projectMenuAnchor, setProjectMenuAnchor] = useState<{ right: number; bottom: number; top: number } | null>(null);
  const [projectMenuPos, setProjectMenuPos] = useState<{ top: number; left: number } | null>(null);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!projectMenuId) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && !target.closest(".recent-item") && !target.closest(".project-menu")) setProjectMenuId(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProjectMenuId(null);
    };
    const onScroll = () => setProjectMenuId(null);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [projectMenuId]);

  useLayoutEffect(() => {
    if (!projectMenuId || !projectMenuAnchor) return;
    const el = projectMenuRef.current;
    if (!el) return;
    const width = el.offsetWidth || 210;
    const height = el.offsetHeight || 0;
    const margin = 8;
    const left = Math.min(
      Math.max(projectMenuAnchor.right - width, margin),
      Math.max(margin, window.innerWidth - width - margin),
    );
    let top = projectMenuAnchor.bottom + 4;
    if (top + height > window.innerHeight - margin) {
      const above = projectMenuAnchor.top - 4 - height;
      top = above >= margin ? above : Math.max(margin, window.innerHeight - height - margin);
    }
    setProjectMenuPos({ top, left });
  }, [projectMenuId, projectMenuAnchor]);

  useEffect(() => {
    if (!projectMenuId) {
      setProjectMenuAnchor(null);
      setProjectMenuPos(null);
    }
  }, [projectMenuId]);

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="sidebar-head">
        <div className="brand">
          <span className="brand-mark">R</span>
          <span className="brand-name">Reintest</span>
        </div>
        <button
          className="icon-button ghost notif-bell"
          title={unreadCount ? `${unreadCount} 条新通知` : "通知"}
          aria-expanded={notifOpen}
          onClick={openNotifications}
        >
          <Bell size={16} />
          {unreadCount > 0 && <span className="notif-dot" />}
        </button>
        <button
          className="icon-button ghost"
          title={collapsed ? "展开侧栏" : "收起侧栏"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
        >
          <PanelLeftClose size={16} />
        </button>
      </div>

      {mode === "project" && (
        <button
          className="back-link"
          onClick={onProjects}
          title={projectName ?? "项目"}
        >
          <ChevronLeft size={14} />
          <span>{projectName ?? "项目"}</span>
        </button>
      )}

      <nav className="nav">
        {mode === "projects" ? (
          <>
            <NavItem icon={<Home size={15} />} label="首页" active={isActive("home")} onClick={() => onNavTop?.("home")} />
            <NavItem icon={<LayoutList size={15} />} label="所有项目" active={isActive("allProjects")} onClick={onProjects} />
            <NavItem
              icon={<ClipboardList size={15} />}
              label="测试列表"
              active={isActive("testLists")}
              onClick={() => onNavTop?.("testLists")}
            />
            <NavItem
              icon={<CalendarClock size={15} />}
              label="测试排期"
              active={isActive("testSchedules")}
              onClick={() => onNavTop?.("testSchedules")}
            />
            <NavItem
              icon={<Settings size={15} />}
              label="设置"
              active={isActive("settings")}
              trailing={<ChevronRight size={14} />}
              onClick={() => onNavTop?.("settings")}
            />
          </>
        ) : (
          <>
            <CaseParticleSphere cases={caseSpheres} />
            <NavItem
              icon={<ClipboardList size={15} />}
              label="测试用例"
              active={isActive("testCases")}
              disabled={!caseCount}
              trailing={<span className="nav-meta">{caseCount || "未开始"}</span>}
              onClick={() => onNav?.("testCases")}
            />
            <NavItem
              icon={<CalendarClock size={15} />}
              label="测试运行"
              active={isActive("testRuns")}
              disabled={!runCount}
              trailing={<span className="nav-meta">{runCount || "未开始"}</span>}
              onClick={() => (onNav ? onNav("testRuns") : onTestRuns?.())}
            />
            <NavItem icon={<Activity size={15} />} label="洞察" active={isActive("insights")} trailing={<span className="nav-meta">未开始</span>} onClick={() => onNav?.("insights")} />
            <NavItem icon={<Settings size={15} />} label="设置" active={isActive("settings")} trailing={<ChevronRight size={14} />} onClick={() => onNav?.("settings")} />
            <NavItem icon={<Share2 size={15} />} label="分享" active={isActive("share")} onClick={() => onNav?.("share")} />
          </>
        )}
      </nav>

      {mode === "projects" ? (
        <>
          <div className="sidebar-section-head">
            <span>最近项目</span>
            <button
              className="icon-button ghost"
              title="搜索项目"
              aria-expanded={paletteOpen}
              onClick={() => {
                setPaletteOpen(true);
                setPaletteQuery("");
              }}
            >
              <Search size={14} />
            </button>
          </div>
          <button className="new-project-row" onClick={onNewProject}>
            <Plus size={14} /> 新建项目
          </button>
          <div className="recent-list">
            {paletteProjects.map((project) => (
              <div className="recent-item" key={project.id}>
                <button className="recent-main" onClick={() => onProject?.(project.id)}>
                  <span className={`dot ${project.tone === "review" ? "dot-red" : ""}`} />
                  <span className="recent-name">{project.name}</span>
                  <span className="recent-status">{project.status}</span>
                </button>
                <button
                  className="recent-more"
                  title={`${project.name} 菜单`}
                  aria-expanded={projectMenuId === project.id}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (projectMenuId === project.id) {
                      setProjectMenuId(null);
                      return;
                    }
                    const rect = event.currentTarget.getBoundingClientRect();
                    setProjectMenuPos(null);
                    setProjectMenuAnchor({ right: rect.right, bottom: rect.bottom, top: rect.top });
                    setProjectMenuId(project.id);
                  }}
                >
                  <MoreHorizontal size={15} />
                </button>
              </div>
            ))}
          </div>
          {projectMenuId &&
            createPortal(
              <div
                ref={projectMenuRef}
                className="project-menu"
                role="menu"
                style={
                  projectMenuPos
                    ? { top: projectMenuPos.top, left: projectMenuPos.left }
                    : { top: 0, left: 0, visibility: "hidden" }
                }
              >
                <div className="project-menu-label">测试</div>
                <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(projectMenuId, "testCases"); }}>
                  <ClipboardList size={14} /> 测试用例
                </button>
                <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(projectMenuId, "testRuns"); }}>
                  <CalendarClock size={14} /> 测试运行
                </button>
                <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(projectMenuId, "insights"); }}>
                  <Activity size={14} /> 洞察
                </button>
                <div className="project-menu-label">管理</div>
                <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(projectMenuId, "settings"); }}>
                  <Settings size={14} /> 设置
                </button>
                <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(projectMenuId, "activity"); }}>
                  <Activity size={14} /> 活动日志
                </button>
                <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(projectMenuId, "share"); }}>
                  <Share2 size={14} /> 分享
                </button>
                <button className="danger" role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(projectMenuId, "delete"); }}>
                  <Trash2 size={14} /> 删除项目
                </button>
              </div>,
              document.body,
            )}
        </>
      ) : (
        <div className="sessions-block">
          <div className="sidebar-section-head">
            <span>会话</span>
          </div>
          <button className="dark-primary" onClick={onNewSession}>
            <Plus size={15} />
            新建会话
          </button>
          <div className="session-list">
            {sessions.map((session) => (
              <div
                key={session.id}
                className={`session-item ${activeSessionId === session.id ? "active" : ""}`}
              >
                <button
                  className="session-open"
                  onClick={() => onSession?.(session.id)}
                >
                  <span className={`dot ${session.tone === "review" ? "dot-red" : ""}`} />
                  <span className="session-text">
                    <span className="session-title">{session.title}</span>
                    <span className={`session-sub ${session.tone === "review" ? "blue" : ""}`}>
                      {session.subtitle}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="session-delete"
                  title="删除会话"
                  aria-label={`删除会话 ${session.title}`}
                  onClick={() => onSessionDelete?.(session.id)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="sidebar-spacer" />

      <button
        className="nav-item doc-link"
        onClick={() => window.open("/docs/index.html", "_blank", "noopener")}
      >
        <span className="nav-icon"><BookOpen size={15} /></span>
        <span className="nav-label">文档</span>
        <span className="nav-meta">↗</span>
      </button>

      <button
        className={`nav-item checklist ${isActive("activity") ? "active" : ""}`}
        onClick={() => (mode === "project" ? onNav?.("activity") : onActivity?.())}
      >
        <span className="nav-icon"><Activity size={15} /></span>
        <span className="nav-label">{mode === "project" ? "活动日志" : "工作区动态"}</span>
        <span className="nav-meta">›</span>
      </button>

      {paletteOpen && (
        <div className="cmd-backdrop" onClick={() => setPaletteOpen(false)}>
          <div
            className="cmd-palette"
            role="dialog"
            aria-label="搜索项目"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="cmd-input-row">
              <Search size={15} />
              <input
                autoFocus
                placeholder="搜索项目，或跳转到所有项目"
                value={paletteQuery}
                onChange={(event) => setPaletteQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setPaletteOpen(false);
                  if (event.key === "Enter") {
                    const first = paletteProjects[0];
                    setPaletteOpen(false);
                    if (first) onProject?.(first.id);
                    else onProjects?.();
                  }
                }}
              />
            </div>
            <div className="cmd-results">
              {paletteProjects.length > 0 && <div className="cmd-group-label">项目</div>}
              {paletteProjects.slice(0, 6).map((project) => (
                <button
                  className="cmd-item"
                  key={project.id}
                  onClick={() => {
                    setPaletteOpen(false);
                    onProject?.(project.id);
                  }}
                >
                  <span className="project-glyph">◈</span>
                  <span className="cmd-item-name">{project.name}</span>
                  {project.status && <span className="cmd-hint">{project.status}</span>}
                </button>
              ))}
              <div className="cmd-group-label">操作</div>
              <button
                className="cmd-item"
                onClick={() => {
                  setPaletteOpen(false);
                  onProjects?.();
                }}
              >
                <LayoutList size={15} />
                <span className="cmd-item-name">所有项目</span>
              </button>
              <button
                className="cmd-item"
                onClick={() => {
                  setPaletteOpen(false);
                  onNewProject?.();
                }}
              >
                <Plus size={15} />
                <span className="cmd-item-name">新建项目</span>
              </button>
            </div>
            <div className="cmd-footer">Esc 关闭 · Enter 打开第一个结果</div>
          </div>
        </div>
      )}

      {notifOpen && (
        <div className="notif-backdrop" onClick={() => setNotifOpen(false)}>
          <div
            className="notif-panel"
            role="dialog"
            aria-modal="true"
            aria-label="通知"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="notif-head">
              <strong>通知</strong>
              <button
                className="icon-button ghost"
                aria-label="关闭通知"
                onClick={() => setNotifOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="notif-list">
              {notifications.map((item) => (
                <button
                  key={item.id}
                  className={`notif-item notif-${item.level}`}
                  onClick={() => {
                    setNotifOpen(false);
                    if (item.runId && item.projectId) {
                      navigate(`/projects/${item.projectId}/runs/${item.runId}`);
                    } else if (item.projectId) {
                      navigate(projectViewPath(item.projectId, { kind: "activity" }));
                    }
                  }}
                >
                  <span className={`badge ${item.kind === "run" ? (item.level === "fail" ? "badge-fail" : "badge-pass") : "badge-muted"}`}>
                    {item.kind === "run" ? "运行" : "操作"}
                  </span>
                  <span className="notif-body">
                    <strong>{item.title}</strong>
                    {item.detail && <span>{item.detail}</span>}
                  </span>
                  <span className="notif-time">
                    {new Date(item.at).toDateString() === new Date().toDateString()
                      ? new Date(item.at).toLocaleTimeString("zh-CN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : new Date(item.at).toLocaleDateString("zh-CN", {
                          month: "numeric",
                          day: "numeric",
                        })}
                  </span>
                </button>
              ))}
              {!notifications.length && (
                <div className="notif-empty">还没有通知。运行结束或项目发生变更时会出现在这里。</div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="user-area" ref={menuRef}>
        {menuOpen && (
          <div className="user-menu" role="menu">
            <div className="user-menu-head">
              <span className="avatar large">{initials(userName)}</span>
              <div className="user-menu-workspace">
                <strong>{userWorkspace}</strong>
                <span className="user-menu-plan">免费版</span>
              </div>
            </div>
            <button
              className="user-menu-item"
              role="menuitem"
              aria-expanded={submenu === "workspaces"}
              onClick={() => setSubmenu(submenu === "workspaces" ? null : "workspaces")}
            >
              <RefreshCw size={15} /> 切换工作区{" "}
              <span className="menu-end">{workspaces.length} ›</span>
            </button>
            {submenu === "workspaces" && (
              <div className="workspace-flyout" role="menu">
                <label className="workspace-flyout-search">
                  <Search size={14} />
                  <input
                    value={workspaceQuery}
                    onChange={(event) => setWorkspaceQuery(event.target.value)}
                    placeholder="搜索工作区"
                    aria-label="搜索工作区"
                  />
                </label>
                <div className="workspace-flyout-list">
                  {filteredWorkspaces.map((workspace) => (
                    <button
                      key={workspace.workspaceId}
                      data-workspace-id={workspace.workspaceId}
                      className={`workspace-flyout-item ${
                        workspace.workspaceId === activeWorkspaceId ? "active" : ""
                      }`}
                      onClick={() => {
                        onSwitchWorkspace?.(workspace.workspaceId);
                        setWorkspaceQuery("");
                        setSubmenu(null);
                        setMenuOpen(false);
                      }}
                    >
                      <span className="workspace-flyout-avatar">
                        {initials(workspace.name)}
                      </span>
                      <span className="workspace-flyout-text">
                        <strong>{workspace.name}</strong>
                        <span>
                          {WORKSPACE_ROLE_LABELS[workspace.role] ?? workspace.role}
                        </span>
                      </span>
                      {workspace.workspaceId === activeWorkspaceId && (
                        <Check size={16} className="workspace-flyout-check" />
                      )}
                    </button>
                  ))}
                  {!filteredWorkspaces.length && (
                    <div className="workspace-flyout-empty">
                      {workspaces.length ? "没有匹配的工作区" : "还没有工作区"}
                    </div>
                  )}
                </div>
              </div>
            )}
            <button
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onCreateWorkspace?.();
              }}
            >
              <Plus size={15} /> 创建工作区
            </button>
            <button
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onActivity?.();
              }}
            >
              <Activity size={15} /> 工作区动态
            </button>
            <div className="user-menu-sep" />
            {userEmail && <div className="user-menu-email">{userEmail}</div>}
            <button
              className="user-menu-item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onProfile?.();
              }}
            >
              <User size={15} /> 个人资料
            </button>
            <button
              className="user-menu-item"
              role="menuitem"
              aria-expanded={submenu === "appearance"}
              onClick={() => setSubmenu(submenu === "appearance" ? null : "appearance")}
            >
              <Sun size={15} /> 外观{" "}
              <span className="menu-end">{theme === "dark" ? "深色" : "浅色"} ›</span>
            </button>
            {submenu === "appearance" && (
              <div className="user-submenu">
                {(["light", "dark"] as const).map((value) => (
                  <button
                    key={value}
                    className={`user-submenu-item ${theme === value ? "active" : ""}`}
                    onClick={() => {
                      onThemeChange?.(value);
                      setSubmenu(null);
                    }}
                  >
                    <span className="user-submenu-text">
                      <strong>{value === "dark" ? "深色" : "浅色"}</strong>
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div className="user-menu-sep" />
            <button className="user-menu-item" role="menuitem" onClick={onLogout}>
              <LogOut size={15} /> 退出登录
            </button>
          </div>
        )}
        <button
          className={`user-block ${menuOpen ? "open" : ""}`}
          onClick={() => setMenuOpen((value) => !value)}
          aria-expanded={menuOpen}
        >
          <span className="avatar">{initials(userName)}</span>
          <span className="user-text">
            <span className="user-name">{userName}</span>
            <span className="user-workspace">{userWorkspace}</span>
          </span>
          <ChevronsUpDown size={14} />
        </button>
      </div>
    </aside>
  );
}
