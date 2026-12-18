import { eq } from "drizzle-orm";
import {
  evalCodegenRuns,
  evalEvents,
  executions,
} from "@reintest/db";
import type { EvalCodegenRunInput, EvalEventInput } from "@reintest/shared";
import { db } from "./db.js";

export async function resolutionExperimentId(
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

export async function recordAgentEvalEvent(
  input: Omit<EvalEventInput, "experimentId"> & {
    experimentId?: string | null;
  },
): Promise<void> {
  try {
    const experimentId =
      input.experimentId ??
      (input.executionId
        ? await resolutionExperimentId(input.executionId)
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
    console.error("[agent:eval] failed to record event", input.type, error);
  }
}

export async function recordAgentCodegenRun(
  input: EvalCodegenRunInput,
): Promise<void> {
  try {
    const values = {
      executionId: input.executionId,
      caseKey: input.caseKey,
      caseResultId: input.caseResultId ?? null,
      reused: input.reused,
      semanticHash: input.semanticHash ?? null,
      model: input.model ?? null,
      initialStaticOk: input.initialStaticOk ?? null,
      staticAttempts: input.staticAttempts ?? 0,
      firstVerifyOk: input.firstVerifyOk ?? null,
      repairRounds: input.repairRounds ?? 0,
      finalOk: input.finalOk,
      tokensInput: input.tokens?.input ?? null,
      tokensOutput: input.tokens?.output ?? null,
      tokensCacheRead: input.tokens?.cacheRead ?? null,
      tokensReasoning: input.tokens?.reasoning ?? null,
      tokensTotal: input.tokens?.total ?? null,
      stages: input.stages ?? [],
      durationMs: input.durationMs ?? null,
      errorClass: input.errorClass ?? null,
      error: input.error ?? null,
      startedAt: input.startedAt ? new Date(input.startedAt) : null,
      finishedAt: input.finishedAt ? new Date(input.finishedAt) : null,
    };
    await db
      .insert(evalCodegenRuns)
      .values(values)
      .onConflictDoUpdate({
        target: [evalCodegenRuns.executionId, evalCodegenRuns.caseKey],
        set: {
          caseResultId: values.caseResultId,
          reused: values.reused,
          semanticHash: values.semanticHash,
          model: values.model,
          initialStaticOk: values.initialStaticOk,
          staticAttempts: values.staticAttempts,
          firstVerifyOk: values.firstVerifyOk,
          repairRounds: values.repairRounds,
          finalOk: values.finalOk,
          tokensInput: values.tokensInput,
          tokensOutput: values.tokensOutput,
          tokensCacheRead: values.tokensCacheRead,
          tokensReasoning: values.tokensReasoning,
          tokensTotal: values.tokensTotal,
          stages: values.stages,
          durationMs: values.durationMs,
          errorClass: values.errorClass,
          error: values.error,
          startedAt: values.startedAt,
          finishedAt: values.finishedAt,
        },
      });
  } catch (error) {
    console.error("[agent:eval] failed to persist codegen run", input.caseKey, error);
  }
}
