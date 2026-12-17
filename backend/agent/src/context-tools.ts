import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { eq } from "drizzle-orm";
import { agentSessions } from "@reintest/db";
import {
  PROJECT_CONTEXT_CATEGORIES,
  PROJECT_CONTEXT_CATEGORY_HINTS,
  PROJECT_CONTEXT_CATEGORY_LABELS,
  type ProjectContextCategory,
  type ProjectContextStatus,
} from "@reintest/shared";
import { db } from "./db.js";
import {
  deleteProjectContextFile,
  listProjectContextMeta,
  readProjectContextFile,
  upsertProjectContext,
} from "./project-context.js";

const categorySchema = Type.Union(
  PROJECT_CONTEXT_CATEGORIES.map((category) => Type.Literal(category)),
);

const memoryKeyParams = Type.Object({
  category: categorySchema,
  title: Type.String({
    minLength: 1,
    maxLength: 120,
    description: "记忆文件名（在同一分类下唯一），例如 '登录入口与账号用途'。",
  }),
});

const writeParams = Type.Object({
  category: categorySchema,
  title: Type.String({
    minLength: 1,
    maxLength: 120,
    description: "记忆文件名（在同一分类下唯一）；复用相同 category+title 即更新该文件。",
  }),
  content: Type.String({
    minLength: 1,
    maxLength: 4_000,
    description: "该记忆文件的完整正文：观察到的路由、规则、数据或已知问题。",
  }),
});

const listParams = Type.Object({
  category: Type.Optional(categorySchema),
  status: Type.Optional(
    Type.Union([
      Type.Literal("active"),
      Type.Literal("proposed"),
      Type.Literal("rejected"),
      Type.Literal("all"),
    ]),
  ),
});

const CATEGORY_HELP = PROJECT_CONTEXT_CATEGORIES.map(
  (category) =>
    `- ${category} (${PROJECT_CONTEXT_CATEGORY_LABELS[category]}): ${
      PROJECT_CONTEXT_CATEGORY_HINTS[category]
    }`,
).join("\n");

