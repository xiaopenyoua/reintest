import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  Bell,
  BookOpen,
  Check,
  ChevronsUpDown,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileText,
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
  Sparkles,
  Sun,
  Trash2,
  User,
} from "lucide-react";
import type { SessionRow } from "../data/mock";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";
import { projectViewPath } from "../project-route";

const GUIDE_HIDDEN_KEY = "reintest:guideHidden";
const CHECKLIST_TASKS = ["选择第一个项目", "运行第一次测试", "关联代码仓", "确认团队权限"];

function readGuideHidden(): boolean {
  try {
    return localStorage.getItem(GUIDE_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

export type ProjectMenuAction =
  | "sources"
  | "testCases"
  | "testRuns"
  | "insights"
  | "settings"
  | "activity"
  | "share"
  | "delete";

interface SidebarProps {
  mode: "projects" | "project";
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
    key: "getStarted" | "home" | "testLists" | "testSchedules" | "settings",
  ) => void;
  workspaces?: Array<{ workspaceId: string; name: string; role: string }>;
  activeWorkspaceId?: string | null;
  onSwitchWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: () => void;
  onActivity?: () => void;
  theme?: "light" | "dark";
  onThemeChange?: (theme: "light" | "dark") => void;
  onNav?: (key: "sources" | "testCases" | "testRuns" | "insights" | "settings" | "share" | "activity") => void;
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
  const navigate = useNavigate();
  const [onboardingDone, setOnboardingDone] = useState(0);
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
  useEffect(() => {
    const workspaceId = data.activeWorkspaceId;
    if (!workspaceId) return;
    let cancelled = false;
    void (async () => {
      const [usageResponse, memberResponse] = await Promise.all([
        authFetch(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/usage`),
        authFetch(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`),
      ]);
      if (cancelled) return;
      let projects = 0;
      let runs = 0;
      let repos = 0;
      let members = 0;
      if (usageResponse.ok) {
        const body = (await usageResponse.json()) as {
          projects?: number;
          runs?: number;
          repos?: number;
        };
        projects = body.projects ?? 0;
        runs = body.runs ?? 0;
        repos = body.repos ?? 0;
      }
      if (memberResponse.ok) {
        members = ((await memberResponse.json()) as unknown[]).length;
      }
      setOnboardingDone(
        [projects > 0, runs > 0, repos > 0, members > 1].filter(Boolean).length,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [data.activeWorkspaceId]);

  useEffect(() => {
    const onVisibility = (event: Event) => {
      const detail = (event as CustomEvent<{ hidden?: boolean }>).detail;
      setGuideHidden(Boolean(detail?.hidden));
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === GUIDE_HIDDEN_KEY) setGuideHidden(event.newValue === "1");
    };
    window.addEventListener("reintest:guide-visibility", onVisibility);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("reintest:guide-visibility", onVisibility);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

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
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [guideHidden, setGuideHidden] = useState(readGuideHidden);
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
      if (target && !target.closest(".recent-item")) setProjectMenuId(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProjectMenuId(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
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
        <button className="back-link" onClick={onProjects}>
          <ChevronLeft size={14} />
          <span>{projectName ?? "项目"}</span>
        </button>
      )}

      <nav className="nav">
        {mode === "projects" ? (
          <>
            <NavItem
              icon={<Sparkles size={15} />}
              label="开始使用"
              active={isActive("getStarted")}
              trailing={
                <span
                  className="progress-ring"
                  style={{
                    background: `conic-gradient(#6ee7a8 0 ${(onboardingDone / 4) * 100}%, #2c2c30 ${(onboardingDone / 4) * 100}% 100%)`,
                  }}
                  title={`入门进度 ${onboardingDone}/4`}
                />
              }
              onClick={() => onNavTop?.("getStarted")}
            />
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
            <NavItem icon={<FileText size={15} />} label="来源" active={isActive("sources")} onClick={() => onNav?.("sources")} />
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
                    setProjectMenuId((current) => (current === project.id ? null : project.id));
                  }}
                >
                  <MoreHorizontal size={15} />
                </button>
                {projectMenuId === project.id && (
                  <div className="project-menu" role="menu">
                    <div className="project-menu-label">测试</div>
                    <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(project.id, "sources"); }}>
                      <FileText size={14} /> 来源
                    </button>
                    <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(project.id, "testCases"); }}>
                      <ClipboardList size={14} /> 测试用例
                    </button>
                    <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(project.id, "testRuns"); }}>
                      <CalendarClock size={14} /> 测试运行
                    </button>
                    <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(project.id, "insights"); }}>
                      <Activity size={14} /> 洞察
                    </button>
                    <div className="project-menu-label">管理</div>
                    <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(project.id, "settings"); }}>
                      <Settings size={14} /> 设置
                    </button>
                    <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(project.id, "activity"); }}>
                      <Activity size={14} /> 活动日志
                    </button>
                    <button role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(project.id, "share"); }}>
                      <Share2 size={14} /> 分享
                    </button>
                    <button className="danger" role="menuitem" onClick={() => { setProjectMenuId(null); onProjectAction?.(project.id, "delete"); }}>
                      <Trash2 size={14} /> 删除项目
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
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

      {mode === "project" && !guideHidden && (
        <div
          style={{
            marginTop: 2,
            ...(checklistOpen && !collapsed
              ? {
                  border: "1px solid rgba(255,255,255,.09)",
                  borderRadius: 10,
                  background: "rgba(255,255,255,.03)",
                  paddingBottom: 2,
                }
              : {}),
          }}
        >
          <button
            className="nav-item checklist"
            title={`新手清单 ${onboardingDone}/4`}
            aria-expanded={!collapsed && checklistOpen}
            onClick={() => {
              if (collapsed) {
                onNavTop?.("getStarted");
                return;
              }
              setChecklistOpen((open) => !open);
            }}
          >
            <span className="nav-icon"><ClipboardList size={15} /></span>
            <span className="nav-label">新手清单</span>
            <span className="nav-meta">{onboardingDone}/4</span>
            {!collapsed && (
              <ChevronDown
                size={13}
                style={{
                  color: "var(--sidebar-muted)",
                  transform: checklistOpen ? "rotate(180deg)" : "none",
                  transition: "transform .15s ease",
                  flex: "0 0 auto",
                }}
              />
            )}
          </button>
          {!collapsed && checklistOpen && (
            <div style={{ margin: "2px 8px 8px 10px", display: "grid", gap: 6 }}>
              <div
                style={{
                  height: 3,
                  borderRadius: 999,
                  background: "rgba(255,255,255,.12)",
                  overflow: "hidden",
                }}
              >
                <span
                  style={{
                    display: "block",
                    height: "100%",
                    width: `${(onboardingDone / CHECKLIST_TASKS.length) * 100}%`,
                    borderRadius: 999,
                    background: "#6ee7a8",
                  }}
                />
              </div>
              {CHECKLIST_TASKS.map((title, index) => {
                const done = index < onboardingDone;
                return (
                  <button
                    key={title}
                    className="nav-item"
                    onClick={() => onNavTop?.("getStarted")}
                    style={{
                      minHeight: 24,
                      fontSize: 11.5,
                      padding: "0 2px",
                      color: done ? "var(--sidebar-muted)" : "var(--sidebar-text)",
                    }}
                  >
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        flex: "0 0 12px",
                        borderRadius: "50%",
                        border: done ? "none" : "1px solid rgba(255,255,255,.25)",
                        background: done ? "#6ee7a8" : "transparent",
                        color: "#0f1a13",
                        display: "grid",
                        placeItems: "center",
                        fontSize: 9,
                        lineHeight: 1,
                      }}
                    >
                      {done ? "✓" : ""}
                    </span>
                    <span
                      className="nav-label"
                      style={{ fontSize: 11.5, color: "inherit" }}
                    >
                      {title}
                    </span>
                  </button>
                );
              })}
              <button
                className="nav-item"
                onClick={() => onNavTop?.("getStarted")}
                style={{ minHeight: 22, fontSize: 11, padding: "0 2px", color: "#8fb9e8" }}
              >
                <span className="nav-label">查看全部 ›</span>
              </button>
            </div>
          )}
        </div>
      )}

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
