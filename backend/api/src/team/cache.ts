import { teamEnv } from "./env.js";

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

const store = new Map<string, CacheEntry>();

/**
 * Small per-process cache. Keys are built from the Keycloak subject so one
 * user's visibility can never be served to another. Only successful loads are
 * cached; failures fall through to the next request.
 */
export async function cached<T>(
  key: string,
  loader: () => Promise<T>,
  ttlMs: number = teamEnv.cacheTtlMs,
): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expiresAt > now) return hit.value as T;
  const value = await loader();
  store.set(key, { expiresAt: now + ttlMs, value });
  return value;
}

export function invalidateSubject(sub: string): void {
  const prefix = `${sub}:`;
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}

export function clearTeamCache(): void {
  store.clear();
}