async function sessionProjectId(sessionId: string): Promise<string | null> {
  const [session] = await db
    .select({ projectId: agentSessions.projectId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  return session?.projectId ?? null;
}

function memoryPath(category: string, title: string): string {
  return `${category}/${title}`;
}

function errorResult(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    details: { ok: false },
    isError: true,
  } as never;
}

/** Directory listing of memory files: metadata only, never content. */
export function createListProjectMemoryTool(
  sessionId: string,
): ToolDefinition<typeof listParams> {
  return {
    name: "list_project_memory",
    label: "List project memory",
    description: `List the project-memory directory as category folders with file metadata (path, status, version, updatedAt, chars) but no content. Use this before reading individual files. Optional status filter defaults to active. Categories:\n${CATEGORY_HELP}`,
    parameters: listParams,
    async execute(_toolCallId, params) {
      const projectId = await sessionProjectId(sessionId);
      if (!projectId) return errorResult("No project is attached to this session.");
      try {
        const status = params.status ?? "active";
        const statuses: ProjectContextStatus[] | undefined =
          status === "all" ? undefined : [status];
        const meta = await listProjectContextMeta(projectId, statuses);
        const filtered = params.category
          ? meta.filter((entry) => entry.category === params.category)
          : meta;
        const byCategory = new Map<
          ProjectContextCategory,
          typeof filtered
        >();
        for (const entry of filtered) {
          const list = byCategory.get(entry.category) ?? [];
          list.push(entry);
          byCategory.set(entry.category, list);
        }
        const directories = PROJECT_CONTEXT_CATEGORIES.filter(
          (category) => !params.category || category === params.category,
        ).map((category) => {
          const files = (byCategory.get(category) ?? []).map((entry) => ({
            path: memoryPath(entry.category, entry.title),
            title: entry.title,
            status: entry.status,
            source: entry.source,
            version: entry.version,
            updatedAt: entry.updatedAt,
            chars: entry.chars,
          }));
          return {
            category,
            label: PROJECT_CONTEXT_CATEGORY_LABELS[category],
            hint: PROJECT_CONTEXT_CATEGORY_HINTS[category],
            count: files.length,
            files,
          };
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status,
                total: filtered.length,
                directories,
              }),
            },
          ],
          details: { ok: true, total: filtered.length },
        };
      } catch (error) {
        return errorResult(
          `Failed to list project memory: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}

export function createReadProjectMemoryTool(
  sessionId: string,
): ToolDefinition<typeof memoryKeyParams> {
  return {
    name: "read_project_memory",
    label: "Read project memory",
    description:
      "Read one project-memory file by category + title. Use list_project_memory first to discover the available files.",
    parameters: memoryKeyParams,
    async execute(_toolCallId, params) {
      const projectId = await sessionProjectId(sessionId);
      if (!projectId) return errorResult("No project is attached to this session.");
      try {
        const entry = await readProjectContextFile(
          projectId,
          params.category as ProjectContextCategory,
          params.title.trim(),
        );
        if (!entry) {
          return errorResult(
            `Project memory file not found: ${memoryPath(
              params.category,
              params.title.trim(),
            )}`,
          );
        }
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                path: memoryPath(entry.category, entry.title),
                category: entry.category,
                title: entry.title,
                status: entry.status,
                source: entry.source,
                agentKey: entry.agentKey,
                version: entry.version,
                updatedAt: entry.updatedAt,
                content: entry.content,
              }),
            },
          ],
          details: { ok: true, id: entry.id, status: entry.status },
        };
      } catch (error) {
        return errorResult(
          `Failed to read project memory: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}

function createMemoryWriter(input: {
  sessionId: string;
  agentKey: string;
  status: "active" | "proposed";
  name: string;
  label: string;
  description: string;
}): ToolDefinition<typeof writeParams> {
  return {
    name: input.name,
    label: input.label,
    description: input.description,
    parameters: writeParams,
    async execute(_toolCallId, toolParams) {
      const projectId = await sessionProjectId(input.sessionId);
      if (!projectId) return errorResult("No project is attached to this session.");
      try {
        const entry = await upsertProjectContext({
          projectId,
          category: toolParams.category as ProjectContextCategory,
          title: toolParams.title.trim(),
          content: toolParams.content.trim(),
          status: input.status,
          source: "agent",
          agentKey: input.agentKey,
        });
        const prefix =
          input.status === "proposed"
            ? "Memory proposal saved; a human must accept it in project settings before it becomes active memory."
            : "Project memory file saved.";
        return {
          content: [
            {
              type: "text",
              text: `${prefix}\n${memoryPath(entry.category, entry.title)} (v${entry.version}, ${entry.status})`,
            },
          ],
          details: { ok: true, id: entry.id, status: entry.status },
        };
      } catch (error) {
        return errorResult(
          `Failed to write project memory: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}

/** Orchestrator and discovery curate active project memory files. */
export function createWriteProjectMemoryTool(
  sessionId: string,
  agentKey: string,
): ToolDefinition<typeof writeParams> {
  return createMemoryWriter({
    sessionId,
    agentKey,
    status: "active",
    name: "write_project_memory",
    label: "Write project memory",
    description: `Create or update ONE durable project-memory file (category + title is its path; reuse the same category+title to update instead of duplicating). Only record verified facts; never store secrets or credentials. Categories:\n${CATEGORY_HELP}`,
  });
}

/** The healer may only propose, so a wrong repair never silently becomes memory. */
export function createProposeProjectMemoryTool(
  sessionId: string,
  agentKey: string,
): ToolDefinition<typeof writeParams> {
  return createMemoryWriter({
    sessionId,
    agentKey,
    status: "proposed",
    name: "propose_project_memory",
    label: "Propose project memory",
    description: `Submit ONE project-memory proposal (category + title + content). It stays proposed until a human accepts it in project settings. Use category 'repair_lessons' for root-cause/fix notes. Categories:\n${CATEGORY_HELP}`,
  });
}

export function createDeleteProjectMemoryTool(
  sessionId: string,
): ToolDefinition<typeof memoryKeyParams> {
  return {
    name: "delete_project_memory",
    label: "Delete project memory",
    description:
      "Delete one project-memory file by category + title. Use list_project_memory/read_project_memory first to confirm the exact file.",
    parameters: memoryKeyParams,
    async execute(_toolCallId, params) {
      const projectId = await sessionProjectId(sessionId);
      if (!projectId) return errorResult("No project is attached to this session.");
      try {
        const title = params.title.trim();
        const deleted = await deleteProjectContextFile(
          projectId,
          params.category as ProjectContextCategory,
          title,
        );
        if (!deleted) {
          return errorResult(
            `Project memory file not found: ${memoryPath(params.category, title)}`,
          );
        }
        return {
          content: [
            {
              type: "text",
              text: `Deleted project memory file ${memoryPath(params.category, title)}.`,
            },
          ],
          details: { ok: true },
        };
      } catch (error) {
        return errorResult(
          `Failed to delete project memory: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}
