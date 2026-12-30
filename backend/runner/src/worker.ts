import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import {
  closeQueueSystem,
  createWorker,
  QUEUES,
} from "@reintest/queue";
import { and, eq, notInArray, sql } from "drizzle-orm";
import {
  agents,
  artifacts,
  executionCaseGroundings,
  executionCaseResults,
  executionTouches,
  executions,
  healRuns,
  projects,
  resultSteps,
} from "@reintest/db";
import { db, pool } from "./db.js";
import {
  AuthSetupError,
  invalidateCachedStorageState,
  loadExecutionAuthContext,
  loginAndCaptureStorageState,
  readCachedStorageState,
  resolveAccountForRole,
} from "./auth.js";
import {
  buildMinimalHostEnv,
  buildRedactor,
  collectSecretValues,
  defaultAgentByKey,
  roleDisplayName,
} from "@reintest/shared";
import { recordRunnerEvalEvent } from "./eval.js";

interface ExecutionRunJob {
  executionId: string;
  caseResultId: string;
  projectId: string;
  caseKey: string;
  caseTitle?: string;
  caseGoal?: string;
  caseRole?: string | null;
  /** Shared across a chain so dependent cases reference the same created data. */
  testTimestamp?: string;
  baseUrl: string;
  runSettings?: Record<string, unknown> | null;
  steps: Array<{ type: string; description: string }>;
  executionMode?: "script" | "agent";
  scriptMode?: boolean;
  code?: string;
  entry?: string;
  planVersionId?: string | null;
  experimentId?: string | null;
}

interface ExecutionChainJob {
  executionId: string;
  projectId: string;
  baseUrl: string;
  executionMode?: "script" | "agent";
  chainId?: string;
  entry?: string;
  planVersionId?: string | null;
  experimentId?: string | null;
  classMeta?: {
    accessMode: "read" | "write" | "mixed";
    resources: string[];
    dependsOn: string[];
  };
  cases: Array<{
    caseResultId: string;
    caseKey: string;
    caseTitle?: string;
    caseGoal?: string;
    caseRole?: string | null;
    steps: Array<{ type: string; description: string }>;
    code: string | null;
    runSettings?: Record<string, unknown> | null;
  }>;
}

interface EngineEvent {
  type: string;
  phase?: string;
  stepIndex?: number;
  plannedType?: string;
  description?: string;
  status?: string;
  actualAction?: string;
  durationMs?: number;
  pageUrl?: string;
  pageTitle?: string;
  screenshotPath?: string;
  htmlPath?: string;
  error?: string;
  seq?: number;
  action?: string;
  elementMeta?: Record<string, unknown> | null;
  label?: string;
  stepTotal?: number;
  failureSignature?: string;
  failureClass?: string;
  failureError?: string;
  failureCause?: string;
  failureFixPrompt?: string;
  videoPath?: string;
  thought?: string;
  actionType?: string;
  locator?: string | null;
  box?: Record<string, unknown> | null;
  viewport?: Record<string, unknown> | null;
  beforeScreenshotPath?: string | null;
  afterScreenshotPath?: string | null;
  beforeUrl?: string | null;
  beforeTitle?: string | null;
  afterUrl?: string | null;
  afterTitle?: string | null;
  stepDescription?: string | null;
  stepType?: string | null;
  retryAttempt?: number;
  grounding?: Record<string, unknown>;
  pagesAppend?: unknown[];
  actionsAppend?: unknown[];
  activeIndex?: number;
  startedAt?: string;
  finishedAt?: string | null;
  effectiveBaseUrl?: string | null;
  entryUrl?: string | null;
  steps?: Array<{ index: number; type?: string; description: string }>;
  title?: string | null;
}

const here = dirname(fileURLToPath(import.meta.url));
const runnerRoot = resolve(here, "..");
const enginePath = resolve(runnerRoot, "engine", "run_case.py");
const scriptEnginePath = resolve(runnerRoot, "engine", "run_script_case.py");
const runtimeEnginePath = resolve(runnerRoot, "engine", "run_agent_case.py");
const resultRoot = resolve(runnerRoot, "midscene_run", "executions");
async function upsertStep(
  caseResultId: string,
  stepIndex: number,
  values: Partial<typeof resultSteps.$inferInsert>,
): Promise<void> {
  const [existing] = await db
    .select({ id: resultSteps.id })
    .from(resultSteps)
    .where(
      and(
        eq(resultSteps.caseResultId, caseResultId),
        eq(resultSteps.stepIndex, stepIndex),
      ),
    )
    .limit(1);
  if (existing) {
    await db.update(resultSteps).set(values).where(eq(resultSteps.id, existing.id));
  } else {
    await db.insert(resultSteps).values({
      caseResultId,
      stepIndex,
      status: values.status ?? "running",
      ...values,
    });
  }
}


