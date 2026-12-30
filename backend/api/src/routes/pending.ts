import type { FastifyInstance, FastifyReply } from "fastify";
import { Type } from "typebox";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  agentSessions,
  environments,
  idempotencyKeys,
  memberships,
  pendingActions,
  projects,
  repoSnapshots,
  secrets,
  sessionEvents,
} from "@reintest/db";
import {
  DEFAULT_ROLE_NAME,
  guardQuestionFreeText,
  normalizeEnvironmentRoles,
  normalizeRoleKey,
  PENDING_RESULT_MARKER,
  type AnswerPendingRequest,
  type ConfirmPendingRequest,
  type ConfirmPendingResponse,
  type PendingActionDetail,
  type PendingActionResult,
  type PendingActionSummary,
  type PendingStatus,
  type ProjectStatus,
  type ProjectSummary,
  type RejectPendingRequest,
  type SubmitSecretRequest,
} from "@reintest/shared";
import { db } from "../db.js";
import { decryptSecret, encryptSecret } from "../crypto.js";
import { buildRepoSnapshot } from "../gitea.js";
import {
  readDraftSourceInputs,
  recordProjectSources,
  stripDraftSourceInputs,
} from "../project-sources.js";
import { ensureProjectCodexInitialized } from "../codex-project.js";
import { sendAgentRun } from "../queue.js";

const MUTATION_ROLES = ["owner", "admin", "member"] as const;
const STATUS_VALUES: readonly PendingStatus[] = [
  "proposed",
  "confirmed",
  "rejected",
  "succeeded",
  "executing",
  "failed",
];
const DEFAULT_STATUS: PendingStatus = "proposed";
const CONFIRM_SCOPE = "pending.confirm";
const REJECT_SCOPE = "pending.reject";
const ANSWER_SCOPE = "pending.answer";
const SECRET_SCOPE = "pending.secret";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type PendingRow = typeof pendingActions.$inferSelect;
type SessionRow = typeof agentSessions.$inferSelect;

const OverridesBody = Type.Object({
  name: Type.Optional(Type.String({ maxLength: 200 })),
  type: Type.Optional(Type.String({ maxLength: 100 })),
  baseUrl: Type.Optional(Type.String({ maxLength: 2000 })),
  environmentName: Type.Optional(Type.String({ maxLength: 200 })),
  testAccount: Type.Optional(
    Type.Object({
      username: Type.Optional(Type.String({ maxLength: 300 })),
      loginUrl: Type.Optional(Type.String({ maxLength: 2000 })),
    }),
  ),
});

const ConfirmBody = Type.Object({
  overrides: Type.Optional(OverridesBody),
});

const RejectBody = Type.Object({
  reason: Type.Optional(Type.String({ maxLength: 2000 })),
});

const AnswerBody = Type.Object({
  answers: Type.Record(
    Type.String(),
    Type.Union([Type.String(), Type.Array(Type.String())]),
  ),
  freeText: Type.Optional(Type.Record(Type.String(), Type.String())),
});

const SecretBody = Type.Object({
  username: Type.Optional(Type.String({ maxLength: 300 })),
  password: Type.String({ minLength: 1, maxLength: 500 }),
  loginUrl: Type.Optional(Type.String({ maxLength: 2000 })),
});

function toSummary(row: PendingRow): PendingActionSummary {
  return {
    id: row.id,
    sessionId: row.sessionId,
    toolName: row.toolName,
    kind: row.kind,
    status: row.status,
    args: row.args,
    display: row.display,
    result: row.result,
    error: row.error,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}

function toProjectSummary(row: typeof projects.$inferSelect): ProjectSummary {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    type: row.type,
    status: row.status as ProjectStatus,
    instructions: row.instructions,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isMutationRole(role: string): boolean {
  return (MUTATION_ROLES as readonly string[]).includes(role);
}

async function appendEventTx(
  tx: Tx,
  sessionId: string,
  type: string,
  payload: Record<string, unknown>,
  actor: string,
): Promise<number> {
  const [updated] = await tx
    .update(agentSessions)
    .set({ lastSeq: sql`${agentSessions.lastSeq} + 1`, updatedAt: new Date() })
    .where(eq(agentSessions.id, sessionId))
    .returning();
  if (!updated) throw new Error(`session ${sessionId} disappeared`);
  await tx.insert(sessionEvents).values({
    sessionId,
    seq: updated.lastSeq,
    type,
    actor,
    payload,
  });
  return updated.lastSeq;
}

async function loadOwnedPending(
  tx: Tx,
  id: string,
  userId: string,
): Promise<PendingRow | undefined> {
  const [row] = await tx
    .select({ pending: pendingActions })
    .from(pendingActions)
    .innerJoin(agentSessions, eq(agentSessions.id, pendingActions.sessionId))
    .where(
      and(eq(pendingActions.id, id), eq(agentSessions.userId, userId)),
    )
    .limit(1);
  return row?.pending;
}

function resumeText(
  pending: PendingRow,
  decision: string,
  result: Record<string, unknown> | null,
): string {
  return `${PENDING_RESULT_MARKER}\n${JSON.stringify({
    pendingActionId: pending.id,
    toolCallId: pending.toolCallId,
    toolName: pending.toolName,
    decision,
    result,
    effectRef: pending.effectRef,
  })}`;
}

function nonUndefinedOverrides(
  overrides: ConfirmPendingRequest["overrides"],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!overrides) return out;
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

async function findPendingForUser(pendingId: string, userId: string) {
  const rows = await db
    .select({
      pending: pendingActions,
      session: agentSessions,
      role: memberships.role,
    })
    .from(pendingActions)
    .innerJoin(agentSessions, eq(agentSessions.id, pendingActions.sessionId))
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, agentSessions.workspaceId),
        eq(memberships.userId, userId),
      ),
    )
    .where(
      and(
        eq(pendingActions.id, pendingId),
        eq(agentSessions.userId, userId),
      ),
    )
    .limit(1);
  return rows[0];
}

