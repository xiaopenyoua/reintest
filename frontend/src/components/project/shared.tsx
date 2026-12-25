import { useCallback, useMemo } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { parseProjectPath } from "../../project-route";

/** 页面内筛选/视图用 query 参数表达；默认值不写进 URL，切换用 replace 不污染历史。 */
export function useViewParam(
  name: string,
  fallback: string,
  allowed: readonly string[],
): [string, (value: string) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get(name);
  const value = raw && allowed.includes(raw) ? raw : fallback;
  const setValue = useCallback(
    (next: string) => {
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous);
          if (next === fallback) params.delete(name);
          else params.set(name, next);
          return params;
        },
        { replace: true },
      );
    },
    [name, fallback, setSearchParams],
  );
  return [value, setValue];
}

export const CASE_STATUS_TABS = [
  "all","planned","generated","running","passed","failed","blocked",
] as const;
export const RUN_STATUS_FILTERS = ["all", "completed", "failed", "running"] as const;
export const RUN_SOURCE_FILTERS = ["all", "manual", "schedule", "api"] as const;
export const RUN_SORT_DIRS = ["desc", "asc"] as const;
export const INSIGHT_TABS = ["all", "covered", "planned", "gap"] as const;
export const RUN_VIEWS = ["map", "list", "dispatch"] as const;
export const CASE_RESULT_TABS = ["analysis", "runlog", "console"] as const;
export const CASE_VIEWS = ["replay", "recording"] as const;

export interface EnvironmentOption {
  id?: string;
  name: string;
  baseUrl: string;
  variables?: Record<string, unknown>;
}

export function useProjectSessionId(): string | undefined {
  const location = useLocation();
  return useMemo(
    () => parseProjectPath(location.pathname)?.sessionId,
    [location.pathname],
  );
}
