import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { sessionEvents } from "@reintest/db";
import {
  renderBriefDigest,
  validateEvidenceBrief,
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
export async function saveEvidenceBrief(
  input: SaveEvidenceBriefInput,
): Promise<SaveEvidenceBriefResult> {
  const validation: EvidenceBriefValidation = validateEvidenceBrief(input.brief);
  if (!validation.ok) {
    return {
      ok: false,
      errors: validation.errors,
      warnings: validation.warnings,
      stats: validation.stats,
    };
  }
  const brief = input.brief as EvidenceBrief;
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
