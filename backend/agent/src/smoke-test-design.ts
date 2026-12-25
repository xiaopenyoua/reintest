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

console.log("[test-design] ok: milestones, coverage gaps, cleanup gate and case traceability");
