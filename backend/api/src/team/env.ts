/**
 * Configuration for the outbound team-collaboration integration. The API
 * process loads ../../.env before this module is imported.
 */
function numberFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const baseUrl = (process.env.TEAM_API_URL ?? "").replace(/\/+$/, "");
const disabled = process.env.TEAM_SYNC_DISABLED === "1";

/**
 * Master switch for the whole team-collaboration linkage. Suspended by default
 * while the integration is temporarily off: reads fall back to local rows and
 * no outbound request is made. Set TEAM_INTEGRATION_ENABLED=1 to restore.
 */
const integrationEnabled =
  process.env.TEAM_INTEGRATION_ENABLED === "1" && baseUrl.length > 0 && !disabled;

export const teamEnv = {
  baseUrl,
  configured: baseUrl.length > 0,
  enabled: integrationEnabled,
  syncEnabled: integrationEnabled,
  timeoutMs: numberFromEnv("TEAM_API_TIMEOUT_MS", 5000),
  cacheTtlMs: numberFromEnv("TEAM_CACHE_TTL_MS", 60_000),
  maxAttempts: numberFromEnv("TEAM_SYNC_MAX_ATTEMPTS", 8),
  reportMaxBytes: numberFromEnv("TEAM_REPORT_MAX_BYTES", 2 * 1024 * 1024),
} as const;
