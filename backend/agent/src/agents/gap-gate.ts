/**
 * Planner re-exploration budget + evidence-gap protocol (#18 / optimization 004).
 *
 * The Planner reads the Evidence Brief first. When it still needs to observe
 * pages or files, it must declare an evidence gap; a deterministic tool gate
 * bounds per-gap and per-run exploration. Mode is controlled by
 * AGENT_PLANNER_GAP_PROTOCOL = off | audit | enforce (default audit: counts and
 * records but never blocks until live behavior has been verified).
 */

export type GapProtocolMode = "off" | "audit" | "enforce";

export type GapKind =
  | "brief_missing"
  | "brief_unverified"
  | "brief_conflict"
  | "assertion_target_unverified";

export const GAP_KINDS: GapKind[] = [
  "brief_missing",
  "brief_unverified",
  "brief_conflict",
  "assertion_target_unverified",
];

export const REEXPLORE_TOOLS = new Set([
  "browser",
  "workspace_sync",
  "read",
  "grep",
  "find",
  "ls",
  "bash",
  "verify_page_facts",
]);

export interface PlannerGapConfig {
  maxRunCalls: number;
  maxRunMs: number;
  gapMaxCalls: number;
  gapMaxBrowser: number;
  mode: GapProtocolMode;
}

export function resolveGapProtocolMode(
  env: Record<string, string | undefined> = process.env,
): GapProtocolMode {
  const raw = (env.AGENT_PLANNER_GAP_PROTOCOL ?? "enforce").trim().toLowerCase();
  // Default enforce: the planner reads the Evidence Brief first and may only
  // re-explore through declared, bounded evidence gaps (prevents browser
  // probing loops that exhaust the planner budget before case generation).
  if (raw === "off" || raw === "audit" || raw === "enforce") return raw;
  console.warn(
    `[agent] unknown AGENT_PLANNER_GAP_PROTOCOL="${raw}", falling back to audit`,
  );
  return "enforce";
}

function parsePositiveInt(
  name: string,
  raw: string | undefined,
  fallback: number,
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim()) || Number(raw) <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return Number(raw);
}

export function resolveGapConfig(
  env: Record<string, string | undefined> = process.env,
): PlannerGapConfig {
  return {
    mode: resolveGapProtocolMode(env),
    maxRunCalls: parsePositiveInt(
      "AGENT_PLANNER_GAP_MAX_CALLS",
      env.AGENT_PLANNER_GAP_MAX_CALLS,
      20,
    ),
    maxRunMs: parsePositiveInt(
      "AGENT_PLANNER_GAP_MAX_MS",
      env.AGENT_PLANNER_GAP_MAX_MS,
      90_000,
    ),
    gapMaxCalls: parsePositiveInt(
      "AGENT_PLANNER_GAP_GAP_CALLS",
      env.AGENT_PLANNER_GAP_GAP_CALLS,
      6,
    ),
    gapMaxBrowser: parsePositiveInt(
      "AGENT_PLANNER_GAP_GAP_BROWSER",
      env.AGENT_PLANNER_GAP_GAP_BROWSER,
      4,
    ),
  };
}

export interface GapTarget {
  kind: "url" | "route" | "file" | "search";
  value: string;
}

export interface GapDeclarationInput {
  kind: GapKind;
  question: string;
  target: GapTarget;
  caseIntent?: string | null;
  reason: string;
  briefRef?: string | null;
  requestedBudget?: { toolCalls?: number; browserActions?: number };
}

export interface GapRecord {
  gapId: string;
  kind: GapKind;
  question: string;
  target: GapTarget;
  caseIntent: string | null;
  reason: string;
  briefRef: string | null;
  requestedBudget: { toolCalls?: number; browserActions?: number } | null;
  outcome: "verified" | "still_unverified" | "blocked" | "unresolved" | "superseded" | null;
  conclusion: string | null;
  usedCalls: number;
  usedBrowser: number;
  startedAtMs: number;
  finishedAtMs: number | null;
  declaredBy: "agent" | "implicit";
}

export interface GapGateToolDecision {
  block: true;
  reason: string;
  terminate: false;
}

type EmitEvent = (type: string, payload: Record<string, unknown>) => void;

