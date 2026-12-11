import { and, eq, notInArray } from "drizzle-orm";
import { memberships, workspaces } from "@reintest/db";
import { db } from "../db.js";
import type { WorkspaceMembership } from "../auth.js";
import { cached } from "./cache.js";
import { fetchWorkspaces } from "./client.js";
import type { TeamWorkspace } from "./types.js";

type LocalRole = WorkspaceMembership["role"];

function mapRole(role: string | null | undefined): LocalRole {
  switch ((role ?? "").toLowerCase()) {
    case "owner":
      return "owner";
    case "admin":
      return "admin";
    case "guest":
    case "viewer":
      return "viewer";
    default:
      return "member";
  }
}

async function loadTeamWorkspaces(token: string, sub: string): Promise<TeamWorkspace[]> {
  return cached(`${sub}:identity`, () => fetchWorkspaces(token));
}

/**
 * Project the team user's workspace list into local workspaces + memberships.
 * team is the source of truth: ids are reused verbatim and memberships the
 * team no longer reports are removed. Returns the fresh membership set for the
 * caller (GET /v1/me).
 */
export async function syncIdentity(
  token: string,
  userId: string,
  sub: string,
): Promise<WorkspaceMembership[]> {
  const teamWorkspaces = await loadTeamWorkspaces(token, sub);
  const now = new Date();
  const result: WorkspaceMembership[] = [];

  for (const workspace of teamWorkspaces) {
    if (!workspace?.id) continue;
    await db
      .insert(workspaces)
      .values({
        id: workspace.id,
        name: workspace.name,
        teamWorkspaceSlug: workspace.slug ?? null,
      })
      .onConflictDoUpdate({
        target: workspaces.id,
        set: {
          name: workspace.name,
          teamWorkspaceSlug: workspace.slug ?? null,
          updatedAt: now,
        },
      });

    const role = mapRole(workspace.user_role);
    await db
      .insert(memberships)
      .values({ workspaceId: workspace.id, userId, role })
      .onConflictDoUpdate({
        target: [memberships.workspaceId, memberships.userId],
        set: { role },
      });

    result.push({
      workspaceId: workspace.id,
      name: workspace.name,
      slug: workspace.slug ?? null,
      role,
    });
  }

  const visibleIds = result.map((item) => item.workspaceId);
  if (visibleIds.length) {
    await db
      .delete(memberships)
      .where(
        and(
          eq(memberships.userId, userId),
          notInArray(memberships.workspaceId, visibleIds),
        ),
      );
  } else {
    await db.delete(memberships).where(eq(memberships.userId, userId));
  }

  return result;
}
