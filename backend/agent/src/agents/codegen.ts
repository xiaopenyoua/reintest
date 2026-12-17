import { and, desc, eq, inArray } from "drizzle-orm";
import { caseSemanticHash } from "@reintest/shared/test-case-hash";
import {
  agentSessions,
  executionCaseResults,
  executionTouches,
  executions,
  planVersions,
  plans,
  resultSteps,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { db } from "../db.js";
import { loadWorkspaceAgents } from "./registry.js";
import { loadEnvironmentContext, loadEnvironmentCredentials } from "../environment-context.js";
import { createSaveTestCodeTool } from "../tools.js";
import { verifyGeneratedScript } from "../script-verify.js";
import { writeScript } from "./script-writer.js";
import { groundCasePages } from "./grounding.js";
import { projectContextForPrompt } from "../project-context.js";


function truncate(value: string | undefined, max = 300): string | undefined {
  if (!value) return undefined;
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export interface CodegenStage {
  key: string;
  label: string;
  status: "ok" | "error" | "skipped" | "running";
  durationMs?: number;
  detail?: string;
}

export interface CodegenGroupResult {
  caseKey: string;
  ok: boolean;
  error?: string;
  chars?: number;
  reused?: boolean;
  model?: string | null;
  stages?: CodegenStage[];
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
}

async function loadCaseContext(
  projectId: string,
  caseKeys: string[],
  environmentId?: string | null,
) {
  const [plan] = await db
    .select()
    .from(plans)
    .where(eq(plans.projectId, projectId))
    .limit(1);
  if (!plan) throw new Error("project has no plan");
  const [active] = await db
    .select()
    .from(planVersions)
    .where(
      and(
        eq(planVersions.planId, plan.id),
        eq(planVersions.version, plan.activeVersion),
        eq(planVersions.status, "applied"),
      ),
    )
    .limit(1);
  if (!active) throw new Error("project has no applied plan version");
  const cases = await db
    .select()
    .from(testCases)
    .where(
      and(
        eq(testCases.planVersionId, active.id),
        inArray(testCases.caseKey, caseKeys),
      ),
    );
  const ids = cases.map((item) => item.id);
  const steps = ids.length
    ? await db
        .select()
        .from(testCaseSteps)
        .where(inArray(testCaseSteps.testCaseId, ids))
        .orderBy(testCaseSteps.stepIndex)
    : [];
  const byCase = new Map<string, typeof steps>();
  for (const step of steps) {
    const testCase = cases.find((item) => item.id === step.testCaseId);
    if (!testCase) continue;
    const list = byCase.get(testCase.caseKey) ?? [];
    list.push(step);
    byCase.set(testCase.caseKey, list);
  }
  const environment = await loadEnvironmentContext(projectId, environmentId);
  const recentRuns = await db
    .select({ id: executions.id })
    .from(executions)
    .where(eq(executions.projectId, projectId))
    .orderBy(desc(executions.createdAt))
    .limit(10);
  const runIds = recentRuns.map((run) => run.id);
  const results = runIds.length
    ? await db
        .select()
        .from(executionCaseResults)
        .where(
          and(
            inArray(executionCaseResults.executionId, runIds),
            inArray(executionCaseResults.caseKey, caseKeys),
          ),
        )
        .orderBy(desc(executionCaseResults.updatedAt))
        .limit(30)
    : [];
  const resultsByCase = new Map<string, Array<(typeof results)[number]>>();
  for (const result of results) {
    const list = resultsByCase.get(result.caseKey) ?? [];
    list.push(result);
    resultsByCase.set(result.caseKey, list);
  }
  const resultIds = results.map((item) => item.id);
  const observedSteps = resultIds.length
    ? await db
        .select()
        .from(resultSteps)
        .where(inArray(resultSteps.caseResultId, resultIds))
        .orderBy(resultSteps.stepIndex)
    : [];
  const observedTouches = resultIds.length
    ? await db
        .select()
        .from(executionTouches)
        .where(inArray(executionTouches.caseResultId, resultIds))
        .orderBy(executionTouches.seq)
    : [];

  return {
    activeVersionId: active.id,
    environment,
    cases: cases.map((testCase) => ({
      caseKey: testCase.caseKey,
      title: testCase.title,
      goal: testCase.description ?? "",
      priority: testCase.priority,
      runSettings: testCase.runSettings,
      semanticHash: testCase.semanticHash,
      hasCode: Boolean(testCase.generatedCode),
      codeGeneratedAt: testCase.codeGeneratedAt?.toISOString() ?? null,
      steps: (byCase.get(testCase.caseKey) ?? []).map((step) => ({
        type: step.type,
        description: step.description,
      })),
      observed: (() => {
        const candidates = resultsByCase.get(testCase.caseKey) ?? [];
        const hasTouches = (id: string) =>
          observedTouches.some((touch) => touch.caseResultId === id);
        const hasSteps = (id: string) =>
          observedSteps.some((step) => step.caseResultId === id);
        // Script-mode results only record "脚本执行通过", which loses the
        // labels/URLs the generator needs. Score results by evidence richness
        // (element touches + narrative text + localized characters) and pick
        // the best one, preferring a passing run on ties.
        const score = (item: (typeof candidates)[number]) => {
          const stepText = observedSteps
            .filter((step) => step.caseResultId === item.id)
            .map((step) => step.actualAction ?? "")
            .join(" ")
            .replace(/脚本执行通过/g, "");
          const localized = (stepText.match(/[一-龥]/g) ?? []).length;
          return (
            observedTouches.filter((touch) => touch.caseResultId === item.id)
              .length *
              100 +
            stepText.length +
            Math.min(localized, 200) * 5 +
            (item.status === "passed" ? 10 : 0)
          );
        };
        const result =
          candidates.reduce<(typeof candidates)[number] | null>(
            (best, item) => (!best || score(item) > score(best) ? item : best),
            null,
          ) ??
          candidates.find((item) => item.status === "passed" && hasTouches(item.id)) ??
          candidates.find((item) => hasTouches(item.id)) ??
          candidates.find((item) => item.status === "passed" && hasSteps(item.id)) ??
          candidates.find((item) => hasSteps(item.id));
        if (!result) return null;
        return {
          status: result.status,
          failureSignature: result.failureSignature,
          steps: observedSteps
            .filter((step) => step.caseResultId === result.id)
            .map((step) => ({
              stepIndex: step.stepIndex,
              plannedType: step.plannedType,
              status: step.status,
              actualAction: step.actualAction,
              pageUrl: step.pageUrl,
              pageTitle: step.pageTitle,
            })),
          touches: observedTouches
            .filter((touch) => touch.caseResultId === result.id)
            .slice(0, 80)
            .map((touch) => ({
              seq: touch.seq,
              action: touch.action,
              pageUrl: touch.pageUrl,
              elementMeta: touch.elementMeta,
            })),
        };
      })(),
    })),
  };
}

type CaseContext = Awaited<ReturnType<typeof loadCaseContext>>["cases"][number];

async function loadSavedCode(
  caseKey: string,
  planVersionId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ code: testCases.generatedCode })
    .from(testCases)
    .where(
      and(eq(testCases.caseKey, caseKey), eq(testCases.planVersionId, planVersionId)),
    )
    .limit(1);
  return row?.code ?? null;
}

