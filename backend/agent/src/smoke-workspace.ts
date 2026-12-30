import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agentSessions, projects, repoSnapshots } from "@reintest/db";
import { db } from "./db.js";
import {
  cleanupOrphanWorkspaces,
  removeSessionWorkspace,
  sessionRepoDir,
  syncSessionWorkspace,
  workspaceRoot,
} from "./workspace.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const [repo] = await db
  .select({
    projectId: repoSnapshots.projectId,
    workspaceId: projects.workspaceId,
    repoFullName: repoSnapshots.repoFullName,
    branch: repoSnapshots.defaultBranch,
  })
  .from(repoSnapshots)
  .innerJoin(projects, eq(projects.id, repoSnapshots.projectId))
  .limit(1);
if (!repo) {
  console.log("[workspace:smoke] skipped (no linked repository)");
  process.exit(0);
}

const [session] = await db
  .insert(agentSessions)
  .values({
    workspaceId: repo.workspaceId,
    projectId: repo.projectId,
    title: "smoke-workspace",
    status: "idle",
  })
  .returning({ id: agentSessions.id });
assert(session, "failed to create smoke session");

let exitCode = 0;
try {
  const first = await syncSessionWorkspace(session.id, repo.branch);
  assert(first.ok, "sync failed");
  assert(first.created, "first sync should create the workspace");
  assert(first.branch === repo.branch, `unexpected branch ${first.branch}`);
  const gitConfigPath = join(sessionRepoDir(session.id), ".git", "config");
  const info = await stat(gitConfigPath).catch(() => null);
  assert(info?.isFile(), `expected cloned repository metadata at ${gitConfigPath}`);
  assert(first.manifest.includes("files:"), "manifest missing file summary");
  const gitConfig = await readFile(join(sessionRepoDir(session.id), ".git", "config"), "utf8");
  assert(!gitConfig.includes("extraHeader"), "token header leaked into .git/config");
  assert(!/@[^/]+\//.test(gitConfig), "credentials leaked into the git remote URL");

  const second = await syncSessionWorkspace(session.id, repo.branch);
  assert(!second.created, "second sync should reuse the workspace");

  let rejected = false;
  try {
    await syncSessionWorkspace(session.id, "-bad branch");
  } catch {
    rejected = true;
  }
  assert(rejected, "invalid branch was not rejected");

  // A workspace directory with no DB row is swept on worker startup.
  const orphanId = randomUUID();
  const orphanDir = join(workspaceRoot(), "workspaces", orphanId);
  await mkdir(join(orphanDir, ".codex", "inputs", "repo"), { recursive: true });
  await writeFile(join(orphanDir, ".codex", "inputs", "repo", "marker.txt"), "orphan");
  const swept = await cleanupOrphanWorkspaces();
  assert(swept >= 1, `orphan workspace was not swept: ${swept}`);
  const orphanStillExists = await stat(orphanDir).catch(() => null);
  assert(!orphanStillExists, "orphan workspace still exists");

  console.log("[workspace:smoke] ok", {
    repo: first.repoFullName,
    branch: first.branch,
    commit: first.commitSha,
    manifest: first.manifest.split("\n").slice(0, 4),
  });
} catch (error) {
  exitCode = 1;
  console.error("[workspace:smoke] failed", error);
} finally {
  await db.delete(agentSessions).where(eq(agentSessions.id, session.id));
  await removeSessionWorkspace(session.id).catch(() => undefined);
  await rm(sessionRepoDir(session.id), { recursive: true, force: true }).catch(
    () => undefined,
  );
}
process.exit(exitCode);
