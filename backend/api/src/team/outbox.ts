import { and, eq } from "drizzle-orm";
import { teamSyncOutbox } from "@reintest/db";
import { db } from "../db.js";

export interface EnqueueInput {
  userId: string;
  workspaceId?: string | null;
  projectId: string;
  entityType: "case" | "run" | "run_result" | "report";
  entityId: string;
  operation: "upsert" | "delete";
  payload?: Record<string, unknown>;
  tokenExpiresAt?: Date | null;
}

/** Read exp from a JWT without verifying it (monitoring only, never stored). */
export function tokenExpiry(token: string | null | undefined): Date | null {
  if (!token) return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = JSON.parse(
      Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
        "utf8",
      ),
    ) as { exp?: unknown };
    return typeof json.exp === "number" ? new Date(json.exp * 1000) : null;
  } catch {
    return null;
  }
}

/**
 * Queue a failed team sync. At most one pending row exists per
 * (entity_type, entity_id, operation); a newer local write refreshes it.
 * Never throws: a local write must succeed even if the outbox cannot be written.
 */
export async function enqueueSync(input: EnqueueInput): Promise<void> {
  try {
    const [existing] = await db
      .select({ id: teamSyncOutbox.id })
      .from(teamSyncOutbox)
      .where(
        and(
          eq(teamSyncOutbox.entityType, input.entityType),
          eq(teamSyncOutbox.entityId, input.entityId),
          eq(teamSyncOutbox.operation, input.operation),
          eq(teamSyncOutbox.projectId, input.projectId),
          eq(teamSyncOutbox.status, "pending"),
        ),
      )
      .limit(1);

    const now = new Date();
    if (existing) {
      await db
        .update(teamSyncOutbox)
        .set({
          userId: input.userId,
          workspaceId: input.workspaceId ?? null,
          projectId: input.projectId,
          payload: input.payload ?? {},
          attempts: 0,
          nextAttemptAt: now,
          lastError: null,
          tokenExpiresAt: input.tokenExpiresAt ?? null,
          updatedAt: now,
        })
        .where(eq(teamSyncOutbox.id, existing.id));
      return;
    }

    await db.insert(teamSyncOutbox).values({
      userId: input.userId,
      workspaceId: input.workspaceId ?? null,
      projectId: input.projectId,
      entityType: input.entityType,
      entityId: input.entityId,
      operation: input.operation,
      payload: input.payload ?? {},
      tokenExpiresAt: input.tokenExpiresAt ?? null,
    });
  } catch (error) {
    console.warn(
      "[api] failed to enqueue team sync",
      input.entityType,
      input.entityId,
      error instanceof Error ? error.message : error,
    );
  }
}
