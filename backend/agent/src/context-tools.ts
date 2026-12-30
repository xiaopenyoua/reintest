import { Type } from "typebox";
import type { ToolDefinition } from "./tool-types.js";
import { memoryFileName } from "@reintest/shared/project-memory-files";
import { eq } from "drizzle-orm";
import { agentSessions } from "@reintest/db";
import {
  PROJECT_CONTEXT_CATEGORIES,
  PROJECT_CONTEXT_CATEGORY_HINTS,
  PROJECT_CONTEXT_CATEGORY_LABELS,
  PROJECT_CONFIDENCE_LABELS,
  type ProjectConfidence,
  type ProjectContextCategory,
  type ProjectContextStatus,
} from "@reintest/shared";
import { db } from "./db.js";
import {
  deleteProjectContextFile,
  listProjectContextMeta,
  readProjectContextFile,
  recordProjectMemoryEvent,
  writeProjectMemory,
} from "./project-context.js";

const categorySchema = Type.Union(
  PROJECT_CONTEXT_CATEGORIES.map((category) => Type.Literal(category)),
);

const confidenceSchema = Type.Union([
  Type.Literal("verified"),
  Type.Literal("observed"),
  Type.Literal("hypothesis"),
]);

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
  summary: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 200,
      description: "可选的一句话摘要（80 字内最佳），用于目录索引；缺省时自动取正文首句。",
    }),
  ),
  confidence: Type.Optional(confidenceSchema),
  sourceRef: Type.Optional(
    Type.String({
      maxLength: 500,
      description: "可选证据指针：URL、页面路径或仓库文件路径；缺省时自动提取或记录 run/session 引用。",
    }),
  ),
});

