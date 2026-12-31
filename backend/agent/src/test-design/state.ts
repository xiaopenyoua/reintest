import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { appendAgentEvent } from "../pending.js";
import { ensureSessionWorkspace, sessionWorkspaceDir } from "../workspace.js";
import { resolveSessionLayout, sessionWorkRelative } from "../storage-paths.js";
import { getBrowserOwnedData } from "../browser.js";
import { getBrowserNavRoutes } from "../browser-navigation.js";
import { computeTestDesignStatus } from "./coverage.js";
import {
  emptyTestDesignState,
  type TestDesignGoal,
  type TestDesignState,
} from "./types.js";

export const TEST_DESIGN_DIR = ".reintest";
export const TEST_DESIGN_STATE_FILE = "test-design-state.json";
export const TEST_DESIGN_STATE_RELATIVE_PATH = `${TEST_DESIGN_DIR}/${TEST_DESIGN_STATE_FILE}`;

function statePath(sessionId: string): string {
  return join(sessionWorkspaceDir(sessionId), TEST_DESIGN_DIR, TEST_DESIGN_STATE_FILE);
}

function parseState(raw: string, sessionId: string): TestDesignState | null {
  try {
    const parsed = JSON.parse(raw) as Partial<TestDesignState>;
    if (!parsed || parsed.version !== 1) return null;
    const base = emptyTestDesignState(sessionId, parsed.goal as Partial<TestDesignGoal>);
    return {
      ...base,
      ...parsed,
      goal: { ...base.goal, ...(parsed.goal ?? {}) },
      pages: Array.isArray(parsed.pages) ? parsed.pages : [],
      entities: Array.isArray(parsed.entities) ? parsed.entities : [],
      behaviors: Array.isArray(parsed.behaviors) ? parsed.behaviors : [],
      knowledge: Array.isArray(parsed.knowledge) ? parsed.knowledge : [],
      understanding:
        parsed.understanding && typeof parsed.understanding === "object"
          ? parsed.understanding
          : {},
      cleanup: {
        ...base.cleanup,
        ...(parsed.cleanup ?? {}),
        records: Array.isArray(parsed.cleanup?.records) ? parsed.cleanup.records : [],
        checks: Array.isArray(parsed.cleanup?.checks) ? parsed.cleanup.checks : [],
      },
      cases: Array.isArray(parsed.cases) ? parsed.cases : [],
    };
  } catch {
    return null;
  }
}

export async function loadTestDesignState(
  sessionId: string,
): Promise<TestDesignState | null> {
  await resolveSessionLayout(sessionId);
  const raw = await readFile(statePath(sessionId), "utf8").catch(() => null);
  if (!raw) return null;
  return parseState(raw, sessionId);
}

/**
 * Synchronous loader used by the worker's deterministic tool gate before a
 * tool call. The state file is a small JSON document in the session workspace.
 */
export function loadTestDesignStateSync(sessionId: string): TestDesignState | null {
  try {
    const raw = readFileSync(statePath(sessionId), "utf8");
    return parseState(raw, sessionId);
  } catch {
    return null;
  }
}

export async function saveTestDesignState(
  sessionId: string,
  state: TestDesignState,
): Promise<string> {
  const workspace = await ensureSessionWorkspace(sessionId);
  const dir = join(workspace, TEST_DESIGN_DIR);
  await mkdir(dir, { recursive: true });
  const next: TestDesignState = {
    ...state,
    sessionId,
    updatedAt: new Date().toISOString(),
  };
  const compact = JSON.stringify(next, null, 2);
  await writeFile(join(dir, TEST_DESIGN_STATE_FILE), compact, "utf8");
  const status = computeTestDesignStatus(next, getBrowserOwnedData(sessionId), getBrowserNavRoutes(sessionId));
  const relativePath = sessionWorkRelative(sessionId, TEST_DESIGN_STATE_RELATIVE_PATH);
  await appendAgentEvent(sessionId, "test_design_state", {
    path: relativePath,
    sha256: createHash("sha256").update(compact, "utf8").digest("hex"),
    milestones: status.milestones,
    counts: {
      pages: next.pages.length,
      entities: next.entities.length,
      behaviors: next.behaviors.length,
      knowledge: next.knowledge.length,
      cases: next.cases.length,
    },
    coverageGaps: status.gaps.length,
    understanding: status.understanding.status,
    draftStrategyMode: status.understanding.draftStrategy?.mode ?? null,
    cleanup: status.cleanup.status,
    updatedAt: next.updatedAt,
  });
  return relativePath;
}

export function browserOwnedData(sessionId: string): { markers: string[]; urls: string[] } {
  return getBrowserOwnedData(sessionId);
}
