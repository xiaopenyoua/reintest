import { Agent as UndiciAgent, fetch as undiciFetch } from "undici";
import { desc, eq } from "drizzle-orm";
import { repoSnapshots } from "@reintest/db";
import { db } from "./db.js";
import { env } from "./env.js";

const dispatcher = env.giteaTlsInsecure
  ? new UndiciAgent({ connect: { rejectUnauthorized: false } })
  : undefined;

export interface RepoTreeEntry {
  path: string;
  type: string;
  sha?: string;
  size?: number;
}

export interface RepoContext {
  repoFullName: string;
  defaultBranch: string;
  tree: RepoTreeEntry[];
  summary: Record<string, unknown> | null;
}

export async function loadRepoContext(projectId: string): Promise<RepoContext | null> {
  const rows = await db
    .select()
    .from(repoSnapshots)
    .where(eq(repoSnapshots.projectId, projectId))
    .orderBy(desc(repoSnapshots.createdAt))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    repoFullName: row.repoFullName,
    defaultBranch: row.defaultBranch,
    tree: Array.isArray(row.tree) ? (row.tree as RepoTreeEntry[]) : [],
    summary: row.summary,
  };
}

function contentsUrl(repo: RepoContext, path: string): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${env.giteaBaseUrl}/api/v1/repos/${repo.repoFullName}/contents/${encoded}?ref=${encodeURIComponent(repo.defaultBranch)}`;
}

export async function readRepoFile(repo: RepoContext, path: string): Promise<string> {
  if (!env.giteaBaseUrl || !env.giteaToken) throw new Error("Gitea is not configured");
  const response = await undiciFetch(contentsUrl(repo, path), {
    headers: {
      Authorization: `token ${env.giteaToken}`,
      Accept: "application/json",
    },
    dispatcher,
  });
  if (!response.ok) {
    throw new Error(`Gitea read ${path} failed: ${response.status}`);
  }
  const data = (await response.json()) as {
    content?: string;
    encoding?: string;
  };
  if (data.encoding === "base64" && data.content) {
    return Buffer.from(data.content, "base64").toString("utf8");
  }
  return data.content ?? "";
}

const TEXT_EXTENSIONS =
  /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|py|go|java|rb|php|cs|rs|md|json|ya?ml|toml|css|scss|html)$/i;

export async function searchRepoCode(
  repo: RepoContext,
  query: string,
  pathPrefix: string,
  limit: number,
): Promise<Array<{ path: string; line: number; text: string }>> {
  const candidates = repo.tree
    .filter(
      (entry) =>
        entry.type === "blob" &&
        TEXT_EXTENSIONS.test(entry.path) &&
        (!pathPrefix || entry.path.startsWith(pathPrefix)) &&
        (entry.size ?? 0) < 200_000,
    )
    .slice(0, 40);
  const needle = query.toLowerCase();
  const matches: Array<{ path: string; line: number; text: string }> = [];
  for (const entry of candidates) {
    if (matches.length >= limit) break;
    try {
      const content = await readRepoFile(repo, entry.path);
      const lines = content.split("\n");
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? "";
        if (line.toLowerCase().includes(needle)) {
          matches.push({
            path: entry.path,
            line: index + 1,
            text: line.trim().slice(0, 240),
          });
          if (matches.length >= limit) break;
        }
      }
    } catch {
      // Skip unreadable/binary files.
    }
  }
  return matches;
}
