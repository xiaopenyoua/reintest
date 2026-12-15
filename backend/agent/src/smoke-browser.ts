import { readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { and, desc, eq } from "drizzle-orm";
import { agentSessions, environments, projects, sessionEvents } from "@reintest/db";
import { db } from "./db.js";
import { closeBrowser, openBrowser, readBrowser } from "./browser.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const [project] = await db
  .select({
    id: projects.id,
    workspaceId: projects.workspaceId,
    name: projects.name,
    baseUrl: environments.baseUrl,
    environmentId: environments.id,
  })
  .from(projects)
  .innerJoin(environments, eq(environments.projectId, projects.id))
  .where(eq(projects.name, "bookstack"))
  .orderBy(desc(environments.createdAt))
  .limit(1);
if (!project) {
  console.log("[browser:smoke] skipped (no bookstack project/environment)");
  process.exit(0);
}

const base = project.baseUrl.replace(/\/$/, "");
const [session] = await db
  .insert(agentSessions)
  .values({
    workspaceId: project.workspaceId,
    projectId: project.id,
    environmentId: project.environmentId,
    title: "smoke-browser",
    status: "idle",
  })
  .returning({ id: agentSessions.id });
assert(session, "failed to create smoke session");

let exitCode = 0;
try {
  const page = await openBrowser(session.id, `${base}/login`);
  assert(page.title.length > 0, "page title is empty");
  assert(page.url.startsWith(base), `unexpected url ${page.url}`);
  assert(page.textPreview.length > 0, "page text is empty");

  const again = await readBrowser(session.id);
  assert(again.url === page.url, "readBrowser changed the URL");

  const events = await db
    .select({ type: sessionEvents.type, payload: sessionEvents.payload })
    .from(sessionEvents)
    .where(
      and(
        eq(sessionEvents.sessionId, session.id),
        eq(sessionEvents.type, "browser_step"),
      ),
    );
  const screenshot = events
    .map((event) => (event.payload as { screenshot?: unknown }).screenshot)
    .find((value): value is string => typeof value === "string");
  assert(screenshot, "no browser_step carried a screenshot");
  const dir = fileURLToPath(new URL("../data/exploration/", import.meta.url));
  const files = await readdir(`${dir}${session.id}`);
  assert(files.includes(screenshot), `screenshot ${screenshot} missing`);

  console.log("[browser:smoke] ok", {
    url: page.url,
    title: page.title,
    steps: events.length,
    screenshot,
  });
} catch (error) {
  exitCode = 1;
  console.error("[browser:smoke] failed", error);
} finally {
  await closeBrowser(session.id).catch(() => undefined);
  await db.delete(agentSessions).where(eq(agentSessions.id, session.id));
  await rm(fileURLToPath(new URL(`../data/exploration/${session.id}`, import.meta.url)), {
    recursive: true,
    force: true,
  }).catch(() => undefined);
}
process.exit(exitCode);
