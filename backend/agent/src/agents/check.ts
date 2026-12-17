import {
  AGENT_TOOL_CATALOG,
  AGENT_TOOL_NAMES,
  RUNTIME_TOOL_NAMES,
  WORKSPACE_TOOL_NAMES,
  DEFAULT_AGENTS,
  DEFAULT_SPECIALIST_TOOLS,
  NATURAL_LANGUAGE_TEST_CASES,
  PLAYWRIGHT_PYTHON_TEST_SCRIPTS,
  WEB_APP_EXPLORATION,
  UI_REVIEW_CHECKLIST,
  skillsForAgentKey,
  type AgentSummary,
} from "@reintest/shared";
import { createPlatformTools } from "./tool-catalog.js";
import { createDelegationTool, createListAgentsTool } from "./delegation-tool.js";
import { buildSystemPrompt, resolveAvailableAgents } from "./runtime.js";
import { agentSkillTexts, loadSkillText } from "./skills.js";
import { modelListUrls, resolvePiProvider } from "@reintest/runtime-config";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function fail(message: string): never {
  throw new Error(message);
}

const seen = new Set<string>();
let orchestrators = 0;
for (const agent of DEFAULT_AGENTS) {
  assert(!seen.has(agent.key), `duplicate agent key: ${agent.key}`);
  seen.add(agent.key);
  if (agent.isOrchestrator) orchestrators += 1;
  assert(agent.soul.trim().length > 0, `agent ${agent.key} has an empty soul`);
  assert(agent.tools.length > 0, `agent ${agent.key} has no tools`);
  for (const name of agent.tools) {
    assert(AGENT_TOOL_NAMES.includes(name), `agent ${agent.key} uses unknown tool ${name}`);
  }
  for (const ref of agent.subagents) {
    assert(ref.key !== agent.key, `agent ${agent.key} delegates to itself`);
    const target = DEFAULT_AGENTS.find((item) => item.key === ref.key);
    assert(target, `agent ${agent.key} delegates to unknown agent ${ref.key}`);
  }
}
assert(orchestrators === 1, `expected exactly one orchestrator, got ${orchestrators}`);

