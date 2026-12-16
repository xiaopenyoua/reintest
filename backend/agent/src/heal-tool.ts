import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { and, desc, eq } from "drizzle-orm";
import {
  agentSessions,
  executionCaseResults,
  executions,
  sessionEvents,
} from "@reintest/db";
import { db } from "./db.js";
import { prepareHeal } from "./heal.js";

const params = Type.Object({
  caseKey: Type.String({
    minLength: 1,
    description: "The failed case key from the run, e.g. 'login-flow'.",
  }),
  intent: Type.Optional(
    Type.Union([
      Type.Literal("diagnose"),
      Type.Literal("fix_case"),
      Type.Literal("regenerate"),
    ]),
  ),
  executionId: Type.Optional(
    Type.String({ description: "Run id; defaults to the latest failed run." }),
  ),
});

/**
 * Chat entry to the heal preparation layer. The tool performs classification,
 * round budget and the per-case lock, then hands the orchestrator an evidence
 * pack so it can call run_specialist({agent:"healer"}) in the same turn. It never edits
 * the script itself.
 */
export function createRequestHealTool(sessionId: string): ToolDefinition<typeof params> {
  return {
    name: "request_heal",
    label: "Request healer",
    description:
      "Prepare a healer task for one failed case from the latest run. Runs the deterministic preparation layer (failure classification, round budget, per-case lock) and returns the evidence pack. After it returns kind=ready, call run_specialist({agent:'healer', task:'...'}) with that evidence. The healer may only revise natural-language cases.",
    parameters: params,
    async execute(_toolCallId, input) {
      const [session] = await db
        .select({
          id: agentSessions.id,
          projectId: agentSessions.projectId,
          userId: agentSessions.userId,
        })
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      if (!session?.projectId) {
        return {
          content: [{ type: "text", text: "No project is attached to this session." }],
          details: { ok: false },
          isError: true,
        } as never;
      }

      const requested = input.executionId?.trim();
      const [latest] = requested
        ? await db
            .select({ id: executions.id })
            .from(executions)
            .where(and(eq(executions.id, requested), eq(executions.projectId, session.projectId)))
            .limit(1)
        : await db
            .select({ id: executions.id })
            .from(executions)
            .innerJoin(
              executionCaseResults,
              eq(executionCaseResults.executionId, executions.id),
            )
            .where(
              and(
                eq(executions.projectId, session.projectId),
                eq(executionCaseResults.caseKey, input.caseKey),
                eq(executionCaseResults.status, "failed"),
              ),
            )
            .orderBy(desc(executions.createdAt))
            .limit(1);
      if (!latest) {
        return {
          content: [
            {
              type: "text",
              text: `没有找到用例 ${input.caseKey} 的失败运行。请先运行测试，或确认我指的是哪条用例。`,
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }

      const [turn] = await db
        .select({ seq: sessionEvents.seq })
        .from(sessionEvents)
        .where(
          and(
            eq(sessionEvents.sessionId, sessionId),
            eq(sessionEvents.type, "run_started"),
          ),
        )
        .orderBy(desc(sessionEvents.seq))
        .limit(1);
      const prepared = await prepareHeal({
        projectId: session.projectId,
        executionId: latest.id,
        caseKey: input.caseKey,
        sessionId,
        entry: "chat",
        createdBy: session.userId,
        budgetKey: `chat:${sessionId}:${turn?.seq ?? 0}`,
      });

      if (prepared.kind !== "ready") {
        const message =
          prepared.kind === "regenerating"
            ? `已交由 Generator 重新生成脚本并启动验证运行（${prepared.reason}）。不要调用 run_specialist({agent:"healer"})，请用中文告诉用户正在重新生成脚本并验证，结果会自动更新在运行页。`
            : `Healer 未启动（${prepared.kind}）：${prepared.reason}\n不要调用 run_specialist({agent:"healer"})。请把原因用中文告诉用户。`;
        return {
          content: [
            {
              type: "text",
              text: message,
            },
          ],
          details: {
            ok: false,
            kind: prepared.kind,
            classification: prepared.classification,
          },
        };
      }

      return {
        content: [
          {
            type: "text",
            text: [
              "Heal preparation passed. Call run_specialist({agent:\"healer\", task:\"...\"}) with the evidence below.",
              "The healer may only revise natural-language cases; it must never write or modify the Python script.",
              "",
              JSON.stringify(
                {
                  healRunId: prepared.healRunId,
                  executionId: latest.id,
                  caseKey: input.caseKey,
                  classification: prepared.classification,
                  round: prepared.round,
                  failure: {
                    class: prepared.evidence.failureClass,
                    signature: prepared.evidence.failureSignature,
                    error: prepared.evidence.failureError,
                    cause: prepared.evidence.failureCause,
                    fixPrompt: prepared.evidence.failureFixPrompt,
                  },
                  case: {
                    title: prepared.evidence.title,
                    goal: prepared.evidence.goal,
                    steps: prepared.evidence.steps,
                  },
                  observed: {
                    steps: prepared.evidence.observedSteps,
                    touches: prepared.evidence.observedTouches,
                  },
                  projectMemory: prepared.evidence.projectMemory.slice(0, 3_000),
                },
                null,
                2,
              ),
            ].join("\n"),
          },
        ],
        details: {
          ok: true,
          kind: "ready",
          healRunId: prepared.healRunId,
          classification: prepared.classification,
        },
      };
    },
  };
}
