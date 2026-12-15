/**
 * Real-model A/B: existing split tools (browser_open/click/read + read_web_page)
 * versus one unified CDP `browser` tool whose snapshot returns element refs.
 *
 * Run:
 *   cd backend/agent && npx tsx experiments/cdp-vs-playwright/tool-ab.ts
 */
import { join } from "node:path";
import { eq } from "drizzle-orm";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { resolvePiProvider } from "@reintest/runtime-config";
import { agentSessions, projects } from "@reintest/db";
import { db } from "../../src/db.js";
import { env } from "../../src/env.js";
import { ensurePiModelsFile } from "../../src/agents/pi-models.js";
import {
  createBrowserClickTool,
  createBrowserOpenTool,
  createBrowserReadTool,
  createReadWebPageTool,
} from "./baseline/tools.js";
import { closeSharedBrowser } from "../../src/cdp.js";
import { createUnifiedBrowserTool } from "./unified-browser-tool.js";

const TRIALS = Number(process.env.AB_TRIALS) || 2;
const TIMEOUT_MS = Number(process.env.AB_TIMEOUT_MS) || 240_000;
const BASE = process.env.AB_BASE_URL ?? "http://localhost:8080";

const SYSTEM_PROMPT = `You are a web exploration agent. Use the available browser tools to inspect real pages.
Do not ask questions. Do not guess selectors; use the latest snapshot and the element refs it provides.
Finish with a short plain-text report (Simplified Chinese) of the facts you observed.`;

const TASK = [
  `探索任务：打开 ${BASE}/login，沿着“忘记密码?”链接进入密码重置页，报告该页标题；`,
  `然后打开 ${BASE}/register，报告该页标题；`,
  "最后用 2-3 行总结你实际看到的标题和页面关键内容。不要提问，尽量少调用工具。",
].join("");

interface RunStats {
  variant: "split" | "unified";
  trial: number;
  calls: number;
  errors: number;
  tools: Record<string, number>;
  wallMs: number;
  answer: string;
  accurate: boolean;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function makeModel() {
  const provider = resolvePiProvider();
  const modelName = provider.defaultModel || env.llmModel;
  const modelsPath = await ensurePiModelsFile(provider, modelName);
  const modelRuntime = await ModelRuntime.create({
    modelsPath: modelsPath ?? env.modelsPath,
    authPath: join(env.agentDir, "auth.json"),
  });
  const model = modelRuntime.getModel("reintest", modelName);
  assert(model, `model reintest/${modelName} is not configured`);
  return { modelRuntime, model };
}

async function runVariant(
  variant: "split" | "unified",
  trial: number,
  modelRuntime: ModelRuntime,
  model: NonNullable<Awaited<ReturnType<typeof makeModel>>["model"]>,
): Promise<RunStats> {
  const [project] = await db
    .select({ id: projects.id, workspaceId: projects.workspaceId })
    .from(projects)
    .where(eq(projects.name, "bookstack"))
    .limit(1);
  assert(project, "bookstack project not found");
  const [sessionRow] = await db
    .insert(agentSessions)
    .values({
      workspaceId: project.workspaceId,
      projectId: project.id,
      title: `AB ${variant} ${trial}`,
      status: "idle",
    })
    .returning({ id: agentSessions.id });
  assert(sessionRow, "failed to create experiment session");
  const sessionId = sessionRow.id;

  const unified = variant === "unified" ? createUnifiedBrowserTool() : null;
  const tools: ToolDefinition[] =
    variant === "split"
      ? [
          createBrowserOpenTool(sessionId),
          createBrowserClickTool(sessionId),
          createBrowserReadTool(sessionId),
          createReadWebPageTool(sessionId),
        ]
      : [unified!.tool];

  const resourceLoader = new DefaultResourceLoader({
    cwd: process.cwd(),
    agentDir: env.agentDir,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt: SYSTEM_PROMPT,
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd: process.cwd(),
    modelRuntime,
    model,
    thinkingLevel: "off",
    sessionManager: SessionManager.inMemory(),
    settingsManager: SettingsManager.inMemory(),
    resourceLoader,
    noTools: "builtin",
    customTools: tools,
  });

  const toolsByName: Record<string, number> = {};
  let calls = 0;
  let errors = 0;
  session.subscribe((event) => {
    if (event.type === "tool_execution_start") {
      const name = String((event as { toolName?: unknown }).toolName ?? "?");
      toolsByName[name] = (toolsByName[name] ?? 0) + 1;
      calls += 1;
    }
    if (event.type === "tool_execution_end" && (event as { isError?: unknown }).isError) {
      errors += 1;
    }
  });

  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      session.prompt(TASK),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("AB run timed out")), TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    console.error(`[ab] ${variant} trial ${trial} failed`, error);
  } finally {
    if (timer) clearTimeout(timer);
    await Promise.resolve(session.abort()).catch(() => undefined);
  }
  const wallMs = Date.now() - started;
  const answer = session.getLastAssistantText() ?? "";
  await Promise.resolve(session.dispose()).catch(() => undefined);
  await unified?.dispose().catch(() => undefined);
  await db.delete(agentSessions).where(eq(agentSessions.id, sessionId)).catch(() => undefined);

  const normalized = answer.toLowerCase();
  const accurate =
    /reset password|重置密码|password reset/i.test(normalized) &&
    /register|注册/i.test(normalized);
  return { variant, trial, calls, errors, tools: toolsByName, wallMs, answer, accurate };
}

async function main(): Promise<void> {
  const { modelRuntime, model } = await makeModel();
  const runs: RunStats[] = [];
  for (let trial = 0; trial < TRIALS; trial += 1) {
    for (const variant of ["split", "unified"] as const) {
      console.log(`[ab] running ${variant} trial ${trial + 1}/${TRIALS}`);
      const stats = await runVariant(variant, trial + 1, modelRuntime, model);
      runs.push(stats);
      console.log(
        `[ab] ${variant}#${trial + 1} calls=${stats.calls} errors=${stats.errors} wall=${stats.wallMs}ms accurate=${stats.accurate}`,
      );
    }
  }
  const output = { base: BASE, trials: TRIALS, runs };
  console.log(JSON.stringify(output, null, 2));
  if (process.env.AB_OUT) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(process.env.AB_OUT, JSON.stringify(output, null, 2));
  }
  await closeSharedBrowser().catch(() => undefined);
}

void main().catch((error) => {
  console.error("[ab] failed", error);
  process.exit(1);
});
