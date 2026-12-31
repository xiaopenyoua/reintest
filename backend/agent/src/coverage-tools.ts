import { Type } from "typebox";
import type { ToolDefinition } from "./tool-types.js";
import { eq } from "drizzle-orm";
import { agentSessions } from "@reintest/db";
import { db } from "./db.js";
import {
  buildCoverageSnapshot,
} from "./agents/coverage-context.js";

function errorResult(message: string, details: Record<string, unknown> = {}) {
  return {
    content: [{ type: "text" as const, text: message }],
    details: { ok: false, ...details },
    isError: true,
  } as never;
}

async function sessionContext(sessionId: string): Promise<{
  projectId: string | null;
  environmentId: string | null;
}> {
  const [row] = await db
    .select({
      projectId: agentSessions.projectId,
      environmentId: agentSessions.environmentId,
    })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  return {
    projectId: row?.projectId ?? null,
    environmentId: row?.environmentId ?? null,
  };
}

const coverageParams = Type.Object({
  includeSteps: Type.Optional(
    Type.Boolean({
      description: "Include each existing case's steps (default false).",
    }),
  ),
  includeRepoHistory: Type.Optional(
    Type.Boolean({
      description:
        "Also list historical test assets found in the session workspace repo. These are NOT platform coverage and must not be used to block cases.",
    }),
  ),
});

export function createGetCoverageSnapshotTool(
  sessionId: string,
): ToolDefinition<typeof coverageParams> {
  return {
    name: "get_coverage_snapshot",
    label: "Get coverage snapshot",
    description:
      "Read the project's active test coverage snapshot: applied cases (caseKey, title, category, description, optional steps) and optionally historical repository test assets. Use this before drafting cases to avoid duplicates. Historical assets are reference only.",
    parameters: coverageParams,
    async execute(_toolCallId, params) {
      const { projectId } = await sessionContext(sessionId);
      if (!projectId) return errorResult("No project is attached to this session.");
      try {
        const snapshot = await buildCoverageSnapshot({
          projectId,
          sessionId,
          includeSteps: params.includeSteps ?? false,
          includeRepoHistory: params.includeRepoHistory ?? false,
        });
        const result = {
          ok: true,
          activeCount: snapshot.active.total,
          active: {
            version: snapshot.active.version,
            cases: snapshot.active.cases.map((item) => ({
              caseKey: item.caseKey,
              title: item.title,
              category: item.category,
              priority: item.priority,
              description: item.description
                ? item.description.slice(0, 240)
                : null,
              ...(params.includeSteps ? { steps: item.steps } : {}),
            })),
          },
          repoHistory: snapshot.repoHistory,
          note: snapshot.note,
        };
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
          details: { ok: true, activeCount: snapshot.active.total },
        };
      } catch (error) {
        return errorResult(
          `Failed to build coverage snapshot: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}
