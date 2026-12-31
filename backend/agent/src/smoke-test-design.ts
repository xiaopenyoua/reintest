import { emptyTestDesignState } from "./test-design/types.js";
import { computeTestDesignStatus } from "./test-design/coverage.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const state = emptyTestDesignState("smoke-session", {
  request: "test demo app",
  baseUrl: "https://example.test",
});
state.entities.push({
  name: "Invoices",
  priority: "core",
  listRoute: "/invoices",
  createRoute: "/invoices/create",
  hasList: true,
  hasCreate: true,
  actions: ["Mark Sent", "Convert To Invoice", "Delete"],
  capabilities: ["calculation", "picker"],
});

let status = computeTestDesignStatus(state, { markers: [], urls: [] });
const gapKinds = status.gaps.map((gap) => gap.kind);
for (const expected of [
  "create",
  "read",
  "calculation",
  "picker_prefill",
  "state_transition",
  "conversion",
  "delete",
  "validation",
]) {
  assert(gapKinds.includes(expected as never), `expected initial gap for ${expected}`);
}
assert(status.milestones.find((m) => m.id === "cleanup")?.status === "passed", "no-write cleanup should pass");
assert(status.cleanup.status === "not_required", "no-write app should not require cleanup");

state.behaviors.push({
  id: "B1",
  entity: "Invoices",
  kind: "create",
  status: "verified",
  claim: "invoice created #1",
  evidence: { url: "/invoices/1", toast: "Successfully created invoice" },
  recordedAt: new Date().toISOString(),
});
state.behaviors.push({
  id: "B2",
  entity: "Invoices",
  kind: "calculation",
  status: "verified",
  claim: "2 x 25 = 50",
  evidence: { values: { total: "50.00 EUR" } },
  recordedAt: new Date().toISOString(),
});
status = computeTestDesignStatus(state, { markers: ["rt-smoke-1"], urls: ["/invoices/1"] });
assert(status.cleanup.status === "pending", "owned marker must block cleanup");
assert(status.cleanup.pendingMarkers.includes("rt-smoke-1"), "pending marker should be listed");
assert(!status.gaps.some((gap) => gap.kind === "create"), "verified create should close gap");

state.cleanup.status = "verified";
state.cleanup.verifiedMarkers = ["rt-smoke-1"];
state.cleanup.checks = [{ marker: "rt-smoke-1", view: "Invoices Active", present: false }];
status = computeTestDesignStatus(state, { markers: ["rt-smoke-1"], urls: [] });
assert(status.cleanup.status === "verified", "verified cleanup should pass");

status = computeTestDesignStatus(state, {
  markers: ["rt-smoke-1", "rt-smoke-2"],
  urls: [],
});
assert(status.cleanup.status === "pending", "new marker after verification must invalidate cleanup");
assert(status.cleanup.stale, "cleanup should be marked stale");

state.cases.push({
  caseKey: "invoices-create",
  title: "create invoice",
  behaviorRefs: ["B1"],
  updatedAt: new Date().toISOString(),
});
status = computeTestDesignStatus(state, { markers: ["rt-smoke-1"], urls: [] });
assert(
  status.caseCoverage.uncoveredBehaviors.includes("B2"),
  "unreferenced verified behavior must be reported",
);
assert(
  status.caseCoverage.coveredBehaviors.includes("B1"),
  "referenced verified behavior must be covered",
);

state.cases.push({
  caseKey: "bad-ref",
  title: "bad ref",
  behaviorRefs: ["B99"],
  updatedAt: new Date().toISOString(),
});
status = computeTestDesignStatus(state, { markers: [], urls: [] });
assert(
  status.caseCoverage.invalidBehaviorRefs.some((item) => item.behaviorRef === "B99"),
  "invalid behaviorRef must be reported",
);

