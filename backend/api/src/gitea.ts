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

async function getTreePage(
  fullName: string,
  refOrSha: string,
  page: number,
  recursive: boolean,
): Promise<GiteaTree> {
  const query = recursive ? "recursive=1&per_page=1000" : "per_page=1000";
  return giteaFetch<GiteaTree>(
    `/repos/${fullName}/git/trees/${encodeURIComponent(refOrSha)}?${query}&page=${page}`,
  );
}

export async function getTree(
  fullName: string,
  ref: string,
  options: { recursive?: boolean; maxEntries?: number } = {},
): Promise<GiteaTree> {
  const recursive = options.recursive ?? false;
  const maxEntries = options.maxEntries ?? 5000;
  const first = await getTreePage(fullName, ref, 1, recursive);
  const tree = [...first.tree];
  let page = 1;

  while (recursive && first.tree.length === 1000 && tree.length < maxEntries) {
    page += 1;
    if (page > 50) break;
    const chunk = await getTreePage(fullName, first.sha, page, true);
    tree.push(...chunk.tree);
    if (chunk.tree.length < 1000) break;
  }

  return { sha: first.sha, tree, truncated: tree.length >= maxEntries };
}

export async function getBranchHead(
  fullName: string,
  branch: string,
): Promise<string> {
  const data = await giteaFetch<{ commit: { id: string } }>(
    `/repos/${fullName}/branches/${encodeURIComponent(branch)}`,
  );
  return data.commit.id;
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
  const root = await getTree(fullName, repo.default_branch, {
    recursive: false,
    maxEntries: 1000,
  });
  const commitSha = await getBranchHead(fullName, repo.default_branch);

  const RELEVANT_DIRS = new Set([
    "src",
    "app",
    "pages",
    "routes",
    "components",
    "lib",
    "server",
    "api",
    "frontend",
    "backend",
    "test",
    "tests",
    "e2e",
  ]);
  const relevantDirs = root.tree.filter(
    (entry) => entry.type === "tree" && RELEVANT_DIRS.has(entry.path),
  );

  const aggregated: GiteaTreeEntry[] = [...root.tree];
  if (relevantDirs.length) {
    for (const dir of relevantDirs.slice(0, 12)) {
      const sub = await getTree(fullName, dir.sha, {
        recursive: true,
        maxEntries: 3500,
      });
      for (const entry of sub.tree) {
        aggregated.push({ ...entry, path: `${dir.path}/${entry.path}` });
      }
    }
  } else {
    const full = await getTree(fullName, repo.default_branch, {
      recursive: true,
      maxEntries: 6000,
    });
    aggregated.length = 0;
    aggregated.push(...full.tree);
  }

  const deduped = [...new Map(aggregated.map((entry) => [entry.path, entry])).values()];
  const paths = new Set(deduped.map((entry) => entry.path));

  const keyCandidates = deduped
    .filter(
      (entry) =>
        entry.type === "blob" &&
        (KEY_FILES.includes(entry.path) ||
          /^(frontend|backend|app|src|packages)\/(package\.json|pnpm-workspace\.yaml|vite\.config\.[tj]s|next\.config\.(js|mjs|ts)|README\.md)$/.test(
            entry.path,
          )),
    )
    .map((entry) => entry.path)
    .slice(0, 24);

  const files: Record<string, string> = {};
  for (const path of keyCandidates) {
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

  if (Object.keys(files).some((path) => path.endsWith("package.json"))) {
    for (const [path, content] of Object.entries(files)) {
      if (!path.endsWith("package.json")) continue;
      try {
        const pkg = JSON.parse(content) as {
          scripts?: Record<string, string>;
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
          packageManager?: string;
        };
        Object.assign(scripts, pkg.scripts ?? {});
        packageManager ??= pkg.packageManager?.split("@")[0] ?? null;
        const deps = { ...pkg.dependencies, ...pkg.devDependencies };
        for (const name of ["react", "vue", "next", "vite", "angular", "svelte"]) {
          if (deps[name]) techStack.add(name);
        }
        if (deps["@playwright/test"] || deps["playwright"]) techStack.add("playwright");
        if (deps["vitest"]) techStack.add("vitest");
      } catch {
        // Ignore an invalid package.json and keep the file in the snapshot.
      }
    }
  }
  if (Object.keys(files).some((path) => path.endsWith("pnpm-workspace.yaml"))) {
    packageManager ??= "pnpm";
  }
  if (paths.has("pnpm-lock.yaml")) packageManager ??= "pnpm";
  else if (paths.has("yarn.lock")) packageManager ??= "yarn";
  else if (paths.has("package-lock.json")) packageManager ??= "npm";
  else if (paths.has("bun.lockb") || paths.has("bun.lock")) packageManager ??= "bun";

  const routes = [...paths]
    .filter(
      (path) =>
        /(^|\/)(pages|routes|app)\//.test(path) &&
        /\.(tsx|ts|jsx|js|vue|svelte)$/.test(path),
    )
    .slice(0, 100);

  const topLevelDirs = root.tree
    .filter((entry) => entry.type === "tree")
    .map((entry) => entry.path)
    .slice(0, 50);

  return {
    repoFullName: repo.full_name,
    defaultBranch: repo.default_branch,
    commitSha,
    tree: deduped,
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
