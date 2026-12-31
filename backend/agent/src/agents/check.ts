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
  BEHAVIOR_PROBING,
  COVERAGE_AUDIT,
  LIVE_PAGE_RECONNAISSANCE,
  RUNTIME_BROWSER_EXECUTION,
  skillsForAgentKey,
  type AgentSummary,
} from "@reintest/shared";
import { createPlatformTools } from "./tool-catalog.js";
import { buildSystemPrompt, resolveAvailableAgents } from "./runtime.js";
import { loadSkillText, skillPathsForAgentKey } from "./skills.js";
import { modelListUrls, resolveLlmProvider } from "@reintest/runtime-config";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const seen = new Set<string>();
let orchestrators = 0;
let generationOrchestrators = 0;
let executionOrchestrators = 0;
for (const agent of DEFAULT_AGENTS) {
  assert(!seen.has(agent.key), `duplicate agent key: ${agent.key}`);
  seen.add(agent.key);
  if (agent.isOrchestrator) {
    orchestrators += 1;
    if (agent.system === "generation") generationOrchestrators += 1;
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
    generationOrchestrators === 1 &&
    executionOrchestrators === 1,
  `expected one orchestrator per system, got ${orchestrators}`,
);

const LEGACY_GENERATION_AGENTS = [
  "discovery",
  "planner",
  "healer",
  "requirements-analyst",
  "coverage-reviewer",
  "diagnostician",
  "data-designer",
];
for (const key of LEGACY_GENERATION_AGENTS) {
  assert(
    !DEFAULT_AGENTS.some((agent) => agent.key === key),
    `legacy generation specialist ${key} must be removed from the default roster`,
  );
  assert(
    !(key in DEFAULT_SPECIALIST_SOULS),
    `legacy generation specialist soul ${key} must be removed`,
  );
  assert(
    !(key in DEFAULT_SPECIALIST_TOOLS),
    `legacy generation specialist tools ${key} must be removed`,
  );
  assert(
    skillsForAgentKey(key).length === 0,
    `legacy generation specialist ${key} must not bind skills`,
  );
}
for (const removedTool of [
  "save_evidence_brief",
  "get_evidence_brief",
  "declare_evidence_gap",
  "verify_page_facts",
  "list_agents",
  "run_specialist",
]) {
  assert(
    !AGENT_TOOL_NAMES.includes(removedTool),
    `legacy tool ${removedTool} must be removed from the catalog`,
  );
}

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
  (agent) => agent.isOrchestrator && agent.system === "generation",
)!;
const defaultChildren = resolveAvailableAgents({
  definition: defaultOrchestrator,
  agents: summaries,
});
assert(
  defaultChildren.length === 0,
  `generation orchestrator must not expose legacy specialists: ${defaultChildren
    .map((agent) => agent.key)
    .join(", ")}`,
);
const defaultOrchestratorPrompt = buildSystemPrompt({
  definition: defaultOrchestrator,
});
assert(
  defaultOrchestratorPrompt.startsWith(defaultOrchestrator.soul),
  "default orchestrator prompt drifted from its soul",
);
assert(
  !/Evidence Brief|run_specialist|list_agents|哪个专项 Agent/.test(
    defaultOrchestrator.soul,
  ),
  "orchestrator soul must not reference legacy multi-agent pipeline artifacts",
);
assert(
  defaultOrchestrator.soul.includes("单一主 Agent") &&
    defaultOrchestrator.soul.includes("write_exploration_notes") &&
    defaultOrchestrator.soul.includes("record_inventory") &&
    defaultOrchestrator.soul.includes("record_behaviors") &&
    defaultOrchestrator.soul.includes("record_cleanup") &&
    defaultOrchestrator.soul.includes("get_test_design_status") &&
    defaultOrchestrator.soul.includes("通过标准（What counts as a pass）") &&
    defaultOrchestrator.soul.includes("create_test_cases"),
  "orchestrator soul must describe the milestone-driven exploration + case-generation loop",
);
assert(
  defaultOrchestrator.soul.includes("原生子 Agent") &&
    defaultOrchestrator.soul.includes("按需") &&
    defaultOrchestrator.soul.includes("update_test_cases") &&
    defaultOrchestrator.soul.includes("save_test_code"),
  "orchestrator soul must describe on-demand native subagents and in-loop heal",
);
assert(
  defaultOrchestrator.tools.includes("create_test_cases") &&
    defaultOrchestrator.tools.includes("update_test_cases") &&
    defaultOrchestrator.tools.includes("record_inventory") &&
    defaultOrchestrator.tools.includes("record_behaviors") &&
    defaultOrchestrator.tools.includes("record_cleanup") &&
    defaultOrchestrator.tools.includes("get_test_design_status") &&
    defaultOrchestrator.tools.includes("get_coverage_snapshot") &&
    defaultOrchestrator.tools.includes("save_test_code") &&
    defaultOrchestrator.tools.includes("propose_project_memory") &&
    defaultOrchestrator.tools.includes("write_exploration_notes") &&
    defaultOrchestrator.tools.includes("read_exploration_notes") &&
    !defaultOrchestrator.tools.includes("bash"),
  "orchestrator must own case/test-design/notes/heal tools without shell access",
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
    defaultOrchestrator.tools.includes("propose_project_memory"),
  "orchestrator must own project memory read/write/propose tools",
);