async function writeLiveActivity(
  executionId: string,
  caseKey: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const payload = {
    caseKey,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await db
    .execute(
      sql`
        update executions
        set stats = jsonb_set(
          coalesce(stats, '{}'::jsonb),
          '{live}',
          coalesce(stats -> 'live', '{}'::jsonb) || jsonb_build_object(
            ${caseKey}::text,
            coalesce(stats -> 'live' -> ${caseKey}, '{}'::jsonb) || ${JSON.stringify(payload)}::jsonb
          ),
          true
        ),
        updated_at = now()
        where id = ${executionId}
      `,
    )
    .catch((error) => {
      console.error("[runner] failed to persist live activity", error);
    });
}

async function writeRuntimeGrounding(
  job: Pick<ExecutionRunJob, "executionId" | "caseKey">,
  event: EngineEvent,
): Promise<void> {
  const now = new Date().toISOString();
  const base = event.grounding ?? null;
  const baseJson = base ? JSON.stringify(base) : null;
  const patch: Record<string, unknown> = { mode: "runtime", updatedAt: now };
  if (typeof event.status === "string") patch.status = event.status;
  if (typeof event.activeIndex === "number") patch.activeIndex = event.activeIndex;
  if (typeof event.startedAt === "string") patch.startedAt = event.startedAt;
  if (event.finishedAt !== undefined) patch.finishedAt = event.finishedAt;
  if (event.error !== undefined) patch.error = event.error;
  if (event.effectiveBaseUrl !== undefined) patch.effectiveBaseUrl = event.effectiveBaseUrl;
  if (event.entryUrl !== undefined) patch.entryUrl = event.entryUrl;
  if (event.title !== undefined) patch.title = event.title;
  if (Array.isArray(event.steps)) patch.steps = event.steps;
  const patchJson = JSON.stringify(patch);
  const pagesJson = JSON.stringify(event.pagesAppend ?? []);
  const actionsJson = JSON.stringify(event.actionsAppend ?? []);
  await db.execute(sql`
    insert into execution_case_groundings (
      execution_id,
      case_key,
      case_result_id,
      grounding,
      updated_at
    )
    values (
      ${job.executionId},
      ${job.caseKey},
      ${(job as { caseResultId?: string }).caseResultId ?? null},
      (
        case when ${baseJson}::text is not null then ${baseJson}::jsonb else '{}'::jsonb end
        || ${patchJson}::jsonb
        || jsonb_build_object(
          'pages',
          coalesce(case when ${baseJson}::text is not null then ${baseJson}::jsonb->'pages' end, '[]'::jsonb)
            || ${pagesJson}::jsonb,
          'actions',
          coalesce(case when ${baseJson}::text is not null then ${baseJson}::jsonb->'actions' end, '[]'::jsonb)
            || ${actionsJson}::jsonb
        )
      ),
      now()
    )
    on conflict (execution_id, case_key) do update set
      case_result_id = coalesce(
        excluded.case_result_id,
        execution_case_groundings.case_result_id
      ),
      grounding = (
        case
          when ${baseJson}::text is not null then ${baseJson}::jsonb
          else execution_case_groundings.grounding
        end
        || ${patchJson}::jsonb
        || jsonb_build_object(
          'pages',
          coalesce(
            case
              when ${baseJson}::text is not null then ${baseJson}::jsonb->'pages'
              else execution_case_groundings.grounding->'pages'
            end,
            '[]'::jsonb
          ) || ${pagesJson}::jsonb,
          'actions',
          coalesce(
            case
              when ${baseJson}::text is not null then ${baseJson}::jsonb->'actions'
              else execution_case_groundings.grounding->'actions'
            end,
            '[]'::jsonb
          ) || ${actionsJson}::jsonb
        )
      ),
      updated_at = now()
  `);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function writeExecutionReport(executionId: string): Promise<void> {
  const [existing] = await db
    .select({ id: artifacts.id })
    .from(artifacts)
    .where(and(eq(artifacts.executionId, executionId), eq(artifacts.kind, "report")))
    .limit(1);
  const cases = await db
    .select({
      caseKey: executionCaseResults.caseKey,
      status: executionCaseResults.status,
      failureClass: executionCaseResults.failureClass,
      failureError: executionCaseResults.failureError,
      failureCause: executionCaseResults.failureCause,
      failureFixPrompt: executionCaseResults.failureFixPrompt,
    })
    .from(executionCaseResults)
    .where(eq(executionCaseResults.executionId, executionId));
  const passed = cases.filter((item) => item.status === "passed").length;
  const failed = cases.filter((item) => item.status === "failed").length;
  const total = cases.length;
  const rate = total ? Math.round((passed / total) * 100) : 0;
  if (!existing) {
    const rows = cases
      .map((item) => {
        const details =
          item.status === "failed"
            ? `<div class="error">${escapeHtml(
                item.failureError ?? item.failureCause ?? item.failureFixPrompt ?? "",
              )}</div>`
            : "";
        return `<tr><td>${escapeHtml(item.caseKey)}</td><td class="${item.status}">${escapeHtml(item.status)}</td><td>${escapeHtml(item.failureClass ?? "")}</td><td>${details}</td></tr>`;
      })
      .join("\n");
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Run report</title>
<style>
body{font-family:Inter,system-ui,sans-serif;margin:32px;color:#111827;background:#fafafa}
h1{font-size:22px;margin:0 0 6px}.muted{color:#6b7280}.metrics{display:flex;gap:18px;margin:18px 0}
.metric{padding:12px 16px;border:1px solid #e5e7eb;border-radius:10px;background:#fff}
.metric strong{font-size:22px;display:block}table{width:100%;border-collapse:collapse;background:#fff}
th,td{text-align:left;border-bottom:1px solid #e5e7eb;padding:10px;font-size:12px;vertical-align:top}
.passed{color:#059669;font-weight:600}.failed{color:#dc2626;font-weight:600}.error{color:#b91c1c;white-space:pre-wrap;max-width:520px}
</style></head><body>
<h1>Reintest run report</h1><p class="muted">${total} tests · ${rate}% pass rate</p>
<div class="metrics"><div class="metric"><strong>${passed}</strong>Passed</div><div class="metric"><strong>${failed}</strong>Failed</div><div class="metric"><strong>${total}</strong>Total</div></div>
<table><thead><tr><th>Test</th><th>Status</th><th>Class</th><th>Details</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
    const reportPath = resolve(resultRoot, executionId, "report.html");
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, html, "utf8");
    await db.insert(artifacts).values({
      kind: "report",
      path: reportPath,
      mime: "text/html; charset=utf-8",
      executionId,
    });
  }
  // 001 D2 / 002 A: merge summary into existing stats instead of replacing the
  // whole JSON object (classes/codegen/agentDispatch/grounding/live survive).
  const summary = {
    passed,
    failed,
    blocked: cases.filter((item) => item.status === "skipped").length,
    total,
    passRate: rate,
  };
  await db.execute(sql`
    update executions
    set stats = coalesce(stats, '{}'::jsonb) || ${JSON.stringify(summary)}::jsonb,
        updated_at = now()
    where id = ${executionId}
  `);
}

async function loadRuntimeExecutor(projectId: string): Promise<{
  soul: string;
  model: string | null;
}> {
  const fallback = defaultAgentByKey("executor");
  try {
    const [row] = await db
      .select({ soul: agents.soul, model: agents.model })
      .from(agents)
      .innerJoin(projects, eq(projects.workspaceId, agents.workspaceId))
      .where(
        and(
          eq(projects.id, projectId),
          eq(agents.key, "executor"),
          eq(agents.system, "execution"),
          eq(agents.enabled, true),
        ),
      )
      .limit(1);
    return {
      soul: (row?.soul ?? fallback?.soul ?? "").trim(),
      model: row?.model ?? null,
    };
  } catch (error) {
    console.error("[runner] failed to load runtime executor config", error);
    return { soul: (fallback?.soul ?? "").trim(), model: null };
  }
}

async function handleJob(
  job: ExecutionRunJob,
  options: { force?: boolean } = {},
): Promise<void> {
  const caseDir = resolve(resultRoot, job.executionId, job.caseResultId);
  const outputDir = resolve(caseDir, "engine");
  const storageStatePath = resolve(caseDir, "storage-state.json");
  // Only the starting auth state matters. A logout case mentions the login
  // page later but must still start authenticated.
  const firstStep = job.steps[0]?.description ?? "";
  const needsLoggedOut =
    /(全新未登录|未登录上下文|无\s*Cookie|清除\s*Cookie)/i.test(firstStep) ||
    (!/\$\{BASE_URL\}\s*\/?(books|shelves)/i.test(firstStep) &&
      /(^|[-_])(login|guard-anon|reset-password|forgot-password|auth)([-_]|$)/i.test(
        job.caseKey,
      ));
  let status: "passed" | "failed" = "failed";
  const resultHolder: { finish: EngineEvent | null } = { finish: null };
  let failureSignature: string | null = null;
  let failureClass: string | null = null;
  let failureError: string | null = null;
  let failureCause: string | null = null;
  let failureFixPrompt: string | null = null;
  let authFailure: string | null = null;
  let claimEpoch: number | null = null;
  let caseStartedMs = Date.now();
  let redact: (text: string) => string = (text) => text;

  try {
    const [current] = await db
      .select({
        status: executionCaseResults.status,
        epoch: executionCaseResults.epoch,
      })
      .from(executionCaseResults)
      .where(eq(executionCaseResults.id, job.caseResultId))
      .limit(1);
    if (!current) {
      console.warn("[runner] case result disappeared", job.caseResultId);
      return;
    }
    if (
      !options.force &&
      ["passed", "failed", "skipped"].includes(current.status)
    ) {
      console.log("[runner] skip terminal case", job.caseKey, current.status);
      return;
    }
    const [claimed] = await db
      .update(executionCaseResults)
      .set({
        status: "running",
        epoch: sql`${executionCaseResults.epoch} + 1`,
        failureSignature: null,
        failureClass: null,
        failureError: null,
        failureCause: null,
        failureFixPrompt: null,
        startedAt: new Date(),
        finishedAt: null,
        durationMs: null,
        retryCount: options.force
          ? sql`${executionCaseResults.retryCount} + 1`
          : executionCaseResults.retryCount,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(executionCaseResults.id, job.caseResultId),
          eq(executionCaseResults.epoch, current.epoch),
        ),
      )
      .returning({ epoch: executionCaseResults.epoch });
    if (!claimed) {
      console.log("[runner] claim lost; another worker owns", job.caseKey);
      return;
    }
    claimEpoch = claimed.epoch;
    caseStartedMs = Date.now();

    const caseStartedAt = new Date().toISOString();
    await writeLiveActivity(job.executionId, job.caseKey, {
      phase: "preparing",
      label: "准备执行环境",
      stepIndex: null,
      stepTotal: job.steps?.length || null,
      pageUrl: null,
      action: null,
      startedAt: caseStartedAt,
      phaseStartedAt: caseStartedAt,
    });

    await rm(caseDir, { recursive: true, force: true });
    await mkdir(outputDir, { recursive: true });
    await db.delete(resultSteps).where(eq(resultSteps.caseResultId, job.caseResultId));
    await db
      .delete(executionTouches)
      .where(eq(executionTouches.caseResultId, job.caseResultId));
    await db
      .update(executions)
      .set({ status: "running", updatedAt: new Date() })
      .where(
        and(
          eq(executions.id, job.executionId),
          notInArray(executions.status, ["completed", "failed", "cancelled"]),
        ),
      );

    const authContext = await loadExecutionAuthContext(
      job.executionId,
      job.projectId,
    );
    const { roleName, account } = resolveAccountForRole(authContext, job.caseRole);
    const environmentVariables = authContext.environmentVariables;
    const testTimestamp =
      job.testTimestamp ||
      `${Date.now()}${job.caseResultId
        .replace(/\D/g, "")
        .padStart(4, "0")
        .slice(0, 4)}`;
    const multiRole = authContext.roles.length > 1;
    const roleSuffix = multiRole ? ` · ${roleDisplayName(roleName)}` : "";
    const redactValues = collectSecretValues({
      baseUrl: job.baseUrl,
      username: account?.username ?? null,
      password: account?.password ?? null,
      variables: environmentVariables,
      hostEnv: process.env,
    });
    redact = buildRedactor(redactValues);
    const useStorageState = Boolean(account) && !needsLoggedOut;
    if (account && useStorageState) {
      // Each case gets its own login session. Sharing one session across a run
      // looks faster on paper, but any logout/session-regeneration case makes
      // every later case bounce to /login. A fresh login per case is cheap,
      // isolated, and removes a whole class of false failures.
      const cachedState = await readCachedStorageState(account);
      await writeLiveActivity(job.executionId, job.caseKey, {
        phase: "auth",
        label: (cachedState ? "复用登录态" : "注入登录态") + roleSuffix,
        pageUrl: job.baseUrl ?? null,
        action: null,
        phaseStartedAt: new Date().toISOString(),
      });
      const storageState = cachedState ?? (await loginAndCaptureStorageState(account));
      await writeFile(storageStatePath, JSON.stringify(storageState), "utf8");
    }

    const executionMode: "script" | "agent" =
      job.executionMode ??
      (job.scriptMode && job.code ? "script" : job.code ? "script" : "agent");
    const scriptMode = executionMode === "script" && Boolean(job.code);
    let payload: string;
    let runEngine = runtimeEnginePath;
    let runtimeAgentModel: string | null = null;
    if (scriptMode) {
      const codePath = resolve(caseDir, "generated-test.py");
      // Older generated scripts sometimes imported the non-existent
      // `playwright.async` module; normalize before execution.
      const code = job.code!.replace(
        /from\s+playwright\.async\s+import/g,
        "from playwright.async_api import",
      );
      await writeFile(codePath, code, "utf8");
      runEngine = scriptEnginePath;
      payload = JSON.stringify({
        executionId: job.executionId,
        caseResultId: job.caseResultId,
        projectId: job.projectId,
        caseKey: job.caseKey,
        caseTitle: job.caseTitle ?? job.caseKey,
        caseGoal: job.caseGoal ?? "",
        baseUrl: job.baseUrl,
        entry: job.entry ?? null,
        runSettings: job.runSettings ?? null,
        outputDir,
        codePath,
        storageStatePath: useStorageState ? storageStatePath : null,
        caseRole: roleName,
        credentials: account
          ? { username: account.username, password: account.password }
          : null,
        variables: environmentVariables,
        redactValues,
      });
    } else {
      runEngine = runtimeEnginePath;
      const runtimeExecutor = await loadRuntimeExecutor(job.projectId);
      runtimeAgentModel = runtimeExecutor.model;
      payload = JSON.stringify({
        executionId: job.executionId,
        caseResultId: job.caseResultId,
        projectId: job.projectId,
        caseKey: job.caseKey,
        caseTitle: job.caseTitle ?? job.caseKey,
        caseGoal: job.caseGoal ?? "",
        baseUrl: job.baseUrl,
        entryUrl: job.baseUrl,
        runSettings: job.runSettings ?? null,
        steps: job.steps,
        outputDir,
        storageStatePath: useStorageState ? storageStatePath : null,
        caseRole: roleName,
        credentials: account
          ? { username: account.username, password: account.password }
          : null,
        variables: {
          ...environmentVariables,
          TIMESTAMP: testTimestamp,
        },
        redactValues,
        runtimeAgentSoul: runtimeExecutor.soul,
      });
    }

    await writeLiveActivity(job.executionId, job.caseKey, {
      phase: "starting",
      label: "启动执行器",
      pageUrl: job.baseUrl ?? null,
      stepTotal: scriptMode ? null : job.steps?.length || null,
      action: null,
      phaseStartedAt: new Date().toISOString(),
    });

    const childEnv: Record<string, string> = {
      ...buildMinimalHostEnv(process.env),
      PYTHONUNBUFFERED: "1",
      PAGE_LOCALE: process.env.PAGE_LOCALE || "zh-CN",
      ...(process.env.RUNTIME_PROFILE
        ? { RUNTIME_PROFILE: process.env.RUNTIME_PROFILE }
        : {}),
      ...(process.env.RUNTIME_DEBUG_AGENT
        ? { RUNTIME_DEBUG_AGENT: process.env.RUNTIME_DEBUG_AGENT }
        : {}),
      // Unique per chain (or per case for standalone jobs) even when several
      // cases start in the same second; chained cases share this value so
      // cross-case references to ${TIMESTAMP} resolve to the same data prefix.
      TEST_TIMESTAMP: testTimestamp,
      TEST_RUN_ID: `${job.executionId.slice(0, 8)}-${job.caseResultId.slice(0, 8)}`,
    };
    // The natural-language execution engine needs LLM configuration; generated
    // scripts must never see host provider keys.
    if (!scriptMode) {
      for (const key of [
        "LLM_BASE_URL",
        "LLM_API_KEY",
        "LLM_MODEL",
        "BROWSER_USE_BASE_URL",
        "BROWSER_USE_API_KEY",
        "BROWSER_USE_MODEL",
        "BROWSER_USE_REASONING_EFFORT",
      ]) {
        const value = process.env[key];
        if (typeof value === "string" && value.length) childEnv[key] = value;
      }
      if (runtimeAgentModel) childEnv.RUNTIME_AGENT_MODEL = runtimeAgentModel;
    }
    const child = spawn("python3", [runEngine], {
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.write(payload);
    child.stdin.end();

    const caseTimeoutSec = Number(process.env.RUNTIME_CASE_TIMEOUT_SEC || 2400);
    const engineTimeoutMs =
      Math.max(60, Number.isFinite(caseTimeoutSec) ? caseTimeoutSec : 2400) * 1000 +
      150_000;
    const timeout = setTimeout(() => {
      console.error(`[runner] case ${job.caseKey} timed out, killing engine`);
      child.kill("SIGKILL");
    }, engineTimeoutMs);

    const stderrLines: string[] = [];
    createInterface({ input: child.stderr }).on("line", (line) => {
      stderrLines.push(line);
      if (stderrLines.length > 50) stderrLines.shift();
      console.error(`[runner] engine ${job.caseKey}: ${line}`);
    });

    let dbChain: Promise<void> = Promise.resolve();
    const enqueueDb = (task: () => Promise<void>) => {
      dbChain = dbChain.then(task).catch((error) => {
        console.error("[runner] db write failed", error);
      });
    };

    await new Promise<void>((resolvePromise) => {
      let buffer = "";
      child.stdout.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        let newline = buffer.indexOf("\n");
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf("\n");
          if (!line) continue;
          let event: EngineEvent;
          try {
            event = JSON.parse(line) as EngineEvent;
          } catch {
            console.error(`[runner] engine non-json: ${line.slice(0, 200)}`);
            continue;
          }
          if (event.type === "start") {
            continue;
          }
          if (event.type === "phase") {
            enqueueDb(() =>
              writeLiveActivity(job.executionId, job.caseKey, {
                phase: event.phase ?? "running",
                label: event.label ?? "执行测试脚本",
                stepIndex: null,
                stepTotal: event.stepTotal ?? null,
                pageUrl: event.pageUrl ?? null,
                action: null,
                phaseStartedAt: new Date().toISOString(),
              }),
            );
            continue;
          }
          if (event.type === "grounding_init" || event.type === "grounding_update") {
            enqueueDb(() => writeRuntimeGrounding(job, event));
            continue;
          }
          if (event.type === "touch" && typeof event.seq === "number") {
            enqueueDb(async () => {
              const meta: Record<string, unknown> = {
                ...(event.elementMeta ?? {}),
              };
              if (event.thought !== undefined) meta.thought = event.thought;
              if (event.actionType !== undefined) meta.actionType = event.actionType;
              if (event.locator !== undefined) meta.locator = event.locator;
              if (event.box !== undefined) meta.box = event.box;
              if (event.viewport !== undefined) meta.viewport = event.viewport;
              if (event.stepDescription !== undefined) meta.stepDescription = event.stepDescription;
              if (event.stepType !== undefined) meta.stepType = event.stepType;
              if (event.beforeScreenshotPath !== undefined) meta.beforeScreenshotPath = event.beforeScreenshotPath;
              if (event.afterScreenshotPath !== undefined) meta.afterScreenshotPath = event.afterScreenshotPath;
              if (event.beforeUrl !== undefined) meta.beforeUrl = event.beforeUrl;
              if (event.beforeTitle !== undefined) meta.beforeTitle = event.beforeTitle;
              if (event.afterUrl !== undefined) meta.afterUrl = event.afterUrl;
              if (event.afterTitle !== undefined) meta.afterTitle = event.afterTitle;
              if (typeof event.stepIndex === "number") meta.stepIndex = event.stepIndex;
              if (typeof event.retryAttempt === "number") meta.retryAttempt = event.retryAttempt;
              await db.insert(executionTouches).values({
                caseResultId: job.caseResultId,
                seq: event.seq!,
                pageUrl: event.pageUrl ?? event.afterUrl ?? null,
                pageTitle: event.pageTitle ?? event.afterTitle ?? null,
                action: event.action ?? null,
                elementMeta: meta,
                screenshotPath:
                  event.screenshotPath ??
                  event.beforeScreenshotPath ??
                  event.afterScreenshotPath ??
                  null,
              });
              const metaStep =
                typeof event.stepIndex === "number" ? event.stepIndex : meta.stepIndex;
              if (
                account &&
                event.pageUrl &&
                /(?:^|\/)(logout|signout|sign-out|login|signin|sign-in)(?:\/|$|\?)/i.test(
                  event.pageUrl,
                )
              ) {
                await invalidateCachedStorageState(account).catch(() => undefined);
              }
              await writeLiveActivity(job.executionId, job.caseKey, {
                phase: "step",
                label: event.action ?? "读取页面",
                action: event.action ?? null,
                pageUrl: event.pageUrl ?? event.afterUrl ?? null,
                ...(typeof metaStep === "number" ? { stepIndex: metaStep } : {}),
                ...(scriptMode && typeof metaStep === "number"
                  ? {}
                  : { stepTotal: job.steps?.length || null }),
                phaseStartedAt: new Date().toISOString(),
              });
            });
            continue;
          }
          if (event.type === "step" && typeof event.stepIndex === "number") {
            if (event.phase === "start") {
              enqueueDb(async () => {
                await upsertStep(job.caseResultId, event.stepIndex!, {
                  plannedType: event.plannedType ?? null,
                  actualAction: event.actualAction ?? null,
                  status: "running",
                });
                await writeLiveActivity(job.executionId, job.caseKey, {
                  phase: "step",
                  label: event.actualAction ?? event.plannedType ?? "执行步骤",
                  action: event.actualAction ?? event.plannedType ?? null,
                  stepIndex: event.stepIndex!,
                  stepTotal: job.steps?.length || null,
                  pageUrl: event.pageUrl ?? null,
                  phaseStartedAt: new Date().toISOString(),
                });
              });
            } else {
              enqueueDb(async () => {
                await upsertStep(job.caseResultId, event.stepIndex!, {
                  plannedType: event.plannedType ?? null,
                  actualAction: event.actualAction ?? null,
                  status: event.status ?? "failed",
                  durationMs: event.durationMs ?? null,
                  pageUrl: event.pageUrl ?? null,
                  pageTitle: event.pageTitle ?? null,
                  screenshotPath: event.screenshotPath ?? null,
                  htmlPath: event.htmlPath ?? null,
                });
                await writeLiveActivity(job.executionId, job.caseKey, {
                  phase: "step",
                  label: event.actualAction ?? event.plannedType ?? "执行步骤",
                  action: event.actualAction ?? event.plannedType ?? null,
                  stepIndex: event.stepIndex!,
                  pageUrl: event.pageUrl ?? null,
                  phaseStartedAt: new Date().toISOString(),
                });
              });
            }
            continue;
          }
          if (event.type === "finish") {
            resultHolder.finish = event;
          }
        }
      });
      child.on("close", () => resolvePromise());
    });
    clearTimeout(timeout);
    // Engine events are enqueued behind a serial promise chain. Flush them
    // before the case result is finalized, otherwise a fast-failing script can
    // be marked failed while its step/touch rows are still unwritten.
    await dbChain;

    const finish = resultHolder.finish;
    if (finish) {
      status = finish.status === "passed" ? "passed" : "failed";
      failureSignature = finish.failureSignature ?? null;
      failureClass = finish.failureClass ?? null;
      failureError = finish.failureError ?? null;
      failureCause = finish.failureCause ?? null;
      failureFixPrompt = finish.failureFixPrompt ?? null;
      if (finish.videoPath) {
        try {
          const info = await db
            .insert(artifacts)
            .values({
              kind: "video",
              path: finish.videoPath,
              mime: "video/webm",
              executionId: job.executionId,
              resultId: job.caseResultId,
            })
            .returning();
          void info;
        } catch (error) {
          // Video is optional evidence; a transient DB error must not turn a
          // completed test case into an environment failure.
          console.error("[runner] failed to store video artifact", {
            caseKey: job.caseKey,
            error,
          });
        }
      }
    } else {
      failureSignature = "运行器异常退出";
      failureClass = "environment_issue";
    }
  } catch (error) {
    if (error instanceof AuthSetupError) {
      authFailure = error.message;
      failureSignature = authFailure;
      failureError = authFailure;
      failureClass = "environment_issue";
    } else {
      console.error(`[runner] case ${job.caseKey} failed`, error);
      failureSignature = error instanceof Error ? error.message : String(error);
      failureClass = "environment_issue";
    }
  } finally {
    await rm(storageStatePath, { force: true }).catch(() => undefined);
  }

  if (claimEpoch === null) return;

  const durationMs = Math.max(0, Date.now() - caseStartedMs);
  const finishedAt = new Date();
  const safeFailureSignature = failureSignature
    ? redact(failureSignature)
    : null;
  const safeFailureError = failureError ? redact(failureError) : null;
  const safeFailureCause = failureCause ? redact(failureCause) : null;
  const safeFailureFixPrompt = failureFixPrompt
    ? redact(failureFixPrompt)
    : null;

  // Finalize the case, bump the counter and derive the terminal state in one
  // transaction: a crash between these writes must not strand the execution.
  const outcome = await db.transaction(async (tx) => {
    const [finalized] = await tx
      .update(executionCaseResults)
      .set({
        status,
        failureClass: status === "failed" ? failureClass : null,
        failureSignature: status === "failed" ? safeFailureSignature : null,
        failureError: status === "failed" ? safeFailureError : null,
        failureCause: status === "failed" ? safeFailureCause : null,
        failureFixPrompt: status === "failed" ? safeFailureFixPrompt : null,
        finishedAt,
        durationMs,
        updatedAt: finishedAt,
      })
      .where(
        and(
          eq(executionCaseResults.id, job.caseResultId),
          eq(executionCaseResults.epoch, claimEpoch),
        ),
      )
      .returning({ id: executionCaseResults.id });
    if (!finalized) return null;

    const [execution] = await tx
      .update(executions)
      .set({
        completedCount: sql`${executions.completedCount} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(executions.id, job.executionId))
      .returning();
    if (!execution) return null;

    let nextStatus: "completed" | "failed" | "running" =
      execution.completedCount >= execution.expectedCount ? "completed" : "running";
    if (nextStatus === "completed") {
      const [counts] = await tx
        .select({
          failed: sql<number>`count(*) filter (where ${executionCaseResults.status} = 'failed')::int`,
        })
        .from(executionCaseResults)
        .where(eq(executionCaseResults.executionId, job.executionId));
      if (Number(counts?.failed ?? 0) > 0) nextStatus = "failed";
    }
    const [updated] = await tx
      .update(executions)
      .set({
        status: nextStatus,
        ...(nextStatus === "running"
          ? {}
          : { finishedAt: new Date() }),
        startedAt: execution.startedAt ?? new Date(caseStartedMs),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(executions.id, job.executionId),
          notInArray(executions.status, ["completed", "failed", "cancelled"]),
        ),
      )
      .returning({ status: executions.status });
    return {
      status: updated?.status ?? execution.status,
      nextStatus,
    };
  });

  if (!outcome) {
    console.log("[runner] lease lost before finalize", job.caseKey);
    return;
  }

  await writeLiveActivity(job.executionId, job.caseKey, {
    phase: status === "passed" ? "passed" : "failed",
    label: status === "passed" ? "用例通过" : "用例失败",
    action:
      status === "passed" ? null : failureSignature ?? failureError ?? null,
    pageUrl: null,
    stepIndex: null,
    phaseStartedAt: new Date().toISOString(),
  });

  // A case can be the verification run of a healer repair. Close the heal row
  // here so the original run page shows the real outcome of the fix.
  const [healRow] = await db
    .select()
    .from(healRuns)
    .where(eq(healRuns.verifyCaseResultId, job.caseResultId))
    .limit(1)
    .catch(() => []);
  if (healRow) {
    const passed = status === "passed";
    await db
      .update(healRuns)
      .set({
        status: passed
          ? "completed"
          : healRow.round >= 2
            ? "escalated"
            : "failed",
        error: passed
          ? null
          : failureError ?? failureSignature ?? "修复后的验证运行失败",
        reason: passed
          ? `${healRow.reason ?? ""}\n验证通过（运行 ${job.executionId}）`.trim()
          : healRow.reason,
        updatedAt: new Date(),
      })
      .where(eq(healRuns.id, healRow.id))
      .catch((error) => {
        console.error("[runner] failed to close heal run", healRow.id, error);
      });
  }

  if (outcome.nextStatus === "completed" || outcome.nextStatus === "failed") {
    await writeExecutionReport(job.executionId).catch((error) => {
      console.error("[runner] failed to write run report", error);
    });
  }
  await recordRunnerEvalEvent({
    executionId: job.executionId,
    experimentId: job.experimentId ?? null,
    caseKey: job.caseKey,
    type: "runner.case_finished",
    payload: {
      status,
      durationMs,
      retryCount: options.force ? 1 : 0,
      failureClass: status === "failed" ? failureClass : null,
      entry: job.entry ?? null,
    },
  }).catch(() => undefined);

  console.log(
    `[runner] ${job.caseKey} -> ${status}; execution ${job.executionId} ${outcome.status}`,
    resultHolder.finish?.videoPath ?? "",
  );
}

async function withCaseLock<T>(
  caseResultId: string,
  fn: () => Promise<T>,
): Promise<T | null> {
  const client = await pool.connect();
  try {
    const result = await client.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(hashtext($1)) as locked",
      [caseResultId],
    );
    if (!result.rows[0]?.locked) return null;
    return await fn();
  } finally {
    await client
      .query("select pg_advisory_unlock(hashtext($1))", [caseResultId])
      .catch(() => undefined);
    client.release();
  }
}

async function handleCaseWithRetry(job: ExecutionRunJob): Promise<void> {
  const ran = await withCaseLock(job.caseResultId, () =>
    handleCaseWithRetryLocked(job),
  );
  if (ran === null) {
    console.log("[runner] case lock busy; skipping duplicate delivery", job.caseKey);
  }
}

async function handleCaseWithRetryLocked(job: ExecutionRunJob): Promise<void> {
  await handleJob(job);
  const [row] = await db
    .select({
      status: executionCaseResults.status,
      signature: executionCaseResults.failureSignature,
      retryCount: executionCaseResults.retryCount,
    })
    .from(executionCaseResults)
    .where(eq(executionCaseResults.id, job.caseResultId))
    .limit(1);
  if (row?.status !== "failed") return;
  const signature = row.signature ?? "";
  const executionMode = job.executionMode ?? "agent";
  if (executionMode === "agent") {
    // Deterministic product/assertion findings should be reported as-is; other failures
    // (LLM latency, navigation, session expiry, transient UI state) get one clean retry.
    const deterministicKeep =
      /Successfully apporved quote|行项目描述缺失|Description.{0,16}为空|描述.{0,10}为空|默认数量\s*2|default quantity 2|Quantity.{0,24}(显示为|输入框值为|shows?|is)\s*1|行合计与 Total.{0,20}\$25\.00|item description.{0,20}blank/i;
    if (deterministicKeep.test(signature)) return;
    if ((row.retryCount ?? 0) >= 1) return;
    console.log(`[runner] retry ${job.caseKey} once after agent failure: ${signature.slice(0, 120)}`);
    await db
      .update(executions)
      .set({
        completedCount: sql`greatest(${executions.completedCount} - 1, 0)`,
        status: "running",
        updatedAt: new Date(),
      })
      .where(eq(executions.id, job.executionId));
    await handleJob(job, { force: true });
    return;
  }
  const retryable =
    /unexpected value "https?:\/\/[^"]*\/login|waiting for scheduled navigations to finish|navigating to .*domcontentloaded|net::ERR_|ERR_CONNECTION|Timeout \d+ms exceeded/i.test(
      signature,
    );
  if (!retryable) return;
  console.log(`[runner] retry ${job.caseKey} after transient navigation/auth failure`);
  await db
    .update(executions)
    .set({
      completedCount: sql`greatest(${executions.completedCount} - 1, 0)`,
      status: "running",
      updatedAt: new Date(),
    })
    .where(eq(executions.id, job.executionId));
  await handleJob(job, { force: true });
}

async function handleChain(job: ExecutionChainJob): Promise<void> {
  // Cases inside a chain share a dependency/resource scope and must run in the
  // order produced by the scheduler. Independent chains are separate jobs and
  // execute concurrently.
  const chainTimestamp = `${Date.now()}${job.executionId
    .replace(/\D/g, "")
    .padStart(4, "0")
    .slice(0, 4)}`;
  for (const item of job.cases) {
    await handleCaseWithRetry({
      executionId: job.executionId,
      caseResultId: item.caseResultId,
      projectId: job.projectId,
      caseKey: item.caseKey,
      caseTitle: item.caseTitle,
      caseGoal: item.caseGoal,
      caseRole: item.caseRole ?? null,
      testTimestamp: chainTimestamp,
      baseUrl: job.baseUrl,
      runSettings: item.runSettings ?? null,
      steps: item.steps,
      executionMode: job.executionMode ?? (item.code ? "script" : "agent"),
      scriptMode: true,
      code: item.code ?? undefined,
      entry: job.entry,
      planVersionId: job.planVersionId ?? null,
      experimentId: job.experimentId ?? null,
    });
  }
}

const executionConcurrency = Math.max(
  1,
  Math.min(16, Number(process.env.EXECUTION_CONCURRENCY) || 10),
);
// Stagger parallel chain launches slightly so upstream apps/web servers do
// not receive a single synchronized TLS/API burst when many cases start.
const startStaggerMs = Math.max(
  0,
  Number(process.env.RUNNER_START_STAGGER_MS ?? 1200) || 0,
);
let launchGate: Promise<void> = Promise.resolve();
function reserveLaunchSlot(): Promise<void> {
  const next = launchGate.then(
    () =>
      new Promise<void>((resolve) => {
        if (startStaggerMs > 0) setTimeout(resolve, startStaggerMs);
        else resolve();
      }),
  );
  launchGate = next;
  return next;
}

const workerOptions = {
  concurrency: executionConcurrency,
  lockDuration: 120_000,
  stalledInterval: 30_000,
  maxStalledCount: 5,
};

createWorker<ExecutionRunJob>(
  QUEUES.executionRun,
  async (job) => {
    console.log("[runner] job", job.id, job.data.caseKey);
    await handleCaseWithRetry(job.data);
  },
  workerOptions,
);

createWorker<ExecutionChainJob>(
  QUEUES.executionChain,
  async (job) => {
    await reserveLaunchSlot();
    console.log(
      "[runner] chain",
      job.id,
      job.data.executionId,
      job.data.cases.map((item) => item.caseKey).join(" -> "),
    );
    await handleChain(job.data);
  },
  workerOptions,
);

console.log(
  "[runner] worker ready, queues: execution.run execution.chain",
  "concurrency:",
  executionConcurrency,
);

const shutdown = async (signal: string) => {
  console.log("[runner] shutting down", signal);
  await closeQueueSystem();
  await pool.end();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
