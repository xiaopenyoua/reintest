import { TeamApiError } from "./errors.js";
import { teamEnv } from "./env.js";
import type {
  TeamCasePayload,
  TeamCaseRef,
  TeamProject,
  TeamReportPayload,
  TeamRunPayload,
  TeamRunResultPayload,
  TeamWorkspace,
} from "./types.js";

interface RequestOptions {
  method?: string;
  token: string;
  workspaceSlug?: string | null;
  body?: unknown;
}

function statusKind(status: number): TeamApiError["kind"] {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status >= 500) return "server";
  return "bad_response";
}

async function request<T>(path: string, options: RequestOptions): Promise<T> {
  // Hard stop: no outbound call while the integration is suspended.
  if (!teamEnv.enabled) {
    throw new TeamApiError("not_configured", "team integration is disabled");
  }
  if (!teamEnv.configured) {
    throw new TeamApiError("not_configured", "TEAM_API_URL is not configured");
  }
  const url = `${teamEnv.baseUrl}${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.token}`,
    Accept: "application/json",
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.workspaceSlug) headers["X-Workspace-Slug"] = options.workspaceSlug;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), teamEnv.timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new TeamApiError("timeout", `team request timed out: ${path}`);
    }
    throw new TeamApiError(
      "network",
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    let code: string | null = null;
    let message = `team responded ${response.status}`;
    try {
      const parsed = (await response.json()) as {
        code?: unknown;
        message?: unknown;
      };
      if (typeof parsed.code === "string") code = parsed.code;
      if (typeof parsed.message === "string") message = parsed.message;
    } catch {
      // Non-JSON error bodies are still represented by their status.
    }
    throw new TeamApiError(statusKind(response.status), message, response.status, code);
  }

  if (response.status === 204) return null as T;
  const text = await response.text();
  if (!text) return null as T;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TeamApiError("bad_response", `team returned non-JSON: ${path}`);
  }
  if (parsed && typeof parsed === "object" && "data" in parsed) {
    return (parsed as { data: T }).data;
  }
  return parsed as T;
}

/** GET /api/v1/workspace — workspaces visible to the bearer user. */
export function fetchWorkspaces(token: string): Promise<TeamWorkspace[]> {
  return request<TeamWorkspace[]>("/api/v1/workspace", { token });
}

/** GET /api/v1/workspace/:slug/projects — team projects in one workspace. */
export function fetchProjects(
  token: string,
  workspaceSlug: string,
): Promise<TeamProject[]> {
  return request<TeamProject[]>(
    `/api/v1/workspace/${encodeURIComponent(workspaceSlug)}/projects`,
    { token, workspaceSlug },
  );
}

function qaBase(projectId: string): string {
  return `/api/v1/project/${encodeURIComponent(projectId)}/qa`;
}

/** GET /api/v1/project/:id/qa/cases — live cases visible in team. */
export function fetchCases(
  token: string,
  workspaceSlug: string,
  projectId: string,
): Promise<TeamCaseRef[]> {
  return request(`${qaBase(projectId)}/cases`, { token, workspaceSlug });
}

export function syncCase(
  token: string,
  workspaceSlug: string,
  projectId: string,
  caseKey: string,
  payload: TeamCasePayload,
): Promise<unknown> {
  return request(`${qaBase(projectId)}/sync/cases/${encodeURIComponent(caseKey)}`, {
    method: "PUT",
    token,
    workspaceSlug,
    body: payload,
  });
}

export function deleteCase(
  token: string,
  workspaceSlug: string,
  projectId: string,
  caseKey: string,
): Promise<unknown> {
  return request(`${qaBase(projectId)}/sync/cases/${encodeURIComponent(caseKey)}`, {
    method: "DELETE",
    token,
    workspaceSlug,
  });
}

export function syncRun(
  token: string,
  workspaceSlug: string,
  projectId: string,
  externalRunId: string,
  payload: TeamRunPayload,
): Promise<unknown> {
  return request(
    `${qaBase(projectId)}/sync/runs/${encodeURIComponent(externalRunId)}`,
    { method: "PUT", token, workspaceSlug, body: payload },
  );
}

export function syncRunResult(
  token: string,
  workspaceSlug: string,
  projectId: string,
  externalRunId: string,
  caseKey: string,
  payload: TeamRunResultPayload,
): Promise<unknown> {
  return request(
    `${qaBase(projectId)}/sync/runs/${encodeURIComponent(externalRunId)}/results/${encodeURIComponent(caseKey)}`,
    { method: "PUT", token, workspaceSlug, body: payload },
  );
}

export function syncReport(
  token: string,
  workspaceSlug: string,
  projectId: string,
  externalRunId: string,
  payload: TeamReportPayload,
): Promise<unknown> {
  return request(
    `${qaBase(projectId)}/sync/runs/${encodeURIComponent(externalRunId)}/report`,
    { method: "PUT", token, workspaceSlug, body: payload },
  );
}