for (const specialist of defaultChildren) {
  const prompt = buildSystemPrompt({ definition: specialist });
  assert(
    prompt.startsWith(specialist.soul),
    `default specialist ${specialist.key} prompt drifted from its soul`,
  );
}
assert(
  !defaultChildren.some((child) => child.key === "generator"),
  "test-generation orchestrator must not discover execution generator",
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
  "execution orchestrator must discover execution page-scout + code-exporter",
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

for (const [key, label] of [
  [NATURAL_LANGUAGE_TEST_CASES, "natural-language-test-cases"],
  [PLAYWRIGHT_PYTHON_TEST_SCRIPTS, "playwright-python-test-scripts"],
  [WEB_APP_EXPLORATION, "web-app-exploration"],
  [BEHAVIOR_PROBING, "behavior-probing"],
  [COVERAGE_AUDIT, "coverage-audit"],
  [LIVE_PAGE_RECONNAISSANCE, "live-page-reconnaissance"],
  [RUNTIME_BROWSER_EXECUTION, "runtime-browser-execution"],
] as const) {
  assert(loadSkillText(key), `${label} skill failed to load`);
}
assert(
  loadSkillText(WEB_APP_EXPLORATION)!.includes("record_inventory") &&
    loadSkillText(WEB_APP_EXPLORATION)!.includes("capabilities"),
  "exploration skill must document inventory and capability discovery",
);
assert(
  loadSkillText(BEHAVIOR_PROBING)!.includes("record_behaviors") &&
    loadSkillText(BEHAVIOR_PROBING)!.includes("cleanup") &&
    loadSkillText(BEHAVIOR_PROBING)!.includes("Purge"),
  "behavior-probing skill must document evidence and cleanup gate",
);
assert(
  loadSkillText(NATURAL_LANGUAGE_TEST_CASES)!.includes("通过标准（What counts as a pass）") &&
    loadSkillText(NATURAL_LANGUAGE_TEST_CASES)!.includes("behaviorRefs") &&
    loadSkillText(NATURAL_LANGUAGE_TEST_CASES)!.includes("清理"),
  "natural-language test case skill must carry pass criterion, traceability and cleanup contracts",
);
assert(
  loadSkillText(COVERAGE_AUDIT)!.includes("get_test_design_status") &&
    loadSkillText(COVERAGE_AUDIT)!.includes("uncoveredBehaviors") &&
    loadSkillText(COVERAGE_AUDIT)!.includes("通过标准（What counts as a pass）"),
  "coverage-audit skill must audit behavior coverage and pass criteria",
);
assert(
  skillsForAgentKey("orchestrator").includes(WEB_APP_EXPLORATION) &&
    skillsForAgentKey("orchestrator").includes(BEHAVIOR_PROBING) &&
    skillsForAgentKey("orchestrator").includes(NATURAL_LANGUAGE_TEST_CASES) &&
    skillsForAgentKey("orchestrator").includes(COVERAGE_AUDIT),
  "single-agent orchestrator is missing exploration/probing/case/audit skills",
);
assert(
  skillPathsForAgentKey("orchestrator").length === 4 &&
    skillPathsForAgentKey("executor").length === 1 &&
    skillPathsForAgentKey("code-exporter").length === 1 &&
    skillPathsForAgentKey("page-scout").length === 1,
  "skill paths per agent drifted",
);
assert(
  skillsForAgentKey("executor").includes(RUNTIME_BROWSER_EXECUTION) &&
    skillsForAgentKey("code-exporter").includes(PLAYWRIGHT_PYTHON_TEST_SCRIPTS) &&
    skillsForAgentKey("page-scout").includes(LIVE_PAGE_RECONNAISSANCE),
  "execution specialist skill bindings drifted",
);

for (const [key, tools] of Object.entries(DEFAULT_SPECIALIST_TOOLS)) {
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

const provider = resolveLlmProvider();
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
