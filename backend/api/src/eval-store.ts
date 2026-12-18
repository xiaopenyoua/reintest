import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { evalCodegenRuns, evalEvents, evalExperiments } from "@reintest/db";
import type {
  EvalCodegenRunInput,
  EvalEventInput,
} from "@reintest/shared";
import { db } from "./db.js";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function buildRelationHash(
  classes: Array<{
    groupKey: string;
    caseKeys: string[];
    resources?: string[];
    dependsOn?: string[];
    accessMode?: string;
  }>,
): string {
  const canonical = classes.map((item) => ({
    groupKey: item.groupKey,
    caseKeys: [...item.caseKeys].sort(),
    resources: [...(item.resources ?? [])].sort(),
    dependsOn: [...(item.dependsOn ?? [])].sort(),
    accessMode: item.accessMode ?? null,
  }));
  return sha256Hex(JSON.stringify(canonical));
}

export function defaultExperimentTag(): string | null {
  const tag = process.env.REINTEST_EXPERIMENT_TAG?.trim();
  return tag ? tag : null;
}

export async function ensureExperiment(input: {
  workspaceId: string;
  tag?: string | null;
  fixtureId?: string;
  fixtureVersion?: number;
  modelConfig?: Record<string, unknown>;
  config?: Record<string, unknown>;
}): Promise<string | null> {
  const tag = input.tag?.trim() || defaultExperimentTag();
  if (!tag) return null;
  await db
    .insert(evalExperiments)
    .values({
      workspaceId: input.workspaceId,
      tag,
      name: tag,
      gitSha:
        process.env.REINTEST_GIT_SHA?.trim() ||
        process.env.GIT_SHA?.trim() ||
        "unknown",
      fixtureId: input.fixtureId ?? "adhoc",
      fixtureVersion: input.fixtureVersion ?? 1,
      modelConfig: input.modelConfig ?? {
        llmModel: process.env.LLM_MODEL ?? null,
      },
      config: input.config ?? {
        codegenCaseConcurrency: Number(process.env.CODEGEN_CASE_CONCURRENCY) || null,
      },
    })
    .onConflictDoNothing({
      target: [evalExperiments.workspaceId, evalExperiments.tag],
    });
  const [row] = await db
    .select({ id: evalExperiments.id })
    .from(evalExperiments)
    .where(
      and(
        eq(evalExperiments.workspaceId, input.workspaceId),
        eq(evalExperiments.tag, tag),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

export async function recordEvalEvent(input: EvalEventInput): Promise<void> {
  try {
    await db.insert(evalEvents).values({
      experimentId: input.experimentId ?? null,
      executionId: input.executionId ?? null,
      sessionId: input.sessionId ?? null,
      caseKey: input.caseKey ?? null,
      type: input.type,
      payload: input.payload ?? {},
    });
  } catch (error) {
    console.error("[eval] failed to record event", input.type, error);
  }
}

export async function recordCodegenRun(input: EvalCodegenRunInput): Promise<void> {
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
    console.error("[eval] failed to persist codegen run", input.caseKey, error);
  }
}
