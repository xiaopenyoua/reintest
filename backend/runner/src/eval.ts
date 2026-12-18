import { eq } from "drizzle-orm";
import { evalEvents, executions } from "@reintest/db";
import type { EvalEventInput } from "@reintest/shared";
import { db } from "./db.js";

async function resolveExperimentId(
  executionId: string,
  provided?: string | null,
): Promise<string | null> {
  if (provided) return provided;
  const [row] = await db
    .select({ experimentId: executions.experimentId })
    .from(executions)
    .where(eq(executions.id, executionId))
    .limit(1)
    .catch(() => []);
  return row?.experimentId ?? null;
}

export async function recordRunnerEvalEvent(
  input: Omit<EvalEventInput, "experimentId"> & {
    experimentId?: string | null;
  },
): Promise<void> {
  try {
    const experimentId =
      input.experimentId ??
      (input.executionId
        ? await resolveExperimentId(input.executionId)
        : null);
    await db.insert(evalEvents).values({
      experimentId,
      executionId: input.executionId ?? null,
      sessionId: input.sessionId ?? null,
      caseKey: input.caseKey ?? null,
      type: input.type,
      payload: input.payload ?? {},
    });
  } catch (error) {
    console.error("[runner:eval] failed to record event", input.type, error);
  }
}
