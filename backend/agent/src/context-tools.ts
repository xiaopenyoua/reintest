import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { eq } from "drizzle-orm";
import { agentSessions } from "@reintest/db";
import {
  PROJECT_CONTEXT_CATEGORIES,
  PROJECT_CONTEXT_CATEGORY_HINTS,
  PROJECT_CONTEXT_CATEGORY_LABELS,
  type ProjectContextCategory,
} from "@reintest/shared";
import { db } from "./db.js";
import { upsertProjectContext } from "./project-context.js";

const categorySchema = Type.Union(
  PROJECT_CONTEXT_CATEGORIES.map((category) => Type.Literal(category)),
);

const params = Type.Object({
  category: categorySchema,
  title: Type.String({
    minLength: 1,
    maxLength: 120,
    description: "Short stable key for this fact, e.g. '登录入口与账号用途'.",
  }),
  content: Type.String({
    minLength: 1,
    maxLength: 4_000,
    description: "The fact itself: observed routes, rules, data, known issues.",
  }),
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

function createContextWriter(input: {
  sessionId: string;
  agentKey: string;
  status: "active" | "proposed";
  name: string;
  label: string;
  description: string;
}): ToolDefinition<typeof params> {
  return {
    name: input.name,
    label: input.label,
    description: input.description,
    parameters: params,
    async execute(_toolCallId, toolParams) {
      const projectId = await sessionProjectId(input.sessionId);
      if (!projectId) {
        return {
          content: [{ type: "text", text: "No project is attached to this session." }],
          details: { ok: false },
          isError: true,
        } as never;
      }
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
            ? "Context proposal saved; a human must accept it in project settings before it becomes memory."
            : "Project context updated.";
        return {
          content: [
            {
              type: "text",
              text: `${prefix}\n${entry.category} · ${entry.title} (v${entry.version}, ${entry.status})`,
            },
          ],
          details: { ok: true, id: entry.id, status: entry.status },
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to write project context: ${
                error instanceof Error ? error.message : String(error)
              }`,
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
    },
  };
}

/** Orchestrator and discovery curate the active project memory. */
export function createWriteProjectContextTool(
  sessionId: string,
  agentKey: string,
): ToolDefinition<typeof params> {
  return createContextWriter({
    sessionId,
    agentKey,
    status: "active",
    name: "write_project_context",
    label: "Write project context",
    description: `Save or update one durable fact in this project's context (memory). Reuse the same category+title to update a fact instead of duplicating it. Categories:\n${CATEGORY_HELP}\nOnly record verified facts; never store secrets or credentials.`,
  });
}

/** The healer may only propose, so a wrong repair never silently becomes memory. */
export function createProposeContextEntryTool(
  sessionId: string,
  agentKey: string,
): ToolDefinition<typeof params> {
  return createContextWriter({
    sessionId,
    agentKey,
    status: "proposed",
    name: "propose_context_entry",
    label: "Propose project context entry",
    description: `Submit a repair lesson as a proposed context entry. It is stored as a proposal and only becomes project memory after a human accepts it in project settings. Use category 'repair_lessons' for root-cause/fix notes. Categories:\n${CATEGORY_HELP}`,
  });
}
