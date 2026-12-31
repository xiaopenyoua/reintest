/**
 * Score one generation session against the test-design gates and the
 * acceptance bar. Reads the session workspace files only (no DB) so it can be
 * run on any finished or in-flight session.
 *
 *   npx tsx scripts/acceptance/score_generation_run.ts <session-workspace-dir>
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeTestDesignStatus } from "../../backend/agent/src/test-design/coverage.js";
import type { TestDesignState } from "../../backend/agent/src/test-design/types.js";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: score_generation_run.ts <session-workspace-dir>");
  process.exit(2);
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

const reintest = join(dir, ".reintest");
const state = readJson(join(reintest, "test-design-state.json")) as
  | TestDesignState
  | undefined;
if (!state) {
  console.error(`no test-design-state.json under ${reintest}`);
  process.exit(2);
}
const ownership = (readJson(join(reintest, "browser-ownership.json")) ?? {}) as {
  markers?: string[];
  urls?: string[];
};
const nav = (readJson(join(reintest, "browser-navigation.json")) ?? []) as Array<{
  route: string;
  title?: string;
}>;

const status = computeTestDesignStatus(
  state,
  { markers: ownership.markers ?? [], urls: ownership.urls ?? [] },
  nav,
);

const behaviors = state.behaviors ?? [];
const byStatus: Record<string, number> = {};
for (const b of behaviors) byStatus[b.status] = (byStatus[b.status] ?? 0) + 1;
const gapKinds: Record<string, number> = {};
for (const g of status.gaps) gapKinds[g.kind] = (gapKinds[g.kind] ?? 0) + 1;

console.log(
  JSON.stringify(
    {
      entities: state.entities.length,
      coreEntities: state.entities.filter((e) => e.priority === "core").length,
      behaviors: { total: behaviors.length, ...byStatus },
      gaps: status.gaps.length,
      gapKinds,
      understanding: {
        status: status.understanding.status,
        blockers: status.understanding.blockers,
      },
      cleanup: {
        status: status.cleanup.status,
        stale: status.cleanup.stale,
        pendingMarkers: status.cleanup.pendingMarkers.length,
        ownedMarkers: status.cleanup.ownedMarkers.length,
      },
      milestones: status.milestones.map((m) => `${m.id}:${m.status}`),
      cases: {
        total: state.cases.length,
        coveredBehaviors: status.caseCoverage.coveredBehaviors.length,
        uncoveredBehaviors: status.caseCoverage.uncoveredBehaviors,
        invalidBehaviorRefs: status.caseCoverage.invalidBehaviorRefs,
      },
      explorationPlan: status.explorationPlan,
    },
    null,
    2,
  ),
);
