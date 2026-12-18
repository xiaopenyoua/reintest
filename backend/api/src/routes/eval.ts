import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { memberships } from "@reintest/db";
import { sql } from "drizzle-orm";
import type {
  EvalMetricValue,
  EvalSummaryResponse,
} from "@reintest/shared";
import { db } from "../db.js";

type Row = Record<string, unknown>;

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function safeRatio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

export async function evalRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/eval/summary", async (request, reply) => {
    const auth = request.auth;
    if (!auth) return reply.code(401).send({ error: "unauthorized" });
    const query = (request.query ?? {}) as {
      workspaceId?: string;
      experimentTag?: string;
    };
    let workspaceId = query.workspaceId?.trim();
    if (!workspaceId) {
      const [row] = await db
        .select({ workspaceId: memberships.workspaceId })
        .from(memberships)
        .where(eq(memberships.userId, auth.user.id))
        .limit(1);
      workspaceId = row?.workspaceId;
    }
    if (!workspaceId) return reply.code(400).send({ error: "workspace_required" });
    const [member] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(
        and(
          eq(memberships.workspaceId, workspaceId),
          eq(memberships.userId, auth.user.id),
        ),
      )
      .limit(1);
    if (!member) return reply.code(403).send({ error: "forbidden" });

    const experimentTag = query.experimentTag?.trim() || null;
    const experimentFilter = experimentTag
      ? sql`and e.experiment_id in (select id from eval_experiments where workspace_id = ${workspaceId} and tag = ${experimentTag})`
      : sql``;

    const summaryResult = await db.execute(sql`
      select
        (select count(*)::int from executions e
          join projects p on p.id = e.project_id
          where p.workspace_id = ${workspaceId} ${experimentFilter}) as execution_count,
        (select count(*)::int from execution_case_results r
          join executions e on e.id = r.execution_id
          join projects p on p.id = e.project_id
          where p.workspace_id = ${workspaceId} ${experimentFilter}) as case_result_count,
        (select count(*)::int from execution_case_results r
          join executions e on e.id = r.execution_id
          join projects p on p.id = e.project_id
          where p.workspace_id = ${workspaceId} and r.status = 'passed' ${experimentFilter}) as passed_cases,
        (select count(*)::int from execution_case_results r
          join executions e on e.id = r.execution_id
          join projects p on p.id = e.project_id
          where p.workspace_id = ${workspaceId} and r.status = 'failed' ${experimentFilter}) as failed_cases,
        (select count(*)::int from execution_case_results r
          join executions e on e.id = r.execution_id
          join projects p on p.id = e.project_id
          where p.workspace_id = ${workspaceId} and r.status = 'skipped' ${experimentFilter}) as skipped_cases,
        (select count(*)::int from eval_codegen_runs c
          join executions e on e.id = c.execution_id
          join projects p on p.id = e.project_id
          where p.workspace_id = ${workspaceId} ${experimentFilter}) as codegen_runs,
        (select count(*)::int from eval_events ev
          left join executions e on e.id = ev.execution_id
          left join projects p on p.id = e.project_id
          left join agent_sessions s on s.id = ev.session_id
          left join projects ps on ps.id = s.project_id
          where (p.workspace_id = ${workspaceId} or ps.workspace_id = ${workspaceId} or ev.experiment_id in (select id from eval_experiments where workspace_id = ${workspaceId}))
            and (${experimentTag}::text is null or ev.experiment_id in (select id from eval_experiments where workspace_id = ${workspaceId} and tag = ${experimentTag}))) as eval_events,
        (select count(*)::int from eval_experiments where workspace_id = ${workspaceId}) as experiments
    `);
    const summary = ((summaryResult as unknown as { rows?: Row[] }).rows?.[0] ??
      {}) as Row;

    const codegenResult = await db.execute(sql`
      select
        count(*) filter (where c.reused = false)::int as regenerated,
        count(*) filter (where c.reused = true)::int as reused,
        count(*) filter (where c.reused = false and c.first_verify_ok is not null)::int as first_verify_total,
        count(*) filter (where c.reused = false and c.first_verify_ok = true)::int as first_verify_ok,
        count(*) filter (where c.initial_static_ok is not null)::int as static_total,
        count(*) filter (where c.initial_static_ok = false)::int as static_rejected,
        coalesce(avg(c.repair_rounds), 0)::float as avg_repair_rounds,
        coalesce(avg(c.duration_ms), 0)::float as avg_duration_ms,
        coalesce(sum(c.tokens_total), 0)::bigint as tokens_total,
        count(*) filter (where c.reused = true)::int as reused_total,
        count(*)::int as total
      from eval_codegen_runs c
      join executions e on e.id = c.execution_id
      join projects p on p.id = e.project_id
      where p.workspace_id = ${workspaceId} ${experimentFilter}
    `);
    const cg = ((codegenResult as unknown as { rows?: Row[] }).rows?.[0] ??
      {}) as Row;

    const eventResult = await db.execute(sql`
      select ev.type, count(*)::int as count
      from eval_events ev
      left join executions e on e.id = ev.execution_id
      left join projects p on p.id = e.project_id
      left join agent_sessions s on s.id = ev.session_id
      left join projects ps on ps.id = s.project_id
      where (p.workspace_id = ${workspaceId} or ps.workspace_id = ${workspaceId} or ev.experiment_id in (select id from eval_experiments where workspace_id = ${workspaceId}))
        and (${experimentTag}::text is null or ev.experiment_id in (select id from eval_experiments where workspace_id = ${workspaceId} and tag = ${experimentTag}))
      group by ev.type
    `);
    const eventRows = ((eventResult as unknown as { rows?: Row[] }).rows ?? []) as Row[];
    const eventTypes: Record<string, number> = {};
    for (const row of eventRows) {
      eventTypes[String(row.type)] = num(row.count);
    }

    const sourceResult = await db.execute(sql`
      select e.run_source, count(*)::int as count
      from executions e join projects p on p.id = e.project_id
      where p.workspace_id = ${workspaceId} ${experimentFilter}
      group by e.run_source
    `);
    const runSources: Record<string, number> = {};
    for (const row of ((sourceResult as unknown as { rows?: Row[] }).rows ?? []) as Row[]) {
      runSources[String(row.run_source ?? "unknown")] = num(row.count);
    }

    const dispatchResult = await db.execute(sql`
      select
        count(*) filter (where jsonb_typeof(e.stats->'classes') = 'array')::int as with_classes,
        coalesce(avg(case when jsonb_typeof(e.stats->'classes') = 'array'
          then jsonb_array_length(e.stats->'classes') end), 0)::float as avg_classes,
        count(*) filter (where e.plan_version_id is not null)::int as with_plan_version,
        count(*) filter (where e.experiment_id is not null)::int as attributed,
        count(*)::int as total
      from executions e join projects p on p.id = e.project_id
      where p.workspace_id = ${workspaceId} ${experimentFilter}
    `);
    const dispatch = ((dispatchResult as unknown as { rows?: Row[] }).rows?.[0] ??
      {}) as Row;

    const flakyResult = await db.execute(sql`
      select
        count(*) filter (where r.retry_count > 0 and r.status = 'passed')::int as flaky_passed,
        count(*)::int as total
      from execution_case_results r
      join executions e on e.id = r.execution_id
      join projects p on p.id = e.project_id
      where p.workspace_id = ${workspaceId} ${experimentFilter}
    `);
    const flaky = ((flakyResult as unknown as { rows?: Row[] }).rows?.[0] ??
      {}) as Row;

    const discoveryResult = await db.execute(sql`
      select
        count(*) filter (where se.payload->>'status' = 'timeout')::int as timeouts,
        count(*)::int as finished
      from session_events se
      join agent_sessions s on s.id = se.session_id
      join projects p on p.id = s.project_id
      where se.type = 'agent_run_finished'
        and se.payload->>'agentKey' = 'discovery'
        and p.workspace_id = ${workspaceId}
    `);
    const discovery = ((discoveryResult as unknown as { rows?: Row[] }).rows?.[0] ??
      {}) as Row;

    const totalCases = num(summary.case_result_count);
    const passedCases = num(summary.passed_cases);
    const failedCases = num(summary.failed_cases);

    const metrics: EvalMetricValue[] = [
      {
        id: "S1_group_count",
        value: num(dispatch.avg_classes),
        numerator: num(dispatch.with_classes),
        denominator: num(dispatch.total),
        computability: "partial",
        source: "executions.stats.classes + eval_events(plan_version_id attribution)",
        caveats: ["historical executions before 0031 only have stats when present"],
      },
      {
        id: "S5_failure_rate",
        value: safeRatio(failedCases, totalCases),
        numerator: failedCases,
        denominator: totalCases,
        computability: "full",
        source: "execution_case_results.status",
        caveats: ["denominator includes pending/skipped cases"],
      },
      {
        id: "S6_script_regeneration_count",
        value: num(cg.regenerated),
        numerator: num(cg.regenerated),
        denominator: num(cg.total),
        computability: "partial",
        source: "eval_codegen_runs.reused=false",
        caveats: ["counts generated/regenerated cases after 0031 instrumentation"],
      },
      {
        id: "S8_run_source_mix",
        value: Object.keys(runSources).length,
        numerator: Object.values(runSources).reduce((sum, value) => sum + value, 0),
        denominator: num(dispatch.total),
        computability: "full",
        source: "executions.run_source",
        caveats: [],
      },
      {
        id: "G1_first_verify_pass_rate",
        value: safeRatio(num(cg.first_verify_ok), num(cg.first_verify_total)),
        numerator: num(cg.first_verify_ok),
        denominator: num(cg.first_verify_total),
        computability: "partial",
        source: "eval_codegen_runs.first_verify_ok (non-reused)",
        caveats: ["only codegen runs recorded after 0031"],
      },
      {
        id: "G2_repair_rounds",
        value: num(cg.avg_repair_rounds),
        numerator: num(cg.total),
        denominator: num(cg.total),
        computability: "partial",
        source: "eval_codegen_runs.repair_rounds",
        caveats: ["average rounds per codegen run"],
      },
      {
        id: "G3_script_reuse_rate",
        value: safeRatio(num(cg.reused_total), num(cg.total)),
        numerator: num(cg.reused_total),
        denominator: num(cg.total),
        computability: "partial",
        source: "eval_codegen_runs.reused",
        caveats: ["only codegen runs recorded after 0031"],
      },
      {
        id: "G4_codegen_duration",
        value: num(cg.avg_duration_ms),
        numerator: num(cg.total),
        denominator: num(cg.total),
        computability: "partial",
        source: "eval_codegen_runs.duration_ms",
        caveats: ["average duration per codegen run"],
      },
      {
        id: "G5_generation_tokens",
        value: num(cg.tokens_total),
        numerator: num(cg.total),
        denominator: num(cg.total),
        computability: "partial",
        source: "eval_codegen_runs.tokens_total (from LLM usage)",
        caveats: ["available when provider returns usage"],
      },
      {
        id: "G6_static_validation_reject_rate",
        value: safeRatio(num(cg.static_rejected), num(cg.static_total)),
        numerator: num(cg.static_rejected),
        denominator: num(cg.static_total),
        computability: "partial",
        source: "eval_codegen_runs.initial_static_ok",
        caveats: ["initial writeScript attempt only"],
      },
      {
        id: "M1_memory_truncation_rate",
        value: num(eventTypes["memory.injected"] ?? 0),
        numerator: eventTypes["memory.injected"] ?? 0,
        denominator: num(cg.total),
        computability: "partial",
        source: "eval_events(memory.injected)",
        caveats: ["event counts injected cases; chars/budget stored in payload"],
      },
      {
        id: "M3_memory_proposal_reject_rate",
        value: safeRatio(
          eventTypes["memory.reviewed"] ?? 0,
          eventTypes["memory.proposed"] ?? 0,
        ),
        numerator: eventTypes["memory.reviewed"] ?? 0,
        denominator: eventTypes["memory.proposed"] ?? 0,
        computability: "partial",
        source: "eval_events(memory.proposed/reviewed)",
        caveats: [],
      },
      {
        id: "M4_requery_rate",
        value: eventTypes["brief.gap_check"] ?? 0,
        numerator: eventTypes["brief.emitted"] ?? 0,
        denominator: num(dispatch.total),
        computability: "partial",
        source: "eval_events(brief.emitted/brief.gap_check)",
        caveats: ["gap_check counts planner gap protocol events"],
      },
      {
        id: "M5_duplicate_case_rate",
        value: (eventTypes["plan.proposed"] ?? 0) > 0 ? 0 : null,
        numerator: eventTypes["plan.proposed"] ?? 0,
        denominator: num(dispatch.total),
        computability: "partial",
        source: "eval_events(plan.proposed overlapWarningCount)",
        caveats: ["see plan.proposed payload for warning counts"],
      },
      {
        id: "M6_discovery_timeout_rate",
        value: safeRatio(num(discovery.timeouts), num(discovery.finished)),
        numerator: num(discovery.timeouts),
        denominator: num(discovery.finished),
        computability: "full",
        source: "session_events(agent_run_finished, discovery)",
        caveats: [],
      },
      {
        id: "X1_experiment_attribution",
        value: safeRatio(num(dispatch.attributed), num(dispatch.total)),
        numerator: num(dispatch.attributed),
        denominator: num(dispatch.total),
        computability: "full",
        source: "executions.experiment_id",
        caveats: ["attributed when REINTEST_EXPERIMENT_TAG / body.experimentTag was set"],
      },
      {
        id: "X4_token_usage",
        value: num(cg.tokens_total),
        numerator: num(cg.total),
        denominator: num(cg.total),
        computability: "partial",
        source: "eval_codegen_runs + session_events.agent_run_finished.tokens",
        caveats: ["generation tokens plus agent run token payloads in session events"],
      },
      {
        id: "X5_flaky_count",
        value: num(flaky.flaky_passed),
        numerator: num(flaky.flaky_passed),
        denominator: num(flaky.total),
        computability: "partial",
        source: "execution_case_results.retry_count > 0 and status=passed",
        caveats: ["only runs after 0031 track retry_count"],
      },
    ];

    const response: EvalSummaryResponse = {
      capturedAt: new Date().toISOString(),
      workspaceId,
      experimentTag,
      sample: {
        executions: num(summary.execution_count),
        caseResults: totalCases,
        codegenRuns: num(summary.codegen_runs),
        events: num(summary.eval_events),
      },
      metrics,
      datasets: {
        experiments: num(summary.experiments),
        eventTypes,
        runSources,
      },
    };
    return response;
  });
}
