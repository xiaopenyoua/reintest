import { useEffect, useState } from "react";
import { Mail, ShieldCheck, UserRound, Users } from "lucide-react";
import { useAppData } from "../app-data";
import { keycloak } from "../keycloak";

function initials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "U";
  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2) return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  return trimmed.slice(0, 2).toUpperCase();
}

export function ProfilePage() {
  const data = useAppData();
  const [tokenInfo, setTokenInfo] = useState<{ username?: string; email?: string } | null>(null);

  useEffect(() => {
    void keycloak
      .loadUserProfile?.()
      .then((profile) => {
        setTokenInfo({
          username: profile.username,
          email: profile.email,
        });
      })
      .catch(() => undefined);
  }, []);

  const user = data.me?.user;
  const name = user?.name ?? tokenInfo?.username ?? "用户";
  const email = user?.email ?? tokenInfo?.email ?? "";
  const workspaces = data.workspaces;
  const active = data.activeWorkspaceId;

  return (
    <div className="projects-main profile-main">
      <div className="breadcrumb">个人资料</div>
      <div className="page-heading">
        <div>
          <h1>个人资料</h1>
          <p>查看你的账号信息，以及在各个工作区里的角色。</p>
        </div>
      </div>

      <section className="profile-card">
        <div className="profile-head">
          <span className="avatar profile-avatar">{initials(name)}</span>
          <div className="profile-id">
            <strong>{name}</strong>
            <span>{email || "未提供邮箱"}</span>
          </div>
        </div>

        <div className="profile-grid">
          <div className="profile-field">
            <span className="profile-label"><UserRound size={14} /> 显示名称</span>
            <span className="profile-value">{name}</span>
          </div>
          <div className="profile-field">
            <span className="profile-label"><Mail size={14} /> 邮箱</span>
            <span className="profile-value">{email || "—"}</span>
          </div>
          <div className="profile-field">
            <span className="profile-label"><ShieldCheck size={14} /> 登录方式</span>
            <span className="profile-value">Keycloak 单点登录</span>
          </div>
          <div className="profile-field">
            <span className="profile-label"><Users size={14} /> 工作区数量</span>
            <span className="profile-value">{workspaces.length}</span>
          </div>
        </div>
      </section>

      <section className="profile-card">
        <div className="profile-section-head">
          <h2>工作区与角色</h2>
          <span>你可以在左下角用户菜单里切换工作区。</span>
        </div>
        <div className="profile-workspaces">
          {workspaces.map((workspace) => (
            <div
              key={workspace.workspaceId}
              className={`profile-workspace ${workspace.workspaceId === active ? "active" : ""}`}
            >
              <span className="avatar small">{initials(workspace.name)}</span>
              <div className="profile-workspace-text">
                <strong>{workspace.name}</strong>
                <span>{workspace.role}</span>
              </div>
              {workspace.workspaceId === active && <span className="badge badge-outline">当前</span>}
            </div>
          ))}
          {!workspaces.length && <div className="muted">还没有工作区。</div>}
        </div>
      </section>
    </div>
  );
}