// Byte-equivalence gate for the "do not change current behavior" constraint:
// the default orchestrator/specialist prompts must compile to their souls.
const epoch = new Date(0).toISOString();
const summaries: AgentSummary[] = DEFAULT_AGENTS.map((agent) => ({
  id: `check:${agent.key}`,
  workspaceId: "check",
  key: agent.key,
  name: agent.name,
  description: agent.description,
  runtime: agent.runtime,
  model: null,
  soul: agent.soul,
  tools: agent.tools,
  skills: skillsForAgentKey(agent.key),
  subagents: agent.subagents,
  isOrchestrator: agent.isOrchestrator,
  isBuiltin: true,
  enabled: true,
  version: 1,
  createdAt: epoch,
  updatedAt: epoch,
}));
const defaultOrchestrator = summaries.find((agent) => agent.isOrchestrator)!;
const defaultChildren = summaries.filter((agent) => !agent.isOrchestrator);
const defaultOrchestratorPrompt = buildSystemPrompt({
  definition: defaultOrchestrator,
  children: defaultChildren,
  depth: 0,
});
assert(
  defaultOrchestratorPrompt.startsWith(defaultOrchestrator.soul),
  "default orchestrator prompt drifted from its soul",
);
assert(
  defaultOrchestratorPrompt.includes("## Available subagents"),
  "orchestrator prompt is missing the dynamic subagent roster",
);
for (const child of defaultChildren) {
  assert(
    defaultOrchestratorPrompt.includes(`- ${child.key}:`),
    `orchestrator prompt is missing subagent ${child.key}`,
  );
}
assert(
  !/Flow when the user gives a URL/.test(defaultOrchestrator.soul),
  "orchestrator soul still contains the hardcoded URL flow",
);
assert(
  defaultOrchestrator.soul.includes("list_agents") &&
    defaultOrchestrator.soul.includes("run_specialist({tasks"),
  "orchestrator soul is missing dynamic discovery/parallel delegation guidance",
);
assert(
  defaultOrchestrator.soul.includes('run_specialist({agent:"planner"'),
  "orchestrator soul must delegate plan authoring to the planner specialist",
);
assert(
  !defaultOrchestrator.tools.includes("propose_test_plan") &&
    !defaultOrchestrator.tools.includes("save_test_code"),
  "orchestrator must not own plan/script authoring tools",
);
assert(
  !DEFAULT_SPECIALIST_TOOLS.discovery!.includes("update_environment") &&
    !DEFAULT_SPECIALIST_TOOLS.planner!.includes("update_environment") &&
    !DEFAULT_SPECIALIST_TOOLS.healer!.includes("update_environment"),
  "environment writes belong to the orchestrator only",
);
for (const specialist of defaultChildren) {
  const prompt = buildSystemPrompt({
    definition: specialist,
    children: [],
    depth: 1,
  });
  const skillBlocks = agentSkillTexts(specialist.key)
    .map(
      (skill) =>
        `\n\n# Skill: ${skill.name} (${skill.key})\n\n${skill.text}\n\nFollow this skill whenever the task matches its description.`,
    )
    .join("");
  const expected = `${specialist.soul}${skillBlocks}`;
  assert(
    prompt === expected,
    `default specialist ${specialist.key} prompt drifted from its soul`,
  );
}
assert(
  loadSkillText(NATURAL_LANGUAGE_TEST_CASES),
  "natural-language-test-cases skill failed to load",
);
assert(
  loadSkillText(PLAYWRIGHT_PYTHON_TEST_SCRIPTS),
  "playwright-python-test-scripts skill failed to load",
);
assert(
  loadSkillText(WEB_APP_EXPLORATION),
  "web-app-exploration skill failed to load",
);
assert(
  loadSkillText(UI_REVIEW_CHECKLIST),
  "ui-review-checklist skill failed to load",
);
const ALL_SKILL_KEYS = [
  NATURAL_LANGUAGE_TEST_CASES,
  PLAYWRIGHT_PYTHON_TEST_SCRIPTS,
  WEB_APP_EXPLORATION,
  UI_REVIEW_CHECKLIST,
];
for (const key of ALL_SKILL_KEYS) {
  const text = loadSkillText(key)!;
  assert(
    !/\b(planner|generator|healer)\b/i.test(text),
    `skill ${key} must not name agent roles`,
  );
}
for (const key of ALL_SKILL_KEYS) {
  assert(
    !/(propose_test_plan|get_project_context|run_specialist|browser\(\{action)/.test(
      loadSkillText(key)!,
    ),
    `skill ${key} must not depend on platform tools`,
  );
}
assert(
  skillsForAgentKey("discovery").includes(WEB_APP_EXPLORATION) &&
    skillsForAgentKey("discovery").includes(UI_REVIEW_CHECKLIST),
  "discovery is missing exploration/UI review skills",
);
assert(
  skillsForAgentKey("planner").includes(NATURAL_LANGUAGE_TEST_CASES),
  "planner is missing the case-authoring skill",
);
assert(
  skillsForAgentKey("generator").includes(PLAYWRIGHT_PYTHON_TEST_SCRIPTS),
  "generator is missing the script-authoring skill",
);
for (const key of [NATURAL_LANGUAGE_TEST_CASES, PLAYWRIGHT_PYTHON_TEST_SCRIPTS]) {
  assert(
    skillsForAgentKey("healer").includes(key),
    `healer is missing skill ${key}`,
  );
}
const defaultDelegation = createDelegationTool(defaultChildren, async () => ({
  runId: "check",
  agentKey: "discovery",
  ok: true,
  status: "completed",
  summary: "ok",
  durationMs: 1,
}));
assert(
  defaultDelegation.description.includes("discovery (") &&
    defaultDelegation.description.includes("tasks"),
  "run_specialist description must expose the dynamic catalog and parallel tasks",
);
for (const [key, tools] of Object.entries(DEFAULT_SPECIALIST_TOOLS)) {
  assert(DEFAULT_AGENTS.some((agent) => agent.key === key), `unknown specialist default ${key}`);
  for (const name of tools) {
    assert(AGENT_TOOL_NAMES.includes(name), `specialist ${key} uses unknown tool ${name}`);
  }
}

const platformTools = createPlatformTools("agent-check");
const platformCatalog = AGENT_TOOL_CATALOG.filter(
  (info) => !RUNTIME_TOOL_NAMES.has(info.name),
);
assert(
  platformTools.size === platformCatalog.length,
  `tool catalog mismatch: ${platformTools.size} factories vs ${platformCatalog.length} platform entries`,
);
for (const info of platformCatalog) {
  const definition = platformTools.get(info.name);
  assert(definition, `missing tool factory for ${info.name}`);
  assert(definition.description.trim().length > 0, `tool ${info.name} has no description`);
}
for (const name of WORKSPACE_TOOL_NAMES) {
  assert(AGENT_TOOL_NAMES.includes(name), `workspace tool ${name} is missing from the catalog`);
}

const fakeChild: AgentSummary = {
  id: "check",
  workspaceId: "check",
  key: "planner",
  name: "Planner",
  description: "check",
  runtime: "pi",
  model: null,
  soul: "check",
  tools: [],
  skills: [],
  subagents: [],
  isOrchestrator: false,
  isBuiltin: true,
  enabled: true,
  version: 1,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};
createDelegationTool([fakeChild], async () => fail("not executed"));

const customAgent: AgentSummary = {
  ...fakeChild,
  key: "custom-auditor",
  name: "Custom Auditor",
  description: "Workspace-added agent",
  enabled: true,
};
const disabledAgent: AgentSummary = {
  ...fakeChild,
  key: "disabled-agent",
  name: "Disabled",
  description: "Should not be discoverable",
  enabled: false,
};
const discovered = resolveAvailableAgents({
  definition: defaultOrchestrator,
  agents: [defaultOrchestrator, ...defaultChildren, customAgent, disabledAgent],
});
assert(
  discovered.some((agent) => agent.key === "custom-auditor"),
  "workspace-added enabled agent was not discovered",
);
assert(
  !discovered.some((agent) => agent.key === "disabled-agent"),
  "disabled agent must not be discoverable",
);
assert(
  discovered.some((agent) => agent.isOrchestrator) === false,
  "orchestrator must not be a delegation target",
);

const listTool = createListAgentsTool(discovered);
const listResult = (await (listTool.execute as unknown as (
  id: string,
  params: Record<string, unknown>,
) => Promise<{ content: Array<{ text?: string }> }>)("check-list", {}));
const listPayload = JSON.parse(listResult.content[0]?.text ?? "{}") as {
  agents: Array<{ key: string }>;
};
assert(
  listPayload.agents.some((agent) => agent.key === "custom-auditor"),
  "list_agents did not return a workspace-added agent",
);

let active = 0;
let maxActive = 0;
const parallelTool = createDelegationTool(
  [defaultChildren[0]!, defaultChildren[1]!],
  async (key, task) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 60));
    active -= 1;
    return {
      runId: `run-${key}`,
      agentKey: key,
      ok: true,
      status: "completed",
      summary: `${key}:${task}`,
      durationMs: 60,
    };
  },
);
const startedAt = Date.now();
const parallelResult = await (parallelTool.execute as unknown as (
  id: string,
  params: Record<string, unknown>,
) => Promise<{ content: Array<{ text?: string }> }>)("check-parallel", {
  tasks: [
    { agent: "discovery", task: "a", label: "first" },
    { agent: "planner", task: "b", label: "second" },
  ],
});
const parallelElapsed = Date.now() - startedAt;
const parallelPayload = JSON.parse(parallelResult.content[0]?.text ?? "{}") as {
  ok: boolean;
  results: Array<{ agent: string; summary: string; status: string; label?: string }>;
};
assert(parallelPayload.ok === true, "parallel delegation should succeed");
assert(
  parallelPayload.results[0]?.summary === "discovery:a" &&
    parallelPayload.results[1]?.summary === "planner:b",
  "parallel results were not returned in input order",
);
assert(maxActive >= 2, "parallel delegation did not run concurrently");
assert(parallelElapsed < 120, `parallel delegation was too slow: ${parallelElapsed}ms`);

const unknownResult = await (parallelTool.execute as unknown as (
  id: string,
  params: Record<string, unknown>,
) => Promise<{ isError?: boolean; content: Array<{ text?: string }> }>)(
  "check-unknown",
  { agent: "does-not-exist", task: "x" },
);
assert(unknownResult.isError === true, "unknown agent must fail validation");
assert(
  (unknownResult.content[0]?.text ?? "").includes("available"),
  "unknown agent error must list available agents",
);

const provider = resolvePiProvider();
assert(provider.envKeys.includes("LLM_BASE_URL"), "provider env keys");
assert(
  modelListUrls("http://gateway.example/v1")[0] ===
    "http://gateway.example/v1/models",
  "model list url with /v1 base",
);
assert(
  modelListUrls("http://gateway.example")[0] ===
    "http://gateway.example/v1/models",
  "model list url adds /v1",
);

console.log(
  `[agent:check] ok · ${DEFAULT_AGENTS.length} default agents · ${AGENT_TOOL_CATALOG.length} tools · ${orchestrators} orchestrator`,
);
