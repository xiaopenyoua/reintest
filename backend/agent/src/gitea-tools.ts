import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { eq } from "drizzle-orm";
import { agentSessions } from "@reintest/db";
import { db } from "./db.js";
import { loadRepoContext, readRepoFile, searchRepoCode } from "./gitea.js";

async function projectIdForSession(sessionId: string): Promise<string | null> {
  const rows = await db
    .select({ projectId: agentSessions.projectId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  return rows[0]?.projectId ?? null;
}

const treeParams = Type.Object({
  path: Type.Optional(Type.String()),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 300 })),
});

export function createGiteaTreeTool(sessionId: string): ToolDefinition<typeof treeParams> {
  return {
    name: "gitea_tree",
    label: "List repository files",
    description:
      "List repository files from the linked Gitea snapshot, optionally under a path prefix.",
    parameters: treeParams,
    async execute(_toolCallId, params) {
      const projectId = await projectIdForSession(sessionId);
      const repo = projectId ? await loadRepoContext(projectId) : null;
      if (!repo) {
        return {
          content: [{ type: "text", text: "当前项目还没有关联 Gitea 仓库。" }],
          details: { ok: false },
        };
      }
      const prefix = params.path ?? "";
      const limit = params.limit ?? 200;
      const paths = repo.tree
        .filter((entry) => !prefix || entry.path.startsWith(prefix))
        .slice(0, limit)
        .map((entry) => `${entry.type === "tree" ? "dir " : "file"} ${entry.path}`);
      return {
        content: [{ type: "text", text: paths.join("\n") || "没有匹配的文件。" }],
        details: { repoFullName: repo.repoFullName, count: paths.length },
      };
    },
  };
}

const readParams = Type.Object({ path: Type.String({ minLength: 1 }) });

export function createGiteaReadFileTool(sessionId: string): ToolDefinition<typeof readParams> {
  return {
    name: "gitea_read_file",
    label: "Read repository file",
    description:
      "Read a single text file from the linked Gitea repository. Use it to understand routes, components, and test conventions.",
    parameters: readParams,
    async execute(_toolCallId, params) {
      const projectId = await projectIdForSession(sessionId);
      const repo = projectId ? await loadRepoContext(projectId) : null;
      if (!repo) {
        return {
          content: [{ type: "text", text: "当前项目还没有关联 Gitea 仓库。" }],
          details: { ok: false },
        };
      }
      try {
        const content = await readRepoFile(repo, params.path);
        return {
          content: [{ type: "text", text: content.slice(0, 20_000) }],
          details: {
            repoFullName: repo.repoFullName,
            path: params.path,
            truncated: content.length > 20_000,
          },
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `读取 ${params.path} 失败：${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          details: { ok: false, path: params.path },
        };
      }
    },
  };
}

const searchParams = Type.Object({
  query: Type.String({ minLength: 1 }),
  path: Type.Optional(Type.String()),
  limit: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
});

export function createGiteaSearchCodeTool(sessionId: string): ToolDefinition<typeof searchParams> {
  return {
    name: "gitea_search_code",
    label: "Search repository code",
    description:
      "Search text files in the linked Gitea repository for a keyword. Returns path, line, and matched text.",
    parameters: searchParams,
    async execute(_toolCallId, params) {
      const projectId = await projectIdForSession(sessionId);
      const repo = projectId ? await loadRepoContext(projectId) : null;
      if (!repo) {
        return {
          content: [{ type: "text", text: "当前项目还没有关联 Gitea 仓库。" }],
          details: { ok: false },
        };
      }
      const matches = await searchRepoCode(
        repo,
        params.query,
        params.path ?? "",
        params.limit ?? 20,
      );
      return {
        content: [
          {
            type: "text",
            text: matches.length
              ? matches
                  .map((item) => `${item.path}:${item.line}: ${item.text}`)
                  .join("\n")
              : "没有找到匹配的代码。",
          },
        ],
        details: { repoFullName: repo.repoFullName, count: matches.length },
      };
    },
  };
}

const summaryParams = Type.Object({});

export function createGetRepoSummaryTool(sessionId: string): ToolDefinition<typeof summaryParams> {
  return {
    name: "get_repo_summary",
    label: "Get repository summary",
    description:
      "Read the cached repository summary (tech stack, routes, directories, scripts) for this project.",
    parameters: summaryParams,
    async execute() {
      const projectId = await projectIdForSession(sessionId);
      const repo = projectId ? await loadRepoContext(projectId) : null;
      if (!repo) {
        return {
          content: [{ type: "text", text: "当前项目还没有关联 Gitea 仓库。" }],
          details: { ok: false },
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(repo.summary ?? {}) }],
        details: { repoFullName: repo.repoFullName },
      };
    },
  };
}
