/**
 * Minimal script-process environment + variable allowlist + multi-value
 * redaction (optimization 005 / scheme A3b).
 *
 * Scripts and verification probes only receive canonical Reintest variables,
 * an explicit small set of safe custom variables, and host OS basics. Host
 * process secrets (DATABASE_URL, keys, tokens, ...) never leak into children.
 */

export const MINIMAL_HOST_ENV_KEYS = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "TZ",
  "PYTHONIOENCODING",
] as const;

export const CANONICAL_RUNNER_ENV_KEYS = new Set([
  "BASE_URL",
  "BASEURL",
  "LOGIN_URL",
  "TEST_USERNAME",
  "TEST_PASSWORD",
  "STORAGE_STATE",
  "TEST_TIMESTAMP",
  "PAGE_LOCALE",
  "REINTEST_OUTPUT_DIR",
  "REINTEST_VIDEO_DIR",
  "PYTHONUNBUFFERED",
]);

export const UNSAFE_ENV_KEY_RE =
  /^(PATH|HOME|TMPDIR|LANG|LC_ALL|PYTHONPATH|PYTHONHOME|PYTHONSTARTUP|PYTHONIOENCODING|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_.*|NODE_OPTIONS|NODE_PATH|BASH_ENV|ENV|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|TEST_.*|BASE_URL|BASEURL|STORAGE_STATE|LOGIN_URL|REINTEST_.*)$/i;

export const SECRET_KEY_RE =
  /pass(word)?|secret|token|api[-_]?key|credential|cookie|authorization|private|session|jwt|bearer|(^|[_-])key($|[_-])/i;

export const HOST_SENSITIVE_KEY_RE =
  /DATABASE_URL|SECRET_MASTER_KEY|LLM_API_KEY|GITEA_TOKEN|REDIS_PASSWORD|MIDSCENE_MODEL_API_KEY|KEYCLOAK_.*(?:SECRET|PASSWORD|TOKEN)|PASSWORD|TOKEN|SECRET|PRIVATE_KEY|CREDENTIAL|COOKIE|AUTHORIZATION|API_KEY/i;

/** Legacy custom variable names kept by existing scripts (005 decision 4). */
export const DEFAULT_SCRIPT_VARIABLE_ALLOWLIST = [
  "DASHBOARD_URL",
  "CLIENTS_PATH",
  "CLIENTS_URL",
  "INVOICES_URL",
];

const SAFE_ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,47}$/;

export interface RunnerEnvInput {
  baseUrl: string;
  loginUrl?: string | null;
  username?: string | null;
  password?: string | null;
  storageStatePath?: string | null;
  variables: Record<string, unknown>;
  allowlist?: string[];
  hostEnv?: NodeJS.ProcessEnv;
  outputDir?: string;
  videoDir?: string;
  testTimestamp?: string;
}

export interface RejectedEnvKey {
  key: string;
  reason: "reserved" | "secret_like" | "not_scalar" | "not_allowlisted" | "unsafe";
}

export interface RunnerEnvOutput {
  env: Record<string, string>;
  rejected: RejectedEnvKey[];
  acceptedCustomKeys: string[];
}

export function buildMinimalHostEnv(
  hostEnv: NodeJS.ProcessEnv = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of MINIMAL_HOST_ENV_KEYS) {
    const value = hostEnv[key];
    if (typeof value === "string" && value.length) env[key] = value;
  }
  return env;
}

export function scriptVariableAllowlist(
  variables: Record<string, unknown>,
  extra?: string[],
): string[] {
  const names = new Set<string>(DEFAULT_SCRIPT_VARIABLE_ALLOWLIST);
  for (const key of extra ?? []) {
    if (typeof key === "string" && key.trim()) names.add(key.trim());
  }
  const declared = variables.scriptAllowlist ?? variables.__scriptAllowlist;
  if (Array.isArray(declared)) {
    for (const item of declared) {
      if (typeof item === "string" && item.trim()) names.add(item.trim());
    }
  } else if (typeof declared === "string") {
    for (const item of declared.split(",")) {
      if (item.trim()) names.add(item.trim());
    }
  }
  const envAllowlist =
    typeof process !== "undefined" ? process.env.RUNNER_ENV_ALLOWLIST : undefined;
  if (envAllowlist) {
    for (const item of envAllowlist.split(",")) {
      if (item.trim()) names.add(item.trim());
    }
  }
  return [...names];
}

