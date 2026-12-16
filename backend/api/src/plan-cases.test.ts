import test from "node:test";
import assert from "node:assert/strict";
import {
  caseSignature,
  diffPlanCases,
  groupStepsByCase,
  normalizePriority,
  type PlanCaseLike,
} from "./plan-cases.js";

function caseRow(
  id: string,
  caseKey: string,
  overrides: Partial<PlanCaseLike> = {},
): PlanCaseLike {
  return {
    id,
    caseKey,
    title: `title-${caseKey}`,
    priority: "P1",
    description: `desc-${caseKey}`,
    ...overrides,
  };
}

test("normalizePriority maps legacy and localized values", () => {
  assert.equal(normalizePriority("P0"), "High");
  assert.equal(normalizePriority("P1"), "Medium");
  assert.equal(normalizePriority("P2"), "Low");
  assert.equal(normalizePriority("高"), "High");
  assert.equal(normalizePriority("中"), "Medium");
  assert.equal(normalizePriority("低"), "Low");
  assert.equal(normalizePriority("custom"), "custom");
  assert.equal(normalizePriority(null), null);
});

test("groupStepsByCase preserves step order per case", () => {
  const grouped = groupStepsByCase([
    { testCaseId: "a", type: "ACTION", description: "open" },
    { testCaseId: "b", type: "ACTION", description: "click" },
    { testCaseId: "a", type: "ASSERT", description: "visible" },
  ]);
  assert.deepEqual(grouped.get("a"), [
    { type: "ACTION", description: "open" },
    { type: "ASSERT", description: "visible" },
  ]);
  assert.deepEqual(grouped.get("b"), [
    { type: "ACTION", description: "click" },
  ]);
});

test("caseSignature reacts to title, priority, description and steps", () => {
  const base = caseRow("a", "a");
  const steps = [{ type: "ACTION", description: "open" }];
  const signature = caseSignature(base, steps);
  assert.equal(signature, caseSignature({ ...base }, [...steps]));
  assert.notEqual(signature, caseSignature({ ...base, title: "changed" }, steps));
  assert.notEqual(signature, caseSignature({ ...base, priority: "P0" }, steps));
  assert.notEqual(
    signature,
    caseSignature(base, [{ type: "ACTION", description: "different" }]),
  );
});

test("diffPlanCases classifies added, changed, unchanged and removed cases", () => {
  const previous = [
    caseRow("old-1", "same"),
    caseRow("old-2", "changed"),
    caseRow("old-3", "removed"),
  ];
  const next = [
    caseRow("new-1", "same"),
    caseRow("new-2", "changed", { title: "new title" }),
    caseRow("new-3", "added"),
  ];
  const stepsByCase = new Map([
    ["old-1", [{ type: "ACTION", description: "open" }]],
    ["new-1", [{ type: "ACTION", description: "open" }]],
    ["old-2", [{ type: "ACTION", description: "old step" }]],
    ["new-2", [{ type: "ACTION", description: "new step" }]],
    ["new-3", [{ type: "ACTION", description: "added step" }]],
  ]);

  const { diff, changeByKey } = diffPlanCases(previous, next, stepsByCase);
  assert.deepEqual(diff, {
    added: 1,
    changed: 1,
    removed: 1,
    unchanged: 1,
    removedKeys: ["removed"],
  });
  assert.equal(changeByKey.get("same"), "unchanged");
  assert.equal(changeByKey.get("changed"), "changed");
  assert.equal(changeByKey.get("added"), "added");
  assert.equal(changeByKey.get("removed"), "unchanged");
});

test("diffPlanCases treats missing steps as empty list", () => {
  const previous = [caseRow("old", "same")];
  const next = [caseRow("new", "same")];
  const { diff, changeByKey } = diffPlanCases(previous, next, new Map());
  assert.equal(diff.unchanged, 1);
  assert.equal(diff.changed, 0);
  assert.equal(changeByKey.get("same"), "unchanged");
});
