import {
  AGENT_TOOL_CATALOG,
  AGENT_TOOL_NAMES,
  RUNTIME_TOOL_NAMES,
  WORKSPACE_TOOL_NAMES,
  DEFAULT_AGENTS,
  DEFAULT_SPECIALIST_SOULS,
  DEFAULT_SPECIALIST_TOOLS,
  EXECUTION_FORBIDDEN_TOOLS,
  NATURAL_LANGUAGE_TEST_CASES,
  PLAYWRIGHT_PYTHON_TEST_SCRIPTS,
  WEB_APP_EXPLORATION,
  UI_REVIEW_CHECKLIST,
  REQUIREMENTS_ANALYSIS,
  COVERAGE_AUDIT,
  TEST_FAILURE_DIAGNOSIS,
  TEST_DATA_DESIGN,
  AUTO_HEAL_SCRIPT_REPAIR,
  LIVE_PAGE_RECONNAISSANCE,
  RUNTIME_BROWSER_EXECUTION,
  skillsForAgentKey,
  type AgentSummary,
} from "@reintest/shared";
import {
  DefaultResourceLoader,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { createPlatformTools } from "./tool-catalog.js";
import { createDelegationTool, createListAgentsTool } from "./delegation-tool.js";
import { buildSystemPrompt, resolveAvailableAgents } from "./runtime.js";
import { loadSkillText, skillPathsForAgentKey } from "./skills.js";
import { modelListUrls, resolvePiProvider } from "@reintest/runtime-config";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function fail(message: string): never {
  throw new Error(message);
}

const seen = new Set<string>();
let orchestrators = 0;
let authoringOrchestrators = 0;
let executionOrchestrators = 0;
for (const agent of DEFAULT_AGENTS) {
  assert(!seen.has(agent.key), `duplicate agent key: ${agent.key}`);
  seen.add(agent.key);
  if (agent.isOrchestrator) {
    orchestrators += 1;
    if (agent.system === "authoring") authoringOrchestrators += 1;
    else executionOrchestrators += 1;
  }
  assert(agent.soul.trim().length > 0, `agent ${agent.key} has an empty soul`);
  assert(agent.tools.length > 0, `agent ${agent.key} has no tools`);
  for (const name of agent.tools) {
    assert(AGENT_TOOL_NAMES.includes(name), `agent ${agent.key} uses unknown tool ${name}`);
  }
  for (const ref of agent.subagents) {
    assert(ref.key !== agent.key, `agent ${agent.key} delegates to itself`);
    const target = DEFAULT_AGENTS.find((item) => item.key === ref.key);
    assert(target, `agent ${agent.key} delegates to unknown agent ${ref.key}`);
    assert(
      target.system === agent.system,
      `agent ${agent.key} must only delegate within its own system`,
    );
  }
}
assert(
  orchestrators === 2 &&
    authoringOrchestrators === 1 &&
    executionOrchestrators === 1,
  `expected one orchestrator per system, got ${orchestrators}`,
);

// Byte-equivalence gate for the "do not change current behavior" constraint:
// the default orchestrator/specialist prompts must compile to their souls.
const epoch = new Date(0).toISOString();
const summaries: AgentSummary[] = DEFAULT_AGENTS.map((agent) => ({
  id: `check:${agent.key}`,
  workspaceId: "check",
  key: agent.key,
  system: agent.system,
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
const defaultOrchestrator = summaries.find(
  (agent) => agent.isOrchestrator && agent.system === "authoring",
)!;
const defaultChildren = resolveAvailableAgents({
  definition: defaultOrchestrator,
  agents: summaries,
});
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
  !defaultOrchestrator.tools.includes("create_test_cases") &&
    !defaultOrchestrator.tools.includes("update_test_cases") &&
    !defaultOrchestrator.tools.includes("save_test_code"),
  "orchestrator must not own case/script authoring tools",
);
assert(
  !defaultOrchestrator.soul.includes('run_specialist({agent:"healer"'),
  "orchestrator soul must not hardcode healer delegation",
);
assert(
  DEFAULT_SPECIALIST_TOOLS.healer!.includes("update_test_cases") &&
    DEFAULT_SPECIALIST_TOOLS.healer!.includes("save_test_code") &&
    !DEFAULT_SPECIALIST_TOOLS.healer!.includes("create_test_cases"),
  "healer must own case update and script revision tools, but not case creation",
);
assert(
  DEFAULT_SPECIALIST_TOOLS.planner!.includes("create_test_cases") &&
    DEFAULT_SPECIALIST_TOOLS.planner!.includes("update_test_cases"),
  "planner must own create/update case proposal tools",
);
assert(
  DEFAULT_SPECIALIST_TOOLS.discovery!.includes("save_evidence_brief"),
  "discovery must be able to save an Evidence Brief",
);
assert(
  DEFAULT_SPECIALIST_TOOLS.planner!.includes("get_evidence_brief") &&
    DEFAULT_SPECIALIST_TOOLS.planner!.includes("get_coverage_snapshot") &&
    DEFAULT_SPECIALIST_TOOLS.planner!.includes("declare_evidence_gap") &&
    DEFAULT_SPECIALIST_TOOLS.planner!.includes("verify_page_facts"),
  "planner must own brief/coverage/gap/verify tools",
);
assert(
  !defaultOrchestrator.tools.includes("save_evidence_brief") &&
    !defaultOrchestrator.tools.includes("declare_evidence_gap") &&
    !defaultOrchestrator.tools.includes("get_coverage_snapshot"),
  "orchestrator must not own brief/gap authoring tools",
);
const splitContextTools = [
  "get_project_info",
  "get_environment_info",
  "get_repo_info",
  "list_test_cases",
  "get_test_case",
  "get_test_case_code",
  "create_test_cases",
  "update_test_cases",
  "list_test_runs",
  "get_test_run",
  "get_test_case_result",
  "list_project_memory",
  "read_project_memory",
  "write_project_memory",
  "delete_project_memory",
  "propose_project_memory",
];
for (const name of splitContextTools) {
  assert(
    AGENT_TOOL_NAMES.includes(name),
    `split context tool ${name} is missing from the catalog`,
  );
}
for (const removed of [
  "get_project_context",
  "write_project_context",
  "propose_context_entry",
  "get_test_plan",
  "propose_test_plan",
  "get_run_context",
  "request_heal",
]) {
  assert(
    !AGENT_TOOL_NAMES.includes(removed),
    `legacy aggregate tool ${removed} must stay removed`,
  );
}
assert(
  defaultOrchestrator.tools.includes("list_project_memory") &&
    defaultOrchestrator.tools.includes("read_project_memory") &&
    defaultOrchestrator.tools.includes("write_project_memory") &&
    defaultOrchestrator.tools.includes("delete_project_memory") &&
    !defaultOrchestrator.tools.includes("propose_project_memory"),
  "orchestrator must own memory CRUD but only curate active files",
);
assert(
  DEFAULT_SPECIALIST_TOOLS.healer!.includes("propose_project_memory") &&
    !DEFAULT_SPECIALIST_TOOLS.healer!.includes("write_project_memory") &&
    !DEFAULT_SPECIALIST_TOOLS.healer!.includes("delete_project_memory"),
  "healer may only propose project memory entries",
);
assert(
  DEFAULT_SPECIALIST_TOOLS.discovery!.includes("write_project_memory") &&
    DEFAULT_SPECIALIST_TOOLS.discovery!.includes("delete_project_memory"),
  "discovery must be able to curate active project memory files",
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
  assert(
    prompt.startsWith(specialist.soul),
    `default specialist ${specialist.key} prompt drifted from its soul`,
  );
  if (specialist.skills.length) {
    assert(
      prompt.includes("## Skills"),
      `specialist ${specialist.key} skill reminder missing`,
    );
  }
}
assert(
  !defaultChildren.some((child) => child.key === "generator"),
  "authoring orchestrator must not discover execution generator",
);
const executionOrchestrator = summaries.find(
  (agent) => agent.isOrchestrator && agent.system === "execution",
)!;
assert(executionOrchestrator, "missing execution orchestrator");
const executionChildren = resolveAvailableAgents({
  definition: executionOrchestrator,
  agents: summaries,
});
assert(
  executionChildren.length === 2 &&
    executionChildren.some((child) => child.key === "page-scout") &&
    executionChildren.some((child) => child.key === "code-exporter") &&
    executionChildren.every((child) => child.system === "execution"),
  "execution orchestrator must discover execution page-scout + code-exporter (runtime agent architecture)",
);
assert(
  executionOrchestrator.tools.every(
    (name) => !EXECUTION_FORBIDDEN_TOOLS.has(name),
  ) &&
    DEFAULT_SPECIALIST_TOOLS["page-scout"]!.every(
      (name) => !EXECUTION_FORBIDDEN_TOOLS.has(name),
    ) &&
    DEFAULT_SPECIALIST_TOOLS["code-exporter"]!.every(
      (name) => !EXECUTION_FORBIDDEN_TOOLS.has(name),
    ),
  "execution agents must not own project/environment/plan write tools",
);
assert(
  !DEFAULT_AGENTS.some((agent) => agent.key === "generator" || agent.key === "script-fixer"),
  "legacy script generation agents must not be part of the default workspace roster",
);
assert(
  executionOrchestrator.soul.includes("Runtime Browser Agent") &&
    executionOrchestrator.soul.includes("观察页面") &&
    executionOrchestrator.soul.includes("不要输出 Playwright 脚本"),
  "execution orchestrator soul must describe runtime browser execution",
);
// Authoring specialist roster completeness (TestSprite public responsibilities).
const authoringKeys = defaultChildren.map((child) => child.key);
for (const key of [
  "discovery",
  "planner",
  "healer",
  "requirements-analyst",
  "coverage-reviewer",
  "diagnostician",
  "data-designer",
]) {
  assert(authoringKeys.includes(key), `authoring orchestrator missing specialist ${key}`);
}
assert(
  !authoringKeys.includes("script-fixer"),
  "script-fixer belongs to the execution system, not authoring",
);
// New specialists must not own forbidden execution write tools.
for (const key of [
  "requirements-analyst",
  "coverage-reviewer",
  "diagnostician",
  "data-designer",
]) {
  const tools = DEFAULT_SPECIALIST_TOOLS[key] ?? [];
  assert(tools.length > 0, `specialist ${key} has no tools`);
  assert(
    tools.some((name) => AGENT_TOOL_NAMES.includes(name)),
    `specialist ${key} has no catalog tools`,
  );
}
assert(
  !DEFAULT_SPECIALIST_TOOLS.diagnostician!.includes("update_test_cases") &&
    !DEFAULT_SPECIALIST_TOOLS.diagnostician!.includes("save_test_code") &&
    !DEFAULT_SPECIALIST_TOOLS["coverage-reviewer"]!.includes("create_test_cases") &&
    !DEFAULT_SPECIALIST_TOOLS["data-designer"]!.includes("create_test_cases"),
  "new specialists must stay within their read-only / API-case boundaries",
);

assert(
  DEFAULT_SPECIALIST_SOULS.discovery?.includes("安全写入") &&
    DEFAULT_SPECIALIST_SOULS.discovery?.includes("behaviors"),
  "discovery soul must require safe-write behavior verification and behaviors brief contract",
);
assert(
  DEFAULT_SPECIALIST_SOULS.planner?.includes("行为覆盖矩阵") &&
    DEFAULT_SPECIALIST_SOULS.planner?.includes("运行时确认") &&
    DEFAULT_SPECIALIST_SOULS.planner?.includes("清理"),
  "planner soul must carry the generic behavior coverage matrix and deterministic-case rules",
);
assert(
  DEFAULT_SPECIALIST_SOULS["coverage-reviewer"]?.includes("behaviorCoverage") &&
    DEFAULT_SPECIALIST_SOULS["coverage-reviewer"]?.includes("suggestedIntent"),
  "coverage-reviewer soul must audit behavior coverage with actionable suggestions",
);
assert(
  !defaultOrchestrator.soul.includes("行为覆盖矩阵") &&
    defaultOrchestrator.soul.includes("behaviors"),
  "orchestrator soul must check behaviors without hardcoding case authoring rules",
);

assert(
  loadSkillText(NATURAL_LANGUAGE_TEST_CASES),
  "natural-language-test-cases skill failed to load",
);
assert(
  loadSkillText(PLAYWRIGHT_PYTHON_TEST_SCRIPTS),
  "playwright-python-test-scripts skill failed to load",
);
assert(
  loadSkillText(WEB_APP_EXPLORATION)!.includes("Behavior verification") &&
    loadSkillText(WEB_APP_EXPLORATION)!.includes("behaviors"),
  "exploration skill must document safe-write behavior verification and behaviors",
);
assert(
  loadSkillText(NATURAL_LANGUAGE_TEST_CASES)!.includes("行为覆盖矩阵") &&
    loadSkillText(NATURAL_LANGUAGE_TEST_CASES)!.includes("清理"),
  "natural-language test case skill must carry the behavior coverage matrix",
);
assert(
  loadSkillText(COVERAGE_AUDIT)!.includes("behaviorCoverage") &&
    loadSkillText(COVERAGE_AUDIT)!.includes("suggestedIntent"),
  "coverage-audit skill must audit behavior coverage with actionable suggestions",
);

assert(
  loadSkillText(WEB_APP_EXPLORATION),
  "web-app-exploration skill failed to load",
);
assert(
  loadSkillText(UI_REVIEW_CHECKLIST),
  "ui-review-checklist skill failed to load",
);
for (const [key, label] of [
  [REQUIREMENTS_ANALYSIS, "requirements-analysis"],
  [COVERAGE_AUDIT, "coverage-audit"],
  [TEST_FAILURE_DIAGNOSIS, "test-failure-diagnosis"],
  [TEST_DATA_DESIGN, "test-data-design"],
  [AUTO_HEAL_SCRIPT_REPAIR, "auto-heal-script-repair"],
  [LIVE_PAGE_RECONNAISSANCE, "live-page-reconnaissance"],
  [RUNTIME_BROWSER_EXECUTION, "runtime-browser-execution"],
] as const) {
  assert(loadSkillText(key), `${label} skill failed to load`);
}
const ALL_SKILL_KEYS = [
  NATURAL_LANGUAGE_TEST_CASES,
  PLAYWRIGHT_PYTHON_TEST_SCRIPTS,
  WEB_APP_EXPLORATION,
  UI_REVIEW_CHECKLIST,
  REQUIREMENTS_ANALYSIS,
  COVERAGE_AUDIT,
  TEST_FAILURE_DIAGNOSIS,
  TEST_DATA_DESIGN,
  AUTO_HEAL_SCRIPT_REPAIR,
  LIVE_PAGE_RECONNAISSANCE,
  RUNTIME_BROWSER_EXECUTION,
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
    !/(create_test_cases|update_test_cases|list_test_cases|get_test_case|get_project_info|get_environment_info|list_test_runs|get_test_run|list_project_memory|read_project_memory|write_project_memory|delete_project_memory|propose_project_memory|run_specialist|browser\(\{action)/.test(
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
  skillPathsForAgentKey("discovery").length === 2 &&
    skillPathsForAgentKey("planner").length === 1 &&
    skillPathsForAgentKey("healer").length === 2 &&
    skillPathsForAgentKey("orchestrator").length === 0 &&
    skillPathsForAgentKey("executor").length === 1 &&
    skillPathsForAgentKey("code-exporter").length === 1 &&
    skillPathsForAgentKey("page-scout").length === 1 &&
    skillPathsForAgentKey("requirements-analyst").length === 1 &&
    skillPathsForAgentKey("coverage-reviewer").length === 1 &&
    skillPathsForAgentKey("diagnostician").length === 1 &&
    skillPathsForAgentKey("data-designer").length === 1,
  "skill paths per agent drifted",
);
assert(
  skillsForAgentKey("executor").includes(RUNTIME_BROWSER_EXECUTION) &&
    skillsForAgentKey("code-exporter").includes(PLAYWRIGHT_PYTHON_TEST_SCRIPTS) &&
    skillsForAgentKey("requirements-analyst").includes(REQUIREMENTS_ANALYSIS) &&
    skillsForAgentKey("coverage-reviewer").includes(COVERAGE_AUDIT) &&
    skillsForAgentKey("diagnostician").includes(TEST_FAILURE_DIAGNOSIS) &&
    skillsForAgentKey("data-designer").includes(TEST_DATA_DESIGN) &&
    skillsForAgentKey("page-scout").includes(LIVE_PAGE_RECONNAISSANCE),
  "specialist skill bindings drifted",
);
const skillLoader = new DefaultResourceLoader({
  cwd: process.cwd(),
  agentDir: process.env.AGENT_DIR ?? "./config/pi-agent",
  settingsManager: SettingsManager.inMemory({}, { projectTrusted: false }),
  noExtensions: true,
  noSkills: true,
  additionalSkillPaths: skillPathsForAgentKey("planner"),
  noPromptTemplates: true,
  noThemes: true,
  noContextFiles: true,
  systemPromptOverride: () => "check",
  appendSystemPromptOverride: () => [],
});
await skillLoader.reload();
assert(
  skillLoader.getSkills().skills.some(
    (skill) => skill.name === "natural-language-test-cases",
  ),
  "Pi lazy skill loader did not discover planner skill",
);
assert(
  skillLoader.getSkills().skills.length === 1,
  "planner must only expose its bound skill",
);
assert(
  skillsForAgentKey("planner").includes(NATURAL_LANGUAGE_TEST_CASES),
  "planner is missing the case-authoring skill",
);
assert(
  skillsForAgentKey("code-exporter").includes(PLAYWRIGHT_PYTHON_TEST_SCRIPTS),
  "code-exporter is missing the script-export skill",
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
  // Legacy script-mode entries (generator/script-fixer) intentionally stay in
  // the tool map as internal fallbacks but are no longer part of the default
  // workspace agent roster.
  if (!DEFAULT_AGENTS.some((agent) => agent.key === key)) continue;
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
  system: "authoring",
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
