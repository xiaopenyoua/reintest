import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { and, desc, eq, inArray } from "drizzle-orm";
import { caseSemanticHash } from "@reintest/shared/test-case-hash";
import {
  DEFAULT_SPECIALIST_SOULS,
  DEFAULT_SPECIALIST_TOOLS,
  skillsForAgentKey,
} from "@reintest/shared";
import {
  agentSessions,
  executionCaseResults,
  executionTouches,
  executions,
  planVersions,
  plans,
  projects,
  resultSteps,
  testCaseSteps,
  testCases,
} from "@reintest/db";
import { db } from "../db.js";
import { loadWorkspaceAgents } from "./registry.js";
import { loadEnvironmentContext, loadEnvironmentCredentials } from "../environment-context.js";
import { createSaveTestCodeTool } from "../tools.js";
import {
  verifyGeneratedScript,
  type VerifyDiagnostics,
} from "../script-verify.js";
import {
  writeScript,
  type WriterDiagnostics,
} from "./script-writer.js";
import { groundCasePages } from "./grounding.js";
import { loadProjectContext, projectMemoryIndexForPrompt } from "../project-context.js";
import { selectProjectMemoryForCase } from "./memory-select.js";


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

export type CodegenPhase =
  | "queued"
  | "grounding"
  | "writing"
  | "saving"
  | "verifying"
  | "repairing"
  | "reverifying"
  | "ready"
  | "failed";

export interface CodegenAgentMeta {
  system: "execution";
  orchestrator: {
    key: string;
    name: string;
    model: string | null;
  };
  generator: {
    key: string;
    name: string;
    model: string | null;
    skills: string[];
  };
  concurrency: number;
}

export interface CodegenProgressUpdate {
  status?: "running" | "done" | "reused" | "error";
  phase?: CodegenPhase;
  attempt?: number;
  maxAttempts?: number;
  currentStage?: string;
  stages?: CodegenStage[];
  model?: string | null;
  chars?: number;
  error?: string | null;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
}

export interface CodegenHooks {
  onAgentMeta?: (meta: CodegenAgentMeta) => Promise<void> | void;
  onCaseStart?: (caseKey: string) => Promise<void> | void;
  onCaseProgress?: (
    caseKey: string,
    update: CodegenProgressUpdate,
  ) => Promise<void> | void;
}

export interface CodegenTokens {
  input: number;
  output: number;
  cacheRead: number;
  reasoning: number;
  total: number;
}

export interface CodegenGroupResult {
  caseKey: string;
  ok: boolean;
  error?: string;
  chars?: number;
  reused?: boolean;
  skippedVerify?: boolean;
  model?: string | null;
  stages?: CodegenStage[];
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  semanticHash?: string | null;
  initialStaticOk?: boolean | null;
  staticAttempts?: number;
  firstVerifyOk?: boolean | null;
  repairRounds?: number;
  tokens?: CodegenTokens | null;
  errorClass?: string | null;
  failureKind?: string | null;
  diagnostics?: Partial<VerifyDiagnostics> | null;
  memory?: {
    entryKeys: string[];
    chars: number;
    usedFallback: boolean;
    budgetChars: number;
  };
}