export class PlannerGapGate {
  readonly agentRunId: string;
  readonly sessionId: string;
  readonly agentKey: string;
  readonly config: PlannerGapConfig;
  private readonly emit: EmitEvent;
  private readonly startedAtMs: number;
  private readonly gaps: GapRecord[] = [];
  private currentGap: GapRecord | null = null;
  private workspaceSyncCount = 0;
  private runCalls = 0;
  private runBrowser = 0;
  private blockedCalls = 0;
  private skillReads = 0;
  private finished = false;

  constructor(input: {
    agentRunId: string;
    sessionId: string;
    agentKey: string;
    config: PlannerGapConfig;
    emit: EmitEvent;
    startedAtMs?: number;
  }) {
    this.agentRunId = input.agentRunId;
    this.sessionId = input.sessionId;
    this.agentKey = input.agentKey;
    this.config = input.config;
    this.emit = input.emit;
    this.startedAtMs = input.startedAtMs ?? Date.now();
  }

  private elapsedMs(): number {
    return Math.max(0, Date.now() - this.startedAtMs);
  }

  private remainingSummary() {
    return {
      runCalls: Math.max(0, this.config.maxRunCalls - this.runCalls),
      runMs: Math.max(0, this.config.maxRunMs - this.elapsedMs()),
      gapCalls: this.currentGap
        ? Math.max(0, this.config.gapMaxCalls - this.currentGap.usedCalls)
        : this.config.gapMaxCalls,
      gapBrowser: this.currentGap
        ? Math.max(0, this.config.gapMaxBrowser - this.currentGap.usedBrowser)
        : this.config.gapMaxBrowser,
    };
  }

  private block(
    error: string,
    message: string,
    nextAction: string,
    toolName: string,
  ): GapGateToolDecision {
    this.blockedCalls += 1;
    const decision = {
      block: true as const,
      reason: JSON.stringify({
        error,
        message,
        nextAction,
        remaining: this.remainingSummary(),
      }),
      terminate: false as const,
    };
    this.emit("planner_gap_blocked", {
      agentRunId: this.agentRunId,
      toolName,
      error,
      mode: this.config.mode,
      atMs: this.elapsedMs(),
    });
    return decision;
  }

  gate(
    toolName: string,
    input: unknown,
  ): GapGateToolDecision | undefined {
    if (this.config.mode === "off" || this.agentKey !== "planner") return undefined;
    if (!REEXPLORE_TOOLS.has(toolName)) return undefined;
    const record = (input ?? {}) as Record<string, unknown>;
    if (toolName === "read") {
      const path = String(record.path ?? "").toLowerCase();
      if (
        path.includes("skill.md") ||
        path.includes("/skills/") ||
        path.includes(".reintest/briefs/")
      ) {
        this.skillReads += 1;
        return undefined;
      }
    }
    if (toolName === "workspace_sync") {
      this.workspaceSyncCount += 1;
      // The first sync is environment preparation, not gap exploration.
      if (this.workspaceSyncCount === 1) return undefined;
    }

    if (this.config.mode === "enforce") {
      if (this.runCalls >= this.config.maxRunCalls) {
        return this.block(
          "reexplore_budget_exhausted",
          `Re-exploration call budget exhausted (${this.config.maxRunCalls} calls).`,
          "Stop probing and submit your cases with the evidence you already have (mark gaps in description/unverified).",
          toolName,
        );
      }
      if (this.elapsedMs() > this.config.maxRunMs) {
        return this.block(
          "reexplore_budget_exhausted",
          `Re-exploration time budget exhausted (${this.config.maxRunMs}ms).`,
          "Stop probing and submit your cases with the evidence you already have.",
          toolName,
        );
      }
      if (!this.currentGap) {
        return this.block(
          "gap_required",
          "Before using browser/read/grep/find/ls/verify_page_facts to re-explore, declare an evidence gap.",
          "Call declare_evidence_gap{kind,question,target,reason} first, then perform the minimum probes for that gap.",
          toolName,
        );
      }
      if (this.currentGap.usedCalls >= this.config.gapMaxCalls) {
        return this.block(
          "gap_budget_exhausted",
          `This evidence gap already used ${this.currentGap.usedCalls}/${this.config.gapMaxCalls} calls.`,
          "Close this gap and either declare a new distinct gap or submit cases now.",
          toolName,
        );
      }
      if (
        toolName === "browser" &&
        this.currentGap.usedBrowser >= this.config.gapMaxBrowser
      ) {
        return this.block(
          "gap_browser_budget_exhausted",
          `This evidence gap already used ${this.currentGap.usedBrowser}/${this.config.gapMaxBrowser} browser actions.`,
          "Use verify_page_facts or submit cases with current evidence.",
          toolName,
        );
      }
    }

    this.runCalls += 1;
    if (toolName === "browser") this.runBrowser += 1;
    if (this.currentGap) {
      this.currentGap.usedCalls += 1;
      if (toolName === "browser") this.currentGap.usedBrowser += 1;
    }
    return undefined;
  }

