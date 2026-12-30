import { randomUUID } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import { agentSessions, environments, projectContext, projects, users, workspaces } from "@reintest/db";
import { db, pool } from "../src/db.js";
import { uploadRoutes } from "../src/routes/uploads.js";
import { recordProjectSources, normalizeDocuments, removeProjectDocument } from "../src/project-sources.js";
import { mirrorMemoryRowToFile } from "../src/memory-files.js";
import {
  apiProjectDir,
  apiProjectDocsDir,
  apiProjectRoot,
  cleanupEmptyStagingDirs,
  storageKeyToAbs,
} from "../src/storage.js";
import {
  projectScopeKey,
  sessionTempDocsKey,
} from "@reintest/shared/storage-paths";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const [workspace] = await db.select({ id: workspaces.id }).from(workspaces).limit(1);
const [smokeUser] = await db.select({ id: users.id }).from(users).limit(1);
assert(workspace, "no workspace available for smoke test");
const projectId = randomUUID();
const sessionId = randomUUID();
const otherSessionId = randomUUID();
const bug = { done: false };

try {
  await db.insert(projects).values({
    id: projectId,
    workspaceId: workspace.id,
    name: `smoke-storage-${projectId.slice(0, 8)}`,
    type: "frontend",
    status: "created",
  });
  const [environment] = await db
    .insert(environments)
    .values({
      projectId,
      name: "Default",
      baseUrl: "https://example.test",
      authType: "none",
      variables: {},
    })
    .returning();
  assert(environment, "failed to create environment");
  await db.insert(agentSessions).values([
    { id: sessionId, workspaceId: workspace.id, projectId, title: "smoke-session-1", status: "idle" },
    { id: otherSessionId, workspaceId: workspace.id, projectId, title: "smoke-session-2", status: "idle" },
  ]);

  const app = Fastify();
  app.addHook("preHandler", async (request) => {
    request.auth = {
      user: {
        id: "smoke-user",
        keycloakSub: "smoke-user",
        email: null,
        name: "Smoke User",
        avatarUrl: null,
      },
      workspaces: [
        {
          workspaceId: workspace!.id,
          name: "Workspace",
          role: "owner",
        },
      ],
    };
  });
  await app.register(uploadRoutes);
  await app.ready();

  // 1) Project document upload lands in project-scope inputs/project-docs.
  const projectUpload = await app.inject({
    method: "POST",
    url: "/v1/uploads",
    payload: {
      name: "prd.md",
      mimeType: "text/markdown",
      data: Buffer.from("# PRD\n\nproject-doc-marker\n").toString("base64"),
      scope: "project",
      projectId,
    },
  });
  assert(projectUpload.statusCode === 201, `project upload failed: ${projectUpload.statusCode} ${projectUpload.body}`);
  const projectDoc = projectUpload.json() as { id: string; name: string; path: string };
  assert(!projectDoc.path.startsWith("/"), "project document path must be relative");
  assert(
    projectDoc.path.startsWith(`${projectScopeKey(workspace.id, projectId)}/inputs/project-docs/projectdoc--`),
    `unexpected project doc path: ${projectDoc.path}`,
  );
  const projectDocAbs = join(apiProjectDocsDir(workspace.id, projectId), projectDoc.path.split("/").pop()!);
  assert((await stat(projectDocAbs)).isFile(), "project document file was not written");
  const codexRoot = apiProjectRoot(workspace.id, projectId);
  assert(
    (await stat(join(codexRoot, "AGENTS.md"))).isFile(),
    "project .codex/AGENTS.md was not initialized",
  );
  assert(
    (await stat(join(codexRoot, "skills", "web-app-exploration", "SKILL.md"))).isFile(),
    "project .codex skills were not copied",
  );

  // 2) Session temporary upload lands under that session's temp-docs only.
  const sessionUpload = await app.inject({
    method: "POST",
    url: "/v1/uploads",
    payload: {
      name: "temp.txt",
      mimeType: "text/plain",
      data: Buffer.from("session-temp-marker").toString("base64"),
      scope: "session",
      sessionId,
    },
  });
  assert(sessionUpload.statusCode === 201, `session upload failed: ${sessionUpload.statusCode} ${sessionUpload.body}`);
  const sessionDoc = sessionUpload.json() as { path: string };
  assert(
    sessionDoc.path.startsWith(`${sessionTempDocsKey(workspace.id, projectId, sessionId)}/sessiontmp--`),
    `unexpected session temp path: ${sessionDoc.path}`,
  );
  assert(!sessionDoc.path.includes(otherSessionId), "session temp doc leaked to another session");
  const sessionDocAbs = storageKeyToAbs(sessionDoc.path);
  assert(sessionDocAbs && (await stat(sessionDocAbs)).isFile(), "session temp document was not written");

  // 2b) Workspace-only draft upload lands in data/tmp staging (relative key).
  const stagedUpload = await app.inject({
    method: "POST",
    url: "/v1/uploads",
    payload: {
      name: "staged-draft.md",
      mimeType: "text/markdown",
      data: Buffer.from("staged-draft-marker").toString("base64"),
      workspaceId: workspace.id,
    },
  });
  assert(stagedUpload.statusCode === 201, `staged upload failed: ${stagedUpload.statusCode} ${stagedUpload.body}`);
  const stagedDoc = stagedUpload.json() as { id: string; name: string; path: string };
  assert(
    stagedDoc.path.startsWith(`tmp/${workspace.id}/uploadtmp--`),
    `unexpected staging path: ${stagedDoc.path}`,
  );
  const stagedAbs = storageKeyToAbs(stagedDoc.path);
  assert(stagedAbs && (await stat(stagedAbs)).isFile(), "staged upload file was not written");
  assert(
    normalizeDocuments([{ name: stagedDoc.name, path: stagedDoc.path }]).length === 1,
    "normalizeDocuments rejected staging key",
  );
  assert(
    normalizeDocuments([{ name: "abs.txt", path: stagedAbs! }]).length === 0,
    "normalizeDocuments accepted absolute path",
  );

  // 3) Source recording stores relative keys, moves staged uploads into
  // `.codex/inputs/project-docs`, mirrors memory file, lists relative path.
  const normalized = normalizeDocuments([
    { name: projectDoc.name, path: projectDoc.path },
    { name: stagedDoc.name, path: stagedDoc.path },
  ]);
  assert(normalized.length === 2, "normalizeDocuments rejected storage keys");
  await recordProjectSources(db, {
    projectId,
    environmentId: environment.id,
    documents: normalized,
    createdBy: smokeUser?.id ?? null,
  });
  const [updatedEnv] = await db
    .select({ variables: environments.variables })
    .from(environments)
    .where(eq(environments.id, environment.id))
    .limit(1);
  const storedDocs = (
    (updatedEnv?.variables as { sources?: { documents?: Array<{ path: string }> } } | null)
      ?.sources?.documents ?? []
  );
  assert(storedDocs.length === 2, "env did not store both document keys");
  assert(
    storedDocs.some((item) => item.path === projectDoc.path),
    "env did not store relative project doc key",
  );
  const movedStaged = storedDocs.find((item) => item.path !== projectDoc.path);
  assert(
    movedStaged &&
      movedStaged.path.startsWith(
        `${projectScopeKey(workspace.id, projectId)}/inputs/project-docs/projectdoc--`,
      ),
    `staged upload was not moved into project docs: ${movedStaged?.path}`,
  );
  const movedStagedAbs = storageKeyToAbs(movedStaged.path);
  assert(movedStagedAbs && (await stat(movedStagedAbs)).isFile(), "moved staged document missing");
  const stagedStillExists = await stat(stagedAbs).catch(() => null);
  assert(!stagedStillExists, "staged upload still exists after move");
  const sourceRows = await db
    .select()
    .from(projectContext)
    .where(eq(projectContext.projectId, projectId));
  const sourceRow = sourceRows.find((row) => row.title === "上传的文档");
  assert(sourceRow, "source memory row missing");
  assert(sourceRow.content.includes("inputs/project-docs/"), `source memory not project-relative: ${sourceRow.content}`);
  assert(!sourceRow.content.includes("/Volumes/"), "source memory leaked absolute host path");
  assert(!sourceRow.content.includes("tmp/"), "source memory leaked staging path");
  const memoryFiles = await db.select().from(projectContext).where(eq(projectContext.projectId, projectId));
  assert(memoryFiles.length > 0, "memory rows missing");
  const root = apiProjectRoot(workspace.id, projectId);
  const { readdir } = await import("node:fs/promises");
  const files = await readdir(join(root, "memory"));
  assert(
    files.some((name) => name.startsWith("projectmem--active--sources--")),
    `memory file mirror missing: ${files.join(", ")}`,
  );

  // 4) API memory writes mirror to file.
  const [contextRow] = await db
    .insert(projectContext)
    .values({
      projectId,
      category: "conventions",
      title: "Smoke convention",
      content: "smoke-memory-marker",
      summary: "smoke",
      source: "user",
      status: "active",
      confidence: "verified",
    })
    .returning();
  assert(contextRow, "failed to insert memory row");
  await mirrorMemoryRowToFile(contextRow);
  const memoryFilesAfter = await readdir(join(root, "memory"));
  const conventionFile = memoryFilesAfter.find((name) =>
    name.startsWith("projectmem--active--conventions--"),
  );
  assert(conventionFile, "convention memory file missing");
  const memoryFileContent = await readFile(join(root, "memory", conventionFile), "utf8");
  assert(memoryFileContent.includes("smoke-memory-marker"), "memory file content missing");

  // 5) Removing a project document removes its file.
  const removed = await removeProjectDocument(db, {
    projectId,
    path: projectDoc.path,
    createdBy: smokeUser?.id ?? null,
  });
  assert(removed, "removeProjectDocument failed");
  const docStillExists = await stat(projectDocAbs).catch(() => null);
  assert(!docStillExists, "removed project document file still exists on disk");

  await app.close();
  console.log("[storage:smoke] ok", {
    projectScope: projectScopeKey(workspace.id, projectId),
    memoryFiles: memoryFilesAfter,
    sessionTempDoc: sessionDoc.path,
  });
  bug.done = true;
} catch (error) {
  console.error("[storage:smoke] failed", error);
} finally {
  await db.delete(agentSessions).where(eq(agentSessions.projectId, projectId));
  await db.delete(projectContext).where(eq(projectContext.projectId, projectId));
  await db.delete(environments).where(eq(environments.projectId, projectId));
  await db.delete(projects).where(eq(projects.id, projectId));
  await rm(apiProjectDir(workspace.id, projectId), { recursive: true, force: true }).catch(() => undefined);
  await cleanupEmptyStagingDirs(workspace.id).catch(() => undefined);
  await pool.end();
}
process.exit(bug.done ? 0 : 1);
