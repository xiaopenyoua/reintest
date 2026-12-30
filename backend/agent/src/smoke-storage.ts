import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agentSessions, projects, workspaces } from "@reintest/db";
import { db, pool } from "./db.js";
import { ensureAgentWorkspace, ensureSessionWorkspace, materializeUploadedDocuments } from "./workspace.js";
import { isAllowedPath } from "./policy.js";
import {
  listProjectContextMeta,
  readProjectContextFile,
  writeProjectMemory,
} from "./project-context.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const [workspace] = await db.select({ id: workspaces.id }).from(workspaces).limit(1);
assert(workspace, "no workspace");
const projectId = randomUUID();
const sessionA = randomUUID();
const sessionB = randomUUID();
let ok = false;

try {
  await db.insert(projects).values({
    id: projectId,
    workspaceId: workspace.id,
    name: `smoke-agent-storage-${projectId.slice(0, 8)}`,
    type: "frontend",
    status: "created",
  });
  await db.insert(agentSessions).values([
    { id: sessionA, workspaceId: workspace.id, projectId, title: "smoke-a", status: "idle" },
    { id: sessionB, workspaceId: workspace.id, projectId, title: "smoke-b", status: "idle" },
  ]);

  const layoutA = await ensureAgentWorkspace(sessionA);
  const layoutB = await ensureAgentWorkspace(sessionB);
  assert(layoutA.workspaceDir === layoutB.workspaceDir, "sessions must share project workspace");
  assert(layoutA.codexHome === layoutB.codexHome, "sessions must share project CODEX_HOME");
  assert(layoutA.codexHome === layoutA.workspaceDir, "CODEX_HOME must be the workspace root (.codex)");
  assert(
    layoutA.workspaceDir.endsWith(`/workspaces/${workspace.id}/${projectId}/.codex`),
    `unexpected project .codex layout: ${layoutA.workspaceDir}`,
  );
  assert(layoutA.workDir !== layoutB.workDir, "session work dirs must be isolated");
  assert(layoutA.sessionRel === `workspace/sessions/sess--${sessionA}`, "sessionRel mismatch");
  const agents = await readFile(join(layoutA.workspaceDir, "AGENTS.md"), "utf8");
  assert(
    agents.includes("inputs/project-docs/") &&
      agents.includes("memory/") &&
      agents.includes("workspace/sessions/sess--<sessionId>/") &&
      agents.includes(".codex"),
    "AGENTS.md contract missing",
  );
  const dirs = await readdir(layoutA.workspaceDir, { withFileTypes: true });
  const dirNames = dirs.map((entry) => entry.name);
  for (const required of ["AGENTS.md", "inputs", "memory", "skills", "agents", "runs", "workspace"]) {
    assert(dirNames.includes(required), `missing .codex entry: ${required} (${dirNames.join(", ")})`);
  }

  // Path policy: project platform dirs and current session allowed; Codex native state,
  // other sessions and paths outside .codex denied.
  assert(await isAllowedPath(layoutA.workspaceDir, [], "inputs/project-docs/x.md", sessionA), "project docs denied");
  assert(await isAllowedPath(layoutA.workspaceDir, [], "inputs/repo/routes/web.php", sessionA), "repo denied");
  assert(await isAllowedPath(layoutA.workspaceDir, [], "memory/x.md", sessionA), "memory denied");
  assert(await isAllowedPath(layoutA.workspaceDir, [], "skills/web-app-exploration/SKILL.md", sessionA), "skills denied");
  assert(await isAllowedPath(layoutA.workspaceDir, [], "agents/orchestrator.md", sessionA), "agents denied");
  assert(await isAllowedPath(layoutA.workspaceDir, [], "AGENTS.md", sessionA), "AGENTS.md denied");
  assert(await isAllowedPath(layoutA.workspaceDir, [], `${layoutA.workRel}/.reintest/x.json`, sessionA), "own work denied");
  assert(await isAllowedPath(layoutA.workspaceDir, [], `${layoutB.workRel}/.reintest/x.json`, sessionB), "own work denied for sessionB");
  assert(await isAllowedPath(layoutA.workspaceDir, [], `${layoutB.workRel}/.reintest/x.json`, sessionA) === false, "other session allowed");
  for (const denied of [
    "config.toml",
    "sessions/thread.jsonl",
    "state_5.sqlite",
    "thread_history_1.sqlite",
    "logs_1.sqlite",
    "tmp/scratch.txt",
    "skills/.system/builtin/SKILL.md",
    "runs/out.txt",
    "workspace/sessions",
  ]) {
    assert(
      await isAllowedPath(layoutA.workspaceDir, [], denied, sessionA) === false,
      `codex/native path allowed: ${denied}`,
    );
  }
  assert(await isAllowedPath(layoutA.workspaceDir, [], "../../etc/passwd", sessionA) === false, "outside allowed");

  // Uploaded doc resolution: storage key inside .codex stays relative; no copies.
  const docKey = `${layoutA.projectKey}/inputs/project-docs/projectdoc--abc--prd.md`;
  await mkdir(layoutA.projectDocsDir, { recursive: true });
  await writeFile(join(layoutA.workspaceDir, "inputs/project-docs/projectdoc--abc--prd.md"), "doc-marker");
  const resolved = await materializeUploadedDocuments(sessionA, [{ name: "prd.md", path: docKey }], "project");
  assert(resolved.length === 1, "project doc not resolved");
  assert(resolved[0]!.relativePath === "inputs/project-docs/projectdoc--abc--prd.md", `unexpected doc relative path ${resolved[0]!.relativePath}`);

  // Session temp doc isolated from another session's scope.
  const tempFileA = join(layoutA.tempDocsDir, "sessiontmp--t1--note.txt");
  await writeFile(tempFileA, "session-a-temp");
  const tempKeyA = `${layoutA.projectKey}/workspace/sessions/sess--${sessionA}/temp-docs/sessiontmp--t1--note.txt`;
  const resolvedTemp = await materializeUploadedDocuments(sessionA, [{ name: "note.txt", path: tempKeyA }], "session");
  assert(resolvedTemp[0]?.relativePath === `${layoutA.sessionRel}/temp-docs/sessiontmp--t1--note.txt`, "temp doc relative path mismatch");

  // Staged tmp keys and absolute legacy paths are never resolved.
  const staged = await materializeUploadedDocuments(
    sessionA,
    [
      { name: "staged.md", path: "tmp/w/uploadtmp--1--staged.md" },
      { name: "abs.md", path: "/etc/hosts" },
    ],
    "project",
  );
  assert(staged.length === 0, "staged/absolute paths must not resolve");

  // Memory files are authoritative for agent reads.
  const written = await writeProjectMemory({
    projectId,
    category: "conventions",
    title: "Smoke memory rule",
    content: "original-file-content",
    requestedStatus: "active",
    source: "agent",
    agentKey: "orchestrator",
    sessionId: sessionA,
  });
  assert(written.ok, "writeProjectMemory failed");
  const memoryFiles = await readdir(layoutA.memoryDir);
  const memFile = memoryFiles.find((name) => name.startsWith("projectmem--active--conventions--"));
  assert(memFile, `memory file missing: ${memoryFiles.join(", ")}`);
  const memAbs = join(layoutA.memoryDir, memFile);
  const original = await readFile(memAbs, "utf8");
  assert(original.includes("original-file-content"), "memory file content missing");
  const replaced = original.replace("---\noriginal-file-content", "---\nedited-on-disk-content");
  await writeFile(memAbs, replaced, "utf8");
  const readBack = await readProjectContextFile(projectId, "conventions", "Smoke memory rule");
  assert(readBack?.content === "edited-on-disk-content", `agent read did not use authoritative memory file: ${JSON.stringify(readBack?.content)}`);
  const meta = await listProjectContextMeta(projectId, ["active"]);
  assert(meta.some((item) => item.title === "Smoke memory rule"), "memory list missing entry");
  assert(meta.find((item) => item.title === "Smoke memory rule")?.chars === "edited-on-disk-content".length, "memory list did not use file");

  await ensureSessionWorkspace(sessionA);
  ok = true;
  console.log("[agent storage:smoke] ok", {
    projectRoot: layoutA.projectKey,
    codexHome: layoutA.codexHome.split("/").slice(-2).join("/"),
    memoryFiles,
  });
} catch (error) {
  console.error("[agent storage:smoke] failed", error);
} finally {
  const [project] = await db
    .select({ workspaceId: projects.workspaceId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  const { workspaceStorageRoot } = await import("./storage-paths.js");
  if (project) {
    await rm(join(workspaceStorageRoot(), "workspaces", project.workspaceId, projectId), {
      recursive: true,
      force: true,
    }).catch(() => undefined);
  }
  await db.delete(agentSessions).where(eq(agentSessions.projectId, projectId));
  await db.delete(projects).where(eq(projects.id, projectId));
  await pool.end();
}
process.exit(ok ? 0 : 1);
