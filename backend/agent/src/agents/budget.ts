/**
 * Runtime exploration budget for the generation orchestrator.
 *
 * The orchestrator has no hard wall-clock timeout by default; it has a soft
 * exploration-call cap (steer warnings near the limit, hard cap at the limit)
 * while wrap-up tools (state recording, cleanup, case proposals, memory
 * writes) remain allowed.
 */

export class BudgetConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetConfigError";
  }
}

export const WRAP_UP_TOOLS = new Set([
  "write_project_memory",
  "delete_project_memory",
  "record_inventory",
  "record_behaviors",
  "record_cleanup",
  "record_understanding",
  "get_test_design_status",
  "propose_project_memory",
  "update_test_cases",
  "create_test_cases",
  "save_test_code",
  "write_exploration_notes",
  "read_exploration_notes",
]);

const EXPLORATION_EXACT = new Set([
  "browser",
  "workspace_sync",
  "read",
  "grep",
  "find",
  "ls",
  "bash",
  "get_repo_info",
  "get_project_info",
  "get_environment_info",
  "list_project_memory",
  "read_project_memory",
  "list_test_cases",
  "list_test_runs",
  "get_test_run",
  "get_test_case",
  "get_test_case_code",
  "get_test_case_result",
  "get_coverage_snapshot",
]);

const EXPLORATION_PREFIXES = ["browser_", "gitea_", "get_repo_"];

export function isWrapUpTool(toolName: string): boolean {
  return WRAP_UP_TOOLS.has(toolName);
}

export function isExplorationTool(toolName: string): boolean {
  if (isWrapUpTool(toolName)) return false;
  if (EXPLORATION_EXACT.has(toolName)) return true;
  return EXPLORATION_PREFIXES.some((prefix) => toolName.startsWith(prefix));
}

export interface BudgetConfig {
  agentKey: string;
  enabled: boolean;
  timeoutMs: number;
  softDeadlineMs: number;
  warnRemainingMs: number;
  warnExplorationCalls: number;
  maxExplorationCalls: number; // 0 = hard cap disabled
  summaryGraceMs: number;
  finalizeAtMs: number;
}

function parseEnvInt(
  name: string,
  raw: string | undefined,
  fallback: number,
  opts: { allowZero?: boolean } = {},
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) {
    throw new BudgetConfigError(`${name} must be a non-negative integer, got "${raw}"`);
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value)) {
    throw new BudgetConfigError(`${name} is too large: "${raw}"`);
  }
  if (value === 0 && !opts.allowZero) {
    throw new BudgetConfigError(`${name} must be > 0`);
  }
  return value;
}

export function resolveBudgetConfig(
  agentKey: string,
  envMap: Record<string, string | undefined> = process.env,
): BudgetConfig {
  const isOrchestrator = agentKey === "orchestrator";
  const timeoutMs = isOrchestrator
    ? parseEnvInt(
        "AGENT_ORCHESTRATOR_TIMEOUT_MS",
        envMap.AGENT_ORCHESTRATOR_TIMEOUT_MS,
        0,
        { allowZero: true },
      )
    : parseEnvInt(
        "AGENT_SPECIALIST_TIMEOUT_MS",
        envMap.AGENT_SPECIALIST_TIMEOUT_MS,
        0,
        { allowZero: true },
      );
  const maxExplorationCalls = isOrchestrator
    ? parseEnvInt(
        "AGENT_BUDGET_MAX_EXPLORATION_CALLS_ORCHESTRATOR",
        envMap.AGENT_BUDGET_MAX_EXPLORATION_CALLS_ORCHESTRATOR,
        400,
        { allowZero: true },
      )
    : parseEnvInt(
        "AGENT_BUDGET_MAX_EXPLORATION_CALLS_CUSTOM",
        envMap.AGENT_BUDGET_MAX_EXPLORATION_CALLS_CUSTOM,
        0,
        { allowZero: true },
      );
  return {
    agentKey,
    enabled: envMap.AGENT_BUDGET_DISABLED === "1" ? false : true,
    timeoutMs,
    softDeadlineMs: 0,
    warnRemainingMs: 60_000,
    warnExplorationCalls:
      maxExplorationCalls > 0 ? Math.floor(maxExplorationCalls * 0.66) : 0,
    maxExplorationCalls,
    summaryGraceMs: 0,
    finalizeAtMs: 0,
  };
}

