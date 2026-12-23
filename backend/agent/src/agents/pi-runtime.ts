import { join } from "node:path";
import {
  createAgentSession,
  createBashToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { EXECUTION_FORBIDDEN_TOOLS } from "@reintest/shared";
import { resolvePiProvider } from "@reintest/runtime-config";
import { env } from "../env.js";
import { createPolicyExtension } from "../policy.js";
import { SandboxBashOperations } from "../sandbox.js";
import { ensureSessionWorkspace } from "../workspace.js";
import { createPlatformTools, selectPlatformTools } from "./tool-catalog.js";
import { createDelegationTool, createListAgentsTool } from "./delegation-tool.js";
import { ensurePiModelsFile } from "./pi-models.js";
import { skillPathsForAgentKey } from "./skills.js";
import {
  buildSystemPrompt,
  canDelegate,
  resolveAvailableAgents,
  type CreateRuntimeInput,
  type RuntimeEvent,
  type RuntimeListener,
  type RuntimeSession,
} from "./runtime.js";

/**
 * Build Pi's own workspace tools against the session's private copy of the
 * repository. bash is routed into the per-session Docker sandbox; the other
 * tools read the workspace directly and are confined to it by the policy
 * extension.
 */
function createWorkspaceTools(
  sessionId: string,
  workspaceDir: string,
  toolNames: string[],
): ToolDefinition[] {
  const wanted = new Set(toolNames);
  const tools: ToolDefinition[] = [];
  if (wanted.has("read")) tools.push(createReadToolDefinition(workspaceDir) as ToolDefinition);
  if (wanted.has("grep")) tools.push(createGrepToolDefinition(workspaceDir) as ToolDefinition);
  if (wanted.has("find")) tools.push(createFindToolDefinition(workspaceDir) as ToolDefinition);
  if (wanted.has("ls")) tools.push(createLsToolDefinition(workspaceDir) as ToolDefinition);
  if (wanted.has("bash")) {
    tools.push(
      createBashToolDefinition(workspaceDir, {
        operations: new SandboxBashOperations(sessionId),
      }) as ToolDefinition,
    );
  }
  return tools;
}

const modelRuntimeCache = new Map<string, Promise<ModelRuntime>>();

function getCachedModelRuntime(
  modelsPath: string,
  authPath: string,
): Promise<ModelRuntime> {
  const key = `${modelsPath}\0${authPath}`;
  const existing = modelRuntimeCache.get(key);
  if (existing) return existing;
  const created = ModelRuntime.create({ modelsPath, authPath }).catch(
    (error) => {
      modelRuntimeCache.delete(key);
      throw error;
    },
  );
  modelRuntimeCache.set(key, created);
  return created;
}

export async function createPiRuntimeSession(
  input: CreateRuntimeInput,
): Promise<RuntimeSession> {
  const provider = resolvePiProvider();
  const modelName =
    input.definition.model?.trim() || provider.defaultModel || env.llmModel;
  const generatedModelsPath = await ensurePiModelsFile(provider, modelName);
  const modelsPath = generatedModelsPath ?? env.modelsPath;
  const authPath = join(env.agentDir, "auth.json");
  let modelRuntime = await getCachedModelRuntime(modelsPath, authPath);
  let model = modelRuntime.getModel("reintest", modelName);
  if (!model) {
    // The shared models.json may have been updated; rebuild once before failing.
    modelRuntimeCache.delete(`${modelsPath}\0${authPath}`);
    modelRuntime = await getCachedModelRuntime(modelsPath, authPath);
    model = modelRuntime.getModel("reintest", modelName);
  }
  if (!model) {
    throw new Error(`Model reintest/${modelName} is not configured`);
  }

  // Every session owns a private workspace; the sandbox mounts exactly this
  // directory. Creating it up front also gives read/grep/find/ls a stable cwd
  // before workspace_sync has cloned anything.
  const workspaceDir = input.sessionId
    ? await ensureSessionWorkspace(input.sessionId)
    : process.cwd();

  const sessionManager = input.inMemory
    ? SessionManager.inMemory(workspaceDir)
    : input.sessionFile
      ? SessionManager.open(input.sessionFile)
      : SessionManager.create(workspaceDir, env.sessionDir);

  const browserKey = input.agentRunId
    ? `${input.sessionId}:${input.agentRunId}`
    : input.sessionId;
  const allowedToolNames =
    input.definition.system === "execution"
      ? input.definition.tools.filter(
          (name) => !EXECUTION_FORBIDDEN_TOOLS.has(name),
        )
      : input.definition.tools;
  const platformTools = createPlatformTools(
    input.sessionId,
    input.definition.key,
    browserKey,
    input.agentRunId ?? null,
  );
  const selected = selectPlatformTools(platformTools, allowedToolNames);
  const workspaceTools = createWorkspaceTools(
    input.sessionId,
    workspaceDir,
    allowedToolNames,
  );
  const children = canDelegate(input)
    ? resolveAvailableAgents({ definition: input.definition, agents: input.agents })
    : [];
  const systemPrompt = buildSystemPrompt({
    definition: input.definition,
    children,
    systemPromptSuffix: input.systemPromptSuffix,
    depth: input.depth ?? 0,
  });
  const skillPaths = skillPathsForAgentKey(input.definition.key);
  const settingsManager = SettingsManager.inMemory({}, { projectTrusted: false });
  const activeDelegates = new Map<string, number>();
  const delegateDependencies: Record<string, string[]> = {
    planner: ["discovery"],
    "coverage-reviewer": ["planner"],
  };
  const withDelegation =
    children.length && input.onDelegate
      ? [
          ...selected,
          ...workspaceTools,
          createListAgentsTool(children),
          createDelegationTool(children, (key, task) => {
            const child = children.find((item) => item.key === key);
            if (!child) {
              return Promise.resolve({
                runId: "",
                agentKey: key,
                ok: false,
                status: "error" as const,
                summary: "",
                error: `Unknown or disabled subagent: ${key}`,
                durationMs: 0,
              });
            }
            const blocking = (delegateDependencies[key] ?? []).find(
              (dependency) => (activeDelegates.get(dependency) ?? 0) > 0,
            );
            if (blocking) {
              return Promise.resolve({
                runId: "",
                agentKey: key,
                ok: false,
                status: "error" as const,
                summary: "",
                error: `Dependency violation: ${key} depends on ${blocking}; wait for ${blocking} to finish before delegating ${key} (do not run them in parallel).`,
                durationMs: 0,
              });
            }
            activeDelegates.set(key, (activeDelegates.get(key) ?? 0) + 1);
            return Promise.resolve()
              .then(() => input.onDelegate!(child, task))
              .finally(() => {
                const remaining = (activeDelegates.get(key) ?? 1) - 1;
                if (remaining <= 0) activeDelegates.delete(key);
                else activeDelegates.set(key, remaining);
              });
          }),
        ]
      : [...selected, ...workspaceTools];

  const allowedNames = withDelegation.map((tool) => tool.name);
  const resourceLoader = new DefaultResourceLoader({
    cwd: workspaceDir,
    agentDir: env.agentDir,
    settingsManager,
    noExtensions: true,
    extensionFactories: [
      createPolicyExtension(
        allowedNames,
        workspaceDir,
        skillPaths,
        input.toolCallGate,
      ),
    ],
    // Load only the skills explicitly bound to this agent as a lazy catalog;
    // the model reads SKILL.md through the read tool when the task matches.
    noSkills: true,
    additionalSkillPaths: skillPaths,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPromptOverride: () => systemPrompt,
    // Do not discover untrusted workspace .pi/APPEND_SYSTEM.md or global ones.
    appendSystemPromptOverride: () => [],
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd: workspaceDir,
    modelRuntime,
    model,
    thinkingLevel: "off",
    sessionManager,
    settingsManager,
    resourceLoader,
    noTools: "builtin",
    customTools: withDelegation,
  });

  return {
    prompt: (text) => session.prompt(text),
    subscribe: (listener: RuntimeListener) =>
      session.subscribe((event) => listener(event as RuntimeEvent)),
    abort: () => session.abort(),
    steer: (text: string) =>
      Promise.resolve(session.steer(text)).then(() => undefined),
    getLastAssistantText: () => session.getLastAssistantText() ?? "",
    getRuntimeSessionId: () => session.sessionManager.getSessionId() ?? null,
    getSessionFile: () => session.sessionManager.getSessionFile() ?? null,
    dispose: async () => session.dispose(),
  };
}

export type { AgentSession };