async function persistGeneratedCode(input: {
  workspaceId: string;
  projectId: string;
  caseKey: string;
  code: string;
}): Promise<{ ok: boolean; error?: string }> {
  const [sessionRow] = await db
    .insert(agentSessions)
    .values({
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      title: `脚本保存 · ${input.caseKey}`,
      status: "running",
    })
    .returning({ id: agentSessions.id });
  if (!sessionRow) return { ok: false, error: "无法创建脚本保存会话" };
  try {
    const tool = createSaveTestCodeTool(sessionRow.id);
    const saved = (await tool
      .execute(
        "direct-codegen",
        { caseKey: input.caseKey, code: input.code } as never,
        undefined as never,
        undefined as never,
        undefined as never,
      )
      .catch((error) => ({
        details: { ok: false },
        content: [
          {
            text: error instanceof Error ? error.message : String(error),
          },
        ],
      }))) as
      | {
          details?: { ok?: boolean };
          content?: Array<{ text?: string }>;
        }
      | null;
    if (saved?.details?.ok) return { ok: true };
    return {
      ok: false,
      error: saved?.content?.map((item) => item.text).filter(Boolean).join(" ") ||
        "save_test_code rejected the script",
    };
  } finally {
    await db
      .delete(agentSessions)
      .where(eq(agentSessions.id, sessionRow.id))
      .catch(() => undefined);
  }
}

