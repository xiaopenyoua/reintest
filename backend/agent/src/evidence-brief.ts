import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { sessionEvents } from "@reintest/db";
import {
  renderBriefDigest,
  validateEvidenceBrief,
  BRIEF_LIMITS,
  type EvidenceBrief,
  type EvidenceBriefStats,
  type EvidenceBriefValidation,
} from "@reintest/shared";
import { db } from "./db.js";
import { appendAgentEvent } from "./pending.js";
import { recordAgentEvalEvent } from "./eval.js";
import { ensureSessionWorkspace, sessionWorkspaceDir } from "./workspace.js";

export interface SaveEvidenceBriefInput {
  sessionId: string;
  agentRunId: string;
  brief: unknown;
}

export interface SavedEvidenceBrief {
  briefId: string;
  path: string;
  digest: string;
  chars: number;
  sha256: string;
  stats: EvidenceBriefStats;
  warnings: string[];
}

export type SaveEvidenceBriefResult =
  | { ok: true; saved: SavedEvidenceBrief }
  | { ok: false; errors: string[]; warnings: string[]; stats: EvidenceBriefStats };

function briefDir(sessionId: string): string {
  return join(sessionWorkspaceDir(sessionId), ".reintest", "briefs");
}

export function evidenceBriefRelativePath(agentRunId: string): string {
  const safe = agentRunId.replace(/[^A-Za-z0-9._-]/g, "_");
  return `.reintest/briefs/${safe}.json`;
}

function briefIdFor(sha256: string): string {
  return `eb_${sha256.slice(0, 12)}`;
}

/** Persist a validated Evidence Brief to the session workspace and event log. */
function clipText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, Math.max(0, max - 1))}…` : clean;
}

/**
 * Deterministically shrink an over-budget Brief (instead of rejecting it and
 * making Discovery loop/retry until timeout). Keeps fact ids referenced by
 * coverage valid and honestly downgrades covered -> partial when refs drop.
 */
function fitBriefToLimit(brief: EvidenceBrief, limit: number): EvidenceBrief {
  const clone = structuredClone(brief) as EvidenceBrief;
  clone.facts = clone.facts.slice(0, 30).map((fact) => ({
    ...fact,
    claim: clipText(String(fact.claim ?? ""), 220),
    refs: (fact.refs ?? []).slice(0, 2).map((ref) => ({
      ...ref,
      value: clipText(String(ref.value ?? ""), 160),
      ...(ref.page ? { page: clipText(String(ref.page), 80) } : {}),
    })),
  }));
  clone.unverified = (clone.unverified ?? []).slice(0, 8).map((item) => ({
    ...item,
    question: clipText(String(item.question ?? ""), 180),
    why: clipText(String(item.why ?? ""), 120),
  }));
  clone.suggestedRelations = (clone.suggestedRelations ?? [])
    .slice(0, 6)
    .map((item) => ({ ...item, reason: clipText(String(item.reason ?? ""), 120) }));
  clone.suggestedData = {
    prefix: clipText(String(clone.suggestedData?.prefix ?? "QA-${TIMESTAMP}-"), 60),
    create: (clone.suggestedData?.create ?? []).slice(0, 5).map((v) => clipText(String(v), 120)),
    cleanup: (clone.suggestedData?.cleanup ?? []).slice(0, 5).map((v) => clipText(String(v), 120)),
    destructive: (clone.suggestedData?.destructive ?? []).slice(0, 5).map((v) => clipText(String(v), 120)),
  };
  clone.scope = {
    in: (clone.scope?.in ?? []).slice(0, 8).map((v) => clipText(String(v), 100)),
    out: (clone.scope?.out ?? []).slice(0, 8).map((v) => clipText(String(v), 100)),
  };
  let guard = 0;
  while (JSON.stringify(clone).length > limit && clone.facts.length > 1 && guard < 40) {
    const removed = clone.facts.pop();
    if (!removed) break;
    clone.coverage = clone.coverage.map((item) => {
      const refs = item.refs.filter((id) => id !== removed.id);
      if (item.status === "covered" && refs.length === 0) {
        return { ...item, refs, status: "partial" as const };
      }
      return { ...item, refs };
    });
    guard += 1;
  }
  return clone;
}

function clipTextTo(text: unknown, max: number): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, Math.max(0, max - 1))}…` : clean;
}

/**
 * Deterministically clip oversize string fields to the Brief contract before
 * validation, so a long-but-useful brief is accepted instead of rejected and
 * retried until the exploration budget runs out.
 */
