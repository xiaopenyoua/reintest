/**
 * Runtime exploration budget for specialist subagents (optimization #004/#15).
 *
 * Defaults (validated by the offline experiment):
 *   discovery: 900s timeout, 810s soft deadline, 300 exploration calls
 *              (warn at ~66%), 30s wrap-up window after finalize deadline.
 *              Safe-write behavior verification (create/verify/cleanup) needs
 *              more room than a static page sweep.
 *   planner:   420s timeout, 360s soft deadline, 90 exploration calls.
 *   healer:               120s timeout, 96s soft deadline, 20 exploration calls
 *                        (warn at 15), 12s wrap-up window.
 * Custom agents get soft/grace behavior but no hard exploration call cap.
 */

export class BudgetConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetConfigError";
  }
}

export const WRAP_UP_TOOLS = new Set([
  "write_project_memory",
  "write_project_context",
  "delete_project_memory",
  "save_evidence_brief",
  "get_evidence_brief",
  "record_inventory",
  "record_behaviors",
  "record_cleanup",
  "get_test_design_status",
  "propose_project_memory",
  "update_test_cases",
  "create_test_cases",
  "save_test_code",
  "declare_evidence_gap",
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
  "read_web_page",
  "glob",
  "get_repo_info",
  "get_repo_summary",
  "get_project_info",
  "get_environment_info",
  "get_project_context",
  "get_test_plan",
  "get_run_context",
  "list_project_memory",
  "read_project_memory",
  "list_test_cases",
  "list_test_runs",
  "get_test_run",
  "get_test_case",
  "get_test_case_code",
  "get_test_case_result",
  "get_coverage_snapshot",
  "verify_page_facts",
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
  env: Record<string, string | undefined> = process.env,
): BudgetConfig {
  const isHealer = agentKey === "healer";
  const isPlanner = agentKey === "planner";
  const isOrchestrator = agentKey === "orchestrator";
  const isBuiltinExplorer = agentKey === "discovery" || agentKey === "planner";
  // Planner writes complete, evidence-backed coverage matrices; on rich apps a
  // single proposal with 20–40 cases takes several minutes to generate, so it
  // needs a larger generation budget than breadth-first discovery.
  const isDiscovery = agentKey === "discovery";
  const isQuickSpecialist =
    agentKey === "requirements-analyst" ||
    agentKey === "coverage-reviewer" ||
    agentKey === "diagnostician" ||
    agentKey === "data-designer";
  const timeoutMs = isOrchestrator
    ? parseEnvInt(
        "AGENT_ORCHESTRATOR_TIMEOUT_MS",
        env.AGENT_ORCHESTRATOR_TIMEOUT_MS,
        0,
        { allowZero: true },
      )
    : isHealer
      ? parseEnvInt("AGENT_HEALER_TIMEOUT_MS", env.AGENT_HEALER_TIMEOUT_MS, 120_000)
      : isPlanner
        ? parseEnvInt("AGENT_PLANNER_TIMEOUT_MS", env.AGENT_PLANNER_TIMEOUT_MS, 420_000)
        : isDiscovery
          ? parseEnvInt(
              "AGENT_SPECIALIST_TIMEOUT_MS",
              env.AGENT_SPECIALIST_TIMEOUT_MS,
              0,
              { allowZero: true },
            )
          : isQuickSpecialist
            ? parseEnvInt(
                "AGENT_SPECIALIST_TIMEOUT_MS",
                env.AGENT_SPECIALIST_TIMEOUT_MS,
                180_000,
              )
            : parseEnvInt(
                "AGENT_SPECIALIST_TIMEOUT_MS",
                env.AGENT_SPECIALIST_TIMEOUT_MS,
                300_000,
              );
  // Discovery gets a longer wrap-up gap (90s) after its soft warning so it can
  // save/update the Evidence Brief and finish normally instead of being cut
  // off as a timeout (which makes the orchestrator delegate it again).
  const hasTimeLimit = timeoutMs > 0;
  const defaultSoft = isDiscovery || isOrchestrator
    ? Math.max(0, timeoutMs - 90_000)
    : isBuiltinExplorer
      ? Math.max(0, timeoutMs - 60_000)
      : isHealer
        ? Math.max(0, timeoutMs - 24_000)
        : Math.max(0, Math.floor(timeoutMs * 0.8));
  const softDeadlineMs = hasTimeLimit
    ? Math.min(
        timeoutMs,
        parseEnvInt("AGENT_BUDGET_SOFT_MS", env.AGENT_BUDGET_SOFT_MS, defaultSoft, {
          allowZero: true,
        }),
      )
    : 0;
  const defaultGrace = isDiscovery || isOrchestrator
    ? Math.min(30_000, Math.floor(timeoutMs * 0.1))
    : isBuiltinExplorer
      ? 30_000
      : isHealer
        ? 12_000
        : Math.min(15_000, Math.floor(timeoutMs * 0.1));
  const summaryGraceMs = hasTimeLimit
    ? Math.min(
        Math.max(0, timeoutMs - softDeadlineMs),
        parseEnvInt(
          "AGENT_BUDGET_SUMMARY_GRACE_MS",
          env.AGENT_BUDGET_SUMMARY_GRACE_MS,
          defaultGrace,
          { allowZero: true },
        ),
      )
    : 0;
  const maxExplorationCalls = isOrchestrator
    ? parseEnvInt(
        "AGENT_BUDGET_MAX_EXPLORATION_CALLS_ORCHESTRATOR",
        env.AGENT_BUDGET_MAX_EXPLORATION_CALLS_ORCHESTRATOR,
        400,
        { allowZero: true },
      )
    : isBuiltinExplorer
      ? parseEnvInt(
          "AGENT_BUDGET_MAX_EXPLORATION_CALLS",
          env.AGENT_BUDGET_MAX_EXPLORATION_CALLS,
          isDiscovery ? 300 : 90,
        )
      : isHealer
        ? parseEnvInt(
            "AGENT_BUDGET_MAX_EXPLORATION_CALLS",
            env.AGENT_BUDGET_MAX_EXPLORATION_CALLS,
            20,
          )
        : parseEnvInt(
            "AGENT_BUDGET_MAX_EXPLORATION_CALLS_CUSTOM",
            env.AGENT_BUDGET_MAX_EXPLORATION_CALLS_CUSTOM,
            0,
            { allowZero: true },
          );
  const warnExplorationCalls = isOrchestrator
    ? maxExplorationCalls > 0
      ? Math.floor(maxExplorationCalls * 0.66)
      : 0
    : isBuiltinExplorer
      ? Math.floor(maxExplorationCalls * 0.66)
      : isHealer
        ? 15
        : maxExplorationCalls > 0
          ? Math.floor(maxExplorationCalls * 0.66)
          : 0;
  return {
    agentKey,
    enabled: env.AGENT_BUDGET_DISABLED === "1" ? false : true,
    timeoutMs,
    softDeadlineMs,
    warnRemainingMs: 60_000,
    warnExplorationCalls,
    maxExplorationCalls,
    summaryGraceMs,
    finalizeAtMs: hasTimeLimit
      ? summaryGraceMs > 0
        ? timeoutMs - summaryGraceMs
        : timeoutMs
      : 0,
  };
}

export type BudgetHit = "none" | "timeout" | "exploration_calls";

export interface BudgetTrackerPort {
  steer: (text: string) => Promise<void> | void;
  emit: (type: string, payload: Record<string, unknown>) => void;
  now?: () => number;
}

/** Mutable per-run budget tracker shared by run.ts and the tool gate. */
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
  private softWarned = false;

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

  /** Schedule the soft-deadline steer warning; returns a cleanup function. */
  startSoftTimer(): () => void {
    if (!this.config.enabled || this.config.softDeadlineMs <= 0) {
      return () => undefined;
    }
    const delay = Math.max(0, this.config.softDeadlineMs);
    const timer = setTimeout(() => {
      if (this.softWarned || this.budgetHit !== "none") return;
      this.softWarned = true;
      const remaining = this.remainingMs();
      const remainingText = Number.isFinite(remaining)
        ? `剩余约 ${Math.round(remaining / 1000)} 秒`
        : "无固定时间上限";
      const message =
        this.agentKey === "discovery"
          ? `探索时间预算提醒：已用约 ${Math.round(delay / 1000)} 秒，${remainingText}。请优先清理本轮创建的自建测试数据（先删依赖记录再删前置记录），然后立即保存 Evidence Brief / 写入关键项目记忆，并输出总结。`
          : `探索时间预算提醒：已用约 ${Math.round(delay / 1000)} 秒，${remainingText}。请尽快保存 Evidence Brief / 写入关键项目记忆，并准备输出总结。`;
      void Promise.resolve(this.port.steer(message)).catch(() => undefined);
      this.port.emit("agent_budget_warn", {
        agentKey: this.agentKey,
        kind: "time",
        elapsedMs: this.elapsedMs(),
        softDeadlineMs: this.config.softDeadlineMs,
        message,
      });
    }, delay);
    timer.unref?.();
    return () => clearTimeout(timer);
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
            "停止探索：立即用 record_behaviors / record_cleanup / get_test_design_status 固化已有行为证据与清理状态（或保存 Evidence Brief），写入关键项目记忆（write_project_memory），并输出已有事实、未验证项与总结。",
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
      const message = `探索调用已用 ${this.explorationCalls}/${this.config.maxExplorationCalls} 次，接近上限；请开始收敛范围并准备保存 Evidence Brief 与总结。`;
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
      softDeadlineMs: this.config.softDeadlineMs,
      maxExplorationCalls: this.config.maxExplorationCalls,
      summaryGraceMs: this.config.summaryGraceMs,
      elapsedMs: this.elapsedMs(),
      totalToolCalls: this.totalToolCalls,
      explorationCalls: this.explorationCalls,
      wrapUpCalls: this.wrapUpCalls,
      blockedCalls: this.blockedCalls,
      skillReads: this.skillReads,
      budgetHit: this.budgetHit,
      softWarned: this.softWarned,
      callWarned: this.callWarned,
    };
  }
}
