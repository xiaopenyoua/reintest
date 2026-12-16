import { useCallback, useRef, useState } from "react";
import type { GiteaRepoSummary } from "@reintest/shared";
import { authFetch } from "./keycloak";

/** Lazily loads the workspace Gitea repositories for the composer picker. */
export function useGiteaRepos() {
  const [repos, setRepos] = useState<GiteaRepoSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const loaded = useRef(false);

  const load = useCallback(async (force = false) => {
    if (inFlight.current) return;
    if (loaded.current && !force) return;
    inFlight.current = true;
    setLoading(true);
    setError(null);
    try {
      const response = await authFetch("/api/v1/gitea/repos");
      if (!response.ok) throw new Error(`加载仓库失败（${response.status}）`);
      setRepos((await response.json()) as GiteaRepoSummary[]);
      loaded.current = true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载仓库失败");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  return { repos, loading, error, load };
}
