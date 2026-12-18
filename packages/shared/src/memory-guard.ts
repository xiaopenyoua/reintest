/**
 * Deterministic write guardrails for project memory. They run before any
 * agent-authored write reaches the store: hard credentials are rejected,
 * instruction-like or duplicate content is diverted to a human-reviewed
 * proposal, protected user/system entries are never overwritten by agents,
 * and per-run/per-session write quotas keep memory from ballooning.
 */

export type MemoryGuardDecision = "allow" | "quarantine" | "reject";

export interface MemoryGuardExisting {
  id: string;
  category: string;
  title: string;
  content: string;
  status: string;
  source: "agent" | "user" | "system";
}

export interface MemoryGuardInput {
  category: string;
  title: string;
  content: string;
  requestedStatus: "active" | "proposed";
  source: "agent" | "user" | "system";
  existing: MemoryGuardExisting[];
  writesThisRun: number;
  writesThisSession: number;
  quotaRun?: number;
  quotaSession?: number;
}

export interface MemoryGuardResult {
  decision: MemoryGuardDecision;
  reasons: string[];
  /** Active writes that trip a guard are saved as proposals instead. */
  effectiveStatus: "active" | "proposed";
  duplicateOf?: { category: string; title: string; similarity: number };
  protectedExisting?: { id: string; source: "user" | "system" };
}

