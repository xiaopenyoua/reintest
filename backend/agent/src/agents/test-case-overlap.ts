export interface OverlapCase {
  caseKey: string;
  title: string;
  description?: string | null;
  semanticHash?: string | null;
  steps: Array<{ type: string; description: string }>;
}

export interface OverlapWarning {
  level: "likely_duplicate" | "possible_overlap" | "subset";
  existingCaseKey: string;
  existingTitle: string;
  score: number;
  message: string;
}

export interface OverlapCheckResult {
  blocked?: {
    existingCaseKey: string;
    existingTitle: string;
    score: number;
    message: string;
  };
  warnings: OverlapWarning[];
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/["'`~!@#$%^&*()_+\-=[\]{};:\\|,.<>/?，。；：！？、（）【】《》“”‘’]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stepKey(step: { type: string; description: string }): string {
  return `${step.type}:${normalize(step.description)}`;
}

function stepJaccard(
  a: Array<{ type: string; description: string }>,
  b: Array<{ type: string; description: string }>,
): { score: number; subset: boolean } {
  const left = new Set(a.map(stepKey).filter((key) => key.length > 6));
  const right = new Set(b.map(stepKey).filter((key) => key.length > 6));
  if (!left.size || !right.size) return { score: 0, subset: false };
  let intersection = 0;
  for (const item of left) if (right.has(item)) intersection += 1;
  const union = left.size + right.size - intersection;
  return {
    score: union > 0 ? intersection / union : 0,
    subset: intersection === left.size && left.size < right.size,
  };
}

/**
 * Deterministic duplicate / overlap precheck for case proposals.
 * Exact duplicates are blocked; softer overlaps produce review warnings only.
 * Historical repository assets are never passed here as existing coverage.
 */
export function checkCaseOverlap(input: {
  candidate: OverlapCase;
  existing: OverlapCase[];
  mode: "create" | "update";
}): OverlapCheckResult {
  const candidateTitle = normalize(input.candidate.title);
  const warnings: OverlapWarning[] = [];
  const candidateStepKeys = new Set(
    input.candidate.steps.map(stepKey).filter((key) => key.length > 6),
  );
  for (const other of input.existing) {
    if (other.caseKey === input.candidate.caseKey) continue;
    const otherTitle = normalize(other.title);

    // 1. Exact duplicate: same semantic hash, or same normalized title + steps.
    const otherStepKeys = other.steps.map(stepKey);
    const sameSteps =
      candidateStepKeys.size > 0 &&
      candidateStepKeys.size ===
        new Set(otherStepKeys.filter((key) => key.length > 6)).size &&
      otherStepKeys.every(
        (key) => key.length <= 6 || candidateStepKeys.has(key),
      );
    const sameTitle = candidateTitle.length > 0 && candidateTitle === otherTitle;
    const sameHash =
      Boolean(input.candidate.semanticHash) &&
      input.candidate.semanticHash === other.semanticHash;
    if ((sameTitle && sameSteps) || sameHash) {
      return {
        blocked: {
          existingCaseKey: other.caseKey,
          existingTitle: other.title,
          score: 1,
          message: `疑似重复用例：与已有用例 ${other.caseKey}（${other.title}）完全相同。请勿重复创建；如需修改请使用 update_test_cases，或改写标题/步骤以区分测试目标。`,
        },
        warnings: [],
      };
    }

    // 2. Soft warnings.
    let score = 0;
    let level: OverlapWarning["level"] | null = null;
    if (sameTitle) {
      score = 0.9;
      level = "likely_duplicate";
    } else if (
      candidateTitle.length >= 6 &&
      otherTitle.length >= 6 &&
      (candidateTitle.includes(otherTitle) || otherTitle.includes(candidateTitle))
    ) {
      score = 0.7;
      level = "likely_duplicate";
    }
    const steps = stepJaccard(input.candidate.steps, other.steps);
    if (steps.score >= 0.7 && steps.score > score) {
      score = steps.score;
      level = "likely_duplicate";
    } else if (steps.subset && score < 0.6) {
      score = 0.55;
      level = "subset";
    } else if (steps.score >= 0.45 && steps.score > score) {
      score = steps.score;
      level = "possible_overlap";
    }
    if (level) {
      warnings.push({
        level,
        existingCaseKey: other.caseKey,
        existingTitle: other.title,
        score: Math.round(score * 100) / 100,
        message:
          level === "subset"
            ? `与已有用例 ${other.caseKey}（${other.title}）高度相关（本用例步骤像是它的子集）；请确认是否应改为扩展现有用例。`
            : `与已有用例 ${other.caseKey}（${other.title}）可能重叠（${level}，score=${score.toFixed(2)}）；请确认是否重复。`,
      });
    }
  }
  warnings.sort((a, b) => b.score - a.score);
  return { warnings: warnings.slice(0, 5) };
}
