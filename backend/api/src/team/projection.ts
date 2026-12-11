import { and, eq, notInArray } from "drizzle-orm";
import { projects } from "@reintest/db";
import { db } from "../db.js";
import { cached } from "./cache.js";
import { fetchProjects } from "./client.js";
import type { TeamProject } from "./types.js";

function mapProjectStatus(project: TeamProject): "created" | "archived" {
  if (project.archived_at) return "archived";
  if ((project.state ?? "").toLowerCase() === "archived") return "archived";
  return "created";
}

/**
 * Read-through for team projects: fetch the authoritative list, upsert local
 * rows using the team UUID as primary key, then mark anything absent as
 * team_present=false (never delete local history).
 */
export async function syncProjectsForWorkspace(
  token: string,
  sub: string,
  workspace: { id: string; slug: string },
): Promise<TeamProject[]> {
  const teamProjects = await cached(`${sub}:projects:${workspace.id}`, () =>
    fetchProjects(token, workspace.slug),
  );
  const now = new Date();

  for (const project of teamProjects) {
    if (!project?.id) continue;
    await db
      .insert(projects)
      .values({
        id: project.id,
        workspaceId: workspace.id,
        name: project.name,
        status: mapProjectStatus(project),
        teamState: project.state ?? null,
        teamPresent: true,
        teamSyncedAt: now,
      })
      .onConflictDoUpdate({
        target: projects.id,
        set: {
          workspaceId: workspace.id,
          name: project.name,
          status: mapProjectStatus(project),
          teamState: project.state ?? null,
          teamPresent: true,
          teamSyncedAt: now,
          updatedAt: now,
        },
      });
  }

  const visibleIds = teamProjects.map((project) => project.id).filter(Boolean);
  if (visibleIds.length) {
    await db
      .update(projects)
      .set({ teamPresent: false, teamSyncedAt: now })
      .where(
        and(
          eq(projects.workspaceId, workspace.id),
          eq(projects.teamPresent, true),
          notInArray(projects.id, visibleIds),
        ),
      );
  } else {
    await db
      .update(projects)
      .set({ teamPresent: false, teamSyncedAt: now })
      .where(
        and(eq(projects.workspaceId, workspace.id), eq(projects.teamPresent, true)),
      );
  }

  return teamProjects;
}
