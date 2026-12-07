export type MembershipRole = "owner" | "admin" | "member" | "viewer";

export type ProjectStatus = "draft" | "created" | "archived";

export interface MeResponse {
  user: {
    id: string;
    email: string | null;
    name: string | null;
    avatarUrl: string | null;
  };
  workspaces: Array<{
    id: string;
    name: string;
    role: MembershipRole;
  }>;
}

export interface ProjectSummary {
  id: string;
  workspaceId: string;
  name: string;
  type: string;
  status: ProjectStatus;
  instructions: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectRequest {
  workspaceId: string;
  name: string;
  baseUrl?: string;
}

export interface GiteaRepoSummary {
  fullName: string;
  defaultBranch: string;
  private: boolean;
  htmlUrl: string;
}

export interface LinkRepoRequest {
  fullName: string;
}

export interface LinkRepoResponse {
  projectId: string;
  repoFullName: string;
  defaultBranch: string;
  commitSha: string;
  summary: Record<string, unknown>;
}

export type PendingKind = "confirm" | "question" | "secret";

export type PendingStatus =
  | "proposed"
  | "confirmed"
  | "rejected"
  | "expired"
  | "executing"
  | "succeeded"
  | "failed";

export interface PendingActionSummary {
  id: string;
  sessionId: string;
  toolName: string;
  kind: PendingKind;
  status: PendingStatus;
  args: Record<string, unknown>;
  display: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
  expiresAt: string | null;
}

export const PENDING_RESULT_MARKER = "[[reintest:pending_result]]";

export const API_PATHS = {
  health: "/health",
  me: "/v1/me",
  projects: "/v1/projects",
  giteaRepos: "/v1/gitea/repos",
} as const;
