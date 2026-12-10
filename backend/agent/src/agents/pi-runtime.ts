import { join } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  type AgentSession,
} from "@earendil-works/pi-coding-agent";
import { resolvePiProvider } from "@reintest/runtime-config";
import { env } from "../env.js";
import { createPolicyExtension } from "../policy.js";
import { createPlatformTools, selectPlatformTools } from "./tool-catalog.js";
import { createDelegationTool } from "./delegation-tool.js";
import { ensurePiModelsFile } from "./pi-models.js";
import {
  buildSystemPrompt,
  canDelegate,
  resolveChildren,
  type CreateRuntimeInput,
  type RuntimeEvent,
  type RuntimeListener,
  type RuntimeSession,
} from "./runtime.js";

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

  const sessionManager = input.inMemory
    ? SessionManager.inMemory()
    : input.sessionFile
      ? SessionManager.open(input.sessionFile)
      : SessionManager.create(process.cwd(), env.sessionDir);

  const platformTools = createPlatformTools(input.sessionId);
  const selected = selectPlatformTools(platformTools, input.definition.tools);
  const children = canDelegate(input)
    ? resolveChildren({ definition: input.definition, agents: input.agents })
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
          createDelegationTool(children, (key, task) => {
            const child = children.find((item) => item.key === key);
            if (!child) return Promise.reject(new Error(`Unknown specialist: ${key}`));
            return input.onDelegate!(child, task);
          }),
        ]
      : selected;

  const allowedNames = withDelegation.map((tool) => tool.name);
  const resourceLoader = new DefaultResourceLoader({
    cwd: process.cwd(),
    agentDir: env.agentDir,
    noExtensions: true,
    extensionFactories: [createPolicyExtension(allowedNames)],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt,
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd: process.cwd(),
    modelRuntime,
    model,
    thinkingLevel: "off",
    sessionManager,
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
