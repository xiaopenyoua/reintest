const NON_WORKSPACE_SEGMENTS = new Set([
  "home",
  "projects",
  "test-lists",
  "test-schedules",
  "settings",
  "profile",
  "activity",
  "api",
  "docs",
]);

function firstSegment(pathname: string): string | null {
  const raw = pathname.split("/").filter(Boolean)[0];
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** 从 pathname 提取工作区前缀；旧的无前缀路径返回 null。 */
export function workspaceIdFromPath(pathname: string): string | null {
  const first = firstSegment(pathname);
  if (!first || NON_WORKSPACE_SEGMENTS.has(first)) return null;
  return first;
}

/** 去掉工作区前缀，返回应用内路径（如 /projects/xxx）。 */
export function stripWorkspacePrefix(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  const first = firstSegment(pathname);
  if (!first || NON_WORKSPACE_SEGMENTS.has(first)) return pathname || "/";
  const rest = segments.slice(1);
  return rest.length ? `/${rest.join("/")}` : "/";
}

/** 给应用内路径加上工作区前缀：/{workspaceId}/projects/... */
export function workspacePath(
  workspaceId: string | null | undefined,
  path: string,
): string {
  if (!workspaceId) return path;
  const url = new URL(path, window.location.origin);
  const first = firstSegment(url.pathname);
  if (first && !NON_WORKSPACE_SEGMENTS.has(first)) {
    return `${url.pathname}${url.search}`;
  }
  const suffix = url.pathname === "/" ? "" : url.pathname;
  return `/${encodeURIComponent(workspaceId)}${suffix}${url.search}`;
}

/** 把当前 pathname 重写为指定工作区前缀的路径，保留其余路径与查询参数。 */
export function workspacePrefixedPath(
  workspaceId: string,
  pathname: string,
  search = "",
): string {
  const suffix = stripWorkspacePrefix(pathname);
  const base =
    suffix === "/"
      ? `/${encodeURIComponent(workspaceId)}`
      : `/${encodeURIComponent(workspaceId)}${suffix}`;
  return `${base}${search}`;
}