  declare(input: GapDeclarationInput): Record<string, unknown> {
    const now = Date.now();
    if (this.currentGap && this.currentGap.outcome === null) {
      this.currentGap.outcome = "superseded";
      this.currentGap.finishedAtMs = now;
      this.emit("planner_gap_finished", {
        gapId: this.currentGap.gapId,
        agentRunId: this.agentRunId,
        outcome: "superseded",
        usedCalls: this.currentGap.usedCalls,
        usedBrowser: this.currentGap.usedBrowser,
      });
    }
    const gap: GapRecord = {
      gapId: `gap_${this.gaps.length + 1}`,
      kind: input.kind,
      question: input.question.trim(),
      target: input.target,
      caseIntent: input.caseIntent?.trim() || null,
      reason: input.reason.trim(),
      briefRef: input.briefRef?.trim() || null,
      requestedBudget: input.requestedBudget ?? null,
      outcome: null,
      conclusion: null,
      usedCalls: 0,
      usedBrowser: 0,
      startedAtMs: now,
      finishedAtMs: null,
      declaredBy: "agent",
    };
    this.gaps.push(gap);
    this.currentGap = gap;
    this.emit("planner_gap_declared", {
      gapId: gap.gapId,
      agentRunId: this.agentRunId,
      kind: gap.kind,
      question: gap.question,
      target: gap.target,
      caseIntent: gap.caseIntent,
      reason: gap.reason,
      briefRef: gap.briefRef,
      mode: this.config.mode,
    });
    return {
      ok: true,
      gapId: gap.gapId,
      mode: this.config.mode,
      remaining: this.remainingSummary(),
      note: "Perform the minimum probes for this gap, then submit cases. Declaring a new gap closes this one.",
    };
  }

  finish(): Record<string, unknown> {
    if (this.finished) return { alreadyFinished: true };
    this.finished = true;
    const now = Date.now();
    if (this.currentGap && this.currentGap.outcome === null) {
      this.currentGap.outcome = "unresolved";
      this.currentGap.finishedAtMs = now;
      this.emit("planner_gap_finished", {
        gapId: this.currentGap.gapId,
        agentRunId: this.agentRunId,
        outcome: "unresolved",
        usedCalls: this.currentGap.usedCalls,
        usedBrowser: this.currentGap.usedBrowser,
      });
    }
    const summary = {
      agentRunId: this.agentRunId,
      mode: this.config.mode,
      durationMs: this.elapsedMs(),
      runCalls: this.runCalls,
      runBrowser: this.runBrowser,
      blockedCalls: this.blockedCalls,
      skillReads: this.skillReads,
      gaps: this.gaps.map((gap) => ({
        gapId: gap.gapId,
        kind: gap.kind,
        question: gap.question,
        target: gap.target,
        outcome: gap.outcome,
        usedCalls: gap.usedCalls,
        usedBrowser: gap.usedBrowser,
      })),
    };
    this.emit("planner_run_summary", summary);
    return summary;
  }

  snapshot(): Record<string, unknown> {
    return {
      mode: this.config.mode,
      runCalls: this.runCalls,
      blockedCalls: this.blockedCalls,
      gaps: this.gaps.length,
    };
  }
}

const gateRegistry = new Map<string, PlannerGapGate>();

export function registerPlannerGapGate(
  agentRunId: string,
  gate: PlannerGapGate,
): void {
  gateRegistry.set(agentRunId, gate);
}

export function unregisterPlannerGapGate(agentRunId: string): void {
  gateRegistry.delete(agentRunId);
}

export function getPlannerGapGate(agentRunId: string | null | undefined) {
  return agentRunId ? gateRegistry.get(agentRunId) ?? null : null;
}