function normalizeBriefInput(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const brief = structuredClone(raw) as Record<string, unknown>;
  brief.goal = clipTextTo(brief.goal, 300);
  if (Array.isArray(brief.facts)) {
    brief.facts = brief.facts.slice(0, 30).map((fact) => {
      if (!fact || typeof fact !== "object") return fact;
      const item = { ...(fact as Record<string, unknown>) };
      item.claim = clipTextTo(item.claim, 400);
      if (Array.isArray(item.refs)) {
        item.refs = item.refs.slice(0, 3).map((ref) => {
          if (!ref || typeof ref !== "object") return ref;
          const entry = { ...(ref as Record<string, unknown>) };
          entry.value = clipTextTo(entry.value, 300);
          if (entry.page !== undefined) entry.page = clipTextTo(entry.page, 120);
          return entry;
        });
      }
      return item;
    });
  }
  if (Array.isArray(brief.coverage)) {
    brief.coverage = brief.coverage.slice(0, 20).map((cov) => {
      if (!cov || typeof cov !== "object") return cov;
      const item = { ...(cov as Record<string, unknown>) };
      item.area = clipTextTo(item.area, 80);
      return item;
    });
  }
  if (Array.isArray(brief.unverified)) {
    brief.unverified = brief.unverified.slice(0, 20).map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const item = { ...(entry as Record<string, unknown>) };
      item.question = clipTextTo(item.question, 300);
      item.why = clipTextTo(item.why, 200);
      return item;
    });
  }
  if (Array.isArray(brief.suggestedRelations)) {
    brief.suggestedRelations = brief.suggestedRelations.slice(0, 12).map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const item = { ...(entry as Record<string, unknown>) };
      item.reason = clipTextTo(item.reason, 300);
      return item;
    });
  }
  if (brief.suggestedData && typeof brief.suggestedData === "object") {
    const data = { ...(brief.suggestedData as Record<string, unknown>) };
    data.prefix = clipTextTo(data.prefix, 60);
    for (const key of ["create", "cleanup", "destructive"]) {
      if (Array.isArray(data[key])) {
        data[key] = (data[key] as unknown[]).slice(0, 10).map((v) => clipTextTo(v, 200));
      }
    }
    brief.suggestedData = data;
  }
  if (brief.scope && typeof brief.scope === "object") {
    const scope = { ...(brief.scope as Record<string, unknown>) };
    for (const key of ["in", "out"]) {
      if (Array.isArray(scope[key])) {
        scope[key] = (scope[key] as unknown[]).slice(0, 12).map((v) => clipTextTo(v, 200));
      }
    }
    brief.scope = scope;
  }
  return brief;
}

export async function saveEvidenceBrief(
  input: SaveEvidenceBriefInput,
): Promise<SaveEvidenceBriefResult> {
  const normalized = normalizeBriefInput(input.brief);
  let validation: EvidenceBriefValidation = validateEvidenceBrief(normalized);
  let briefCandidate = normalized as EvidenceBrief;
  if (
    !validation.ok &&
    validation.errors.length > 0 &&
    validation.errors.every((error) => error.startsWith("brief_too_long"))
  ) {
    const fitted = fitBriefToLimit(briefCandidate, BRIEF_LIMITS.briefChars);
    const fittedValidation = validateEvidenceBrief(fitted);
    if (fittedValidation.ok) {
      validation = fittedValidation;
      briefCandidate = fitted;
      validation.warnings = [...validation.warnings, "brief_auto_trimmed"];
    }
  }
  if (!validation.ok) {
    return {
      ok: false,
      errors: validation.errors,
      warnings: validation.warnings,
      stats: validation.stats,
    };
  }
  const brief = briefCandidate;
  const compact = JSON.stringify(brief);
  const sha256 = createHash("sha256").update(compact, "utf8").digest("hex");
  const briefId = briefIdFor(sha256);
  const relativePath = evidenceBriefRelativePath(input.agentRunId);
  const workspace = await ensureSessionWorkspace(input.sessionId);
  const absolutePath = resolve(workspace, relativePath);
  const root = resolve(sessionWorkspaceDir(input.sessionId));
  if (!absolutePath.startsWith(`${root}${sep}`)) {
    throw new Error("evidence brief path escaped the session workspace");
  }
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, compact, "utf8");

  const digest = renderBriefDigest(brief, {
    briefId,
    path: relativePath,
  });
  await appendAgentEvent(input.sessionId, "evidence_brief", {
    schemaVersion: 1,
    briefId,
    agentRunId: input.agentRunId,
    path: relativePath,
    digest,
    sha256,
    chars: compact.length,
    stats: validation.stats,
    warnings: validation.warnings,
    brief,
  });
  await recordAgentEvalEvent({
    sessionId: input.sessionId,
    type: "brief.emitted",
    payload: {
      briefId,
      agentRunId: input.agentRunId,
      chars: compact.length,
      sha256,
      stats: validation.stats,
      warnings: validation.warnings,
    },
  });

  return {
    ok: true,
    saved: {
      briefId,
      path: relativePath,
      digest,
      chars: compact.length,
      sha256,
      stats: validation.stats,
      warnings: validation.warnings,
    },
  };
}

export interface StoredEvidenceBrief {
  briefId: string;
  agentRunId: string | null;
  path: string | null;
  digest: string;
  chars: number;
  sha256: string | null;
  brief: EvidenceBrief;
  createdAt: string;
}

/** Load a brief from the session event log (workspace-independent fallback). */
export async function loadEvidenceBrief(
  sessionId: string,
  briefId?: string,
): Promise<StoredEvidenceBrief | null> {
  const rows = await db
    .select()
    .from(sessionEvents)
    .where(
      and(
        eq(sessionEvents.sessionId, sessionId),
        eq(sessionEvents.type, "evidence_brief"),
      ),
    )
    .orderBy(desc(sessionEvents.seq))
    .limit(10);
  for (const row of rows) {
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    if (briefId && payload.briefId !== briefId) continue;
    const brief = payload.brief as EvidenceBrief | undefined;
    if (!brief) continue;
    return {
      briefId: String(payload.briefId ?? ""),
      agentRunId:
        typeof payload.agentRunId === "string" ? payload.agentRunId : null,
      path: typeof payload.path === "string" ? payload.path : null,
      digest: String(payload.digest ?? ""),
      chars: Number(payload.chars ?? 0),
      sha256: typeof payload.sha256 === "string" ? payload.sha256 : null,
      brief,
      createdAt: row.createdAt.toISOString(),
    };
  }
  return null;
}
