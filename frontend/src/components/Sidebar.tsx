import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  BookOpen,
  ChevronsUpDown,
  Cookie,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileText,
  Home,
  LayoutList,
  LogOut,
  RefreshCw,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Share2,
  Sparkles,
  Sun,
  User,
  UserPlus,
  Users,
} from "lucide-react";
import type { SessionRow } from "../data/mock";

interface SidebarProps {
  mode: "projects" | "project";
  projectName?: string;
  recentProjects?: Array<{ id: string; name: string; status: string; tone?: string }>;
  sessions?: SessionRow[];
  activeSessionId?: string;
  onProjects?: () => void;
  onProject?: (id: string) => void;
  onNewProject?: () => void;
  onNewSession?: () => void;
  onSession?: (id: string) => void;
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
  onClick,
}: {
  icon: ReactNode;
  label: string;
  trailing?: ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button className={`nav-item ${active ? "active" : ""}`} onClick={onClick}>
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

export function Sidebar({
  mode,
  projectName,
  recentProjects = [],
  sessions = [],
  activeSessionId,
  onProjects,
  onProject,
  onNewProject,
  onNewSession,
  onSession,
  userName = "User",
  userWorkspace = "Workspace",
  onLogout,
  userEmail = "",
}: SidebarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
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

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <div className="brand">
          <span className="brand-mark">R</span>
          <span className="brand-name">Reintest</span>
        </div>
        <button className="icon-button ghost" title="Collapse sidebar">
          <PanelLeftClose size={16} />
        </button>
      </div>

      {mode === "project" && (
        <button className="back-link" onClick={onProjects}>
          <ChevronLeft size={14} />
          <span>{projectName ?? "Project"}</span>
        </button>
      )}

      <nav className="nav">
        {mode === "projects" ? (
          <>
            <NavItem icon={<Sparkles size={15} />} label="Get Started" trailing={<span className="progress-ring" />} />
            <NavItem icon={<Home size={15} />} label="Home" />
            <NavItem icon={<LayoutList size={15} />} label="All Projects" active onClick={onProjects} />
            <NavItem icon={<ClipboardList size={15} />} label="Test Lists" />
            <NavItem icon={<CalendarClock size={15} />} label="Test Schedules" />
            <NavItem icon={<Settings size={15} />} label="Settings" trailing={<ChevronRight size={14} />} />
          </>
        ) : (
          <>
            <NavItem icon={<FileText size={15} />} label="Sources" active />
            <NavItem icon={<ClipboardList size={15} />} label="Test Cases" trailing={<span className="nav-meta">Not Started</span>} />
            <NavItem icon={<CalendarClock size={15} />} label="Test Runs" trailing={<span className="nav-meta">Not Started</span>} />
            <NavItem icon={<Activity size={15} />} label="Insights" trailing={<span className="nav-meta">Not Started</span>} />
            <NavItem icon={<Settings size={15} />} label="Settings" trailing={<ChevronRight size={14} />} />
            <NavItem icon={<Share2 size={15} />} label="Share" />
          </>
        )}
      </nav>

      {mode === "projects" ? (
        <>
          <div className="sidebar-section-head">
            <span>Recent Projects</span>
            <button className="icon-button ghost" title="Search projects">
              <Search size={14} />
            </button>
          </div>
          <div className="recent-list">
            {recentProjects.map((project) => (
              <button key={project.id} className="recent-item" onClick={() => onProject?.(project.id)}>
                <span className={`dot ${project.tone === "review" ? "dot-red" : ""}`} />
                <span className="recent-name">{project.name}</span>
                <span className="recent-status">{project.status}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="sessions-block">
          <div className="sidebar-section-head">
            <span>Sessions</span>
          </div>
          <button className="dark-primary" onClick={onNewSession}>
            <Plus size={15} />
            New Session
          </button>
          <div className="session-list">
            {sessions.map((session) => (
              <button
                key={session.id}
                className={`session-item ${activeSessionId === session.id ? "active" : ""}`}
                onClick={() => onSession?.(session.id)}
              >
                <span className={`dot ${session.tone === "review" ? "dot-red" : ""}`} />
                <span className="session-text">
                  <span className="session-title">{session.title}</span>
                  <span className={`session-sub ${session.tone === "review" ? "blue" : ""}`}>{session.subtitle}</span>
                </span>
                <span className="session-more">⋯</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="sidebar-spacer" />

      <button className="nav-item doc-link">
        <span className="nav-icon"><BookOpen size={15} /></span>
        <span className="nav-label">Documentation</span>
        <span className="nav-meta">↗</span>
      </button>

      {mode === "project" && (
        <button className="nav-item checklist">
          <span className="nav-icon"><ClipboardList size={15} /></span>
          <span className="nav-label">Onboarding Checklist</span>
          <span className="nav-meta">›</span>
        </button>
      )}

      <div className="user-area" ref={menuRef}>
        {menuOpen && (
          <div className="user-menu" role="menu">
            <div className="user-menu-head">
              <span className="avatar large">{initials(userName)}</span>
              <div className="user-menu-workspace">
                <strong>{userWorkspace}</strong>
              </div>
            </div>
            <button className="user-menu-item" role="menuitem">
              <RefreshCw size={15} /> Switch Workspace <span className="menu-end">1 ›</span>
            </button>
            <button className="user-menu-item" role="menuitem">
              <Plus size={15} /> Create Workspace
            </button>
            <button className="user-menu-item" role="menuitem">
              <UserPlus size={15} /> Invite Members
            </button>
            <button className="user-menu-item" role="menuitem">
              <Activity size={15} /> Workspace Activity
            </button>
            <div className="user-menu-sep" />
            {userEmail && <div className="user-menu-email">{userEmail}</div>}
            <button className="user-menu-item" role="menuitem">
              <User size={15} /> Personal Profile
            </button>
            <button className="user-menu-item" role="menuitem">
              <Sun size={15} /> Appearance <span className="menu-end">Light ›</span>
            </button>
            <button className="user-menu-item" role="menuitem">
              <Cookie size={15} /> Cookie Settings
            </button>
            <div className="user-menu-sep" />
            <button className="user-menu-item" role="menuitem" onClick={onLogout}>
              <LogOut size={15} /> Log Out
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