async function loadPendingForUser(sessionId: string, userId: string) {
  const rows = await db
    .select({ session: agentSessions })
    .from(agentSessions)
    .innerJoin(
      memberships,
      and(
        eq(memberships.workspaceId, agentSessions.workspaceId),
        eq(memberships.userId, userId),
      ),
    )
    .where(
      and(
        eq(agentSessions.id, sessionId),
        eq(agentSessions.userId, userId),
      ),
    )
    .limit(1);
  return rows[0]?.session;
}

async function updateIdempotencyResponse(
  scope: string,
  key: string,
  response: Record<string, unknown>,
): Promise<void> {
  try {
    await db
      .update(idempotencyKeys)
      .set({ status: "completed", response })
      .where(
        and(
          eq(idempotencyKeys.scope, scope),
          eq(idempotencyKeys.key, key),
        ),
      );
  } catch (error) {
    // The project and pending row are already committed; a bookkeeping failure
    // must not turn a successful confirm into a 500.
    console.error("[api] failed to update idempotency response", { scope, key, error });
  }
}

async function enqueueResume(
  session: SessionRow,
  pending: PendingRow,
  decision: string,
  result: Record<string, unknown> | null,
): Promise<boolean> {
  try {
    await sendAgentRun({
      sessionId: session.id,
      text: resumeText(pending, decision, result),
      kind: "pending_result",
      jobId: `session:${session.id}:pending:${pending.id}:v${pending.version}`,
    });
    return true;
  } catch (error) {
    console.error("[api] failed to enqueue pending resume", {
      sessionId: session.id,
      pendingActionId: pending.id,
      error,
    });
    return false;
  }
}

async function buildConfirmBody(
  tx: Tx,
  pending: PendingRow,
  resumed: boolean,
): Promise<ConfirmPendingResponse | undefined> {
  const result = pending.result as
    | { projectId?: string; environmentId?: string }
    | null;
  if (!result?.projectId || !result.environmentId) return undefined;
  const [project] = await tx
    .select()
    .from(projects)
    .where(eq(projects.id, result.projectId))
    .limit(1);
  const [environment] = await tx
    .select()
    .from(environments)
    .where(eq(environments.id, result.environmentId))
    .limit(1);
  if (!project || !environment) return undefined;
  return {
    pendingAction: toSummary(pending),
    project: toProjectSummary(project),
    environment: {
      id: environment.id,
      name: environment.name,
      baseUrl: environment.baseUrl,
    },
    resumed,
  };
}

type ConfirmOutcome =
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "invalid_kind" }
  | { kind: "conflict"; status: string }
  | {
      kind: "done";
      body: ConfirmPendingResponse;
      pending: PendingRow;
      session: SessionRow;
    }
  | {
      kind: "stored";
      body: ConfirmPendingResponse;
      pending: PendingRow;
      session: SessionRow;
    }
  | {
      kind: "already";
      body: ConfirmPendingResponse;
      pending: PendingRow;
      session: SessionRow;
    };

async function handlePendingList(
  sessionId: string | undefined,
  userId: string,
  query: { status?: string; limit?: string },
  reply: FastifyReply,
) {
  if (!sessionId) return reply.code(400).send({ error: "missing_sessionId" });

  const status = (query.status ?? DEFAULT_STATUS) as PendingStatus;
  if (!STATUS_VALUES.includes(status)) {
    return reply.code(400).send({ error: "invalid_status" });
  }
  const rawLimit = Number(query.limit ?? 20);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50)
    : 20;

  const session = await loadPendingForUser(sessionId, userId);
  if (!session) return reply.code(404).send({ error: "not_found" });

  const rows = await db
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.sessionId, sessionId),
        eq(pendingActions.status, status),
      ),
    )
    .orderBy(desc(pendingActions.createdAt))
    .limit(limit);

  return { pendingActions: rows.map(toSummary) };
}