export type BudgetHit = "none" | "timeout" | "exploration_calls";

export interface BudgetTrackerPort {
  steer: (text: string) => Promise<void> | void;
  emit: (type: string, payload: Record<string, unknown>) => void;
  now?: () => number;
}

export class BudgetTracker {
  readonly config: BudgetConfig;
  readonly agentKey: string;
  private readonly port: BudgetTrackerPort;
  private readonly startedAtMs: number;
  totalToolCalls = 0;
  explorationCalls = 0;
  wrapUpCalls = 0;
  blockedCalls = 0;
  skillReads = 0;
  budgetHit: BudgetHit = "none";
  private callWarned = false;

  constructor(config: BudgetConfig, port: BudgetTrackerPort) {
    this.config = config;
    this.agentKey = config.agentKey;
    this.port = port;
    this.startedAtMs = (port.now ?? Date.now)();
  }

  private now(): number {
    return (this.port.now ?? Date.now)();
  }

  elapsedMs(): number {
    return Math.max(0, this.now() - this.startedAtMs);
  }

  remainingMs(): number {
    if (this.config.timeoutMs <= 0) return Number.POSITIVE_INFINITY;
    return Math.max(0, this.config.timeoutMs - this.elapsedMs());
  }

  startSoftTimer(): () => void {
    return () => undefined;
  }

  gate(
    toolName: string,
    input?: unknown,
  ): { block: true; reason: string; terminate: false } | undefined {
    if (!this.config.enabled) return undefined;
    if (toolName === "read") {
      const path = String((input as Record<string, unknown> | undefined)?.path ?? "");
      if (path.toLowerCase().includes("skill.md")) {
        this.skillReads += 1;
        return undefined;
      }
    }
    this.totalToolCalls += 1;
    if (isWrapUpTool(toolName)) {
      this.wrapUpCalls += 1;
      return undefined;
    }
    if (!isExplorationTool(toolName)) return undefined;
    if (
      this.config.maxExplorationCalls > 0 &&
      this.explorationCalls >= this.config.maxExplorationCalls
    ) {
      this.blockedCalls += 1;
      this.budgetHit = "exploration_calls";
      this.port.emit("agent_budget_blocked", {
        agentKey: this.agentKey,
        toolName,
        explorationCalls: this.explorationCalls,
        maxExplorationCalls: this.config.maxExplorationCalls,
        elapsedMs: this.elapsedMs(),
      });
      return {
        block: true,
        terminate: false,
        reason: JSON.stringify({
          error: "exploration_budget_exhausted",
          message: `探索工具调用已达上限（${this.config.maxExplorationCalls} 次），不能再继续打开页面或读取文件。`,
          nextAction:
            "停止探索：立即用 record_behaviors / record_cleanup / record_understanding / get_test_design_status 固化已有行为证据、清理状态与理解结论，写入关键项目记忆，并输出已有事实、未验证项与总结。",
          explorationCalls: this.explorationCalls,
        }),
      };
    }
    this.explorationCalls += 1;
    if (
      this.config.warnExplorationCalls > 0 &&
      this.explorationCalls === this.config.warnExplorationCalls &&
      !this.callWarned
    ) {
      this.callWarned = true;
      const message = `探索调用已用 ${this.explorationCalls}/${this.config.maxExplorationCalls} 次，接近上限；请开始收敛范围并准备固化状态与总结。`;
      void Promise.resolve(this.port.steer(message)).catch(() => undefined);
      this.port.emit("agent_budget_warn", {
        agentKey: this.agentKey,
        kind: "exploration_calls",
        explorationCalls: this.explorationCalls,
        maxExplorationCalls: this.config.maxExplorationCalls,
        message,
      });
    }
    return undefined;
  }

  markTimeout(): void {
    if (this.budgetHit === "none") this.budgetHit = "timeout";
  }

  snapshot(): Record<string, unknown> {
    return {
      agentKey: this.agentKey,
      enabled: this.config.enabled,
      timeoutMs: this.config.timeoutMs,
      maxExplorationCalls: this.config.maxExplorationCalls,
      elapsedMs: this.elapsedMs(),
      totalToolCalls: this.totalToolCalls,
      explorationCalls: this.explorationCalls,
      wrapUpCalls: this.wrapUpCalls,
      blockedCalls: this.blockedCalls,
      skillReads: this.skillReads,
      budgetHit: this.budgetHit,
      callWarned: this.callWarned,
    };
  }
}
