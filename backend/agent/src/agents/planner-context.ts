import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import {
  agentSessions,
  planVersions,
  plans,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { db } from "../db.js";
import { sessionRepoDir } from "../workspace.js";
import { resolveSessionLayout } from "../storage-paths.js";

export interface CoverageCase {
  caseKey: string;
  title: string;
  category: string | null;
  priority: string | null;
  description: string | null;
  steps?: Array<{ type: string; description: string }>;
}

export interface ActiveCoverageSnapshot {
  planVersionId: string;
  version: number;
  total: number;
  cases: CoverageCase[];
}

export async function loadActivePlanCoverage(
  projectId: string,
  includeSteps = false,
  sessionId?: string,
): Promise<ActiveCoverageSnapshot> {
  const [plan] = await db
    .select()
    .from(plans)
    .where(eq(plans.projectId, projectId))
    .limit(1);
  if (!plan) {
    return { planVersionId: "", version: 0, total: 0, cases: [] };
  }
  // Coverage includes the latest pending proposal as well as the applied
  // version so a second planner/update pass sees cases already proposed in the
  // same session and does not duplicate them.
  const [active] = await db
    .select()
    .from(planVersions)
    .where(
      and(
        eq(planVersions.planId, plan.id),
        sessionId
          ? or(
              eq(planVersions.status, "applied"),
              and(
                eq(planVersions.status, "proposed"),
                sql`${planVersions.strategy}->>'sessionId' = ${sessionId}`,
              ),
            )
          : inArray(planVersions.status, ["applied", "proposed"]),
      ),
    )
    .orderBy(desc(planVersions.version))
    .limit(1);
  if (!active) {
    return { planVersionId: "", version: 0, total: 0, cases: [] };
  }
  const cases = await db
    .select()
    .from(testCases)
    .where(eq(testCases.planVersionId, active.id))
    .orderBy(testCases.categorySlug, testCases.caseKey);
  const stepsByCase = new Map<string, Array<{ type: string; description: string }>>();
  if (includeSteps && cases.length) {
    const steps = await db
      .select()
      .from(testCaseSteps)
      .where(
        inArray(
          testCaseSteps.testCaseId,
          cases.map((row) => row.id),
        ),
      )
      .orderBy(testCaseSteps.stepIndex);
    for (const step of steps) {
      const list = stepsByCase.get(step.testCaseId) ?? [];
      list.push({ type: step.type, description: step.description });
      stepsByCase.set(step.testCaseId, list);
    }
  }
  return {
    planVersionId: active.id,
    version: active.version,
    total: cases.length,
    cases: cases.map((row) => ({
      caseKey: row.caseKey,
      title: row.title,
      category: row.categorySlug,
      priority: row.priority,
      description: row.description,
      ...(includeSteps ? { steps: stepsByCase.get(row.id) ?? [] } : {}),
    })),
  };
}

async function scanRepoHistory(workspaceDir: string): Promise<string[]> {
  const found: string[] = [];
  const skip = new Set([
    "node_modules",
    ".git",
    "vendor",
    "dist",
    "build",
    ".next",
  ]);
  const interesting =
    /(\.test-pipeline|auto-test-|playwright|cypress|e2e|tests?\/|\.ya?ml$)/i;
  const walk = async (dir: string, depth: number, rel: string) => {
    if (found.length >= 40 || depth > 3) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= 40) break;
      if (entry.name.startsWith(".") && entry.name !== ".test-pipeline") continue;
      if (skip.has(entry.name)) continue;
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(join(dir, entry.name), depth + 1, nextRel);
      } else if (interesting.test(nextRel)) {
        found.push(nextRel);
      }
    }
  };
  await walk(workspaceDir, 0, "");
  return found;
}

/** Coverage snapshot used by the Planner's `get_coverage_snapshot` tool. */
export async function buildCoverageSnapshot(input: {
  projectId: string;
  sessionId?: string;
  includeSteps?: boolean;
  includeRepoHistory?: boolean;
}) {
  const active = await loadActivePlanCoverage(
    input.projectId,
    Boolean(input.includeSteps),
    input.sessionId,
  );
  let repoHistory: { inspected: boolean; items: string[] } = {
    inspected: false,
    items: [],
  };
  if (input.includeRepoHistory && input.sessionId) {
    await resolveSessionLayout(input.sessionId);
    repoHistory = {
      inspected: true,
      items: await scanRepoHistory(sessionRepoDir(input.sessionId)),
    };
  }
  return {
    active,
    repoHistory,
    note: "repo_history items are historical assets from the linked repository, not platform coverage; never skip or block a case because of them.",
    generatedAt: new Date().toISOString(),
  };
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Compact active-case digest injected into the Planner prompt (<=2,500 chars).
 * It prevents duplicate proposals without forcing an extra tool call.
 */
export async function buildCoverageDigest(
  projectId: string,
  budgetChars = 2_500,
  sessionId?: string,
): Promise<string> {
  const active = await loadActivePlanCoverage(projectId, false, sessionId);
  if (!active.total) {
    return "Active coverage snapshot: no existing applied test cases in this project. Every proposed case should be new.";
  }
  const header = `Active coverage snapshot (${active.total} existing applied cases; do NOT duplicate these; call get_coverage_snapshot for steps/details):`;
  const lines: string[] = [header];
  let used = header.length;
  let shown = 0;
  for (const item of active.cases) {
    const line = `- [${item.category ?? "plan"}] ${item.caseKey} — ${clip(
      item.title,
      60,
    )}`;
    if (used + line.length + 1 > budgetChars - 80) break;
    lines.push(line);
    used += line.length + 1;
    shown += 1;
  }
  if (shown < active.total) {
    lines.push(`- …还有 ${active.total - shown} 条；调用 get_coverage_snapshot 查看完整列表。`);
  }
  return lines.join("\n");
}

export async function coverageDigestForSession(
  sessionId: string,
): Promise<string> {
  const [session] = await db
    .select({ projectId: agentSessions.projectId })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .limit(1);
  if (!session?.projectId) return "";
  try {
    return await buildCoverageDigest(session.projectId, 2_500, sessionId);
  } catch (error) {
    console.error("[agent] failed to build coverage digest", error);
    return "";
  }
}

export { sessionRepoDir };
