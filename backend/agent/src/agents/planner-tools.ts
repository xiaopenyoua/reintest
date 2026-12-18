import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { eq } from "drizzle-orm";
import { agentSessions } from "@reintest/db";
import { db } from "../db.js";
import { loadEnvironmentCredentials } from "../environment-context.js";
import { GAP_KINDS, getPlannerGapGate } from "./gap-gate.js";
import {
  buildCoverageSnapshot,
  loadActivePlanCoverage,
} from "./planner-context.js";
import {
  checkProbeUrlPolicy,
  probePages,
  type PageProbe,
} from "./grounding.js";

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

const gapParams = Type.Object({
  kind: Type.Union(GAP_KINDS.map((kind) => Type.Literal(kind))),
  question: Type.String({
    minLength: 1,
    maxLength: 300,
    description: "The specific unanswered question / missing evidence.",
  }),
  target: Type.Object({
    kind: Type.Union([
      Type.Literal("url"),
      Type.Literal("route"),
      Type.Literal("file"),
      Type.Literal("search"),
    ]),
    value: Type.String({ minLength: 1, maxLength: 500 }),
  }),
  caseIntent: Type.Optional(
    Type.String({
      maxLength: 300,
      description: "Which planned case/assertion needs this evidence.",
    }),
  ),
  reason: Type.String({
    minLength: 1,
    maxLength: 300,
    description: "Why the Evidence Brief does not already answer it.",
  }),
  briefRef: Type.Optional(
    Type.String({ maxLength: 200, description: "Related Brief fact id/coverage area." }),
  ),
  requestedBudget: Type.Optional(
    Type.Object({
      toolCalls: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
      browserActions: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })),
    }),
  ),
});

export function createDeclareEvidenceGapTool(
  sessionId: string,
  agentRunId?: string | null,
): ToolDefinition<typeof gapParams> {
  return {
    name: "declare_evidence_gap",
    label: "Declare evidence gap",
    description:
      "Before using browser/read/grep/find/ls (re-exploration), declare the evidence gap you are about to resolve. A new declaration supersedes the previous gap. Returns remaining per-gap and per-run budget. Prefer verify_page_facts for checking existing Brief facts.",
    parameters: gapParams,
    async execute(_toolCallId, params) {
      const gate = getPlannerGapGate(agentRunId);
      if (!gate) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                ok: true,
                gapId: null,
                note: "No active planner gap gate for this run; proceed with minimal exploration.",
              }),
            },
          ],
          details: { ok: true, gapId: null },
        };
      }
      const result = gate.declare({
        kind: params.kind,
        question: params.question,
        target: params.target,
        caseIntent: params.caseIntent ?? null,
        reason: params.reason,
        briefRef: params.briefRef ?? null,
        requestedBudget: params.requestedBudget,
      });
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
        details: { ok: true, gapId: result.gapId },
      };
    },
  };
}

const verifyFactSchema = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 40 }),
  url: Type.String({ minLength: 1, maxLength: 1000 }),
  kind: Type.Union([
    Type.Literal("text"),
    Type.Literal("role"),
    Type.Literal("title"),
    Type.Literal("status"),
  ]),
  value: Type.String({ minLength: 1, maxLength: 300 }),
  role: Type.Optional(Type.String({ maxLength: 80 })),
});

const verifyParams = Type.Object({
  facts: Type.Array(verifyFactSchema, {
    minItems: 1,
    maxItems: 12,
    description:
      "Facts to verify on the live page: kind=text checks visible text/ARIA contains value; kind=role checks an ARIA role element name; kind=title checks page title; kind=status checks HTTP status.",
  }),
  fresh: Type.Optional(
    Type.Boolean({ description: "Bypass the 120s probe cache." }),
  ),
});

interface VerifyResultItem {
  id: string;
  status: "confirmed" | "conflict" | "unreachable" | "skipped";
  pageUrl?: string;
  pageStatus?: number | null;
  matched?: string;
  reason?: string;
}

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function findPage(
  pages: PageProbe[],
  targetUrl: string,
): PageProbe | undefined {
  if (!pages.length) return undefined;
  const wanted = new URL(targetUrl);
  const wantedKey = `${wanted.pathname}${wanted.search}`;
  return (
    pages.find((page) => page.url === targetUrl) ??
    pages.find((page) => {
      try {
        const url = new URL(page.finalUrl || page.url);
        return url.pathname + url.search === wantedKey;
      } catch {
        return false;
      }
    }) ??
    pages.find((page) => {
      try {
        const url = new URL(page.url || page.finalUrl);
        return url.pathname + url.search === wantedKey;
      } catch {
        return false;
      }
    })
  );
}

