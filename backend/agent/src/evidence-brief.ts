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
import { resolveSessionLayout, sessionWorkRelative } from "./storage-paths.js";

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
  clone.facts = clone.facts.slice(0, 60).map((fact) => ({
    ...fact,
    claim: clipText(String(fact.claim ?? ""), 300),
    refs: (fact.refs ?? []).slice(0, 2).map((ref) => ({
      ...ref,
      value: clipText(String(ref.value ?? ""), 160),
      ...(ref.page ? { page: clipText(String(ref.page), 80) } : {}),
    })),
  }));
  clone.coverage = (clone.coverage ?? []).slice(0, 40).map((item) => ({
    ...item,
    area: clipText(String(item.area ?? ""), 80),
    refs: (item.refs ?? []).slice(0, 8),
  }));
  clone.behaviors = (clone.behaviors ?? []).slice(0, 80).map((item) => ({
    ...item,
    area: clipText(String(item.area ?? ""), 80),
    claim: clipText(String(item.claim ?? ""), 260),
    refs: (item.refs ?? []).slice(0, 4),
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
  while (JSON.stringify(clone).length > limit && clone.facts.length > 1 && guard < 80) {
    const removed = clone.facts.pop();
    if (!removed) break;
    clone.coverage = clone.coverage.map((item) => {
      const refs = item.refs.filter((id) => id !== removed.id);
      if (item.status === "covered" && refs.length === 0) {
        return { ...item, refs, status: "partial" as const };
      }
      return { ...item, refs };
    });
    clone.behaviors = (clone.behaviors ?? []).map((item) => {
      const refs = item.refs.filter((id) => id !== removed.id);
      if (item.status === "verified" && refs.length === 0) {
        return { ...item, refs, status: "partial" as const };
      }
      return { ...item, refs };
    });
    guard += 1;
  }
  while (JSON.stringify(clone).length > limit && (clone.behaviors?.length ?? 0) > 1) {
    clone.behaviors!.pop();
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
    brief.facts = brief.facts.slice(0, 60).map((fact) => {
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
    brief.coverage = brief.coverage.slice(0, 40).map((cov) => {
      if (!cov || typeof cov !== "object") return cov;
      const item = { ...(cov as Record<string, unknown>) };
      item.area = clipTextTo(item.area, 80);
      if (Array.isArray(item.refs)) item.refs = (item.refs as unknown[]).slice(0, 10);
      return item;
    });
  }
  if (Array.isArray(brief.behaviors)) {
    brief.behaviors = brief.behaviors.slice(0, 80).map((raw) => {
      if (!raw || typeof raw !== "object") return raw;
      const item = { ...(raw as Record<string, unknown>) };
      item.area = clipTextTo(item.area, 120);
      item.claim = clipTextTo(item.claim, 400);
      if (Array.isArray(item.refs)) {
        item.refs = [...new Set((item.refs as unknown[]).map((v) => String(v)))].slice(0, 6);
      }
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


/**
 * A supplemental discovery pass that times out can produce a tiny Brief that
 * would otherwise replace the richer earlier Brief of the same session. When
 * the incoming Brief is strictly smaller (fewer facts/behaviors), merge the
 * previous verified observations back in so downstream case generation keeps the
 * complete evidence picture. Full (larger) Briefs replace as before.
 */
async function mergeWithPreviousBrief(
  sessionId: string,
  incoming: EvidenceBrief,
): Promise<EvidenceBrief> {
  let previous: EvidenceBrief | null = null;
  try {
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
      .limit(1);
    const payload = (rows[0]?.payload ?? {}) as Record<string, unknown>;
    if (payload.brief && typeof payload.brief === "object") {
      previous = payload.brief as EvidenceBrief;
    }
  } catch {
    return incoming;
  }
  if (!previous || !Array.isArray(previous.facts)) return incoming;
  // Always union with the previous Brief in this session. Focused passes often
  // save fewer facts/behaviors than an earlier pass while re-verifying a
  // subset; dropping the richer earlier record loses behavior evidence that
  // no later pass re-observes (e.g. archive/restore tested in pass 1).

  const facts = [...incoming.facts];
  const usedFactIds = new Set(facts.map((fact) => fact.id));
  const maxFactNum = () =>
    facts.reduce((max, fact) => {
      const num = Number(String(fact.id).replace(/^F/, ""));
      return Number.isFinite(num) ? Math.max(max, num) : max;
    }, 0);
  let nextFactNum = maxFactNum() + 1;
  const factMap = new Map<string, string>();
  for (const prev of previous.facts) {
    if (facts.length >= BRIEF_LIMITS.maxFacts) break;
    const dup = facts.find((fact) => fact.claim === prev.claim);
    if (dup) {
      factMap.set(prev.id, dup.id);
      continue;
    }
    let id = prev.id;
    if (usedFactIds.has(id)) id = `F${nextFactNum++}`;
    usedFactIds.add(id);
    factMap.set(prev.id, id);
    facts.push({ ...prev, id });
  }

  const coverage = incoming.coverage.map((item) => ({
    ...item,
    refs: [...item.refs],
  }));
  for (const prevCov of previous.coverage ?? []) {
    const mappedRefs = (prevCov.refs ?? [])
      .map((ref) => factMap.get(ref))
      .filter((ref): ref is string => Boolean(ref));
    const existing = coverage.find((item) => item.area === prevCov.area);
    if (!existing) {
      if (coverage.length >= BRIEF_LIMITS.maxCoverage) continue;
      coverage.push({
        ...prevCov,
        refs: mappedRefs,
        status:
          prevCov.status === "covered" && mappedRefs.length === 0
            ? "partial"
            : prevCov.status,
      });
    } else {
      existing.refs = [...new Set([...existing.refs, ...mappedRefs])];
      if (existing.status === "missing" && prevCov.status !== "missing") {
        existing.status = prevCov.status;
      }
    }
  }

  const behaviors = [...(incoming.behaviors ?? [])].map((item) => ({
    ...item,
    refs: [...item.refs],
  }));
  const usedBehaviorIds = new Set(behaviors.map((item) => item.id));
  let nextBehaviorNum =
    behaviors.reduce((max, item) => {
      const num = Number(String(item.id).replace(/^B/, ""));
      return Number.isFinite(num) ? Math.max(max, num) : max;
    }, 0) + 1;
  for (const prev of previous.behaviors ?? []) {
    if (behaviors.length >= BRIEF_LIMITS.maxBehaviors) break;
    const dup = behaviors.find(
      (item) =>
        item.area === prev.area &&
        item.kind === prev.kind &&
        item.claim === prev.claim,
    );
    if (dup) continue;
    let id = prev.id;
    if (usedBehaviorIds.has(id)) id = `B${nextBehaviorNum++}`;
    usedBehaviorIds.add(id);
    const refs = (prev.refs ?? [])
      .map((ref) => factMap.get(ref))
      .filter((ref): ref is string => Boolean(ref));
    behaviors.push({
      ...prev,
      id,
      refs,
      status: prev.status === "verified" && refs.length === 0 ? "partial" : prev.status,
    });
  }

  return {
    ...incoming,
    coverage,
    facts,
    behaviors,
  };
}

export async function saveEvidenceBrief(
  input: SaveEvidenceBriefInput,
): Promise<SaveEvidenceBriefResult> {
  const normalized = normalizeBriefInput(input.brief);
  const merged = await mergeWithPreviousBrief(
    input.sessionId,
    normalized as EvidenceBrief,
  ).catch(() => normalized as EvidenceBrief);
  let validation: EvidenceBriefValidation = validateEvidenceBrief(merged);
  let briefCandidate = merged as EvidenceBrief;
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
  const physicalRelative = evidenceBriefRelativePath(input.agentRunId);
  await resolveSessionLayout(input.sessionId);
  const relativePath = sessionWorkRelative(input.sessionId, physicalRelative);
  const workspace = await ensureSessionWorkspace(input.sessionId);
  const absolutePath = resolve(workspace, physicalRelative);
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
