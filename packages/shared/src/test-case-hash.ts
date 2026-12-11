import { createHash } from "node:crypto";

/**
 * Bump this whenever the normalization/hash recipe changes so previously
 * cached scripts are no longer considered a match.
 */
export const TEST_CASE_HASH_VERSION = 1;

export interface CaseSemanticHashInput {
  title: string;
  description?: string | null;
  steps: Array<{ type: string; description: string }>;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/**
 * Stable identity of a natural-language test case definition.
 *
 * Includes the title, description and ordered (type, description) steps.
 * Deliberately excludes priority, orderIndex, dependsOn, isolationScope,
 * environment URL and credentials so runtime knobs do not invalidate a
 * compiled script. Whitespace-only edits hash identically.
 */
export function caseSemanticHash(input: CaseSemanticHashInput): string {
  const description = input.description ? normalizeText(input.description) : null;
  const payload = {
    version: TEST_CASE_HASH_VERSION,
    title: normalizeText(input.title),
    description: description || null,
    steps: input.steps.map((step) => ({
      type: normalizeText(step.type).toLowerCase(),
      description: normalizeText(step.description),
    })),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