export async function pendingRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/sessions/:sessionId/pending-actions", async (request, reply) => {
    const auth = request.auth!;
    const { sessionId } = request.params as { sessionId: string };
    const query = request.query as { status?: string; limit?: string };
    return handlePendingList(sessionId, auth.user.id, query, reply);
  });

  app.get("/v1/pending-actions", async (request, reply) => {
    const auth = request.auth!;
    const query = request.query as {
      sessionId?: string;
      status?: string;
      limit?: string;
    };
    return handlePendingList(query.sessionId, auth.user.id, query, reply);
  });

  app.get("/v1/pending-actions/:id", async (request, reply) => {
    const auth = request.auth!;
    const { id } = request.params as { id: string };
    const found = await findPendingForUser(id, auth.user.id);
    if (!found) return reply.code(404).send({ error: "not_found" });
    const detail: PendingActionDetail = {
      ...toSummary(found.pending),
      projectId: found.session.projectId,
      toolCallId: found.pending.toolCallId,
    };
    return detail;
  });

  app.post(
    "/v1/pending-actions/:id/confirm",
    { schema: { body: ConfirmBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as ConfirmPendingRequest;
      const headerKey = request.headers["idempotency-key"];
      const idempotencyKey =
        (Array.isArray(headerKey) ? headerKey[0] : headerKey) || id;
      const idempotencyScope = CONFIRM_SCOPE;

      const found = await findPendingForUser(id, auth.user.id);
      if (!found) return reply.code(404).send({ error: "not_found" });
      if (!isMutationRole(found.role)) {
        return reply.code(403).send({ error: "forbidden" });
      }

      // Draft inputs collected in the new-project composer (uploaded documents
      // and the selected repository) are applied once the project is created.
      let draftSources = readDraftSourceInputs(null);
      let draftRepoSnapshot: Awaited<ReturnType<typeof buildRepoSnapshot>> | null =
        null;
      if (found.pending.status === "proposed" && found.session.projectId) {
        const [draftProject] = await db
          .select({ status: projects.status, settings: projects.settings })
          .from(projects)
          .where(eq(projects.id, found.session.projectId))
          .limit(1);
        if (draftProject?.status === "draft") {
          draftSources = readDraftSourceInputs(draftProject.settings);
          if (draftSources.repoFullName) {
            draftRepoSnapshot = await buildRepoSnapshot(
              draftSources.repoFullName,
            ).catch((error) => {
              request.log.warn(
                { err: error, repo: draftSources.repoFullName },
                "failed to snapshot draft repository",
              );
              return null;
            });
          }
        }
      }

      let outcome: ConfirmOutcome;
      try {
        outcome = await db.transaction(async (tx): Promise<ConfirmOutcome> => {
          const rows = await tx
            .select({
              pending: pendingActions,
              session: agentSessions,
              role: memberships.role,
            })
            .from(pendingActions)
            .innerJoin(agentSessions, eq(agentSessions.id, pendingActions.sessionId))
            .innerJoin(
              memberships,
              and(
                eq(memberships.workspaceId, agentSessions.workspaceId),
                eq(memberships.userId, auth.user.id),
              ),
            )
            .where(
              and(
                eq(pendingActions.id, id),
                eq(agentSessions.userId, auth.user.id),
              ),
            )
            .limit(1)
            .for("update");
          const locked = rows[0];
          if (!locked) return { kind: "not_found" };
          if (!isMutationRole(locked.role)) return { kind: "forbidden" };
          if (locked.pending.kind !== "confirm") {
            return { kind: "invalid_kind" };
          }

          const inserted = await tx
            .insert(idempotencyKeys)
            .values({ scope: idempotencyScope, key: idempotencyKey })
            .onConflictDoNothing()
            .returning();
          if (!inserted.length) {
            const [existing] = await tx
              .select()
              .from(idempotencyKeys)
              .where(
                and(
                  eq(idempotencyKeys.scope, idempotencyScope),
                  eq(idempotencyKeys.key, idempotencyKey),
                ),
              )
              .limit(1);
            if (existing?.response) {
              return {
                kind: "stored",
                body: existing.response as unknown as ConfirmPendingResponse,
                pending: locked.pending,
                session: locked.session,
              };
            }
          }

          const [executing] = await tx
            .update(pendingActions)
            .set({
              status: "executing",
              version: sql`${pendingActions.version} + 1`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(pendingActions.id, id),
                eq(pendingActions.status, "proposed"),
              ),
            )
            .returning();
          if (!executing) {
            const current = await loadOwnedPending(tx, id, auth.user.id);
            if (!current) return { kind: "not_found" };
            if (current.status === "succeeded") {
              const currentBody = await buildConfirmBody(tx, current, false);
              if (currentBody) {
                return {
                  kind: "already",
                  body: currentBody,
                  pending: current,
                  session: locked.session,
                };
              }
            }
            return { kind: "conflict", status: current.status };
          }

          const merged = {
            ...locked.pending.args,
            ...nonUndefinedOverrides(body.overrides),
          };

          let project: typeof projects.$inferSelect | undefined;
          let createdFromDraft = false;
          if (locked.session.projectId) {
            const [existingProject] = await tx
              .select()
              .from(projects)
              .where(eq(projects.id, locked.session.projectId))
              .limit(1);
            if (existingProject && existingProject.status === "draft") {
              createdFromDraft = true;
              [project] = await tx
                .update(projects)
                .set({
                  name:
                    typeof merged.name === "string"
                      ? merged.name
                      : existingProject.name,
                  type:
                    typeof merged.type === "string"
                      ? merged.type
                      : existingProject.type,
                  status: "created",
                  settings: stripDraftSourceInputs(existingProject.settings),
                  updatedAt: new Date(),
                })
                .where(eq(projects.id, existingProject.id))
                .returning();
            } else if (existingProject) {
              // Retrying confirm for a session that already owns a project must
              // not create a duplicate; names are not rewritten on retry.
              project = existingProject;
            }
          }
          if (!project) {
            [project] = await tx
              .insert(projects)
              .values({
                workspaceId: locked.session.workspaceId,
                name:
                  typeof merged.name === "string" ? merged.name : "New project",
                type: typeof merged.type === "string" ? merged.type : "frontend",
                status: "created",
                createdBy: locked.session.userId ?? auth.user.id,
              })
              .returning();
          }
          if (!project) throw new Error("failed to create project");
          if (locked.session.projectId !== project.id) {
            await tx
              .update(agentSessions)
              .set({ projectId: project.id, updatedAt: new Date() })
              .where(eq(agentSessions.id, locked.session.id));
          }

          const environmentName =
            typeof merged.environmentName === "string"
              ? merged.environmentName
              : "Default";
          const [existingEnvironment] = await tx
            .select()
            .from(environments)
            .where(
              and(
                eq(environments.projectId, project.id),
                eq(environments.name, environmentName),
              ),
            )
            .limit(1);
          let environment = existingEnvironment;
          if (!environment) {
            [environment] = await tx
              .insert(environments)
              .values({
                projectId: project.id,
                name: environmentName,
                baseUrl:
                  typeof merged.baseUrl === "string" ? merged.baseUrl : "",
              })
              .returning();
          } else if (
            typeof merged.baseUrl === "string" &&
            merged.baseUrl &&
            merged.baseUrl !== environment.baseUrl
          ) {
            [environment] = await tx
              .update(environments)
              .set({ baseUrl: merged.baseUrl, updatedAt: new Date() })
              .where(eq(environments.id, environment.id))
              .returning();
          }
          if (!environment) throw new Error("failed to create environment");
          await tx
            .update(agentSessions)
            .set({ environmentId: environment.id, updatedAt: new Date() })
            .where(eq(agentSessions.id, locked.session.id));

          const pendingAccount = (locked.pending.args.testAccount ?? {}) as Record<
            string,
            unknown
          >;
          const overrideAccount = (body.overrides?.testAccount ?? {}) as Record<
            string,
            unknown
          >;
          const rawAccount = { ...pendingAccount, ...overrideAccount } as {
            username?: unknown;
            loginUrl?: unknown;
          };
          const username =
            typeof rawAccount.username === "string"
              ? rawAccount.username.trim()
              : "";
          const loginUrl =
            typeof rawAccount.loginUrl === "string"
              ? rawAccount.loginUrl.trim()
              : "";
          const account = username
            ? { username, loginUrl: loginUrl || null }
            : null;
          if (account) {
            const encryptedUsername = encryptSecret(account.username);
            await tx
              .delete(secrets)
              .where(
                and(
                  eq(secrets.environmentId, environment.id),
                  eq(secrets.role, DEFAULT_ROLE_NAME),
                  eq(secrets.kind, "username"),
                ),
              );
            await tx.insert(secrets).values({
              workspaceId: project.workspaceId,
              environmentId: environment.id,
              role: DEFAULT_ROLE_NAME,
              kind: "username",
              ciphertext: encryptedUsername.ciphertext,
              iv: encryptedUsername.iv,
            });
            const variables = {
              ...((environment.variables ?? {}) as Record<string, unknown>),
            };
            if (account.loginUrl) {
              const login =
                variables.login && typeof variables.login === "object"
                  ? (variables.login as Record<string, unknown>)
                  : {};
              variables.login = { ...login, url: account.loginUrl };
            }
            const existingRoles = normalizeEnvironmentRoles(environment.roles);
            const roles =
              existingRoles.length > 0 &&
              !existingRoles.some(
                (role) =>
                  normalizeRoleKey(role.name) === DEFAULT_ROLE_NAME,
              )
                ? [...existingRoles, { name: DEFAULT_ROLE_NAME }]
                : existingRoles;
            await tx
              .update(environments)
              .set({
                authType: "basic",
                variables,
                ...(existingRoles.length > 0 ? { roles } : {}),
                updatedAt: new Date(),
              })
              .where(eq(environments.id, environment.id));
            environment = { ...environment, authType: "basic", variables, roles };
          }

          if (
            createdFromDraft &&
            (draftSources.documents.length || draftSources.repoFullName)
          ) {
            if (draftRepoSnapshot) {
              await tx.insert(repoSnapshots).values({
                projectId: project.id,
                repoFullName: draftRepoSnapshot.repoFullName,
                defaultBranch: draftRepoSnapshot.defaultBranch,
                commitSha: draftRepoSnapshot.commitSha,
                tree: draftRepoSnapshot.tree,
                summary: draftRepoSnapshot.summary,
              });
            }
            await recordProjectSources(tx, {
              projectId: project.id,
              environmentId: environment.id,
              documents: draftSources.documents,
              repoFullName: draftSources.repoFullName,
              repoMeta: draftRepoSnapshot
                ? {
                    defaultBranch: draftRepoSnapshot.defaultBranch,
                    commitSha: draftRepoSnapshot.commitSha,
                  }
                : undefined,
              createdBy: auth.user.id,
            });
          }

          const { testAccount: _rawTestAccount, ...appliedArgs } = merged;
          const safeAccount = {
            ...(account
              ? { username: account.username, requiresPassword: true }
              : {}),
            ...(account?.loginUrl ? { loginUrl: account.loginUrl } : {}),
          };
          const {
            testAccount: _legacyTestAccount,
            ...pendingArgsWithoutAccount
          } = locked.pending.args as Record<string, unknown>;
          const safePendingArgs =
            Object.keys(safeAccount).length > 0
              ? { ...pendingArgsWithoutAccount, testAccount: safeAccount }
              : pendingArgsWithoutAccount;
          const result = {
            projectId: project.id,
            environmentId: environment.id,
            appliedArgs,
            ...(account
              ? {
                  testAccount: {
                    username: account.username,
                    requiresPassword: true,
                    ...(account.loginUrl ? { loginUrl: account.loginUrl } : {}),
                  },
                }
              : {}),
          };
          const [succeeded] = await tx
            .update(pendingActions)
            .set({
              status: "succeeded",
              result,
              args: safePendingArgs,
              effectRef: project.id,
              version: sql`${pendingActions.version} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(pendingActions.id, id))
            .returning();
          if (!succeeded) throw new Error("failed to mark pending succeeded");

          await appendEventTx(
            tx,
            locked.session.id,
            "pending_result",
            {
              decision: "confirmed",
              pendingActionId: succeeded.id,
              toolCallId: succeeded.toolCallId,
              toolName: succeeded.toolName,
              result,
              effectRef: project.id,
            },
            "system",
          );

          const response: ConfirmPendingResponse = {
            pendingAction: toSummary(succeeded),
            project: toProjectSummary(project),
            environment: {
              id: environment.id,
              name: environment.name,
              baseUrl: environment.baseUrl,
            },
            resumed: false,
          };
          await tx
            .update(idempotencyKeys)
            .set({
              status: "completed",
              response: response as unknown as Record<string, unknown>,
            })
            .where(
              and(
                eq(idempotencyKeys.scope, idempotencyScope),
                eq(idempotencyKeys.key, idempotencyKey),
              ),
            );

          return {
            kind: "done",
            body: response,
            pending: succeeded,
            session: locked.session,
          };
        });
      } catch (error) {
        request.log.error({ err: error, pendingActionId: id }, "confirm failed");
        return reply.code(500).send({ error: "internal_error" });
      }

      switch (outcome.kind) {
        case "not_found":
          return reply.code(404).send({ error: "not_found" });
        case "forbidden":
          return reply.code(403).send({ error: "forbidden" });
        case "invalid_kind":
          return reply.code(400).send({ error: "invalid_kind" });
        case "conflict":
          return reply
            .code(409)
            .send({ error: "conflict", status: outcome.status });
        case "done": {
          await ensureProjectCodexInitialized({
            workspaceId: outcome.body.project.workspaceId,
            projectId: outcome.body.project.id,
          }).catch((error) => {
            request.log.warn(
              { err: error, projectId: outcome.body.project.id },
              "failed to initialize project codex directory",
            );
          });
          const resumed = await enqueueResume(
            outcome.session,
            outcome.pending,
            "confirmed",
            outcome.pending.result,
          );
          if (resumed) {
            const finalBody = { ...outcome.body, resumed: true };
            await updateIdempotencyResponse(
              idempotencyScope,
              idempotencyKey,
              finalBody as unknown as Record<string, unknown>,
            );
            return reply.code(200).send(finalBody);
          }
          return reply.code(202).send(outcome.body);
        }
        case "stored": {
          let body = outcome.body;
          let resumed = body.resumed;
          if (
            !resumed &&
            outcome.pending.status !== "succeeded" &&
            outcome.session.status !== "running" &&
            outcome.session.status !== "queued"
          ) {
            resumed = await enqueueResume(
              outcome.session,
              outcome.pending,
              "confirmed",
              outcome.pending.result,
            );
            if (resumed) {
              body = { ...body, resumed: true };
              await updateIdempotencyResponse(
                idempotencyScope,
                idempotencyKey,
                body as unknown as Record<string, unknown>,
              );
            }
          }
          return reply.code(resumed ? 200 : 202).send(body);
        }
        case "already":
          return reply.code(200).send(outcome.body);
      }
    },
  );

  app.post(
    "/v1/pending-actions/:id/secret",
    { schema: { body: SecretBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { id } = request.params as { id: string };
      const body = request.body as SubmitSecretRequest;
      const headerKey = request.headers["idempotency-key"];
      const idempotencyKey =
        (Array.isArray(headerKey) ? headerKey[0] : headerKey) || id;
      const idempotencyScope = SECRET_SCOPE;

      const found = await findPendingForUser(id, auth.user.id);
      if (!found) return reply.code(404).send({ error: "not_found" });
      if (!isMutationRole(found.role)) {
        return reply.code(403).send({ error: "forbidden" });
      }

      type SecretOutcome =
        | { kind: "not_found" }
        | { kind: "forbidden" }
        | { kind: "invalid_kind" }
        | { kind: "missing_username" }
        | { kind: "missing_environment" }
        | { kind: "conflict"; status: string }
        | { kind: "done"; pending: PendingRow; session: SessionRow }
        | { kind: "already"; pending: PendingRow };

      let outcome: SecretOutcome;
      try {
        outcome = await db.transaction(async (tx): Promise<SecretOutcome> => {
          const rows = await tx
            .select({
              pending: pendingActions,
              session: agentSessions,
              role: memberships.role,
            })
            .from(pendingActions)
            .innerJoin(agentSessions, eq(agentSessions.id, pendingActions.sessionId))
            .innerJoin(
              memberships,
              and(
                eq(memberships.workspaceId, agentSessions.workspaceId),
                eq(memberships.userId, auth.user.id),
              ),
            )
            .where(
              and(
                eq(pendingActions.id, id),
                eq(agentSessions.userId, auth.user.id),
              ),
            )
            .limit(1)
            .for("update");
          const locked = rows[0];
          if (!locked) return { kind: "not_found" };
          if (!isMutationRole(locked.role)) return { kind: "forbidden" };
          if (locked.pending.kind !== "secret") return { kind: "invalid_kind" };
          if (locked.pending.status !== "proposed") {
            return { kind: "conflict", status: locked.pending.status };
          }

          const inserted = await tx
            .insert(idempotencyKeys)
            .values({ scope: idempotencyScope, key: idempotencyKey })
            .onConflictDoNothing()
            .returning();
          if (!inserted.length) {
            const [existing] = await tx
              .select()
              .from(idempotencyKeys)
              .where(
                and(
                  eq(idempotencyKeys.scope, idempotencyScope),
                  eq(idempotencyKeys.key, idempotencyKey),
                ),
              )
              .limit(1);
            if (existing?.response) {
              const current = await loadOwnedPending(tx, id, auth.user.id);
              if (current) {
                return { kind: "already", pending: current };
              }
            }
          }

          const pendingArgs = locked.pending.args as {
            environmentId?: unknown;
            environmentName?: unknown;
            username?: unknown;
            loginUrl?: unknown;
            role?: unknown;
          };
          const environmentId =
            typeof pendingArgs.environmentId === "string"
              ? pendingArgs.environmentId
              : null;
          const [environment] = environmentId
            ? await tx
                .select()
                .from(environments)
                .where(
                  and(
                    eq(environments.id, environmentId),
                    locked.session.projectId
                      ? eq(environments.projectId, locked.session.projectId)
                      : sql`true`,
                  ),
                )
                .limit(1)
            : [];
          if (!environment) return { kind: "missing_environment" };

          // Resolve the canonical role for this secret card. Legacy pending
          // items without a role write the default role so older behavior is
          // preserved; explicit roles are matched case-insensitively against
          // the environment's configured roles (appending when new).
          const requestedRole =
            typeof pendingArgs.role === "string"
              ? pendingArgs.role.trim()
              : "";
          const currentRoles = normalizeEnvironmentRoles(environment.roles);
          let canonicalRole = DEFAULT_ROLE_NAME;
          if (requestedRole) {
            const requestedKey = normalizeRoleKey(requestedRole);
            const matched = currentRoles.find(
              (role) => normalizeRoleKey(role.name) === requestedKey,
            );
            canonicalRole = matched?.name ?? requestedRole;
          }
          const shouldDeclareRole =
            currentRoles.length > 0 || canonicalRole !== DEFAULT_ROLE_NAME;
          let nextRoles = currentRoles;
          if (
            shouldDeclareRole &&
            !nextRoles.some(
              (role) =>
                normalizeRoleKey(role.name) === normalizeRoleKey(canonicalRole),
            )
          ) {
            nextRoles = [...nextRoles, { name: canonicalRole }];
          }

          const existingSecrets = await tx
            .select()
            .from(secrets)
            .where(eq(secrets.environmentId, environment.id));
          const existingUsername = existingSecrets.find(
            (row) => row.kind === "username" && row.role === canonicalRole,
          );
          let currentUsername = "";
          if (existingUsername) {
            try {
              currentUsername = decryptSecret(
                existingUsername.ciphertext,
                existingUsername.iv,
              );
            } catch {
              currentUsername = "";
            }
          }
          const username =
            (typeof body.username === "string" ? body.username.trim() : "") ||
            (typeof pendingArgs.username === "string"
              ? pendingArgs.username.trim()
              : "") ||
            currentUsername;
          if (!username) return { kind: "missing_username" };

          const existingVariables = (environment.variables ?? {}) as Record<
            string,
            unknown
          >;
          const existingLogin =
            existingVariables.login && typeof existingVariables.login === "object"
              ? (existingVariables.login as Record<string, unknown>)
              : {};
          const loginUrl =
            (typeof body.loginUrl === "string" ? body.loginUrl.trim() : "") ||
            (typeof pendingArgs.loginUrl === "string"
              ? pendingArgs.loginUrl.trim()
              : "") ||
            (typeof existingLogin.url === "string" ? existingLogin.url : "");

          const encryptedUsername = encryptSecret(username);
          const encryptedPassword = encryptSecret(body.password);
          await tx
            .delete(secrets)
            .where(
              and(
                eq(secrets.environmentId, environment.id),
                eq(secrets.role, canonicalRole),
                inArray(secrets.kind, ["username", "password"]),
              ),
            );
          await tx.insert(secrets).values([
            {
              workspaceId: locked.session.workspaceId,
              environmentId: environment.id,
              role: canonicalRole,
              kind: "username",
              ciphertext: encryptedUsername.ciphertext,
              iv: encryptedUsername.iv,
            },
            {
              workspaceId: locked.session.workspaceId,
              environmentId: environment.id,
              role: canonicalRole,
              kind: "password",
              ciphertext: encryptedPassword.ciphertext,
              iv: encryptedPassword.iv,
              last4: body.password.slice(-4),
            },
          ]);
          const variables = {
            ...existingVariables,
            ...(loginUrl ? { login: { ...existingLogin, url: loginUrl } } : {}),
          };
          await tx
            .update(environments)
            .set({
              authType: "basic",
              variables,
              roles: nextRoles,
              updatedAt: new Date(),
            })
            .where(eq(environments.id, environment.id));

          const result = {
            ok: true,
            environmentId: environment.id,
            environmentName:
              typeof pendingArgs.environmentName === "string"
                ? pendingArgs.environmentName
                : environment.name,
            role: canonicalRole,
            username,
            passwordLast4: body.password.slice(-4),
            ...(loginUrl ? { loginUrl } : {}),
          };
          const [succeeded] = await tx
            .update(pendingActions)
            .set({
              status: "succeeded",
              result,
              effectRef: environment.id,
              version: sql`${pendingActions.version} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(pendingActions.id, id))
            .returning();
          if (!succeeded) throw new Error("failed to mark pending succeeded");

          await appendEventTx(
            tx,
            locked.session.id,
            "pending_result",
            {
              decision: "confirmed",
              pendingActionId: succeeded.id,
              toolCallId: succeeded.toolCallId,
              toolName: succeeded.toolName,
              result,
              effectRef: environment.id,
            },
            "system",
          );

          const response: PendingActionResult = {
            pendingAction: toSummary(succeeded),
            resumed: false,
          };
          await tx
            .update(idempotencyKeys)
            .set({
              status: "completed",
              response: response as unknown as Record<string, unknown>,
            })
            .where(
              and(
                eq(idempotencyKeys.scope, idempotencyScope),
                eq(idempotencyKeys.key, idempotencyKey),
              ),
            );
          return { kind: "done", pending: succeeded, session: locked.session };
        });
      } catch (error) {
        request.log.error({ err: error, pendingActionId: id }, "secret submit failed");
        return reply.code(500).send({ error: "internal_error" });
      }

      switch (outcome.kind) {
        case "not_found":
          return reply.code(404).send({ error: "not_found" });
        case "forbidden":
          return reply.code(403).send({ error: "forbidden" });
        case "invalid_kind":
          return reply.code(400).send({ error: "invalid_kind" });
        case "missing_username":
          return reply.code(400).send({ error: "username_required" });
        case "missing_environment":
          return reply.code(400).send({ error: "environment_required" });
        case "conflict":
          return reply
            .code(409)
            .send({ error: "conflict", status: outcome.status });
        case "already":
          return reply.code(200).send({
            pendingAction: toSummary(outcome.pending),
            resumed: false,
          });
        case "done": {
          const resumed = await enqueueResume(
            outcome.session,
            outcome.pending,
            "confirmed",
            outcome.pending.result,
          );
          const response: PendingActionResult = {
            pendingAction: toSummary(outcome.pending),
            resumed,
          };
          if (resumed) {
            await updateIdempotencyResponse(
              idempotencyScope,
              idempotencyKey,
              response as unknown as Record<string, unknown>,
            );
          }
          return reply.code(resumed ? 200 : 202).send(response);
        }
      }
    },
  );

  app.post(
    "/v1/pending-actions/:id/reject",
    { schema: { body: RejectBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as RejectPendingRequest;
      const headerKey = request.headers["idempotency-key"];
      const idempotencyKey =
        (Array.isArray(headerKey) ? headerKey[0] : headerKey) || id;
      const idempotencyScope = REJECT_SCOPE;

      const found = await findPendingForUser(id, auth.user.id);
      if (!found) return reply.code(404).send({ error: "not_found" });
      if (!isMutationRole(found.role)) {
        return reply.code(403).send({ error: "forbidden" });
      }

      type Outcome =
        | { kind: "not_found" }
        | { kind: "forbidden" }
        | { kind: "invalid_kind" }
        | { kind: "conflict"; status: string }
        | { kind: "done"; pending: PendingRow; session: SessionRow }
        | { kind: "already"; pending: PendingRow; session: SessionRow };

      let outcome: Outcome;
      try {
        outcome = await db.transaction(async (tx): Promise<Outcome> => {
          const rows = await tx
            .select({
              pending: pendingActions,
              session: agentSessions,
              role: memberships.role,
            })
            .from(pendingActions)
            .innerJoin(agentSessions, eq(agentSessions.id, pendingActions.sessionId))
            .innerJoin(
              memberships,
              and(
                eq(memberships.workspaceId, agentSessions.workspaceId),
                eq(memberships.userId, auth.user.id),
              ),
            )
            .where(
              and(
                eq(pendingActions.id, id),
                eq(agentSessions.userId, auth.user.id),
              ),
            )
            .limit(1)
            .for("update");
          const locked = rows[0];
          if (!locked) return { kind: "not_found" };
          if (!isMutationRole(locked.role)) return { kind: "forbidden" };
          if (locked.pending.kind !== "confirm" && locked.pending.kind !== "secret") {
            return { kind: "invalid_kind" };
          }

          const inserted = await tx
            .insert(idempotencyKeys)
            .values({ scope: idempotencyScope, key: idempotencyKey })
            .onConflictDoNothing()
            .returning();
          if (!inserted.length) {
            const [existing] = await tx
              .select()
              .from(idempotencyKeys)
              .where(
                and(
                  eq(idempotencyKeys.scope, idempotencyScope),
                  eq(idempotencyKeys.key, idempotencyKey),
                ),
              )
              .limit(1);
            if (existing?.response) {
              const current = await loadOwnedPending(tx, id, auth.user.id);
              if (current) {
                return {
                  kind: "already",
                  pending: current,
                  session: locked.session,
                };
              }
            }
          }

          const [rejected] = await tx
            .update(pendingActions)
            .set({
              status: "rejected",
              result: { reason: body.reason ?? null },
              version: sql`${pendingActions.version} + 1`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(pendingActions.id, id),
                eq(pendingActions.status, "proposed"),
              ),
            )
            .returning();
          if (!rejected) {
            const current = await loadOwnedPending(tx, id, auth.user.id);
            if (!current) return { kind: "not_found" };
            if (current.status === "rejected") {
              return {
                kind: "already",
                pending: current,
                session: locked.session,
              };
            }
            return { kind: "conflict", status: current.status };
          }

          await appendEventTx(
            tx,
            locked.session.id,
            "pending_result",
            {
              decision: "rejected",
              pendingActionId: rejected.id,
              toolCallId: rejected.toolCallId,
              toolName: rejected.toolName,
              reason: body.reason ?? null,
              result: rejected.result,
            },
            "system",
          );

          const response: PendingActionResult = {
            pendingAction: toSummary(rejected),
            resumed: false,
          };
          await tx
            .update(idempotencyKeys)
            .set({
              status: "completed",
              response: response as unknown as Record<string, unknown>,
            })
            .where(
              and(
                eq(idempotencyKeys.scope, idempotencyScope),
                eq(idempotencyKeys.key, idempotencyKey),
              ),
            );

          return {
            kind: "done",
            pending: rejected,
            session: locked.session,
          };
        });
      } catch (error) {
        request.log.error({ err: error, pendingActionId: id }, "reject failed");
        return reply.code(500).send({ error: "internal_error" });
      }

      switch (outcome.kind) {
        case "not_found":
          return reply.code(404).send({ error: "not_found" });
        case "forbidden":
          return reply.code(403).send({ error: "forbidden" });
        case "invalid_kind":
          return reply.code(400).send({ error: "invalid_kind" });
        case "conflict":
          return reply
            .code(409)
            .send({ error: "conflict", status: outcome.status });
        case "already":
          return reply.code(200).send({
            pendingAction: toSummary(outcome.pending),
            resumed: false,
          });
        case "done": {
          const resumed = await enqueueResume(
            outcome.session,
            outcome.pending,
            "rejected",
            outcome.pending.result,
          );
          const response: PendingActionResult = {
            pendingAction: toSummary(outcome.pending),
            resumed,
          };
          if (resumed) {
            await updateIdempotencyResponse(
              idempotencyScope,
              idempotencyKey,
              response as unknown as Record<string, unknown>,
            );
            return reply.code(200).send(response);
          }
          return reply.code(202).send(response);
        }
      }
    },
  );

  app.post(
    "/v1/pending-actions/:id/answer",
    { schema: { body: AnswerBody } },
    async (request, reply) => {
      const auth = request.auth!;
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as AnswerPendingRequest;
      const headerKey = request.headers["idempotency-key"];
      const idempotencyKey =
        (Array.isArray(headerKey) ? headerKey[0] : headerKey) || id;
      const idempotencyScope = ANSWER_SCOPE;

      const found = await findPendingForUser(id, auth.user.id);
      if (!found) return reply.code(404).send({ error: "not_found" });
      if (!isMutationRole(found.role)) {
        return reply.code(403).send({ error: "forbidden" });
      }

      type Outcome =
        | { kind: "not_found" }
        | { kind: "forbidden" }
        | { kind: "invalid_kind" }
        | { kind: "invalid_answer"; message: string }
        | { kind: "sensitive_free_text"; code: string; message: string }
        | { kind: "conflict"; status: string }
        | { kind: "done"; pending: PendingRow; session: SessionRow }
        | { kind: "already"; pending: PendingRow; session: SessionRow };

      let outcome: Outcome;
      try {
        outcome = await db.transaction(async (tx): Promise<Outcome> => {
          const rows = await tx
            .select({
              pending: pendingActions,
              session: agentSessions,
              role: memberships.role,
            })
            .from(pendingActions)
            .innerJoin(agentSessions, eq(agentSessions.id, pendingActions.sessionId))
            .innerJoin(
              memberships,
              and(
                eq(memberships.workspaceId, agentSessions.workspaceId),
                eq(memberships.userId, auth.user.id),
              ),
            )
            .where(
              and(
                eq(pendingActions.id, id),
                eq(agentSessions.userId, auth.user.id),
              ),
            )
            .limit(1)
            .for("update");
          const locked = rows[0];
          if (!locked) return { kind: "not_found" };
          if (!isMutationRole(locked.role)) return { kind: "forbidden" };
          if (locked.pending.kind !== "question") {
            return { kind: "invalid_kind" };
          }

          const inserted = await tx
            .insert(idempotencyKeys)
            .values({ scope: idempotencyScope, key: idempotencyKey })
            .onConflictDoNothing()
            .returning();
          if (!inserted.length) {
            const [existing] = await tx
              .select()
              .from(idempotencyKeys)
              .where(
                and(
                  eq(idempotencyKeys.scope, idempotencyScope),
                  eq(idempotencyKeys.key, idempotencyKey),
                ),
              )
              .limit(1);
            if (existing?.response) {
              const current = await loadOwnedPending(tx, id, auth.user.id);
              if (current) {
                return {
                  kind: "already",
                  pending: current,
                  session: locked.session,
                };
              }
            }
          }

          const questions = Array.isArray(locked.pending.args.questions)
            ? (locked.pending.args.questions as Array<{
                id?: string;
                header?: string;
                question?: string;
                options?: Array<{ label?: string }>;
                sensitive?: boolean;
                allowFreeText?: boolean;
              }>)
            : [];
          const freeText = body.freeText ?? {};
          for (const [questionId, value] of Object.entries(freeText)) {
            if (typeof value !== "string" || !value.trim()) continue;
            const question = questions.find((q) => q.id === questionId);
            if (!question) {
              return {
                kind: "invalid_answer",
                message: `unknown question ${questionId}`,
              };
            }
            const guard = guardQuestionFreeText({
              question: {
                id: String(question.id ?? questionId),
                header: String(question.header ?? ""),
                question: String(question.question ?? ""),
                sensitive: question.sensitive,
                allowFreeText: question.allowFreeText,
              },
              fieldKey: questionId,
              freeText: value,
            });
            if (!guard.allowed) {
              return {
                kind: "sensitive_free_text",
                code: guard.code,
                message: guard.reason,
              };
            }
          }
          for (const [questionId, answer] of Object.entries(
            body.answers ?? {},
          )) {
            const question = questions.find((q) => q.id === questionId);
            if (!question) {
              return {
                kind: "invalid_answer",
                message: `unknown question ${questionId}`,
              };
            }
            const labels = new Set(
              (question.options ?? [])
                .map((option) => option.label)
                .filter((label): label is string => typeof label === "string"),
            );
            const values = Array.isArray(answer) ? answer : [answer];
            for (const value of values) {
              if (!labels.has(value) && !freeText[questionId]) {
                return {
                  kind: "invalid_answer",
                  message: `invalid option ${value} for ${questionId}`,
                };
              }
            }
          }

          const result = {
            answers: body.answers ?? {},
            freeText: body.freeText ?? {},
          };
          const [confirmed] = await tx
            .update(pendingActions)
            .set({
              status: "confirmed",
              result,
              version: sql`${pendingActions.version} + 1`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(pendingActions.id, id),
                eq(pendingActions.status, "proposed"),
              ),
            )
            .returning();
          if (!confirmed) {
            const current = await loadOwnedPending(tx, id, auth.user.id);
            if (!current) return { kind: "not_found" };
            if (current.status === "confirmed") {
              return {
                kind: "already",
                pending: current,
                session: locked.session,
              };
            }
            return { kind: "conflict", status: current.status };
          }

          await appendEventTx(
            tx,
            locked.session.id,
            "pending_result",
            {
              decision: "answered",
              pendingActionId: confirmed.id,
              toolCallId: confirmed.toolCallId,
              toolName: confirmed.toolName,
              questions: confirmed.args?.questions ?? confirmed.display?.questions ?? null,
              result,
            },
            "system",
          );

          const response: PendingActionResult = {
            pendingAction: toSummary(confirmed),
            resumed: false,
          };
          await tx
            .update(idempotencyKeys)
            .set({
              status: "completed",
              response: response as unknown as Record<string, unknown>,
            })
            .where(
              and(
                eq(idempotencyKeys.scope, idempotencyScope),
                eq(idempotencyKeys.key, idempotencyKey),
              ),
            );

          return {
            kind: "done",
            pending: confirmed,
            session: locked.session,
          };
        });
      } catch (error) {
        request.log.error({ err: error, pendingActionId: id }, "answer failed");
        return reply.code(500).send({ error: "internal_error" });
      }

      switch (outcome.kind) {
        case "not_found":
          return reply.code(404).send({ error: "not_found" });
        case "forbidden":
          return reply.code(403).send({ error: "forbidden" });
        case "invalid_kind":
          return reply.code(400).send({ error: "invalid_kind" });
        case "invalid_answer":
          return reply
            .code(422)
            .send({ error: "invalid_answer", message: outcome.message });
        case "sensitive_free_text":
          return reply
            .code(400)
            .send({ error: outcome.code, message: outcome.message });
        case "conflict":
          return reply
            .code(409)
            .send({ error: "conflict", status: outcome.status });
        case "already":
          return reply.code(200).send({
            pendingAction: toSummary(outcome.pending),
            resumed: false,
          });
        case "done": {
          const resumed = await enqueueResume(
            outcome.session,
            outcome.pending,
            "answered",
            outcome.pending.result,
          );
          const response: PendingActionResult = {
            pendingAction: toSummary(outcome.pending),
            resumed,
          };
          if (resumed) {
            await updateIdempotencyResponse(
              idempotencyScope,
              idempotencyKey,
              response as unknown as Record<string, unknown>,
            );
            return reply.code(200).send(response);
          }
          return reply.code(202).send(response);
        }
      }
    },
  );
}