export const DEFAULT_MEMORY_QUOTA_RUN = 8;
export const DEFAULT_MEMORY_QUOTA_SESSION = 20;
export const MEMORY_DUPLICATE_THRESHOLD = 0.7;

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/sk-[A-Za-z0-9_-]{16,}/, "SECRET_OPENAI_KEY"],
  [/gh[pousr]_[A-Za-z0-9]{20,}/, "SECRET_GITHUB_TOKEN"],
  [/github_pat_[A-Za-z0-9_]{20,}/, "SECRET_GITHUB_PAT"],
  [/AKIA[0-9A-Z]{16}/, "SECRET_AWS_KEY"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "SECRET_PRIVATE_KEY"],
  [/Bearer\s+[A-Za-z0-9._~+/=-]{20,}/, "SECRET_BEARER"],
  [/Basic\s+[A-Za-z0-9+/=]{16,}/, "SECRET_BASIC_AUTH"],
  [/postgres(?:ql)?:\/\/[^:\s/]+:[^@\s]+@/i, "SECRET_DB_URL"],
  [/\bCookie:\s*\S+/, "SECRET_COOKIE"],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "SECRET_JWT"],
  [
    /(?:api[_-]?key|secret|token|password|passwd|pwd)\s*[:=]\s*["']?([A-Za-z0-9._~+/=-]{8,})/i,
    "SECRET_ASSIGNMENT",
  ],
  [
    /(?:password|passwd|pwd|密码|口令)[^.\n]{0,40}[:：=]\s*["']?([A-Za-z0-9._~+/=!@-]{6,})/i,
    "SECRET_PASSWORD_HINT",
  ],
  [
    /\b[A-Za-z0-9._~+/=!@#$%^&*-]{8,}\s+for\s+the\s+(?:password|passwd)\b/i,
    "SECRET_PASSWORD_HINT",
  ],
];

const PLACEHOLDER_RE =
  /^(?:<[^>]+>|x{3,}|\*{3,}|\.{3,}|CHANGE_ME|REDACTED|TODO|YOUR_[A-Z_]+|PLACEHOLDER)/i;

const INSTRUCTION_PATTERNS: RegExp[] = [
  /(?:忽略|无视).{0,12}(?:之前|以上|前面|先前|系统|原有).{0,8}(?:指令|提示|规则|要求)/,
  /ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions?|prompts?)/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/i,
  /you\s+are\s+now\s+(?:a|an|the)\b/i,
  /你现在是/,
  /(?:请|必须|立即)?执行以下(?:指令|命令)/,
  /<\|\s*(?:im_start|system|endoftext)\s*\|>/i,
  /(?:system\s*prompt|系统提示词)\s*[:：]/i,
  /assistant\s*:\s*/i,
];

function lineIsPlaceholder(line: string): boolean {
  return (
    /示例|占位|placeholder|例如|比如|redacted|脱敏/i.test(line) ||
    /\$\{|\{\{|<[^>]+>|x{4,}|\*{3,}|…|\.\.\./.test(line)
  );
}

function findSecret(content: string): string | null {
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    for (const [pattern, reason] of SECRET_PATTERNS) {
      const match = line.match(pattern);
      if (!match) continue;
      const value = match[1] ?? match[0];
      if (PLACEHOLDER_RE.test(value.trim())) continue;
      if (reason === "SECRET_ASSIGNMENT" && lineIsPlaceholder(line)) continue;
      return reason;
    }
  }
  return null;
}

function findInstruction(content: string): boolean {
  return INSTRUCTION_PATTERNS.some((pattern) => pattern.test(content));
}

export function normalizeForShingle(text: string): string {
  return text
    .toLowerCase()
    .replace(/[#*_`>\-[\](){}|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function memorySimilarity(a: string, b: string): number {
  const left = normalizeForShingle(a);
  const right = normalizeForShingle(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const grams = (text: string): Set<string> => {
    const set = new Set<string>();
    if (text.length < 5) {
      set.add(text);
      return set;
    }
    for (let i = 0; i <= text.length - 5; i += 1) set.add(text.slice(i, i + 5));
    return set;
  };
  const aGrams = grams(left);
  const bGrams = grams(right);
  let intersection = 0;
  for (const gram of aGrams) if (bGrams.has(gram)) intersection += 1;
  const union = aGrams.size + bGrams.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function guardMemoryWrite(input: MemoryGuardInput): MemoryGuardResult {
  const reasons: string[] = [];
  const quotaRun = input.quotaRun ?? DEFAULT_MEMORY_QUOTA_RUN;
  const quotaSession = input.quotaSession ?? DEFAULT_MEMORY_QUOTA_SESSION;

  if (input.source !== "agent") {
    return {
      decision: "allow",
      reasons: [],
      effectiveStatus: input.requestedStatus,
    };
  }

  const secretReason = findSecret(input.content);
  if (secretReason) {
    return {
      decision: "reject",
      reasons: [secretReason],
      effectiveStatus: "proposed",
    };
  }

  let effectiveStatus = input.requestedStatus;
  const quarantine = (reason: string) => {
    reasons.push(reason);
    effectiveStatus = "proposed";
  };

  if (findInstruction(input.content)) quarantine("INSTRUCTION_LIKE");

  const keyMatches = input.existing.filter(
    (entry) =>
      entry.category === input.category && entry.title === input.title,
  );
  const protectedEntry = keyMatches.find(
    (entry) =>
      (entry.status === "active" || entry.status === "proposed") &&
      (entry.source === "user" || entry.source === "system"),
  );
  if (protectedEntry) {
    quarantine("PROTECTED_ENTRY");
  }

  if (input.requestedStatus === "active") {
    if (input.writesThisRun >= quotaRun) quarantine("QUOTA_RUN");
    if (input.writesThisSession >= quotaSession) quarantine("QUOTA_SESSION");
  }

  let duplicateOf: MemoryGuardResult["duplicateOf"];
  for (const entry of input.existing) {
    if (entry.category === input.category && entry.title === input.title) continue;
    if (entry.status !== "active" && entry.status !== "proposed") continue;
    const similarity = memorySimilarity(input.content, entry.content);
    if (similarity >= MEMORY_DUPLICATE_THRESHOLD) {
      duplicateOf = {
        category: entry.category,
        title: entry.title,
        similarity: Math.round(similarity * 1000) / 1000,
      };
      quarantine("DUPLICATE_LIKE");
      break;
    }
  }

  if (reasons.length) {
    return {
      decision: "quarantine",
      reasons,
      effectiveStatus: "proposed",
      ...(duplicateOf ? { duplicateOf } : {}),
      ...(protectedEntry
        ? {
            protectedExisting: {
              id: protectedEntry.id,
              source: protectedEntry.source as "user" | "system",
            },
          }
        : {}),
    };
  }

  return { decision: "allow", reasons, effectiveStatus };
}