/** Build the complete child env for Python verification/runner processes. */
export function buildRunnerEnv(input: RunnerEnvInput): RunnerEnvOutput {
  const env: Record<string, string> = buildMinimalHostEnv(input.hostEnv ?? {});
  // Keep the configured base URL verbatim (including a trailing slash and
  // sub-path). Some apps only work with the slash (e.g. /reinplan/) and
  // generated scripts assume the configured entry URL is exact.
  env.BASE_URL = input.baseUrl.trim();
  env.PYTHONUNBUFFERED = "1";
  env.PAGE_LOCALE =
    (input.hostEnv?.PAGE_LOCALE || process.env.PAGE_LOCALE || "zh-CN").trim() ||
    "zh-CN";
  if (input.loginUrl) env.LOGIN_URL = input.loginUrl;
  if (input.username) env.TEST_USERNAME = input.username;
  if (input.password) env.TEST_PASSWORD = input.password;
  if (input.storageStatePath) env.STORAGE_STATE = input.storageStatePath;
  if (input.testTimestamp) env.TEST_TIMESTAMP = input.testTimestamp;
  if (input.outputDir) env.REINTEST_OUTPUT_DIR = input.outputDir;
  if (input.videoDir) env.REINTEST_VIDEO_DIR = input.videoDir;

  const rejected: RejectedEnvKey[] = [];
  const acceptedCustomKeys: string[] = [];
  const allowlist = new Set(
    input.allowlist ?? scriptVariableAllowlist(input.variables),
  );

  for (const [key, value] of Object.entries(input.variables)) {
    if (!SAFE_ENV_NAME_RE.test(key)) {
      rejected.push({ key, reason: "unsafe" });
      continue;
    }
    if (
      key === "login" ||
      key === "sources" ||
      key === "scriptAllowlist" ||
      key === "__scriptAllowlist"
    ) {
      rejected.push({ key, reason: "not_scalar" });
      continue;
    }
    if (CANONICAL_RUNNER_ENV_KEYS.has(key)) {
      rejected.push({ key, reason: "reserved" });
      continue;
    }
    if (UNSAFE_ENV_KEY_RE.test(key)) {
      rejected.push({ key, reason: "unsafe" });
      continue;
    }
    if (value === null || value === undefined) {
      rejected.push({ key, reason: "not_scalar" });
      continue;
    }
    if (
      typeof value !== "string" &&
      typeof value !== "number" &&
      typeof value !== "boolean"
    ) {
      rejected.push({ key, reason: "not_scalar" });
      continue;
    }
    if (SECRET_KEY_RE.test(key)) {
      rejected.push({ key, reason: "secret_like" });
      continue;
    }
    if (!allowlist.has(key)) {
      rejected.push({ key, reason: "not_allowlisted" });
      continue;
    }
    env[key] = String(value);
    acceptedCustomKeys.push(key);
  }
  return { env, rejected, acceptedCustomKeys };
}

/**
 * Filter custom variables that may be placed in a job payload / Python env.
 * Includes only allowlisted, non-secret scalar values (canonical Base/Test
 * keys are handled separately).
 */
export function filterScriptVariables(
  variables: Record<string, unknown> | null | undefined,
  options: { allowlist?: string[]; extraAllowlist?: string[] } = {},
): { accepted: Record<string, string>; rejected: RejectedEnvKey[] } {
  const source = variables ?? {};
  const allowlist =
    options.allowlist ??
    scriptVariableAllowlist(source, options.extraAllowlist);
  const built = buildRunnerEnv({
    baseUrl: "",
    variables: source,
    allowlist,
  });
  const accepted: Record<string, string> = {};
  for (const key of built.acceptedCustomKeys) {
    accepted[key] = built.env[key] ?? "";
  }
  return { accepted, rejected: built.rejected };
}

export function collectSecretValues(input: RunnerEnvInput): string[] {
  const values = new Set<string>();
  if (input.password && input.password.length >= 4) values.add(input.password);
  for (const [key, value] of Object.entries(input.variables)) {
    if (!SECRET_KEY_RE.test(key)) continue;
    if (typeof value === "string") {
      if (value.length >= 4) values.add(value);
    } else if (typeof value === "number" || typeof value === "boolean") {
      const text = String(value);
      if (text.length >= 4) values.add(text);
    }
  }
  for (const key of Object.keys(input.hostEnv ?? {})) {
    if (!HOST_SENSITIVE_KEY_RE.test(key)) continue;
    const value = input.hostEnv?.[key];
    if (typeof value === "string" && value.length >= 4) values.add(value);
  }
  return [...values].sort((a, b) => b.length - a.length);
}

export function buildRedactor(values: string[]): (text: string) => string {
  const unique = [...new Set(values.filter((value) => value.length >= 4))].sort(
    (a, b) => b.length - a.length,
  );
  return (text: string) => {
    let out = String(text ?? "");
    for (const value of unique) {
      if (!value) continue;
      out = out.split(value).join("***");
    }
    return out;
  };
}

export function redactText(text: string, values: string[]): string {
  return buildRedactor(values)(text);
}
