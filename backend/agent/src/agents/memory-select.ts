import type { ProjectContextEntry } from "@reintest/shared";

/**
 * Deterministic per-case memory selection for direct script generation.
 * Scores active project-memory entries against the case text with an IDF
 * weighted lexical overlap (CJK bigrams + ASCII words), keeps at least one
 * entry per relevant category, and clips to a character budget before placing
 * the block in the generator prompt.
 */
export interface MemorySelectInput {
  title: string;
  goal: string;
  steps: Array<{ type: string; description: string }>;
}

export interface MemorySelectOptions {
  budgetChars?: number;
  perEntryChars?: number;
  fallbackDigest?: string;
  fallbackDigestChars?: number;
}

export interface MemorySelectResult {
  text: string;
  selected: Array<{ category: string; title: string; score: number }>;
  chars: number;
  usedFallback: boolean;
}

const CATEGORY_PRIOR: Record<string, number> = {
  auth: 1.15,
  business_rules: 1.15,
  conventions: 1.1,
  test_data: 1.1,
  known_issues: 1.05,
  app_structure: 1.0,
  repair_lessons: 0.9,
  sources: 0.8,
};

function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const lower = text.toLowerCase();
  for (const match of lower.matchAll(/[a-z0-9_]{3,}/g)) tokens.push(match[0]);
  for (const match of lower.matchAll(/[一-鿿]+/g)) {
    const run = match[0];
    if (run.length === 1) tokens.push(run);
    for (let i = 0; i < run.length - 1; i += 1) tokens.push(run.slice(i, i + 2));
  }
  return tokens;
}

function termCounts(tokens: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  return counts;
}

function clipText(text: string, max: number): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function selectProjectMemoryForCase(
  entries: ProjectContextEntry[],
  input: MemorySelectInput,
  options: MemorySelectOptions = {},
): MemorySelectResult {
  const budgetChars = options.budgetChars ?? 4000;
  const perEntryChars = options.perEntryChars ?? 800;
  const fallbackDigest = options.fallbackDigest?.trim();
  const fallbackDigestChars = options.fallbackDigestChars ?? 800;

  const eligible = entries.filter((entry) => entry.status === "active");
  if (!eligible.length) {
    return { text: "", selected: [], chars: 0, usedFallback: false };
  }

  const caseText = [
    input.title,
    input.goal,
    ...input.steps.map((step) => step.description),
  ].join("\n");
  const caseTokens = termCounts(tokenize(caseText));

  const docs = eligible.map((entry) => {
    const titleTokens = termCounts(tokenize(entry.title));
    const summaryTokens = termCounts(tokenize(entry.summary || ""));
    const bodyTokens = termCounts(tokenize(entry.content));
    return { entry, titleTokens, summaryTokens, bodyTokens };
  });

  const df = new Map<string, number>();
  for (const doc of docs) {
    const seen = new Set<string>([
      ...doc.titleTokens.keys(),
      ...doc.summaryTokens.keys(),
      ...doc.bodyTokens.keys(),
    ]);
    for (const term of seen) df.set(term, (df.get(term) ?? 0) + 1);
  }

  const scored = docs.map((doc) => {
    let score = 0;
    for (const [term, caseCount] of caseTokens) {
      const idf = Math.log((docs.length + 1) / ((df.get(term) ?? 0) + 1)) + 1;
      const tf =
        (doc.titleTokens.get(term) ?? 0) * 3 +
        (doc.summaryTokens.get(term) ?? 0) * 2 +
        (doc.bodyTokens.get(term) ?? 0);
      if (!tf) continue;
      score += Math.min(caseCount, 3) * Math.log1p(tf) * idf;
    }
    score *= CATEGORY_PRIOR[doc.entry.category] ?? 1;
    return { entry: doc.entry, score };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.entry.category.localeCompare(b.entry.category) ||
      a.entry.title.localeCompare(b.entry.title),
  );

  // Keep at least the best-scoring entry per category that matched, then fill
  // by score until the character budget is exhausted.
  const order: typeof scored = [];
  const seenKeys = new Set<string>();
  const bestByCategory = new Map<string, (typeof scored)[number]>();
  for (const item of scored) {
    if (item.score <= 0) continue;
    if (!bestByCategory.has(item.entry.category)) {
      bestByCategory.set(item.entry.category, item);
    }
  }
  for (const item of bestByCategory.values()) {
    order.push(item);
    seenKeys.add(`${item.entry.category}\u0000${item.entry.title}`);
  }
  for (const item of scored) {
    const key = `${item.entry.category}\u0000${item.entry.title}`;
    if (seenKeys.has(key) || item.score <= 0) continue;
    order.push(item);
    seenKeys.add(key);
  }

  if (!order.length) {
    if (fallbackDigest) {
      const digest = clipText(fallbackDigest, fallbackDigestChars);
      return {
        text: digest,
        selected: [],
        chars: digest.length,
        usedFallback: true,
      };
    }
    return { text: "", selected: [], chars: 0, usedFallback: false };
  }

  const header = "Project memory (pre-selected for this case; curated facts, verify before relying on it):";
  const blocks: string[] = [header];
  const selected: Array<{ category: string; title: string; score: number }> = [];
  let used = header.length;
  for (const item of order) {
    const body = clipText(item.entry.content, perEntryChars);
    const block = `\n- [${item.entry.category}] ${item.entry.title} (${item.entry.confidence})\n${body}`;
    if (used + block.length > budgetChars) break;
    blocks.push(block);
    selected.push({
      category: item.entry.category,
      title: item.entry.title,
      score: Math.round(item.score * 1000) / 1000,
    });
    used += block.length;
  }

  if (selected.length === 0) {
    if (fallbackDigest) {
      const digest = clipText(fallbackDigest, fallbackDigestChars);
      return {
        text: digest,
        selected: [],
        chars: digest.length,
        usedFallback: true,
      };
    }
    return { text: "", selected: [], chars: 0, usedFallback: false };
  }

  const text = blocks.join("");
  return { text, selected, chars: text.length, usedFallback: false };
}
