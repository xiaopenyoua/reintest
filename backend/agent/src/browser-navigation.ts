import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ensureSessionWorkspace, sessionWorkspaceDir } from "./workspace.js";

export interface DiscoveredNavRoute {
  route: string;
  title?: string;
}

const NAV_FILE = ".reintest/browser-navigation.json";
const cache = new Map<string, Map<string, DiscoveredNavRoute>>();

export function normalizeNavRoute(route: string): string | null {
  const raw = (route ?? "").trim();
  if (!raw) return null;
  let pathname = raw;
  try {
    const url = new URL(raw, "http://local.invalid");
    pathname = url.pathname;
  } catch {
    // Keep raw path.
  }
  const normalized = pathname.replace(/\/+$/, "") || "/";
  if (!normalized.startsWith("/")) return null;
  if (/^\/(login|logout|signin|sign-in|auth|register|forgot-password)(\/|$)/i.test(normalized)) {
    return null;
  }
  if (/\/(create|new|edit|import|export)(\/|$)/i.test(normalized)) return null;
  return normalized;
}

function mapFor(sessionId: string): Map<string, DiscoveredNavRoute> {
  let map = cache.get(sessionId);
  if (map) return map;
  map = new Map();
  try {
    const raw = readFileSync(
      join(sessionWorkspaceDir(sessionId), NAV_FILE),
      "utf8",
    );
    const parsed = JSON.parse(raw) as { routes?: unknown };
    if (Array.isArray(parsed.routes)) {
      for (const item of parsed.routes) {
        if (!item || typeof item !== "object") continue;
        const route = normalizeNavRoute(String((item as Record<string, unknown>).route ?? ""));
        if (!route) continue;
        const title =
          typeof (item as Record<string, unknown>).title === "string"
            ? String((item as Record<string, unknown>).title)
            : undefined;
        map.set(route, { route, ...(title ? { title } : {}) });
      }
    }
  } catch {
    // No navigation observed yet.
  }
  cache.set(sessionId, map);
  return map;
}

export function getBrowserNavRoutes(sessionId: string): DiscoveredNavRoute[] {
  return [...mapFor(sessionId).values()];
}

export async function recordBrowserNavRoutes(
  sessionId: string,
  routes: Array<{ route?: unknown; title?: unknown }>,
): Promise<void> {
  if (!routes.length) return;
  const map = mapFor(sessionId);
  let changed = false;
  for (const item of routes) {
    const route = normalizeNavRoute(String(item.route ?? ""));
    if (!route || map.has(route)) continue;
    const title = typeof item.title === "string" ? item.title.trim() : undefined;
    map.set(route, { route, ...(title ? { title } : {}) });
    changed = true;
  }
  if (!changed) return;
  try {
    await ensureSessionWorkspace(sessionId);
    const dir = join(sessionWorkspaceDir(sessionId), ".reintest");
    await mkdir(dir, { recursive: true });
    const file = join(dir, "browser-navigation.json");
    const tmp = `${file}.tmp`;
    await writeFile(
      tmp,
      JSON.stringify({ routes: [...map.values()] }, null, 2),
      "utf8",
    );
    await rename(tmp, file);
  } catch (error) {
    console.warn(
      "[agent] failed to persist browser navigation:",
      error instanceof Error ? error.message : String(error),
    );
  }
}
