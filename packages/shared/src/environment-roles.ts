/**
 * Multi-role environment helpers.
 *
 * An environment can define several roles (e.g. admin, member). Each role has
 * its own credentials stored in `secrets` keyed by (environment_id, role, kind).
 * Legacy environments without explicit roles behave as a single "default" role.
 */

export interface EnvironmentRole {
  name: string;
  description?: string;
}

export const DEFAULT_ROLE_NAME = "default";

/** Normalize a role name for matching/casing ("Admin 角色" → "admin"). */
export function normalizeRoleKey(name?: string | null): string {
  const raw = String(name ?? "").trim().toLowerCase();
  if (!raw) return "";
  return raw
    .replace(/[\s_-]+/g, "")
    .replace(/(角色|账号|账户|用户|role|account|user)$/i, "")
    .replace(/[\s_-]+/g, "");
}

/** Coerce arbitrary roles input into a clean, deduped EnvironmentRole[]. */
export function normalizeEnvironmentRoles(input: unknown): EnvironmentRole[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const roles: EnvironmentRole[] = [];
  for (const item of input) {
    let name = "";
    let description: string | undefined;
    if (typeof item === "string") {
      name = item.trim();
    } else if (item && typeof item === "object") {
      const raw = item as Record<string, unknown>;
      name = String(raw.name ?? raw.role ?? "").trim();
      if (typeof raw.description === "string" && raw.description.trim()) {
        description = raw.description.trim();
      }
    }
    if (!name) continue;
    const key = normalizeRoleKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    roles.push({ name, ...(description ? { description } : {}) });
  }
  return roles;
}

/** Names of roles configured on an environment (legacy → ["default"]). */
export function environmentRoleNames(env: { roles?: unknown } | null | undefined): string[] {
  const roles = normalizeEnvironmentRoles(env?.roles);
  if (roles.length) return roles.map((role) => role.name);
  return [DEFAULT_ROLE_NAME];
}

/** Resolve a requested role name to one of the environment's configured roles. */
export function resolveEnvironmentRole(
  envRoles: unknown,
  requested?: string | null,
): string {
  const names = environmentRoleNames({ roles: envRoles });
  const requestedKey = normalizeRoleKey(requested);
  if (requestedKey) {
    const match = names.find((name) => normalizeRoleKey(name) === requestedKey);
    if (match) return match;
    if (requestedKey === DEFAULT_ROLE_NAME && names.length) return names[0]!;
  }
  return names[0] ?? DEFAULT_ROLE_NAME;
}

/** Human-friendly role label for UI / prompts. */
export function roleDisplayName(name?: string | null): string {
  const raw = String(name ?? "").trim();
  if (!raw || normalizeRoleKey(raw) === DEFAULT_ROLE_NAME) return "默认角色";
  return raw;
}