{
  const gateState = emptyTestDesignState("smoke-gate", { request: "test items" });
  gateState.entities.push({
    name: "Items",
    priority: "core",
    hasCreate: false,
    hasList: false,
    capabilities: [],
  });
  gateState.behaviors.push({
    id: "B1",
    entity: "Items",
    kind: "read",
    status: "verified",
    claim: "items list observed",
    evidence: { url: "/items" },
    recordedAt: new Date().toISOString(),
  });
  let gateStatus = computeTestDesignStatus(gateState, { markers: [], urls: [] });
  assert(gateStatus.gaps.length === 0, "gate fixture should have no behavior gaps");
  assert(
    gateStatus.understanding.status === "pending" &&
      gateStatus.understanding.blockers.some((item) => item.includes("summary")),
    "understanding gate must require a comprehension summary",
  );
  gateState.knowledge.push({
    id: "K1",
    kind: "unknown",
    statement: "unknown rule",
    status: "open",
    blocking: true,
    updatedAt: new Date().toISOString(),
  });
  gateStatus = computeTestDesignStatus(gateState, { markers: [], urls: [] });
  assert(
    gateStatus.understanding.status === "blocked" &&
      gateStatus.understanding.openBlocking === 1,
    "open blocking unknown must block the understanding gate",
  );
  gateState.knowledge[0]!.status = "resolved";
  gateState.knowledge[0]!.resolution = "verified in browser";
  gateState.understanding.summary = "Items module has only a list view";
  gateState.understanding.draftStrategy = {
    mode: "parallel",
    slices: [{ id: "S1", entities: ["Items"], assignee: "subagent" }],
  };
  gateStatus = computeTestDesignStatus(gateState, { markers: [], urls: [] });
  assert(
    gateStatus.understanding.status === "passed",
    "understood state with resolved knowledge and slices must pass the gate",
  );
  gateState.understanding.draftStrategy = {
    mode: "single",
    slices: [{ id: "S1", entities: ["Other"], assignee: "self" }],
  };
  gateStatus = computeTestDesignStatus(gateState, { markers: [], urls: [] });
  assert(
    gateStatus.understanding.status !== "passed",
    "draft slices must cover every core entity",
  );
}

function explorationPlanChecks(): void {
  const state = emptyTestDesignState("smoke-session-claim");
  state.entities.push(
    { name: "Clients", priority: "core", hasList: true, hasCreate: true },
    { name: "Products", priority: "core", hasList: true, hasCreate: true },
    { name: "Invoices", priority: "core", hasList: true, hasCreate: true },
    { name: "Reports", priority: "secondary", skipReason: "read-only aggregate view" },
  );

  const noPlan = computeTestDesignStatus(state, { markers: [], urls: [] });
  assert(
    noPlan.explorationPlan.recorded === false &&
      noPlan.explorationPlan.uncovered.length === 3,
    "exploration plan must report all core entities uncovered when unset (secondary with skipReason excluded)",
  );

  state.explorationPlan = {
    mode: "parallel",
    slices: [
      { id: "E1", entities: ["Clients", "Products"] },
      { id: "E2", entities: ["Invoices"], dependsOn: ["Clients"] },
    ],
  };
  const valid = computeTestDesignStatus(state, { markers: [], urls: [] });
  assert(
    valid.explorationPlan.recorded &&
      valid.explorationPlan.uncovered.length === 0 &&
      valid.explorationPlan.duplicated.length === 0,
    "a mutually exclusive claim split covering every core entity must be accepted",
  );
  assert(
    valid.explorationPlan.crossSliceDependencies.length === 1,
    "cross-slice dependsOn edges must be reported",
  );

  state.explorationPlan = {
    mode: "parallel",
    slices: [
      { id: "E1", entities: ["Clients"] },
      { id: "E2", entities: ["Clients", "Products"] },
    ],
  };
  const duplicated = computeTestDesignStatus(state, { markers: [], urls: [] });
  assert(
    duplicated.explorationPlan.duplicated.length === 1 &&
      duplicated.explorationPlan.uncovered.includes("Invoices"),
    "an entity claimed twice and a skipped core entity must both be reported",
  );

  state.explorationPlan = {
    mode: "parallel",
    slices: [
      { id: "E1", entities: [" clients ", "Payments"] },
      { id: "E2", entities: ["Products", "Invoices"] },
    ],
  };
  const unknown = computeTestDesignStatus(state, { markers: [], urls: [] });
  assert(
    unknown.explorationPlan.unknownEntities.includes("Payments") &&
      unknown.explorationPlan.unknownEntities.length === 1,
    "slice entities outside the inventory must be reported and matched case-insensitively",
  );
}

explorationPlanChecks();

console.log(
  "[test-design] ok: milestones, coverage gaps, cleanup gate, case traceability and claim-based slice plans",
);