async function loadCaseContext(
  projectId: string,
  caseKeys: string[],
  environmentId?: string | null,
  planVersionId?: string | null,
) {
  const [plan] = await db
    .select()
    .from(plans)
    .where(eq(plans.projectId, projectId))
    .limit(1);
  if (!plan) throw new Error("project has no plan");
  const [project] = await db
    .select({ instructions: projects.instructions })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  const [active] = planVersionId
    ? await db
        .select()
        .from(planVersions)
        .where(
          and(
            eq(planVersions.planId, plan.id),
            eq(planVersions.id, planVersionId),
            inArray(planVersions.status, ["applied", "proposed"]),
          ),
        )
        .limit(1)
    : await db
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
    instructions: project?.instructions?.trim() || null,
    cases: cases.map((testCase) => ({
      caseKey: testCase.caseKey,
      title: testCase.title,
      goal: testCase.description ?? "",
      priority: testCase.priority,
      runSettings: testCase.runSettings,
      semanticHash: testCase.semanticHash,
      hasCode: Boolean(testCase.generatedCode),
      codeGeneratedAt: testCase.codeGeneratedAt?.toISOString() ?? null,
      scriptStatus: testCase.scriptStatus ?? null,
      scriptFailureKind: testCase.scriptFailureKind ?? null,
      scriptCodeHash: testCase.scriptCodeHash ?? null,
      scriptValidationEnv: testCase.scriptValidationEnv ?? null,
      scriptDiagnostics: (testCase.scriptDiagnostics ?? null) as Record<
        string,
        unknown
      > | null,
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

function hashText(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function scriptEnvFingerprint(credentials: {
  id: string;
  baseUrl: string;
  loginUrl: string | null;
  username: string | null;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        baseUrl: credentials.baseUrl,
        loginUrl: credentials.loginUrl,
        username: credentials.username,
      }),
    )
    .digest("hex")
    .slice(0, 16);
}

async function persistScriptState(input: {
  planVersionId: string;
  caseKey: string;
  status: "generated_unverified" | "validated" | "failed" | "environment_blocked";
  failureKind?: string | null;
  codeHash?: string | null;
  envFingerprint?: string | null;
  diagnostics?: Record<string, unknown> | null;
}): Promise<void> {
  await db
    .update(testCases)
    .set({
      scriptStatus: input.status,
      scriptFailureKind: input.failureKind ?? null,
      scriptDiagnostics: input.diagnostics ?? null,
      scriptCodeHash: input.codeHash ?? null,
      scriptValidationEnv: input.envFingerprint ?? null,
      scriptValidatedAt: input.status === "validated" ? new Date() : null,
    })
    .where(
      and(
        eq(testCases.planVersionId, input.planVersionId),
        eq(testCases.caseKey, input.caseKey),
      ),
    )
    .catch((error) => {
      console.error("[codegen] failed to persist script state", input.caseKey, error);
    });
}

function compactDiagnostics(
  diagnostics: VerifyDiagnostics | undefined,
): Partial<VerifyDiagnostics> | null {
  if (!diagnostics) return null;
  return {
    kind: diagnostics.kind,
    errorType: diagnostics.errorType,
    errorMessage: diagnostics.errorMessage?.slice(0, 900) ?? null,
    failedStepIndex: diagnostics.failedStepIndex,
    failedStepType: diagnostics.failedStepType,
    failedStepDesc: diagnostics.failedStepDesc,
    pageUrl: diagnostics.pageUrl,
    pageTitle: diagnostics.pageTitle,
    pageText: diagnostics.pageText?.slice(0, 800) ?? null,
    pageAria: diagnostics.pageAria?.slice(0, 3000) ?? null,
    elements: diagnostics.elements?.slice(0, 25) ?? [],
    consoleErrors: diagnostics.consoleErrors?.slice(0, 5) ?? [],
    failedRequests: diagnostics.failedRequests?.slice(0, 5) ?? [],
    screenshotPath: diagnostics.screenshotPath,
    durationMs: diagnostics.durationMs,
    attempts: diagnostics.attempts,
    traceback: diagnostics.traceback?.slice(-1800) ?? null,
  };
}

function failureSignature(
  diagnostics: VerifyDiagnostics | undefined,
  fallback: string,
): string {
  if (!diagnostics) return hashText(fallback.slice(0, 300)).slice(0, 16);
  return hashText(
    [
      diagnostics.kind,
      diagnostics.errorType ?? "",
      (diagnostics.errorMessage ?? "").replace(/\s+/g, " ").slice(0, 220),
      String(diagnostics.failedStepIndex ?? ""),
    ].join("|"),
  ).slice(0, 16);
}

export async function generateScriptsForGroup(
  input: {
    workspaceId: string;
    projectId: string;
    caseKeys: string[];
    force?: boolean;
    environmentId?: string | null;
    executionId?: string;
    planVersionId?: string | null;
    /** Failure evidence carried from a previous verification/heal round. */
    priorFailures?: Record<
      string,
      { failure: string; diagnostics?: WriterDiagnostics }
    >;
  },
  hooks?: CodegenHooks,
): Promise<CodegenGroupResult[]> {
  const agents = await loadWorkspaceAgents(input.workspaceId);
  const legacyAgent = (key: string, name: string) => ({
    key,
    name,
    system: "execution" as const,
    enabled: true,
    model: null as string | null,
    soul: DEFAULT_SPECIALIST_SOULS[key] ?? "",
    tools: DEFAULT_SPECIALIST_TOOLS[key] ?? [],
    skills: skillsForAgentKey(key),
  });
  // Legacy script mode only (REINTEST_EXECUTION_MODE=script): generator and
  // script-fixer are intentionally not part of the default runtime workspace
  // roster, so fall back to their built-in prompts when explicitly requested.
  const generator =
    agents.find(
      (agent) =>
        agent.key === "generator" &&
        agent.system === "execution" &&
        agent.enabled,
    ) ?? legacyAgent("generator", "Generator (legacy script mode)");
  const executor = agents.find(
    (agent) =>
      agent.key === "executor" &&
      agent.system === "execution" &&
      agent.enabled,
  );
  const scriptFixer =
    agents.find(
      (agent) =>
        agent.key === "script-fixer" &&
        agent.system === "execution" &&
        agent.enabled,
    ) ?? legacyAgent("script-fixer", "Script Fixer (legacy script mode)");
  const pageScout =
    agents.find(
      (agent) =>
        agent.key === "page-scout" &&
        agent.system === "execution" &&
        agent.enabled,
    ) ?? legacyAgent("page-scout", "Page Scout");
  const context = await loadCaseContext(
    input.projectId,
    input.caseKeys,
    input.environmentId,
    input.planVersionId,
  );
  const contextByKey = new Map(context.cases.map((item) => [item.caseKey, item]));
  const credentials = await loadEnvironmentCredentials(
    input.projectId,
    input.environmentId,
  );
  const memoryEntries = await loadProjectContext(input.projectId, ["active"]);
  const fallbackMemoryDigest = await projectMemoryIndexForPrompt(input.projectId);
  const limit = Math.max(
    1,
    Math.min(4, Number(process.env.CODEGEN_CASE_CONCURRENCY) || 3),
  );
  const model =
    generator.model ??
    executor?.model ??
    process.env.LLM_MODEL ??
    null;
  await Promise.resolve(
    hooks?.onAgentMeta?.({
      system: "execution",
      orchestrator: {
        key: executor?.key ?? "executor",
        name: executor?.name ?? "Execution Agent",
        model: executor?.model ?? model,
      },
      generator: {
        key: generator.key,
        name: generator.name,
        model,
        skills: Array.isArray(generator.skills) ? generator.skills : [],
      },
      concurrency: limit,
    }),
  ).catch(() => undefined);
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
      const caseStarted = Date.now();
      const startedAtIso = new Date(caseStarted).toISOString();
      const memorySelection = selectProjectMemoryForCase(
        memoryEntries,
        { title: item.title, goal: item.goal, steps: item.steps },
        { fallbackDigest: fallbackMemoryDigest },
      );
      const caseMemory = memorySelection.text;
      const memoryMeta = {
        entryKeys: memorySelection.selected.map(
          (entry) => `${entry.category}/${entry.title}`,
        ),
        chars: memorySelection.chars,
        usedFallback: memorySelection.usedFallback,
        budgetChars: 4000,
      };
      const stages: CodegenStage[] = [];
      const maxAttempts = 2;
      let attemptUsed = 0;
      let initialStaticOk: boolean | null = null;
      let staticAttempts = 0;
      let firstVerifyOk: boolean | null = null;
      let repairRounds = 0;
      const tokens: CodegenTokens = {
        input: 0,
        output: 0,
        cacheRead: 0,
        reasoning: 0,
        total: 0,
      };
      const addTokens = (usage?: {
        input?: number;
        output?: number;
        cacheRead?: number;
        reasoning?: number;
        total?: number;
      }) => {
        if (!usage) return;
        tokens.input += usage.input ?? 0;
        tokens.output += usage.output ?? 0;
        tokens.cacheRead += usage.cacheRead ?? 0;
        tokens.reasoning += usage.reasoning ?? 0;
        tokens.total += usage.total ?? (usage.input ?? 0) + (usage.output ?? 0);
      };
      const snapshotStages = () => stages.map((stage) => ({ ...stage }));
      const report = async (update: CodegenProgressUpdate) => {
        await Promise.resolve(
          hooks?.onCaseProgress?.(caseKey, {
            startedAt: startedAtIso,
            model,
            attempt: attemptUsed,
            maxAttempts,
            stages: snapshotStages(),
            ...update,
          }),
        ).catch(() => undefined);
      };
      const startStage = async (
        stage: CodegenStage,
        phase: CodegenPhase,
        currentStage = stage.label,
      ) => {
        stages.push(stage);
        await report({
          status: "running",
          phase,
          currentStage,
          stages: snapshotStages(),
        });
        return stage;
      };
      const finishStage = async (
        stage: CodegenStage,
        patch: Partial<CodegenStage>,
        phase: CodegenPhase,
        currentStage = stage.label,
      ) => {
        Object.assign(stage, patch);
        await report({
          status: "running",
          phase,
          currentStage,
          stages: snapshotStages(),
        });
      };
      await Promise.resolve(hooks?.onCaseStart?.(caseKey)).catch(() => undefined);
      await report({
        status: "running",
        phase: "queued",
        currentStage: "准备处理",
      });
      const currentHash = caseSemanticHash({
        title: item.title,
        description: item.goal,
        steps: item.steps,
      });
      const definitionUnchanged =
        item.semanticHash !== null && item.semanticHash === currentHash;
      const envFingerprint = credentials ? scriptEnvFingerprint(credentials) : null;
      const priorFailureForCase =
        input.priorFailures?.[caseKey] ??
        (item.scriptDiagnostics
          ? {
              failure:
                String((item.scriptDiagnostics as Record<string, unknown>).errorMessage ?? "") ||
                "previous verification failed",
              diagnostics: item.scriptDiagnostics as WriterDiagnostics,
            }
          : null);
      // 002 decision matrix (reuse / validate-only / patch / regenerate):
      // - same definition + validated script in the same environment -> reuse
      //   without re-running the browser (validation cache);
      // - same definition + unvalidated/failed script -> reuse the artifact as
      //   the candidate and verify/repair it, never silently treat it as good;
      // - definition changed + old script exists -> incremental patch;
      // - no script -> regenerate, carrying forward earlier failure evidence.
      const reusable =
        item.hasCode &&
        !input.force &&
        definitionUnchanged &&
        item.scriptStatus !== "failed" &&
        item.scriptStatus !== "environment_blocked";
      let cachedValidation = false;
      if (
        reusable &&
        item.scriptStatus === "validated" &&
        envFingerprint !== null &&
        item.scriptValidationEnv === envFingerprint &&
        Boolean(item.scriptCodeHash)
      ) {
        const cachedCode = await loadSavedCode(caseKey, context.activeVersionId);
        cachedValidation = Boolean(
          cachedCode && hashText(cachedCode) === item.scriptCodeHash,
        );
      }
      let result: CodegenGroupResult;
      const needsLoggedOut = caseNeedsLoggedOut(item);
      let grounding = "";
      let diagnosticsForCase: VerifyDiagnostics | undefined;
      const repairDiagnosticsEnabled =
        process.env.CODEGEN_REPAIR_DIAGNOSTICS !== "0";
      if (reusable && cachedValidation) {
        stages.push({
          key: "reuse",
          label: "复用已校验脚本",
          status: "ok",
          detail: "同定义同环境，命中验证缓存",
        });
        await report({
          status: "running",
          phase: "ready",
          currentStage: "复用已校验脚本",
        });
        result = {
          caseKey,
          ok: true,
          chars: 0,
          reused: true,
          skippedVerify: true,
        };
      } else if (reusable) {
        // Natural-language definition unchanged: reuse the compiled script and
        // re-verify it (validate-only path).
        stages.push({ key: "reuse", label: "复用已有脚本", status: "ok" });
        await report({
          status: "running",
          phase: "ready",
          currentStage: "复用已有脚本",
        });
        result = { caseKey, ok: true, chars: 0, reused: true };
      } else {
        if (credentials) {
          const observedUrls = [
            ...(item.observed?.steps ?? []).map((step) => step.pageUrl),
            ...(item.observed?.touches ?? []).map((touch) => touch.pageUrl),
          ].filter((url): url is string => Boolean(url));
          const groundingStarted = Date.now();
          const groundingStage = await startStage(
            { key: "grounding", label: "写前页面摸排", status: "running" },
            "grounding",
          );
          grounding = await groundCasePages({
            credentials,
            steps: item.steps,
            observedUrls,
            needsLoggedOut,
            executionId: input.executionId,
            caseKey,
            title: item.title,
            goal: item.goal,
            soul: pageScout?.soul ?? generator.soul,
            model: pageScout?.model ?? generator.model ?? executor?.model,
          }).catch(() => "");
          await finishStage(
            groundingStage,
            {
              status: grounding ? "ok" : "skipped",
              durationMs: Date.now() - groundingStarted,
              detail: grounding
                ? `${grounding.length} 字符页面证据`
                : "未取得页面证据",
            },
            "grounding",
          );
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
          await report({
            status: "running",
            phase: "grounding",
            currentStage: "跳过页面取证",
          });
        }
        const generateStage = await startStage(
          { key: "generate", label: "模型生成脚本", status: "running" },
          "writing",
          "写代码",
        );
        const existingCodeForPatch =
          item.hasCode && !definitionUnchanged
            ? await loadSavedCode(caseKey, context.activeVersionId)
            : null;
        const written = await writeScript({
          item,
          soul: existingCodeForPatch
            ? scriptFixer?.soul ?? generator.soul
            : generator.soul,
          environmentName: context.environment?.name ?? "default",
          baseUrl: context.environment?.baseUrl ?? "",
          environmentText: context.environment?.text,
          instructions: context.instructions,
          model: existingCodeForPatch
            ? scriptFixer?.model ?? generator.model ?? executor?.model
            : generator.model ?? executor?.model,
          grounding,
          projectMemory: caseMemory,
          priorFailure:
            reusable || !repairDiagnosticsEnabled ? null : priorFailureForCase,
          incremental: existingCodeForPatch
            ? {
                code: existingCodeForPatch,
                note: "自然语言用例已被编辑。请按当前计划步骤更新旧脚本（保留可用的定位器/流程，并让新的步骤锚点对齐）。",
              }
            : undefined,
        });
        addTokens(written.tokens);
        staticAttempts += written.attempts ?? 1;
        if (initialStaticOk === null) {
          initialStaticOk = Boolean(written.ok && (written.attempts ?? 1) === 1);
        }
        await finishStage(
          generateStage,
          {
            status: written.ok ? "ok" : "error",
            durationMs: written.durationMs,
            detail: truncate(
              written.ok ? `${written.attempts ?? 1} 次模型调用` : written.error,
            ),
          },
          "writing",
          written.ok ? "写代码完成" : "写代码失败",
        );
        if (!written.ok || !written.code) {
          result = {
            caseKey,
            ok: false,
            error: written.error ?? "script generation failed",
          };
        } else {
          const persistStarted = Date.now();
          const persistStage = await startStage(
            { key: "persist", label: "保存脚本", status: "running" },
            "saving",
          );
          const saved = await persistGeneratedCode({
            workspaceId: input.workspaceId,
            projectId: input.projectId,
            caseKey,
            code: written.code,
          });
          await finishStage(
            persistStage,
            {
              status: saved.ok ? "ok" : "error",
              durationMs: Date.now() - persistStarted,
              detail: saved.ok ? undefined : truncate(saved.error),
            },
            "saving",
          );
          result = saved.ok
            ? { caseKey, ok: true, chars: written.code.length }
            : { caseKey, ok: false, error: saved.error };
          if (saved.ok) {
            await persistScriptState({
              planVersionId: context.activeVersionId,
              caseKey,
              status: "generated_unverified",
              codeHash: hashText(written.code),
              envFingerprint,
            });
          }
        }
      }
      const runVerify = async (code: string) =>
        verifyGeneratedScript({
          caseKey,
          code,
          credentials: credentials!,
          needsLoggedOut,
          artifactDir:
            input.executionId != null
              ? resolve(
                  process.env.ARTIFACT_DIR || "./data/artifacts",
                  "verify",
                  input.executionId,
                  caseKey.replace(/[^a-zA-Z0-9._-]/g, "_"),
                )
              : undefined,
        }).catch(
          (error): { ok: false; output: string; failureKind: "unknown"; diagnostics: undefined } => ({
            ok: false,
            output: error instanceof Error ? error.message : String(error),
            failureKind: "unknown",
            diagnostics: undefined,
          }),
        );
      if (result.ok && credentials && !result.skippedVerify) {
        let code = await loadSavedCode(caseKey, context.activeVersionId);
        if (code) {
          const verifyStarted = Date.now();
          const verifyStage = await startStage(
            { key: "verify", label: "实跑校验", status: "running" },
            "verifying",
            "验证脚本",
          );
          let verdict = await runVerify(code);
          firstVerifyOk = verdict.ok;
          diagnosticsForCase = verdict.diagnostics;
          await finishStage(
            verifyStage,
            {
              status: verdict.ok ? "ok" : "error",
              durationMs: Date.now() - verifyStarted,
              detail: verdict.ok ? undefined : truncate(verdict.output),
            },
            "verifying",
            verdict.ok ? "验证通过" : "验证失败",
          );
          console.log(
            `[codegen] verify ${caseKey} ok=${verdict.ok} kind=${verdict.failureKind ?? "-"}`,
          );
          let failedSignature = verdict.ok
            ? null
            : failureSignature(verdict.diagnostics, verdict.output);
          // Environment/network failures are not script defects: stop here and
          // classify them so they are not rewritten or counted as agent errors.
          if (
            !verdict.ok &&
            (verdict.failureKind === "environment" ||
              verdict.diagnostics?.kind === "environment")
          ) {
            result = {
              caseKey,
              ok: false,
              error: `环境或网络问题：${verdict.output.slice(-800)}`,
            };
          }
          for (
            let attempt = 0;
            !verdict.ok && attempt < maxAttempts;
            attempt += 1
          ) {
            if (verdict.failureKind === "environment") break;
            const repairNumber = attempt + 1;
            attemptUsed = repairNumber;
            repairRounds += 1;
            await report({
              status: "running",
              phase: "repairing",
              attempt: repairNumber,
              currentStage: `准备修复 #${repairNumber}`,
            });
            if (!grounding && credentials) {
              const observedUrls = [
                ...(item.observed?.steps ?? []).map((step) => step.pageUrl),
                ...(item.observed?.touches ?? []).map((touch) => touch.pageUrl),
              ].filter((url): url is string => Boolean(url));
              const groundingStarted = Date.now();
              const regroundStage = await startStage(
                {
                  key: `reground-${repairNumber}`,
                  label: `补充页面取证 #${repairNumber}`,
                  status: "running",
                },
                "grounding",
                `补充页面取证 #${repairNumber}`,
              );
              grounding = await groundCasePages({
                credentials,
                steps: item.steps,
                observedUrls,
                needsLoggedOut,
                executionId: input.executionId,
                caseKey,
                title: item.title,
                goal: item.goal,
                soul: pageScout?.soul ?? generator.soul,
                model: pageScout?.model ?? generator.model ?? executor?.model,
              }).catch(() => "");
              await finishStage(
                regroundStage,
                {
                  status: grounding ? "ok" : "skipped",
                  durationMs: Date.now() - groundingStarted,
                },
                "grounding",
                `补充页面取证 #${repairNumber}`,
              );
            }
            const repairStage = await startStage(
              {
                key: `repair-${repairNumber}`,
                label: `修复脚本 #${repairNumber}`,
                status: "running",
              },
              "repairing",
              `修复 #${repairNumber}`,
            );
            const repaired = await writeScript({
              item,
              soul: scriptFixer?.soul ?? generator.soul,
              environmentName: context.environment?.name ?? "default",
              baseUrl: context.environment?.baseUrl ?? "",
              environmentText: context.environment?.text,
              instructions: context.instructions,
              model: scriptFixer?.model ?? generator.model ?? executor?.model,
              grounding,
              projectMemory: caseMemory,
              repair: {
                code,
                failure: verdict.output,
                diagnostics: repairDiagnosticsEnabled
                  ? verdict.diagnostics
                  : undefined,
              },
            });
            addTokens(repaired.tokens);
            staticAttempts += repaired.attempts ?? 1;
            await finishStage(
              repairStage,
              {
                status: repaired.ok ? "ok" : "error",
                durationMs: repaired.durationMs,
                detail: truncate(repaired.error),
              },
              "repairing",
              repaired.ok
                ? `修复 #${repairNumber} 完成`
                : `修复 #${repairNumber} 失败`,
            );
            if (!repaired.ok || !repaired.code) {
              result = {
                caseKey,
                ok: false,
                error: repaired.error ?? "script repair failed",
              };
              break;
            }
            await report({
              status: "running",
              phase: "saving",
              attempt: repairNumber,
              currentStage: "保存修复脚本",
            });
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
            const reverifyStage = await startStage(
              {
                key: `reverify-${repairNumber}`,
                label: `再次校验 #${repairNumber}`,
                status: "running",
              },
              "reverifying",
              `再次验证 #${repairNumber}`,
            );
            verdict = await runVerify(code);
            diagnosticsForCase = verdict.diagnostics ?? diagnosticsForCase;
            await finishStage(
              reverifyStage,
              {
                status: verdict.ok ? "ok" : "error",
                durationMs: Date.now() - reverifyStarted,
                detail: verdict.ok ? undefined : truncate(verdict.output),
              },
              "reverifying",
              verdict.ok
                ? `再次验证 #${repairNumber} 通过`
                : `再次验证 #${repairNumber} 失败`,
            );
            console.log(
              `[codegen] repair ${caseKey} attempt=${repairNumber} ok=${verdict.ok} kind=${verdict.failureKind ?? "-"}`,
            );
            if (verdict.ok) {
              result = { caseKey, ok: true, chars: code.length };
            } else {
              const nextSignature = failureSignature(
                verdict.diagnostics,
                verdict.output,
              );
              const repeated = nextSignature === failedSignature;
              result = {
                caseKey,
                ok: false,
                error: repeated
                  ? `live verification failed (same failure signature after repair, stopped): ${verdict.output.slice(-800)}`
                  : `live verification failed: ${verdict.output.slice(-800)}`,
              };
              if (repeated || verdict.failureKind === "environment") break;
              failedSignature = nextSignature;
            }
          }
        }
      }
      // Persist script artifact state (002): validated / failed / env-blocked.
      if (credentials && !result.skippedVerify) {
        const finalCode = await loadSavedCode(caseKey, context.activeVersionId);
        const finalHash = finalCode ? hashText(finalCode) : null;
        if (result.ok) {
          if (finalHash) {
            await persistScriptState({
              planVersionId: context.activeVersionId,
              caseKey,
              status: "validated",
              codeHash: finalHash,
              envFingerprint,
            });
          }
        } else {
          const kind =
            diagnosticsForCase?.kind ??
            (/环境|环境或网络|environment/i.test(result.error ?? "")
              ? "environment"
              : null);
          await persistScriptState({
            planVersionId: context.activeVersionId,
            caseKey,
            status: kind === "environment" ? "environment_blocked" : "failed",
            failureKind: kind,
            codeHash: finalHash,
            envFingerprint,
            diagnostics: compactDiagnostics(diagnosticsForCase) ?? {
              errorMessage: result.error?.slice(0, 900) ?? null,
            },
          });
        }
      }
      result.model = model;
      result.stages = stages;
      result.startedAt = startedAtIso;
      result.finishedAt = new Date().toISOString();
      result.durationMs = Date.now() - caseStarted;
      result.semanticHash = currentHash;
      result.initialStaticOk = initialStaticOk;
      result.staticAttempts = staticAttempts;
      result.firstVerifyOk = firstVerifyOk;
      result.repairRounds = repairRounds;
      result.tokens = tokens;
      result.memory = memoryMeta;
      result.failureKind = diagnosticsForCase?.kind ?? null;
      result.diagnostics = compactDiagnostics(diagnosticsForCase);
      result.errorClass = result.ok
        ? null
        : diagnosticsForCase?.kind === "environment"
          ? "environment_issue"
          : result.error?.includes("live verification failed") ||
              result.error?.includes("same failure signature")
            ? "verify_failed"
            : result.error?.includes("did not pass validation")
              ? "static_validation"
              : /环境或网络问题/.test(result.error ?? "")
                ? "environment_issue"
                : "generation_error";
      results.push(result);
      await report({
        status: result.ok ? (result.reused ? "reused" : "done") : "error",
        phase: result.ok ? "ready" : "failed",
        currentStage: result.ok
          ? result.reused
            ? "复用已有脚本"
            : "脚本就绪"
          : "生成失败",
        model,
        chars: result.chars ?? 0,
        error: result.error ?? null,
        finishedAt: result.finishedAt,
        durationMs: result.durationMs,
        attempt: attemptUsed,
        maxAttempts,
        stages: snapshotStages(),
      });
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, input.caseKeys.length) }, () => worker()),
  );
  return results;
}
