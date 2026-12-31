import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import {
  environments,
  executionCaseResults,
  executionTouches,
  executions,
  healRuns,
  planVersions,
  plans,
  projects,
  resultSteps,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { enqueueDurable, QUEUES, stableJobId } from "@reintest/queue";
import {
  HEAL_MAX_ROUNDS,
  classifyFailedCase,
  type HealClassification,
  type HealTarget,
} from "@reintest/shared";
import { db } from "./db.js";
import { appendAgentEvent } from "./pending.js";
import { projectMemoryIndexForPrompt } from "./project-context.js";

export const HEAL_REQUEST_MARKER = "[[reintest:heal_request]]";

export interface HealEvidence {
  executionId: string;
  caseKey: string;
  title: string;
  goal: string;
  steps: string[];
  stepItems: Array<{ type: string; description: string }>;
  status: string;
  failureClass: string | null;
  failureSignature: string | null;
  failureError: string | null;
  failureCause: string | null;
  failureFixPrompt: string | null;
  observedSteps: string[];
  observedTouches: string[];
  projectMemory: string;
  previousHeals: string[];
  verificationFailures: string[];
  /** Script currently compiled for the case (null when not generated yet). */
  script: string | null;
}

export async function buildHealEvidence(
  executionId: string,
  caseKey: string,
): Promise<HealEvidence | null> {
  const [run] = await db
    .select()
    .from(executions)
    .where(eq(executions.id, executionId))
    .limit(1);
  if (!run) return null;

  const [caseResult] = await db
    .select()
    .from(executionCaseResults)
    .where(
      and(
        eq(executionCaseResults.executionId, executionId),
        eq(executionCaseResults.caseKey, caseKey),
      ),
    )
    .limit(1);
  if (!caseResult) return null;

  const [plan] = await db
    .select()
    .from(plans)
    .where(eq(plans.projectId, run.projectId))
    .limit(1);
  const active = plan
    ? (
        await db
          .select()
          .from(planVersions)
          .where(
            and(
              eq(planVersions.planId, plan.id),
              eq(planVersions.version, plan.activeVersion),
              eq(planVersions.status, "applied"),
            ),
          )
          .limit(1)
      )[0]
    : undefined;
  const testCase = active
    ? (
        await db
          .select()
          .from(testCases)
          .where(
            and(
              eq(testCases.planVersionId, active.id),
              eq(testCases.caseKey, caseKey),
            ),
          )
          .limit(1)
      )[0]
    : undefined;
  const steps = testCase
    ? await db
        .select()
        .from(testCaseSteps)
        .where(eq(testCaseSteps.testCaseId, testCase.id))
        .orderBy(testCaseSteps.stepIndex)
    : [];
  const observedSteps = await db
    .select()
    .from(resultSteps)
    .where(eq(resultSteps.caseResultId, caseResult.id))
    .orderBy(resultSteps.stepIndex)
    .limit(40);
  const touches = await db
    .select()
    .from(executionTouches)
    .where(eq(executionTouches.caseResultId, caseResult.id))
    .orderBy(desc(executionTouches.seq))
    .limit(40);
  const previous = await db
    .select()
    .from(healRuns)
    .where(
      and(eq(healRuns.projectId, run.projectId), eq(healRuns.caseKey, caseKey)),
    )
    .orderBy(desc(healRuns.createdAt))
    .limit(5);

  const projectMemory = await projectMemoryIndexForPrompt(run.projectId);
  const verifyIds = previous
    .map((row) => row.verifyCaseResultId)
    .filter((value): value is string => Boolean(value));
  const verifyFailures = verifyIds.length
    ? await db
        .select()
        .from(executionCaseResults)
        .where(
          and(
            inArray(executionCaseResults.id, verifyIds),
            ne(executionCaseResults.status, "passed"),
          ),
        )
    : [];
  const verificationFailures = verifyFailures.map((row) => {
    const error = row.failureError ?? row.failureSignature ?? row.failureCause ?? "unknown error";
    return `heal verification run ${row.executionId} failed (${row.failureClass ?? "unknown"}): ${error.slice(0, 1200)}`;
  });

  return {
    executionId,
    caseKey,
    title: testCase?.title ?? caseKey,
    goal: testCase?.description ?? "",
    steps: steps.map((step) => `${step.type}: ${step.description}`),
    stepItems: steps.map((step) => ({
      type: step.type,
      description: step.description,
    })),
    status: caseResult.status,
    failureClass: caseResult.failureClass,
    failureSignature: caseResult.failureSignature,
    failureError: caseResult.failureError,
    failureCause: caseResult.failureCause,
    failureFixPrompt: caseResult.failureFixPrompt,
    observedSteps: observedSteps.map(
      (step) =>
        `#${step.stepIndex} ${step.status} ${step.actualAction ?? ""} ${step.pageUrl ?? ""}`.trim(),
    ),
    observedTouches: touches.map(
      (touch) =>
        `${touch.action ?? "touch"} ${touch.pageUrl ?? ""} ${JSON.stringify(
          touch.elementMeta ?? {},
        ).slice(0, 400)}`,
    ),
    projectMemory,
    previousHeals: previous.map(
      (row) => `${row.status} ${row.classification ?? ""} ${row.reason ?? ""}`.trim(),
    ),
    verificationFailures,
    script: testCase?.generatedCode ?? null,
  };
}

function normalizeFailureFingerprint(text: string | null | undefined): string {
  return (text ?? "")
    .toLowerCase()
    .replace(/https?:\/\/[^\s"']+/g, "url")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

/**
 * Detect a repeated heal attempt: the previous heal verification on this case
 * failed with the same normalized failure signature, so regenerating with the
 * same inputs would only loop. One extra attempt is allowed when the failure
 * text changed (new evidence), not when it is identical.
 */
async function hasRepeatedHealFailure(input: {
  projectId: string;
  caseKey: string;
  caseResultId?: string | null;
  excludeHealRunId: string | null;
  failureSignature: string | null;
  failureError: string | null;
}): Promise<boolean> {
  // Any earlier automatic regeneration for THIS failed case result that also
  // failed means clicking "让 Agent 看看" again would repeat the same attempt.
  if (input.caseResultId) {
    const priorAttempts = await db
      .select({
        id: healRuns.id,
        status: healRuns.status,
        verifyExecutionId: healRuns.verifyExecutionId,
      })
      .from(healRuns)
      .where(
        and(
          eq(healRuns.caseResultId, input.caseResultId),
          eq(healRuns.classification, "generation_error"),
        ),
      )
      .limit(5);
    if (
      priorAttempts.some(
        (row) =>
          row.id !== input.excludeHealRunId &&
          row.verifyExecutionId &&
          ["failed", "escalated"].includes(row.status),
      )
    ) {
      return true;
    }
  }
  const current = normalizeFailureFingerprint(
    `${input.failureSignature ?? ""} ${input.failureError ?? ""}`,
  );
  if (!current) return false;
  const rows = await db
    .select({
      id: healRuns.id,
      verifyExecutionId: healRuns.verifyExecutionId,
      status: healRuns.status,
    })
    .from(healRuns)
    .where(
      and(
        eq(healRuns.projectId, input.projectId),
        eq(healRuns.caseKey, input.caseKey),
        eq(healRuns.classification, "generation_error"),
      ),
    )
    .orderBy(desc(healRuns.createdAt))
    .limit(6);
  const verifyIds = rows
    .map((row) => row.verifyExecutionId)
    .filter((value): value is string => Boolean(value));
  if (!verifyIds.length) return false;
  const previous = await db
    .select({
      id: executionCaseResults.id,
      executionId: executionCaseResults.executionId,
      status: executionCaseResults.status,
      failureSignature: executionCaseResults.failureSignature,
      failureError: executionCaseResults.failureError,
    })
    .from(executionCaseResults)
    .where(
      and(
        inArray(executionCaseResults.executionId, verifyIds),
        eq(executionCaseResults.caseKey, input.caseKey),
      ),
    )
    .orderBy(desc(executionCaseResults.updatedAt))
    .limit(6);
  for (const row of previous) {
    if (row.status !== "failed") continue;
    const previousRun = rows.find((item) => item.verifyExecutionId === row.executionId);
    if (previousRun && previousRun.id === input.excludeHealRunId) continue;
    const normalized = normalizeFailureFingerprint(
      `${row.failureSignature ?? ""} ${row.failureError ?? ""}`,
    );
    if (!normalized) continue;
    if (normalized === current) return true;
    // Same root error tail after stripping dynamic values.
    const currentTail = current.slice(-200);
    const previousTail = normalized.slice(-200);
    if (currentTail.length > 60 && previousTail === currentTail) return true;
  }
  return false;
}

export interface HealPreparedItem {
  healRunId: string;
  caseKey: string;
  kind: "ready" | "skipped" | "budget" | "in_progress" | "regenerating";
  classification: HealClassification | null;
  reason: string;
  round: number;
  evidence?: HealEvidence;
}

/**
 * The message the orchestrator receives for a run-page heal request. It is a
 * conversational brief with deterministic preparation results and evidence, not
 * an orchestration script: the main agent decides how to handle or delegate it.
 */
export function formatHealContext(
  executionId: string,
  items: HealPreparedItem[],
): string {
  const firstEvidence = items.find((item) => item.evidence)?.evidence;
  // The system prompt already carries the L0 memory index; referencing keys
  // here avoids injecting the same directory twice in one task.
  const memoryRefs = (firstEvidence?.projectMemory ?? "")
    .split("\n")
    .map((line) => line.match(/^- \[([a-z_]+)\] (.+?)(?: — | \(|$)/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .slice(0, 30)
    .map((match) => `${match[1]}/${match[2]}`);
  const payload = {
    executionId,
    count: items.length,
    cases: items.map((item) => ({
      healRunId: item.healRunId,
      caseKey: item.caseKey,
      status: item.kind,
      classification: item.classification,
      reason: item.reason,
      round: item.round,
      ...(item.evidence
        ? {
            title: item.evidence.title,
            goal: item.evidence.goal,
            steps: item.evidence.steps,
            stepItems: item.evidence.stepItems,
            failure: {
              class: item.evidence.failureClass,
              signature: item.evidence.failureSignature,
              error: item.evidence.failureError,
              cause: item.evidence.failureCause,
              fixPrompt: item.evidence.failureFixPrompt,
            },
            currentScript: item.evidence.script,
            observed: {
              steps: item.evidence.observedSteps,
              touches: item.evidence.observedTouches,
            },
            previousHeals: item.evidence.previousHeals,
            verificationFailures: item.evidence.verificationFailures,
          }
        : {}),
    })),
    memoryRefs,
  };
  return [
    HEAL_REQUEST_MARKER,
    "用户请求查看并修复这次运行中的失败用例（运行页「让 Agent 看看」入口）。",
    "下面是平台确定性准备层返回的分类、状态与证据；请据此自行判断根因与处理方式：",
    "先读取运行证据（list_test_runs / get_test_run / get_test_case_result / get_test_case_code），必要时用 browser 复现失败现场；再定位根因并决定是否修订用例（必要时同步修订脚本）。",
    "用例与脚本修改仍需通过提案交由用户确认（先 update_test_cases，再 save_test_code），不能改变用例原意或削弱断言；产品缺陷、环境或凭据问题不要通过改写用例掩盖，请如实说明。",
    "如果某条用例状态为 regenerating，说明平台已安排重新生成脚本并启动验证运行，无需再重复处理同一条用例。",
    "",
    "```json",
    JSON.stringify(payload, null, 2),
    "```",
  ].join("\n");
}

export type HealPrepareResult =
  | {
      kind: "ready";
      healRunId: string;
      evidence: HealEvidence;
      classification: HealClassification;
      reason: string;
      round: number;
    }
  | {
      kind: "skipped" | "budget" | "in_progress" | "regenerating";
      healRunId: string | null;
      classification: HealClassification | null;
      reason: string;
      target: HealTarget;
      round: number;
    };

export interface PrepareHealInput {
  projectId: string;
  executionId: string;
  caseKey: string;
  sessionId: string;
  entry: "button" | "chat";
  createdBy?: string | null;
  /** Set when the API already reserved a row and enqueued heal.request. */
  healRunId?: string;
  healRow?: typeof healRuns.$inferSelect;
  /**
   * Scope of the round budget: one run-page click batch or one chat turn.
   * Null/undefined means no budget limit (never inherit another request's lock).
   */
  budgetKey?: string | null;
}

/**
 * Preparation layer shared by the run-page button (agent worker job) and the
 * chat tool. Classification, round budget and the one-active-per-case lock all
 * live here so both entries behave identically.
 */
export async function prepareHeal(
  input: PrepareHealInput,
): Promise<HealPrepareResult> {
  const evidence = await buildHealEvidence(input.executionId, input.caseKey);
  if (!evidence) {
    throw new Error("失败用例证据不存在");
  }
  const [caseResult] = await db
    .select({
      id: executionCaseResults.id,
      executionId: executionCaseResults.executionId,
    })
    .from(executionCaseResults)
    .where(
      and(
        eq(executionCaseResults.executionId, input.executionId),
        eq(executionCaseResults.caseKey, input.caseKey),
      ),
    )
    .limit(1);
  if (!caseResult) throw new Error("失败用例结果不存在");
  const [execution] = await db
    .select({ projectId: executions.projectId })
    .from(executions)
    .where(eq(executions.id, input.executionId))
    .limit(1);
  if (execution?.projectId !== input.projectId) {
    throw new Error("用例不属于当前项目");
  }

  const classification = classifyFailedCase({
    failureClass: evidence.failureClass,
    failureSignature: evidence.failureSignature,
    failureError: evidence.failureError,
    failureCause: evidence.failureCause,
    scriptMode: true,
    retried: false,
  });

  // The repair round limit is scoped to ONE request: a single run-page click
  // batch or a single chat turn (budgetKey). A new click or a new user message
  // gets a fresh budget, so opening a new session / asking again is never
  // permanently blocked by history. Within the same request only real repair
  // rounds (classification='script_issue') count; Generator regenerations do
  // not consume this budget.
  const budgetKey = input.budgetKey?.trim() || null;
  const previous = budgetKey
    ? await db
        .select({
          id: healRuns.id,
          status: healRuns.status,
          classification: healRuns.classification,
          round: healRuns.round,
        })
        .from(healRuns)
        .where(
          and(
            eq(healRuns.caseResultId, caseResult.id),
            eq(healRuns.budgetKey, budgetKey),
          ),
        )
    : [];
  const attempted = previous
    .filter(
      (row) =>
        row.id !== input.healRunId && row.classification === "script_issue",
    )
    .reduce((max, row) => Math.max(max, row.round ?? 0), 0);

  if (classification.target === "repair" && attempted >= HEAL_MAX_ROUNDS) {
    const reason = `本次请求中该用例已尝试修复 ${attempted} 轮，达到上限 ${HEAL_MAX_ROUNDS}，可人工介入或重新发起修复。`;
    if (input.healRow) {
      await db
        .update(healRuns)
        .set({
          status: "escalated",
          reason,
          round: attempted,
          classification: classification.classification,
          budgetKey,
          updatedAt: new Date(),
        })
        .where(eq(healRuns.id, input.healRow.id));
    }
    return {
      kind: "budget",
      healRunId: input.healRow?.id ?? null,
      classification: classification.classification,
      reason,
      target: "user",
      round: attempted,
    };
  }

  let row = input.healRow;
  if (!row) {
    const inserted = await db
      .insert(healRuns)
      .values({
        projectId: input.projectId,
        executionId: input.executionId,
        caseResultId: caseResult.id,
        caseKey: input.caseKey,
        sessionId: input.sessionId,
        entry: input.entry,
        status: "queued",
        classification: classification.classification,
        reason: classification.reason,
        round: attempted + 1,
        budgetKey,
        createdBy: input.createdBy ?? null,
      })
      .onConflictDoNothing()
      .returning();
    row = inserted[0];
  } else {
    const [updated] = await db
      .update(healRuns)
      .set({
        classification: classification.classification,
        reason: classification.reason,
        round: attempted + 1,
        budgetKey,
        sessionId: input.sessionId,
        updatedAt: new Date(),
      })
      .where(eq(healRuns.id, row.id))
      .returning();
    row = updated ?? row;
  }

  if (!row) {
    return {
      kind: "in_progress",
      healRunId: null,
      classification: classification.classification,
      reason: "该用例已有一个正在进行的修复会话，请等待它完成。",
      target: classification.target,
      round: attempted,
    };
  }

  if (classification.target === "generator") {
    // Script generation/compile failures are fixed by regenerating the script
    // from the unchanged natural-language case. Start that verification run
    // right away so the "让 Agent 看看" button actually repairs the case.
    // If an earlier heal attempt on this case already failed with the same
    // normalized failure signature, stop rather than looping.
    const repeated = await hasRepeatedHealFailure({
      projectId: input.projectId,
      caseKey: input.caseKey,
      caseResultId: caseResult.id,
      excludeHealRunId: input.healRunId ?? null,
      failureSignature: evidence.failureSignature,
      failureError: evidence.failureError,
    }).catch(() => false);
    if (repeated) {
      const reason =
        "上一次自动修复后的验证仍以相同错误签名失败，重复生成不会收敛；已停止自动重试，请查看失败证据（页面状态/截图）或人工介入。";
      if (input.healRow) {
        await db
          .update(healRuns)
          .set({
            status: "escalated",
            reason,
            classification: classification.classification,
            budgetKey,
            updatedAt: new Date(),
          })
          .where(eq(healRuns.id, input.healRow.id));
      }
      return {
        kind: "skipped",
        healRunId: input.healRow?.id ?? null,
        classification: classification.classification,
        reason,
        target: "user",
        round: attempted + 1,
      };
    }
    const [active] = await db
      .select({ testCase: testCases, versionId: planVersions.id })
      .from(testCases)
      .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
      .innerJoin(plans, eq(plans.id, planVersions.planId))
      .where(
        and(
          eq(plans.projectId, input.projectId),
          eq(planVersions.status, "applied"),
          eq(planVersions.version, plans.activeVersion),
          eq(testCases.caseKey, input.caseKey),
        ),
      )
      .limit(1);
    if (active) {
      let priorDiagnostics: Record<string, unknown> | undefined;
      if (evidence.failureCause) {
        try {
          const parsed = JSON.parse(evidence.failureCause) as Record<string, unknown>;
          if (parsed && typeof parsed === "object") priorDiagnostics = parsed;
        } catch {
          // failureCause may be plain text from older runs
        }
      }
      const started = await launchCaseVerification(row, active.testCase, active.versionId, {
        [input.caseKey]: {
          failure: [
            evidence.failureError ?? "",
            evidence.failureSignature ?? "",
          ]
            .filter(Boolean)
            .join("\n")
            .slice(0, 6000),
          ...(priorDiagnostics ? { diagnostics: priorDiagnostics } : {}),
        },
      });
      if (started) {
        await appendAgentEvent(
          input.sessionId,
          "heal_generator_requested",
          {
            healRunId: row.id,
            executionId: input.executionId,
            caseKey: input.caseKey,
            classification: classification.classification,
            round: row.round,
          },
          "system",
        ).catch(() => undefined);
        return {
          kind: "regenerating",
          healRunId: row.id,
          classification: classification.classification,
          reason: classification.reason,
          target: classification.target,
          round: row.round,
        };
      }
    }
  }

  if (classification.target !== "repair") {
    await db
      .update(healRuns)
      .set({ status: "skipped", updatedAt: new Date() })
      .where(eq(healRuns.id, row.id));
    await appendAgentEvent(
      input.sessionId,
      "heal_skipped",
      {
        healRunId: row.id,
        executionId: input.executionId,
        caseKey: input.caseKey,
        classification: classification.classification,
        target: classification.target,
        reason: classification.reason,
      },
      "system",
    ).catch(() => undefined);
    return {
      kind: "skipped",
      healRunId: row.id,
      classification: classification.classification,
      reason: classification.reason,
      target: classification.target,
      round: row.round,
    };
  }

  await appendAgentEvent(
    input.sessionId,
    "heal_requested",
    {
      healRunId: row.id,
      executionId: input.executionId,
      caseKey: input.caseKey,
      classification: classification.classification,
      round: row.round,
    },
    "system",
  ).catch(() => undefined);

  await db
    .update(healRuns)
    .set({ status: "running", updatedAt: new Date() })
    .where(eq(healRuns.id, row.id))
    .catch(() => undefined);

  return {
    kind: "ready",
    healRunId: row.id,
    evidence,
    classification: classification.classification,
    reason: classification.reason,
    round: row.round,
  };
}

type HealRow = typeof healRuns.$inferSelect;

/**
 * Find the plan revision the main agent proposed during this heal round that
 * actually changes the target case's natural-language definition.
 */
async function findRepairProposedVersion(row: HealRow): Promise<
  | {
      versionId: string;
      version: number;
    }
  | null
> {
  const candidates = await db
    .select({ version: planVersions, plan: plans })
    .from(planVersions)
    .innerJoin(plans, eq(plans.id, planVersions.planId))
    .where(
      and(
        eq(plans.projectId, row.projectId),
        eq(planVersions.status, "proposed"),
      ),
    )
    .orderBy(desc(planVersions.version))
    .limit(5);

  for (const candidate of candidates) {
    // Only proposals created during this heal round are candidates.
    if (candidate.version.createdAt.getTime() < row.createdAt.getTime() - 5_000) {
      continue;
    }
    const [newCase] = await db
      .select()
      .from(testCases)
      .where(
        and(
          eq(testCases.planVersionId, candidate.version.id),
          eq(testCases.caseKey, row.caseKey),
        ),
      )
      .limit(1);
    if (!newCase) continue;

    const [oldCase] = await db
      .select({
        semanticHash: testCases.semanticHash,
        generatedCode: testCases.generatedCode,
      })
      .from(testCases)
      .innerJoin(planVersions, eq(planVersions.id, testCases.planVersionId))
      .where(
        and(
          eq(planVersions.planId, candidate.plan.id),
          eq(planVersions.version, candidate.plan.activeVersion),
          eq(planVersions.status, "applied"),
          eq(testCases.caseKey, row.caseKey),
        ),
      )
      .limit(1);
    const semanticsUnchanged = oldCase?.semanticHash === newCase.semanticHash;
    const codeUnchanged =
      (oldCase?.generatedCode ?? null) === (newCase.generatedCode ?? null);
    if (semanticsUnchanged && codeUnchanged) continue;
    return {
      versionId: candidate.version.id,
      version: candidate.version.version,
    };
  }
  return null;
}

/**
 * A repair turn that proposed an NL revision waits for the user's approval instead
 * of auto-applying the plan. The chat renders the proposal card; applying it
 * starts the verification run.
 */
async function holdHealForApproval(row: HealRow): Promise<boolean> {
  const proposed = await findRepairProposedVersion(row);
  if (!proposed) return false;
  await db
    .update(healRuns)
    .set({
      status: "awaiting_approval",
      planVersionId: proposed.versionId,
      reason: `${row.reason ?? ""}\n修改方案待用户确认。`.trim(),
      updatedAt: new Date(),
    })
    .where(eq(healRuns.id, row.id));
  if (row.sessionId) {
    await appendAgentEvent(
      row.sessionId,
      "heal_awaiting_approval",
      {
        healRunId: row.id,
        executionId: row.executionId,
        caseKey: row.caseKey,
        planVersionId: proposed.versionId,
        version: proposed.version,
      },
      "system",
    ).catch(() => undefined);
  }
  return true;
}

/**
 * Create a one-case verification execution for the given natural-language
 * test case, force-regenerate its script and enqueue it for execution.
 */
async function launchCaseVerification(
  row: HealRow,
  testCase: typeof testCases.$inferSelect,
  planVersionId: string | null,
  priorFailures?: Record<
    string,
    { failure: string; diagnostics?: Record<string, unknown> }
  >,
): Promise<boolean> {
  const steps = await db
    .select()
    .from(testCaseSteps)
    .where(eq(testCaseSteps.testCaseId, testCase.id))
    .orderBy(testCaseSteps.stepIndex);
  const [original] = await db
    .select({
      environmentId: executions.environmentId,
      experimentId: executions.experimentId,
      planVersionId: executions.planVersionId,
    })
    .from(executions)
    .where(eq(executions.id, row.executionId))
    .limit(1);
  const environment = original?.environmentId
    ? (
        await db
          .select()
          .from(environments)
          .where(eq(environments.id, original.environmentId))
          .limit(1)
      )[0]
    : undefined;
  const [project] = await db
    .select({ workspaceId: projects.workspaceId })
    .from(projects)
    .where(eq(projects.id, row.projectId))
    .limit(1);
  if (!project) return false;

  const [execution] = await db
    .insert(executions)
    .values({
      projectId: row.projectId,
      environmentId: environment?.id ?? null,
      status: "dispatching",
      expectedCount: 1,
      runSource: "heal",
      sourcePath: "heal",
      planVersionId: planVersionId ?? original?.planVersionId ?? null,
      experimentId: original?.experimentId ?? null,
      idempotencyKey: `heal:${row.id}:${randomUUID()}`,
      startedAt: new Date(),
    })
    .returning();
  if (!execution) return false;
  await db
    .update(executions)
    .set({
      stats: {
        classes: [
          {
            groupKey: testCase.categorySlug ?? "heal",
            accessMode: "read",
            resources: [],
            dependsOn: [],
            caseKeys: [row.caseKey],
            order: 0,
          },
        ],
        dispatch: {
          entry: "heal",
          policy: {
            codegen: "regenerate",
            verifyOnReuse: true,
            execute: true,
            dependencies: "warn",
            freshness: "strict",
          },
          planVersionId: planVersionId ?? original?.planVersionId ?? null,
          healRunId: row.id,
        },
        eval: {
          entry: "heal",
          planVersionId: planVersionId ?? original?.planVersionId ?? null,
          experimentId: original?.experimentId ?? null,
          sourcePath: "heal",
        },
      },
      updatedAt: new Date(),
    })
    .where(eq(executions.id, execution.id))
    .catch(() => undefined);
  const [caseResult] = await db
    .insert(executionCaseResults)
    .values({
      executionId: execution.id,
      caseKey: row.caseKey,
      status: "pending",
    })
    .returning();
  if (!caseResult) return false;

  await db
    .update(healRuns)
    .set({
      status: "verifying",
      planVersionId,
      verifyExecutionId: execution.id,
      verifyCaseResultId: caseResult.id,
      updatedAt: new Date(),
    })
    .where(eq(healRuns.id, row.id));

  await enqueueDurable(db, {
    queueName: QUEUES.codegenRun,
    jobName: "codegen.run",
    payload: {
      workspaceId: project.workspaceId,
      projectId: row.projectId,
      executionId: execution.id,
      groupKey: testCase.categorySlug ?? "heal",
      chainId: `heal:${row.id}`,
      baseUrl: environment?.baseUrl ?? "",
      environmentId: environment?.id ?? null,
      force: true,
      entry: "heal",
      planVersionId: planVersionId ?? original?.planVersionId ?? null,
      experimentId: original?.experimentId ?? null,
      execute: true,
      priorFailures: priorFailures ?? undefined,
      classMeta: {
        accessMode: "read",
        resources: [],
        dependsOn: [],
      },
      cases: [
        {
          caseKey: row.caseKey,
          resultId: caseResult.id,
          testCaseId: testCase.id,
          steps: steps.map((step) => ({
            type: step.type,
            description: step.description,
          })),
          runSettings: testCase.runSettings ?? null,
        },
      ],
    },
    jobId: stableJobId("heal", row.id),
    options: {
      attempts: 2,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 5_000 },
    },
  });

  if (row.sessionId) {
    await appendAgentEvent(
      row.sessionId,
      "heal_verification_started",
      {
        healRunId: row.id,
        executionId: execution.id,
        caseKey: row.caseKey,
        planVersionId,
      },
      "system",
    ).catch(() => undefined);
  }
  return true;
}

/**
 * Called when the agent run that owns the healing finishes. A completed run
 * with a new plan revision enters verification; anything else is terminal.
 */
export async function finalizeHealRunsForSession(
  sessionId: string,
  status: "completed" | "failed",
  error?: string | null,
  healRunIds?: string[] | string | null,
): Promise<void> {
  const ids = Array.isArray(healRunIds)
    ? healRunIds
    : healRunIds
      ? [healRunIds]
      : [];
  const rows = await db
    .select()
    .from(healRuns)
    .where(
      and(
        eq(healRuns.sessionId, sessionId),
        inArray(healRuns.status, ["queued", "running"]),
        ...(ids.length ? [inArray(healRuns.id, ids)] : []),
      ),
    )
    .catch(() => []);
  for (const row of rows) {
    if (status === "failed") {
      await db
        .update(healRuns)
        .set({ status: "failed", error: error ?? null, updatedAt: new Date() })
        .where(eq(healRuns.id, row.id))
        .catch(() => undefined);
      continue;
    }
    let awaiting = false;
    try {
      awaiting = await holdHealForApproval(row);
    } catch (proposalError) {
      await db
        .update(healRuns)
        .set({
          status: "failed",
          error:
            proposalError instanceof Error
              ? proposalError.message
              : String(proposalError),
          updatedAt: new Date(),
        })
        .where(eq(healRuns.id, row.id))
        .catch(() => undefined);
      continue;
    }
    if (!awaiting) {
      await db
        .update(healRuns)
        .set({
          status: "completed",
          error: null,
          reason: `${row.reason ?? ""}\n未提交计划修订（或语义未变化），未进入验证。`.trim(),
          updatedAt: new Date(),
        })
        .where(eq(healRuns.id, row.id))
        .catch(() => undefined);
    }
  }
}
