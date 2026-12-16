export interface PlanStep {
  type: string;
  description: string;
}

export interface PlanCaseLike {
  id: string;
  caseKey: string;
  title: string;
  priority: string | null;
  description: string | null;
}

export function normalizePriority(
  value: string | null | undefined,
): string | null | undefined {
  if (!value) return value;
  const map: Record<string, string> = {
    P0: "High",
    P1: "Medium",
    P2: "Low",
    high: "High",
    medium: "Medium",
    low: "Low",
    高: "High",
    中: "Medium",
    低: "Low",
  };
  return map[value] ?? value;
}

/** Groups step rows (already ordered by stepIndex) by their test case id. */
export function groupStepsByCase(
  rows: Array<{ testCaseId: string; type: string; description: string }>,
): Map<string, PlanStep[]> {
  const map = new Map<string, PlanStep[]>();
  for (const step of rows) {
    const bucket = map.get(step.testCaseId) ?? [];
    bucket.push({ type: step.type, description: step.description });
    map.set(step.testCaseId, bucket);
  }
  return map;
}

/** Canonical case signature used to detect changes between plan versions. */
export function caseSignature(
  row: Pick<PlanCaseLike, "title" | "priority" | "description">,
  steps: PlanStep[],
): string {
  return JSON.stringify({
    title: row.title,
    priority: row.priority,
    description: row.description,
    steps,
  });
}

export interface PlanDiff {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  removedKeys: string[];
}

export function diffPlanCases(
  previousCases: PlanCaseLike[],
  nextCases: PlanCaseLike[],
  stepsByCase: Map<string, PlanStep[]>,
): {
  diff: PlanDiff;
  changeByKey: Map<string, "added" | "changed" | "unchanged">;
} {
  const previousByKey = new Map(previousCases.map((row) => [row.caseKey, row]));
  const nextKeys = new Set(nextCases.map((row) => row.caseKey));
  const removedKeys = previousCases
    .filter((row) => !nextKeys.has(row.caseKey))
    .map((row) => row.caseKey);

  let added = 0;
  let changed = 0;
  let unchanged = 0;
  const changeByKey = new Map<string, "added" | "changed" | "unchanged">();
  for (const row of nextCases) {
    const previous = previousByKey.get(row.caseKey);
    if (!previous) {
      added += 1;
      changeByKey.set(row.caseKey, "added");
    } else if (
      caseSignature(previous, stepsByCase.get(previous.id) ?? []) !==
      caseSignature(row, stepsByCase.get(row.id) ?? [])
    ) {
      changed += 1;
      changeByKey.set(row.caseKey, "changed");
    } else {
      unchanged += 1;
      changeByKey.set(row.caseKey, "unchanged");
    }
  }
  for (const key of removedKeys) changeByKey.set(key, "unchanged");

  return {
    diff: { added, changed, removed: removedKeys.length, unchanged, removedKeys },
    changeByKey,
  };
}