function caseNeedsLoggedOut(item: CaseContext): boolean {
  // Only the *starting* auth state matters here. A logout case legitimately
  // mentions the login page later, but must start authenticated.
  const first = item.steps[0]?.description ?? "";
  if (/(全新未登录|未登录上下文|无\s*Cookie|清除\s*Cookie)/i.test(first)) return true;
  if (/\$\{BASE_URL\}\s*\/?books|\$\{BASE_URL\}\s*\/?shelves/i.test(first)) {
    return false;
  }
  return /(^|[-_])(login|guard-anon|reset-password|forgot-password|auth)([-_]|$)/i.test(
    item.caseKey,
  );
}

export async function generateScriptsForGroup(
  input: {
    workspaceId: string;
    projectId: string;
    caseKeys: string[];
    force?: boolean;
    environmentId?: string | null;
  },
  hooks?: { onCaseStart?: (caseKey: string) => Promise<void> | void },
): Promise<CodegenGroupResult[]> {
  const agents = await loadWorkspaceAgents(input.workspaceId);
  const generator = agents.find(
    (agent) =>
      agent.key === "generator" &&
      agent.system === "execution" &&
      agent.enabled,
  );
  if (!generator) throw new Error("execution generator agent is not configured");
  const executor = agents.find(
    (agent) =>
      agent.key === "executor" &&
      agent.system === "execution" &&
      agent.enabled,
  );
  const context = await loadCaseContext(
    input.projectId,
    input.caseKeys,
    input.environmentId,
  );
  const contextByKey = new Map(context.cases.map((item) => [item.caseKey, item]));
  const credentials = await loadEnvironmentCredentials(
    input.projectId,
    input.environmentId,
  );
  const projectMemory = await projectContextForPrompt(input.projectId);
  const limit = Math.max(
    1,
    Math.min(4, Number(process.env.CODEGEN_CASE_CONCURRENCY) || 3),
  );
  const results: CodegenGroupResult[] = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < input.caseKeys.length) {
      const index = cursor;
      cursor += 1;
      const caseKey = input.caseKeys[index]!;
      const item = contextByKey.get(caseKey);
      if (!item) {
        results.push({ caseKey, ok: false, error: "test case not found" });
        continue;
      }
      await Promise.resolve(hooks?.onCaseStart?.(caseKey)).catch(() => undefined);
      const caseStarted = Date.now();
      const stages: CodegenStage[] = [];
      const currentHash = caseSemanticHash({
        title: item.title,
        description: item.goal,
        steps: item.steps,
      });
      const reusable =
        item.hasCode &&
        !input.force &&
        item.semanticHash !== null &&
        item.semanticHash === currentHash;
      let result: CodegenGroupResult;
      const needsLoggedOut = caseNeedsLoggedOut(item);
      let grounding = "";
      if (reusable) {
        // Natural-language definition unchanged: reuse the compiled script.
        // Do not open the app or call the model just to re-ground it.
        stages.push({ key: "reuse", label: "复用已有脚本", status: "ok" });
        result = { caseKey, ok: true, chars: 0, reused: true };
      } else {
        if (credentials) {
          const observedUrls = [
            ...(item.observed?.steps ?? []).map((step) => step.pageUrl),
            ...(item.observed?.touches ?? []).map((touch) => touch.pageUrl),
          ].filter((url): url is string => Boolean(url));
          const groundingStarted = Date.now();
          grounding = await groundCasePages({
            credentials,
            steps: item.steps,
            observedUrls,
            needsLoggedOut,
          }).catch(() => "");
          stages.push({
            key: "grounding",
            label: "页面取证",
            status: grounding ? "ok" : "skipped",
            durationMs: Date.now() - groundingStarted,
            detail: grounding
              ? `${grounding.length} 字符页面证据`
              : "未取得页面证据",
          });
          console.log(
            `[codegen] grounding ${caseKey} chars=${grounding.length}`,
          );
        } else {
          stages.push({
            key: "grounding",
            label: "页面取证",
            status: "skipped",
            detail: "没有测试账号",
          });
        }
        const written = await writeScript({
          item,
          soul: generator.soul,
          environmentName: context.environment?.name ?? "default",
          baseUrl: context.environment?.baseUrl ?? "",
          environmentText: context.environment?.text,
          model: generator.model ?? executor?.model,
          grounding,
          projectMemory,
        });
        stages.push({
          key: "generate",
          label: "模型生成脚本",
          status: written.ok ? "ok" : "error",
          durationMs: written.durationMs,
          detail: truncate(
            written.ok ? `${written.attempts ?? 1} 次模型调用` : written.error,
          ),
        });
        if (!written.ok || !written.code) {
          result = {
            caseKey,
            ok: false,
            error: written.error ?? "script generation failed",
          };
        } else {
          const persistStarted = Date.now();
          const saved = await persistGeneratedCode({
            workspaceId: input.workspaceId,
            projectId: input.projectId,
            caseKey,
            code: written.code,
          });
          stages.push({
            key: "persist",
            label: "保存脚本",
            status: saved.ok ? "ok" : "error",
            durationMs: Date.now() - persistStarted,
            detail: saved.ok ? undefined : truncate(saved.error),
          });
          result = saved.ok
            ? { caseKey, ok: true, chars: written.code.length }
            : { caseKey, ok: false, error: saved.error };
        }
      }
      if (result.ok && credentials) {
        let code = await loadSavedCode(caseKey, context.activeVersionId);
        if (code) {
          const check = () =>
            verifyGeneratedScript({
              caseKey,
              code: code!,
              credentials,
              needsLoggedOut,
            }).catch((error) => ({
              ok: false,
              output: error instanceof Error ? error.message : String(error),
            }));
          const verifyStarted = Date.now();
          let verdict = await check();
          stages.push({
            key: "verify",
            label: "实跑校验",
            status: verdict.ok ? "ok" : "error",
            durationMs: Date.now() - verifyStarted,
            detail: verdict.ok ? undefined : truncate(verdict.output),
          });
          console.log(`[codegen] verify ${caseKey} ok=${verdict.ok}`);
          for (let attempt = 0; !verdict.ok && attempt < 2; attempt += 1) {
            if (!grounding && credentials) {
              const observedUrls = [
                ...(item.observed?.steps ?? []).map((step) => step.pageUrl),
                ...(item.observed?.touches ?? []).map((touch) => touch.pageUrl),
              ].filter((url): url is string => Boolean(url));
              const groundingStarted = Date.now();
              grounding = await groundCasePages({
                credentials,
                steps: item.steps,
                observedUrls,
                needsLoggedOut,
              }).catch(() => "");
              stages.push({
                key: `reground-${attempt + 1}`,
                label: `补充页面取证 #${attempt + 1}`,
                status: grounding ? "ok" : "skipped",
                durationMs: Date.now() - groundingStarted,
              });
            }
            const repaired = await writeScript({
              item,
              soul: generator.soul,
              environmentName: context.environment?.name ?? "default",
              baseUrl: context.environment?.baseUrl ?? "",
              environmentText: context.environment?.text,
              model: generator.model ?? executor?.model,
              grounding,
              projectMemory,
              repair: { code, failure: verdict.output },
            });
            stages.push({
              key: `repair-${attempt + 1}`,
              label: `修复脚本 #${attempt + 1}`,
              status: repaired.ok ? "ok" : "error",
              durationMs: repaired.durationMs,
              detail: truncate(repaired.error),
            });
            if (!repaired.ok || !repaired.code) {
              result = {
                caseKey,
                ok: false,
                error: repaired.error ?? "script repair failed",
              };
              break;
            }
            const saved = await persistGeneratedCode({
              workspaceId: input.workspaceId,
              projectId: input.projectId,
              caseKey,
              code: repaired.code,
            });
            if (!saved.ok) {
              result = { caseKey, ok: false, error: saved.error };
              break;
            }
            code = await loadSavedCode(caseKey, context.activeVersionId);
            if (!code) {
              result = { caseKey, ok: false, error: "repair did not save a script" };
              break;
            }
            const reverifyStarted = Date.now();
            verdict = await check();
            stages.push({
              key: `reverify-${attempt + 1}`,
              label: `再次校验 #${attempt + 1}`,
              status: verdict.ok ? "ok" : "error",
              durationMs: Date.now() - reverifyStarted,
              detail: verdict.ok ? undefined : truncate(verdict.output),
            });
            console.log(
              `[codegen] repair ${caseKey} attempt=${attempt + 1} ok=${verdict.ok}`,
            );
            result = verdict.ok
              ? { caseKey, ok: true, chars: code.length }
              : {
                  caseKey,
                  ok: false,
                  error: `live verification failed: ${verdict.output.slice(-600)}`,
                };
          }
        }
      }
      result.model = generator.model ?? executor?.model ?? null;
      result.stages = stages;
      result.startedAt = new Date(caseStarted).toISOString();
      result.finishedAt = new Date().toISOString();
      result.durationMs = Date.now() - caseStarted;
      results.push(result);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, input.caseKeys.length) }, () => worker()),
  );
  return results;
}