const listParams = Type.Object({
  category: Type.Optional(categorySchema),
  status: Type.Optional(
    Type.Union([
      Type.Literal("active"),
      Type.Literal("proposed"),
      Type.Literal("rejected"),
      Type.Literal("stale"),
      Type.Literal("archived"),
      Type.Literal("all"),
    ]),
  ),
  updatedAfter: Type.Optional(
    Type.String({
      description: "可选 ISO 时间；只返回该时间之后更新的条目，用于同轮增量发现。",
    }),
  ),
  limit: Type.Optional(
    Type.Integer({ minimum: 1, maximum: 200, description: "可选返回条数上限（默认 100）。" }),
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
    description: `List the project-memory directory as category folders with file metadata (path, status, confidence, source, version, updatedAt, chars, summary) but no content. Use this before reading individual files. Optional status filter defaults to active. Categories:\n${CATEGORY_HELP}`,
    parameters: listParams,
    async execute(_toolCallId, params) {
      const projectId = await sessionProjectId(sessionId);
      if (!projectId) return errorResult("No project is attached to this session.");
      try {
        const status = params.status ?? "active";
        const statuses: ProjectContextStatus[] | undefined =
          status === "all" ? undefined : [status];
        const meta = await listProjectContextMeta(projectId, statuses, {
          updatedAfter: params.updatedAfter,
          limit: params.limit ?? 100,
        });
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
            file: `memory/${memoryFileName(entry)}`,
            title: entry.title,
            status: entry.status,
            source: entry.source,
            confidence: entry.confidence,
            confidenceLabel: PROJECT_CONFIDENCE_LABELS[entry.confidence],
            summary: entry.summary,
            sourceRef: entry.sourceRef,
            lastVerifiedAt: entry.lastVerifiedAt,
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
        const warnings: string[] = [];
        if (entry.status === "proposed") warnings.push("该条目仍为待确认提案，尚未生效。");
        if (entry.status === "stale") warnings.push("该条目已被标记为可能过期，使用前请重新验证。");
        if (entry.status === "archived") warnings.push("该条目已归档，不再参与注入或调度。");
        if (entry.status === "rejected") warnings.push("该条目已被人工拒绝。");
        if (entry.confidence === "hypothesis") warnings.push("该条目标记为待验证（hypothesis），不要当作确定事实。");
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                path: memoryPath(entry.category, entry.title),
                file: `memory/${memoryFileName(entry)}`,
                category: entry.category,
                title: entry.title,
                status: entry.status,
                source: entry.source,
                confidence: entry.confidence,
                summary: entry.summary,
                sourceRef: entry.sourceRef,
                lastVerifiedAt: entry.lastVerifiedAt,
                agentKey: entry.agentKey,
                version: entry.version,
                updatedAt: entry.updatedAt,
                ...(warnings.length ? { warning: warnings.join(" ") } : {}),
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
  agentRunId?: string | null;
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
    async execute(toolCallId, toolParams) {
      const projectId = await sessionProjectId(input.sessionId);
      if (!projectId) return errorResult("No project is attached to this session.");
      try {
        if (
          input.status === "proposed" &&
          !(process.env.MEMORY_PROPOSE_CATEGORIES ?? "repair_lessons")
            .split(",")
            .map((item) => item.trim())
            .includes(toolParams.category)
        ) {
          await recordProjectMemoryEvent({
            projectId,
            category: toolParams.category,
            title: toolParams.title.trim(),
            operation: "propose",
            decision: "blocked",
            reasons: ["PERM_CATEGORY"],
            actorKind: "agent",
            agentKey: input.agentKey,
            agentRunId: input.agentRunId ?? null,
            sessionId: input.sessionId,
            toolCallId: typeof toolCallId === "string" ? toolCallId : null,
          });
          return errorResult(
            `propose_project_memory only accepts category 'repair_lessons' (got '${toolParams.category}'). Ask the orchestrator or user to record other categories.`,
          );
        }
        const result = await writeProjectMemory({
          projectId,
          category: toolParams.category as ProjectContextCategory,
          title: toolParams.title.trim(),
          content: toolParams.content.trim(),
          requestedStatus: input.status,
          source: "agent",
          agentKey: input.agentKey,
          agentRunId: input.agentRunId ?? null,
          sessionId: input.sessionId,
          toolCallId: typeof toolCallId === "string" ? toolCallId : null,
          summary: toolParams.summary,
          sourceRef: toolParams.sourceRef,
          confidence: toolParams.confidence as ProjectConfidence | undefined,
          operation: input.status === "proposed" ? "propose" : "write",
        });
        if (!result.ok) {
          return errorResult(
            `Project memory write rejected (${result.reasons.join(
              ", ",
            )}). Never store credentials, tokens, cookies or passwords in project memory.`,
          );
        }
        const entry = result.entry;
        const lines: string[] = [];
        if (entry.status === "proposed") {
          const reasonText = result.reasons.length
            ? `原因：${result.reasons.join(", ")}`
            : "需要人工确认";
          lines.push(
            `Project memory proposal saved; a human must accept it in project settings before it becomes active memory. (${reasonText})`,
          );
        } else {
          lines.push("Project memory file saved.");
        }
        lines.push(
          `${memoryPath(entry.category, entry.title)} (v${entry.version}, ${entry.status}, ${entry.confidence})`,
        );
        if (entry.summary) lines.push(`摘要：${entry.summary}`);
        if (result.supersedesProtected) {
          lines.push("原条目受保护（人工/系统），因此本次修改以提案形式等待人工确认。");
        }
        return {
          content: [{ type: "text", text: lines.join("\n") }],
          details: {
            ok: true,
            id: entry.id,
            status: entry.status,
            decision: result.decision,
            reasons: result.reasons,
          },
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
  agentRunId?: string | null,
): ToolDefinition<typeof writeParams> {
  return createMemoryWriter({
    sessionId,
    agentKey,
    agentRunId,
    status: "active",
    name: "write_project_memory",
    label: "Write project memory",
    description: `Create or update ONE durable project-memory file (category + title is its path; reuse the same category+title to update instead of duplicating). Provide a short summary and evidence sourceRef when possible. Only record verified facts; never store secrets or credentials. Writes may be diverted to a human-reviewed proposal (duplicates, protected entries, quotas, suspicious content). Categories:\n${CATEGORY_HELP}`,
  });
}

/** The healer may only propose, so a wrong repair never silently becomes memory. */
export function createProposeProjectMemoryTool(
  sessionId: string,
  agentKey: string,
  agentRunId?: string | null,
): ToolDefinition<typeof writeParams> {
  return createMemoryWriter({
    sessionId,
    agentKey,
    agentRunId,
    status: "proposed",
    name: "propose_project_memory",
    label: "Propose project memory",
    description: `Submit ONE project-memory proposal (category + title + content + optional summary/sourceRef). It stays proposed until a human accepts it in project settings. Only category 'repair_lessons' is accepted for proposals; record the root cause and fix.`,
  });
}

export function createDeleteProjectMemoryTool(
  sessionId: string,
  agentKey?: string,
): ToolDefinition<typeof memoryKeyParams> {
  return {
    name: "delete_project_memory",
    label: "Delete project memory",
    description:
      "Archive (soft-delete) one project-memory file by category + title. Use list_project_memory/read_project_memory first to confirm the exact file. Protected user/system files are not deleted.",
    parameters: memoryKeyParams,
    async execute(toolCallId, params) {
      const projectId = await sessionProjectId(sessionId);
      if (!projectId) return errorResult("No project is attached to this session.");
      try {
        const title = params.title.trim();
        const existing = await readProjectContextFile(
          projectId,
          params.category as ProjectContextCategory,
          title,
        );
        if (!existing) {
          return errorResult(
            `Project memory file not found: ${memoryPath(params.category, title)}`,
          );
        }
        if (existing.source === "user" || existing.source === "system") {
          await recordProjectMemoryEvent({
            projectId,
            entryId: existing.id,
            category: existing.category,
            title,
            operation: "delete",
            decision: "blocked",
            reasons: ["PROTECTED_ENTRY"],
            actorKind: "agent",
            agentKey: agentKey ?? null,
            sessionId,
            toolCallId: typeof toolCallId === "string" ? toolCallId : null,
          });
          return errorResult(
            `Refused to delete protected ${existing.source} memory file ${memoryPath(
              existing.category,
              title,
            )}. Only a human can remove it in project settings.`,
          );
        }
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
        await recordProjectMemoryEvent({
          projectId,
          entryId: existing.id,
          category: existing.category,
          title,
          operation: "delete",
          decision: "allowed",
          actorKind: "agent",
          agentKey: agentKey ?? null,
          sessionId,
          toolCallId: typeof toolCallId === "string" ? toolCallId : null,
        });
        return {
          content: [
            {
              type: "text",
              text: `Archived project memory file ${memoryPath(
                params.category,
                title,
              )} (kept for audit; list with status=archived to view).`,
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