function matchFact(
  page: PageProbe,
  fact: { kind: string; value: string; role?: string },
): { matched: boolean; snippet?: string } {
  const value = normalize(fact.value);
  if (fact.kind === "title") {
    return { matched: normalize(page.title).includes(value) };
  }
  if (fact.kind === "status") {
    return { matched: String(page.status ?? "") === fact.value.trim() };
  }
  if (fact.kind === "role") {
    const wantedRole = normalize(fact.role ?? "button");
    for (const line of page.aria.split("\n")) {
      const match = line.match(/^-\s+([a-z]+)\b(.*)$/i);
      if (!match) continue;
      if (normalize(match[1] ?? "") !== wantedRole) continue;
      if (normalize(match[2] ?? "").includes(value)) {
        return { matched: true, snippet: line.trim().slice(0, 160) };
      }
    }
    return { matched: false };
  }
  const haystack = normalize(`${page.text}\n${page.aria}`);
  if (haystack.includes(value)) {
    const index = haystack.indexOf(value);
    return {
      matched: true,
      snippet: haystack
        .slice(Math.max(0, index - 40), index + value.length + 60)
        .trim()
        .slice(0, 160),
    };
  }
  return { matched: false };
}

export function createVerifyPageFactsTool(
  sessionId: string,
): ToolDefinition<typeof verifyParams> {
  return {
    name: "verify_page_facts",
    label: "Verify page facts",
    description:
      "Narrow read-only verifier for Evidence Brief facts: fetches up to 4 same-origin URLs with the environment's session and matches up to 12 facts (text/role/title/status). Returns confirmed/conflict/unreachable/skipped. It only proves presence in fetched text/ARIA — it does NOT prove visibility, clickability or behavior; use browser/runner for those.",
    parameters: verifyParams,
    async execute(_toolCallId, params) {
      const { projectId, environmentId } = await sessionContext(sessionId);
      if (!projectId) return errorResult("No project is attached to this session.");
      try {
        const credentials = await loadEnvironmentCredentials(
          projectId,
          environmentId,
        ).catch(() => null);
        if (!credentials) {
          return errorResult(
            JSON.stringify({
              ok: false,
              error: "no_environment",
              message:
                "No test environment is configured for this project; cannot verify page facts.",
            }),
          );
        }
        const resolvedByFact = new Map<string, string | null>();
        const urls = new Set<string>();
        const results: VerifyResultItem[] = [];
        const skippedIds = new Set<string>();
        for (const fact of params.facts) {
          const policy = checkProbeUrlPolicy(fact.url, credentials);
          if (!policy.ok) {
            resolvedByFact.set(fact.id, null);
            skippedIds.add(fact.id);
            results.push({
              id: fact.id,
              status: "skipped",
              reason: policy.reason,
            });
            continue;
          }
          resolvedByFact.set(fact.id, policy.url);
          urls.add(policy.url);
        }
        if (urls.size > 4) {
          return errorResult(
            `Too many unique URLs (${urls.size}); verify_page_facts accepts at most 4 URLs and 12 facts per call.`,
          );
        }
        const pages = urls.size
          ? await probePages({
              credentials,
              urls: [...urls],
              fresh: params.fresh ?? false,
            })
          : [];
        for (const fact of params.facts) {
          if (skippedIds.has(fact.id)) continue;
          const targetUrl = resolvedByFact.get(fact.id);
          if (!targetUrl) {
            results.push({ id: fact.id, status: "skipped", reason: "no_url" });
            continue;
          }
          const page = findPage(pages, targetUrl);
          if (!page) {
            results.push({
              id: fact.id,
              status: "unreachable",
              pageUrl: targetUrl,
              reason: "page_not_fetched",
            });
            continue;
          }
          if (page.error) {
            results.push({
              id: fact.id,
              status: "unreachable",
              pageUrl: targetUrl,
              pageStatus: page.status,
              reason: page.error.slice(0, 160),
            });
            continue;
          }
          const match = matchFact(page, fact);
          results.push({
            id: fact.id,
            status: match.matched ? "confirmed" : "conflict",
            pageUrl: page.finalUrl || page.url || targetUrl,
            pageStatus: page.status,
            ...(match.snippet ? { matched: match.snippet } : {}),
            ...(match.matched
              ? {}
              : { reason: "value not found in fetched text/ARIA/title" }),
          });
        }
        const payload = {
          ok: true,
          checkedAt: new Date().toISOString(),
          urlsChecked: pages.length,
          results,
          note: "Presence check over fetched text/ARIA only. Confirmed does NOT prove visibility, clickability or correct behavior; use browser/runner assertions for behavior.",
        };
        return {
          content: [{ type: "text" as const, text: JSON.stringify(payload) }],
          details: { ok: true, results: results.length },
        };
      } catch (error) {
        return errorResult(
          `verify_page_facts failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
  };
}

export { loadActivePlanCoverage };
