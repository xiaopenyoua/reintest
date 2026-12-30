import { existsSync, type Dirent } from "node:fs";
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import { agents } from "@reintest/db";
import { skillsForAgentKey } from "@reintest/shared";
import {
  projectAgentsFileContent,
  projectAgentsKey,
  projectAgentKey,
  projectDocsKey,
  projectMemoryKey,
  projectPlatformSessionsKey,
  projectRepoKey,
  projectRunsKey,
  projectScopeKey,
  projectSkillsKey,
  safeStorageId,
} from "@reintest/shared/storage-paths";
import { db } from "./db.js";
import { apiDataRoot } from "./storage.js";

const inFlight = new Map<string, Promise<void>>();

function platformSkillsRoot(): string {
  return resolve(fileURLToPath(new URL("../../agent/skills/", import.meta.url)));
}

async function copyPlatformSkills(
  workspaceId: string,
  projectId: string,
): Promise<void> {
  const sourceRoot = platformSkillsRoot();
  let entries: Dirent[] = [];
  try {
    entries = await readdir(sourceRoot, { withFileTypes: true });
  } catch {
    return;
  }
  const skillsDir = join(apiDataRoot(), projectSkillsKey(workspaceId, projectId));
  await mkdir(skillsDir, { recursive: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const key = safeStorageId(entry.name);
    const sourceDir = join(sourceRoot, entry.name);
    if (!existsSync(join(sourceDir, "SKILL.md"))) continue;
    const targetDir = join(skillsDir, key);
    try {
      await mkdir(targetDir, { recursive: true });
      await cp(sourceDir, targetDir, { recursive: true, force: true });
    } catch (error) {
      console.warn("[api] failed to copy platform skill", {
        skill: entry.name,
        projectId,
        error,
      });
    }
  }
}

function serializeAgentDefinition(row: typeof agents.$inferSelect): string {
  const quote = (value: string) => JSON.stringify(value);
  const tools = Array.isArray(row.tools) ? row.tools : [];
  return [
    "---",
    `key: ${quote(row.key)}`,
    `name: ${quote(row.name)}`,
    `description: ${quote(row.description ?? "")}`,
    `system: ${quote(row.system)}`,
    `model: ${row.model ? quote(row.model) : "null"}`,
    `tools: [${tools.map(quote).join(", ")}]`,
    `skills: [${skillsForAgentKey(row.key).map(quote).join(", ")}]`,
    `isOrchestrator: ${row.isOrchestrator}`,
    `enabled: ${row.enabled}`,
    `version: ${row.version}`,
    "---",
    "",
    (row.soul ?? "").trim(),
    "",
  ].join("\n");
}

async function writeProjectAgentDefinitions(
  workspaceId: string,
  projectId: string,
): Promise<void> {
  let rows: Array<typeof agents.$inferSelect> = [];
  try {
    rows = await db
      .select()
      .from(agents)
      .where(and(eq(agents.workspaceId, workspaceId), eq(agents.enabled, true)));
  } catch (error) {
    console.warn("[api] failed to load workspace agents for project", {
      workspaceId,
      projectId,
      error,
    });
    return;
  }
  if (!rows.length) return;
  const agentsDir = join(apiDataRoot(), projectAgentsKey(workspaceId, projectId));
  await mkdir(agentsDir, { recursive: true });
  for (const row of rows) {
    const target = join(apiDataRoot(), projectAgentKey(workspaceId, projectId, row.key));
    await writeFile(target, serializeAgentDefinition(row), "utf8");
  }
}

async function initializeProjectCodex(input: {
  workspaceId: string;
  projectId: string;
}): Promise<void> {
  const { workspaceId, projectId } = input;
  const root = join(apiDataRoot(), projectScopeKey(workspaceId, projectId));
  await Promise.all([
    mkdir(root, { recursive: true }),
    mkdir(join(apiDataRoot(), projectDocsKey(workspaceId, projectId)), {
      recursive: true,
    }),
    mkdir(join(apiDataRoot(), projectRepoKey(workspaceId, projectId)), {
      recursive: true,
    }),
    mkdir(join(apiDataRoot(), projectMemoryKey(workspaceId, projectId)), {
      recursive: true,
    }),
    mkdir(join(apiDataRoot(), projectSkillsKey(workspaceId, projectId)), {
      recursive: true,
    }),
    mkdir(join(apiDataRoot(), projectAgentsKey(workspaceId, projectId)), {
      recursive: true,
    }),
    mkdir(join(apiDataRoot(), projectRunsKey(workspaceId, projectId)), {
      recursive: true,
    }),
    mkdir(join(apiDataRoot(), projectPlatformSessionsKey(workspaceId, projectId)), {
      recursive: true,
    }),
  ]);
  await writeFile(join(root, "AGENTS.md"), projectAgentsFileContent(), "utf8");
  await copyPlatformSkills(workspaceId, projectId);
  await rm(join(root, "skills", ".system"), { recursive: true, force: true }).catch(
    () => undefined,
  );
  await writeProjectAgentDefinitions(workspaceId, projectId);
}

/**
 * Create/refresh the project `.codex` directory: platform dirs, `AGENTS.md`,
 * platform skills and project agent definitions. Idempotent and serialized per
 * project so concurrent session/upload requests cannot race the copy.
 */
export function ensureProjectCodexInitialized(input: {
  workspaceId: string;
  projectId: string;
}): Promise<void> {
  const key = `${input.workspaceId}:${input.projectId}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const task = initializeProjectCodex(input).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, task);
  return task;
}
