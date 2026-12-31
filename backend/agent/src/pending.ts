import { and, eq, sql } from "drizzle-orm";
import { agentSessions, pendingActions, sessionEvents } from "@reintest/db";
import { db } from "./db.js";
import { recordAgentEvalEvent } from "./eval.js";

export type PendingKind = "confirm" | "question" | "secret";

export interface InsertPendingActionInput {
  sessionId: string;
  toolCallId: string;
  toolName: string;
  kind: PendingKind;
  args: Record<string, unknown>;
  display: Record<string, unknown>;
}

export interface InsertPendingActionResult {
  row: typeof pendingActions.$inferSelect;
  created: boolean;
  /** Another proposed action in this session is already waiting. */
  blockedBy?: string;
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  while (current && typeof current === "object") {
    if ((current as { code?: string }).code === "23505") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

async function findByToolCall(
  sessionId: string,
  toolCallId: string,
): Promise<typeof pendingActions.$inferSelect | undefined> {
  const rows = await db
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.sessionId, sessionId),
        eq(pendingActions.toolCallId, toolCallId),
      ),
    )
    .limit(1);
  return rows[0];
}

async function findProposed(
  sessionId: string,
): Promise<typeof pendingActions.$inferSelect | undefined> {
  const rows = await db
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.sessionId, sessionId),
        eq(pendingActions.status, "proposed"),
      ),
    )
    .limit(1);
  return rows[0];
}

/**
 * Insert a pending action for a gated tool call.
 *
 * Enforces the one-waiting invariant: at most one `proposed` row per session.
 * A repeated call for the same toolCallId returns the existing row instead of
 * inserting a duplicate.
 */
export async function insertPendingAction(
  input: InsertPendingActionInput,
): Promise<InsertPendingActionResult> {
  try {
    const inserted = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(pendingActions)
        .where(
          and(
            eq(pendingActions.sessionId, input.sessionId),
            eq(pendingActions.toolCallId, input.toolCallId),
          ),
        )
        .limit(1);
      if (existing[0]) return { row: existing[0], created: false };

      const waiting = await tx
        .select()
        .from(pendingActions)
        .where(
          and(
            eq(pendingActions.sessionId, input.sessionId),
            eq(pendingActions.status, "proposed"),
          ),
        )
        .limit(1);
      if (waiting[0]) {
        return { row: waiting[0], created: false, blockedBy: waiting[0].id };
      }

      const [row] = await tx
        .insert(pendingActions)
        .values({
          sessionId: input.sessionId,
          toolCallId: input.toolCallId,
          toolName: input.toolName,
          kind: input.kind,
          args: input.args,
          display: input.display,
          status: "proposed",
          version: 0,
        })
        .returning();
      if (!row) throw new Error("failed to insert pending action");
      return { row, created: true };
    });
    if (inserted.created) {
      void recordAgentEvalEvent({
        sessionId: input.sessionId,
        type: "pending.asked",
        payload: {
          pendingActionId: inserted.row.id,
          kind: input.kind,
          toolName: input.toolName,
        },
      });
      // Publish the card immediately so the UI can show it while the agent
      // run is still active (for example request_secret mid-turn).
      await appendAgentEvent(
        input.sessionId,
        "pending_created",
        {
          id: inserted.row.id,
          sessionId: inserted.row.sessionId,
          toolName: inserted.row.toolName,
          kind: inserted.row.kind,
          status: inserted.row.status,
          args: inserted.row.args,
          display: inserted.row.display,
          result: inserted.row.result,
          error: inserted.row.error,
          version: inserted.row.version,
          createdAt: inserted.row.createdAt.toISOString(),
          expiresAt: inserted.row.expiresAt?.toISOString() ?? null,
        },
        "system",
      ).catch((error) => {
        console.error("[agent] failed to publish pending_created", error);
      });
    }
    return inserted;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // Race with a concurrent insert: report the row that won.
    const sameCall = await findByToolCall(input.sessionId, input.toolCallId);
    if (sameCall) return { row: sameCall, created: false };
    const waiting = await findProposed(input.sessionId);
    if (waiting) {
      return { row: waiting, created: false, blockedBy: waiting.id };
    }
    throw error;
  }
}

const appendChains = new Map<string, Promise<void>>();

/**
 * One event write must never wedge the per-session chain: every later event
 * for that session (main thread and subagents alike) queues behind it, so a
 * stuck transaction would silence the whole session.
 */
const APPEND_TIMEOUT_MS = (() => {
  const raw = Number(process.env.AGENT_EVENT_APPEND_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 30_000;
})();

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      console.error(`[agent] event append timed out after ${ms}ms: ${label}`);
      reject(new Error(`event append timed out after ${ms}ms: ${label}`));
    }, ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Serialize event appends per session. Seq allocation is transactional, but
 * the runtime emits listeners synchronously and ignores returned promises;
 * chaining keeps child/tool events in emission order without a second queue.
 */
export function appendAgentEvent(
  sessionId: string,
  type: string,
  payload: Record<string, unknown>,
  actor = "agent",
): Promise<number> {
  const previous = appendChains.get(sessionId) ?? Promise.resolve();
  const task = previous.then(() =>
    withTimeout(
      appendAgentEventNow(sessionId, type, payload, actor),
      APPEND_TIMEOUT_MS,
      type,
    ),
  );
  const settled = task.then(
    () => undefined,
    () => undefined,
  );
  appendChains.set(sessionId, settled);
  void settled.finally(() => {
    if (appendChains.get(sessionId) === settled) {
      appendChains.delete(sessionId);
    }
  });
  return task;
}

async function appendAgentEventNow(
  sessionId: string,
  type: string,
  payload: Record<string, unknown>,
  actor: string,
): Promise<number> {
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(agentSessions)
      .set({ lastSeq: sql`${agentSessions.lastSeq} + 1`, updatedAt: new Date() })
      .where(eq(agentSessions.id, sessionId))
      .returning();
    if (!updated) throw new Error(`session ${sessionId} disappeared`);
    await tx.insert(sessionEvents).values({
      sessionId,
      seq: updated.lastSeq,
      type,
      actor,
      payload,
    });
    return updated.lastSeq;
  });
}
