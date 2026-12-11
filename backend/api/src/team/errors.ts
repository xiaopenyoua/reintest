/**
 * Team API failures are classified so callers can decide between returning
 * 502 team_unavailable (read-through) and outbox retry/dead (write sync).
 */
export type TeamErrorKind =
  | "not_configured"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "server"
  | "timeout"
  | "network"
  | "bad_response";

export class TeamApiError extends Error {
  readonly kind: TeamErrorKind;
  readonly status: number | null;
  readonly code: string | null;

  constructor(
    kind: TeamErrorKind,
    message: string,
    status: number | null = null,
    code: string | null = null,
  ) {
    super(message);
    this.name = "TeamApiError";
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

export function isTeamApiError(error: unknown): error is TeamApiError {
  return error instanceof TeamApiError;
}

/**
 * Read-through endpoints normalize every upstream failure (including an
 * upstream 401) to 502 team_unavailable, so reintest never pretends a team
 * outage is a local auth problem.
 */
export function toTeamUnavailable(error: unknown): TeamApiError {
  if (error instanceof TeamApiError) return error;
  return new TeamApiError(
    "network",
    error instanceof Error ? error.message : String(error),
  );
}

/** Whether an outbox row should be retried or marked dead. */
export function classifyOutboxFailure(error: unknown): "retry" | "dead" {
  if (!(error instanceof TeamApiError)) return "retry";
  if (error.kind === "forbidden" || error.kind === "not_found") return "dead";
  return "retry";
}
