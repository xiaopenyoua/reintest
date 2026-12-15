export * from "./agent-types.js";
export * from "./agent-tools.js";
export * from "./agent-defaults.js";
export * from "./agent-skills.js";
export * from "./project-context.js";
export * from "./heal.js";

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
    workspaceId: string;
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
  settings?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  source?: string;
  creatorName?: string | null;
  latestPassed?: number;
  latestFailed?: number;
  latestTotal?: number;
  lastRunAt?: string | null;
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
  version?: number;
  createdAt: string;
  expiresAt: string | null;
}

export interface PendingActionDetail extends PendingActionSummary {
  projectId: string | null;
  toolCallId: string;
}

export interface PendingActionResult {
  pendingAction: PendingActionSummary;
  resumed: boolean;
}

export interface ConfirmPendingRequest {
  overrides?: {
    name?: string;
    type?: string;
    baseUrl?: string;
    environmentName?: string;
    testAccount?: {
      username?: string;
      password?: string;
      loginUrl?: string;
    };
  };
}

export interface ConfirmPendingResponse extends PendingActionResult {
  project: ProjectSummary;
  environment: {
    id: string;
    name: string;
    baseUrl: string;
  };
}

export interface RejectPendingRequest {
  reason?: string;
}

export interface AnswerPendingRequest {
  answers: Record<string, string | string[]>;
  freeText?: Record<string, string>;
}

export interface SessionSummary {
  id: string;
  projectId: string | null;
  title: string | null;
  status: string;
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSessionRequest {
  title?: string;
}

export interface CreateDraftSessionRequest {
  /** team project UUID; required by the API. */
  projectId: string;
  /** Deprecated: kept for older clients; ignored by the API. */
  workspaceId?: string;
  title?: string;
}

export interface CreateDraftSessionResponse {
  session: SessionSummary;
  projectId: string;
  draft: true;
}

export interface SendMessageRequest {
  text: string;
}

export interface SessionEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export const PENDING_RESULT_MARKER = "[[reintest:pending_result]]";

export const API_PATHS = {
  health: "/health",
  me: "/v1/me",
  projects: "/v1/projects",
  giteaRepos: "/v1/gitea/repos",
} as const;
