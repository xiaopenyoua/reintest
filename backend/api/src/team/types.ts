/** Wire types for the team-collaboration API. */

export interface TeamWorkspace {
  id: string;
  slug: string;
  name: string;
  user_role?: string | null;
  member_count?: number;
}

export interface TeamProject {
  id: string;
  workspace_id: string;
  name: string;
  identifier?: string | null;
  state?: string | null;
  archived_at?: string | null;
}

export type TeamRunStatus = "running" | "completed" | "failed" | "cancelled";
export type TeamResultStatus = "PASS" | "FAIL" | "SKIP" | "BLOCKED";

export interface TeamCaseStepPayload {
  step_index: number;
  type: string;
  description: string;
}

/** Row returned by team `GET /qa/cases` (only identity/source are needed). */
export interface TeamCaseRef {
  case_id: string;
  source?: string | null;
  deleted_at?: string | null;
}

export interface TeamCasePayload {
  case_id: string;
  name: string;
  module_name: string | null;
  module_slug: string | null;
  priority: string | null;
  description: string | null;
  tags: string[];
  code: string | null;
  steps: TeamCaseStepPayload[];
  source: "reintest";
  source_ref: string | null;
}

export interface TeamRunPayload {
  status: TeamRunStatus;
  environment: { name: string; baseUrl: string };
  summary: {
    passed: number;
    failed: number;
    blocked: number;
    total: number;
    passRate: number;
  };
  started_at: string;
  finished_at: string | null;
  source: "reintest";
}

export interface TeamRunResultStepPayload {
  step_index: number;
  type: string;
  description: string;
  action: string | null;
  selector: string | null;
  status: string;
  duration_ms: number | null;
  message: string | null;
  screenshot_url: string | null;
  html_url: string | null;
}

export interface TeamRunResultPayload {
  status: TeamResultStatus;
  duration_ms: number | null;
  category: string | null;
  message: string | null;
  code: string | null;
  steps: TeamRunResultStepPayload[];
}

export interface TeamReportPayload {
  filename: string;
  content_base64: string;
  sha256: string;
  size: number;
  mime_type: "text/html; charset=utf-8";
}
