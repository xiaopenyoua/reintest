import { Agent, fetch as undiciFetch } from "undici";
import { env } from "./env.js";

const dispatcher = env.giteaTlsInsecure
  ? new Agent({ connect: { rejectUnauthorized: false } })
  : undefined;

interface GiteaRepo {
  full_name: string;
  default_branch: string;
  private: boolean;
  html_url: string;
}

interface GiteaTreeEntry {
  path: string;
  type: "blob" | "tree";
  size?: number;
  sha: string;
}

interface GiteaTree {
  sha: string;
  tree: GiteaTreeEntry[];
  truncated?: boolean;
}

interface GiteaContent {
  content: string;
  encoding: string;
  path: string;
}

async function giteaFetch<T>(path: string): Promise<T> {
  if (!env.giteaBaseUrl || !env.giteaToken) {
    throw new Error("Gitea is not configured");
  }
  const response = await undiciFetch(`${env.giteaBaseUrl}/api/v1${path}`, {
    headers: {
      Authorization: `token ${env.giteaToken}`,
      Accept: "application/json",
    },
    dispatcher,
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Gitea ${path} failed: ${response.status} ${text.slice(0, 300)}`);
  }
  return (await response.json()) as T;
}

export async function listRepos(): Promise<
  Array<{ fullName: string; defaultBranch: string; private: boolean; htmlUrl: string }>
> {
  const repos = await giteaFetch<GiteaRepo[]>(
    "/user/repos?limit=50&sort=updated&order=desc",
  );
  return repos.map((repo) => ({
    fullName: repo.full_name,
    defaultBranch: repo.default_branch,
    private: repo.private,
    htmlUrl: repo.html_url,
  }));
}

export async function getRepo(fullName: string): Promise<GiteaRepo> {
  return giteaFetch<GiteaRepo>(`/repos/${fullName}`);
}

export async function getTree(
  fullName: string,
  ref: string,
): Promise<GiteaTree> {
  return giteaFetch<GiteaTree>(
    `/repos/${fullName}/git/trees/${encodeURIComponent(ref)}?recursive=1&per_page=1000`,
  );
}

export async function getFile(
  fullName: string,
  path: string,
  ref: string,
): Promise<string> {
  const content = await giteaFetch<GiteaContent>(
    `/repos/${fullName}/contents/${path
      .split("/")
      .map(encodeURIComponent)
      .join("/")}?ref=${encodeURIComponent(ref)}`,
  );
  if (content.encoding === "base64") {
    return Buffer.from(content.content, "base64").toString("utf8");
  }
  return content.content;
}

const KEY_FILES = [
  "README.md",
  "README.zh.md",
  "package.json",
  "pnpm-workspace.yaml",
  "vite.config.ts",
  "vite.config.js",
  "next.config.js",
  "next.config.mjs",
  "src/main.tsx",
  "src/App.tsx",
  "app/layout.tsx",
  "app/page.tsx",
];

export interface RepoSnapshot {
  repoFullName: string;
  defaultBranch: string;
  commitSha: string;
  tree: GiteaTreeEntry[];
  files: Record<string, string>;
  summary: {
    techStack: string[];
    packageManager: string | null;
    scripts: Record<string, string>;
    routes: string[];
    topLevelDirs: string[];
    hasTests: boolean;
    keyFiles: string[];
  };
}

export async function buildRepoSnapshot(fullName: string): Promise<RepoSnapshot> {
  const repo = await getRepo(fullName);
  const tree = await getTree(fullName, repo.default_branch);
  const paths = new Set(tree.tree.map((entry) => entry.path));

  const files: Record<string, string> = {};
  for (const path of KEY_FILES) {
    if (!paths.has(path)) continue;
    try {
      files[path] = await getFile(fullName, path, repo.default_branch);
    } catch (error) {
      // A snapshot should still succeed if one optional file is unreadable.
      console.warn(`[gitea] failed to read ${path}`, error);
    }
  }

  const techStack = new Set<string>();
  const scripts: Record<string, string> = {};
  let packageManager: string | null = null;

  if (files["package.json"]) {
    try {
      const pkg = JSON.parse(files["package.json"]) as {
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        packageManager?: string;
      };
      Object.assign(scripts, pkg.scripts ?? {});
      packageManager = pkg.packageManager?.split("@")[0] ?? null;
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      for (const name of ["react", "vue", "next", "vite", "angular", "svelte"]) {
        if (deps[name]) techStack.add(name);
      }
      if (deps["@playwright/test"]) techStack.add("playwright");
      if (deps["vitest"]) techStack.add("vitest");
    } catch {
      // Ignore an invalid package.json and keep the file in the snapshot.
    }
  }
  if (files["pnpm-workspace.yaml"]) packageManager ??= "pnpm";

  const routes = [...paths]
    .filter(
      (path) =>
        /(^|\/)(pages|routes|app)\//.test(path) &&
        /\.(tsx|ts|jsx|js|vue|svelte)$/.test(path),
    )
    .slice(0, 100);

  const topLevelDirs = [
    ...new Set(
      tree.tree
        .filter((entry) => entry.type === "tree")
        .map((entry) => entry.path.split("/")[0]!)
        .filter(Boolean),
    ),
  ].slice(0, 50);

  return {
    repoFullName: repo.full_name,
    defaultBranch: repo.default_branch,
    commitSha: tree.sha,
    tree: tree.tree,
    files,
    summary: {
      techStack: [...techStack],
      packageManager,
      scripts,
      routes,
      topLevelDirs,
      hasTests: [...paths].some(
        (path) => /(^|\/)(tests?|__tests__|e2e)\//.test(path) || /\.(test|spec)\./.test(path),
      ),
      keyFiles: Object.keys(files),
    },
  };
}
