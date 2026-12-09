import { auditEvents } from "@reintest/db";
import { db } from "./db.js";

export async function logAudit(input: {
  workspaceId: string;
  actorId?: string;
  action: string;
  resource?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(auditEvents).values({
      workspaceId: input.workspaceId,
      actorId: input.actorId || null,
      action: input.action,
      resource: input.resource ?? null,
      metadata: input.metadata ?? null,
    });
  } catch (error) {
    console.warn("[api] audit log failed", input.action, error);
  }
}
