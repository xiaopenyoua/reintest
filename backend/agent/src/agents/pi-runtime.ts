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
import { resolvePiProvider } from "@reintest/runtime-config";
import { env } from "../env.js";
import { createPolicyExtension } from "../policy.js";
import { SandboxBashOperations } from "../sandbox.js";
import { ensureSessionWorkspace } from "../workspace.js";
import { createPlatformTools, selectPlatformTools } from "./tool-catalog.js";
import { createDelegationTool, createListAgentsTool } from "./delegation-tool.js";
import { ensurePiModelsFile } from "./pi-models.js";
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

export async function createPiRuntimeSession(
  input: CreateRuntimeInput,
): Promise<RuntimeSession> {
  const provider = resolvePiProvider();
  const modelName =
    input.definition.model?.trim() || provider.defaultModel || env.llmModel;
  const generatedModelsPath = await ensurePiModelsFile(provider, modelName);
  const modelRuntime = await ModelRuntime.create({
    modelsPath: generatedModelsPath ?? env.modelsPath,
    authPath: join(env.agentDir, "auth.json"),
  });
  const model = modelRuntime.getModel("reintest", modelName);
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

  const platformTools = createPlatformTools(input.sessionId, input.definition.key);
  const selected = selectPlatformTools(platformTools, input.definition.tools);
  const workspaceTools = createWorkspaceTools(
    input.sessionId,
    workspaceDir,
    input.definition.tools,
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
            return input.onDelegate!(child, task);
          }),
        ]
      : [...selected, ...workspaceTools];

  const allowedNames = withDelegation.map((tool) => tool.name);
  const resourceLoader = new DefaultResourceLoader({
    cwd: workspaceDir,
    agentDir: env.agentDir,
    noExtensions: true,
    extensionFactories: [createPolicyExtension(allowedNames, workspaceDir)],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt,
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd: workspaceDir,
    modelRuntime,
    model,
    thinkingLevel: "off",
    sessionManager,
    settingsManager: SettingsManager.inMemory(),
    resourceLoader,
    noTools: "builtin",
    customTools: withDelegation,
  });

  return {
    prompt: (text) => session.prompt(text),
    subscribe: (listener: RuntimeListener) =>
      session.subscribe((event) => listener(event as RuntimeEvent)),
    abort: () => session.abort(),
    getLastAssistantText: () => session.getLastAssistantText() ?? "",
    getRuntimeSessionId: () => session.sessionManager.getSessionId() ?? null,
    getSessionFile: () => session.sessionManager.getSessionFile() ?? null,
    dispose: async () => session.dispose(),
  };
}

export type { AgentSession };
