import { and, desc, eq, inArray } from "drizzle-orm";
import { normalizeEnvironmentRoles } from "@reintest/shared";
import { environments, executions, secrets } from "@reintest/db";
import { db } from "./db.js";
import { decryptSecret } from "./crypto.js";

export interface EnvironmentContext {
  id: string;
  name: string;
  baseUrl: string;
  authType: string;
  /** Explicitly configured role names inside this environment ([] = legacy default role). */
  roles: string[];
  variables: Record<string, unknown>;
  safeVariables: unknown;
  account: {
    username: string | null;
    loginUrl: string | null;
    passwordAvailable: boolean;
    passwordLast4: string | null;
  };
  others: Array<{ id: string; name: string; baseUrl: string }>;
  text: string;
}

const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|credential|cookie|authorization/i;

function sanitizeVariables(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeVariables);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) continue;
    out[key] = sanitizeVariables(entry);
  }
  return out;
}

async function pickEnvironment(
  projectId: string,
  preferredId: string | null | undefined,
): Promise<(typeof environments.$inferSelect) | undefined> {
  const rows = await db
    .select()
    .from(environments)
    .where(eq(environments.projectId, projectId));
  if (!rows.length) return undefined;
  if (preferredId) {
    const preferred = rows.find((row) => row.id === preferredId);
    if (preferred) return preferred;
  }
  const [recent] = await db
    .select({ environmentId: executions.environmentId })
    .from(executions)
    .where(eq(executions.projectId, projectId))
    .orderBy(desc(executions.createdAt))
    .limit(1);
  const fromRun = recent?.environmentId
    ? rows.find((row) => row.id === recent.environmentId)
    : undefined;
  return fromRun ?? rows[0];
}

export interface EnvironmentLoginSelectors {
  url?: string;
  usernameSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
}

export interface EnvironmentCredentials {
  id: string;
  name: string;
  baseUrl: string;
  loginUrl: string | null;
  username: string | null;
  password: string | null;
  variables: Record<string, unknown>;
  login?: EnvironmentLoginSelectors | null;
}

export async function loadEnvironmentCredentials(
  projectId: string,
  preferredId: string | null | undefined,
): Promise<EnvironmentCredentials | null> {
  const current = await pickEnvironment(projectId, preferredId);
  if (!current) return null;
  const secretRows = await db
    .select()
    .from(secrets)
    .where(
      and(
        eq(secrets.environmentId, current.id),
        inArray(secrets.kind, ["username", "password"]),
      ),
    );
  const decrypt = (kind: string) => {
    const row = secretRows.find((item) => item.kind === kind);
    if (!row) return null;
    try {
      return decryptSecret(row.ciphertext, row.iv);
    } catch {
      return null;
    }
  };
  const variables = (current.variables ?? {}) as Record<string, unknown>;
  const loginRaw = variables.login as
    | {
        url?: unknown;
        usernameSelector?: unknown;
        passwordSelector?: unknown;
        submitSelector?: unknown;
      }
    | undefined;
  const login: EnvironmentLoginSelectors = {
    ...(typeof loginRaw?.url === "string" ? { url: loginRaw.url } : {}),
    ...(typeof loginRaw?.usernameSelector === "string"
      ? { usernameSelector: loginRaw.usernameSelector }
      : {}),
    ...(typeof loginRaw?.passwordSelector === "string"
      ? { passwordSelector: loginRaw.passwordSelector }
      : {}),
    ...(typeof loginRaw?.submitSelector === "string"
      ? { submitSelector: loginRaw.submitSelector }
      : {}),
  };
  return {
    id: current.id,
    name: current.name,
    baseUrl: current.baseUrl,
    loginUrl: typeof loginRaw?.url === "string" ? loginRaw.url : null,
    username: decrypt("username"),
    password: decrypt("password"),
    variables,
    login: Object.keys(login).length ? login : null,
  };
}

export async function loadEnvironmentContext(
  projectId: string,
  preferredId: string | null | undefined,
): Promise<EnvironmentContext | null> {
  const current = await pickEnvironment(projectId, preferredId);
  if (!current) return null;
  const rows = await db
    .select()
    .from(environments)
    .where(eq(environments.projectId, projectId));
  const secretRows = await db
    .select()
    .from(secrets)
    .where(
      and(
        eq(secrets.environmentId, current.id),
        inArray(secrets.kind, ["username", "password"]),
      ),
    );
  const usernameRow = secretRows.find((row) => row.kind === "username");
  const passwordRow = secretRows.find((row) => row.kind === "password");
  let username: string | null = null;
  if (usernameRow) {
    try {
      username = decryptSecret(usernameRow.ciphertext, usernameRow.iv);
    } catch {
      username = null;
    }
  }
  const variables = (current.variables ?? {}) as Record<string, unknown>;
  const safeVariables = sanitizeVariables(variables);
  const login = variables.login as { url?: unknown } | undefined;
  const loginUrl = typeof login?.url === "string" ? login.url : null;
  const account = {
    username,
    loginUrl,
    passwordAvailable: Boolean(passwordRow),
    passwordLast4: passwordRow?.last4 ?? null,
  };
  const others = rows
    .filter((row) => row.id !== current.id)
    .map((row) => ({ id: row.id, name: row.name, baseUrl: row.baseUrl }));
  const explicitRoles = normalizeEnvironmentRoles(current.roles);
  const roleNames = explicitRoles.map((role) => role.name);
  const lines = [
    "## Current project environment",
    `Name: ${current.name}`,
    `Base URL: ${current.baseUrl}`,
    `Auth type: ${current.authType}`,
  ];
  if (roleNames.length) {
    lines.push(`Configured roles: ${roleNames.join(", ")}`);
  }
  if (loginUrl) lines.push(`Login URL: ${loginUrl}`);
  if (username) lines.push(`Test account username: ${username}`);
  if (account.passwordAvailable) {
    lines.push(
      "Test account password: stored server-side and injected by the runner as ${TEST_PASSWORD}. Never ask the user to paste it again and never print it.",
    );
  } else if (username) {
    lines.push("Test account password: not configured yet.");
  } else {
    lines.push("Test account: none configured. Only public pages can be tested.");
  }
  lines.push(
    `Environment variables: ${JSON.stringify(safeVariables)}`,
  );
  if (others.length) {
    lines.push(
      `Other environments: ${others
        .map((item) => `${item.name} (${item.baseUrl})`)
        .join(", ")}`,
    );
  }
  lines.push(
    "Use this environment's URL, variables and test account when exploring, planning and writing test cases. Scripts must read credentials from ${TEST_USERNAME}/${TEST_PASSWORD} and URLs from ${BASE_URL}.",
  );
  if (roleNames.length) {
    lines.push(
      `This environment defines roles (${roleNames.join(", ")}); each role has its own stored credentials collected via request_secret(environmentName, role). Test cases declare role; runs select one environment and the runner injects the case role's credentials as \${TEST_USERNAME}/\${TEST_PASSWORD}.`,
    );
  }
  return {
    id: current.id,
    name: current.name,
    baseUrl: current.baseUrl,
    authType: current.authType,
    roles: roleNames,
    variables,
    safeVariables,
    account,
    others,
    text: lines.join("\n"),
  };
}
