import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Type } from "typebox";
import type { ToolDefinition } from "./tool-types.js";
import { appendAgentEvent } from "./pending.js";
import { ensureSessionWorkspace, sessionWorkspaceDir } from "./workspace.js";
import { resolveSessionLayout, sessionWorkRelative } from "./storage-paths.js";

const NOTES_DIR = ".reintest";
const NOTES_FILE = "exploration-notes.md";
const MAX_NOTES_CHARS = 80_000;

function notesPath(sessionId: string): string {
  return join(sessionWorkspaceDir(sessionId), NOTES_DIR, NOTES_FILE);
}

async function writeNotes(sessionId: string, content: string): Promise<string> {
  const workspace = await ensureSessionWorkspace(sessionId);
  const dir = join(workspace, NOTES_DIR);
  await mkdir(dir, { recursive: true });
  const absolute = join(dir, NOTES_FILE);
  await writeFile(absolute, content, "utf8");
  const relative = sessionWorkRelative(sessionId, `${NOTES_DIR}/${NOTES_FILE}`);
  await appendAgentEvent(sessionId, "exploration_notes", {
    path: relative,
    content,
    chars: content.length,
    updatedAt: new Date().toISOString(),
  });
  return relative;
}

export function createWriteExplorationNotesTool(sessionId: string): ToolDefinition {
  return {
    name: "write_exploration_notes",
    label: "Update exploration notes",
    description:
      "Create, replace or append the project's Markdown exploration notes file (sections such as App, Sign-in, User conventions, What counts as correct, Flows explored, Open questions, Uncovered). The exploration panel renders this file live; keep it current as you explore.",
    parameters: Type.Object({
      content: Type.String({
        minLength: 1,
        maxLength: MAX_NOTES_CHARS,
        description: "Markdown content to write or append.",
      }),
      mode: Type.Optional(
        Type.Union([Type.Literal("replace"), Type.Literal("append")], {
          description: "replace (default) overwrites the file; append adds a section separated by a blank line.",
        }),
      ),
    }),
    async execute(_toolCallId, rawParams) {
      const params = rawParams as { content?: string; mode?: "replace" | "append" };
      const content = String(params.content ?? "");
      if (!content.trim()) {
        return {
          content: [{ type: "text", text: JSON.stringify({ ok: false, error: "content is empty" }) }],
          details: { ok: false },
          isError: true,
        } as never;
      }
      if (content.length > MAX_NOTES_CHARS) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: false,
                error: `notes too long: ${content.length} > ${MAX_NOTES_CHARS}`,
              }),
            },
          ],
          details: { ok: false },
          isError: true,
        } as never;
      }
      let next = content;
      if (params.mode === "append") {
        await resolveSessionLayout(sessionId);
        const existing = await readFile(notesPath(sessionId), "utf8").catch(() => "");
        next = existing.trim() ? `${existing.trimEnd()}\n\n${content}` : content;
        if (next.length > MAX_NOTES_CHARS) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  error: `appended notes would exceed ${MAX_NOTES_CHARS} chars; rewrite with mode=replace`,
                }),
              },
            ],
            details: { ok: false },
            isError: true,
          } as never;
        }
      }
      const path = await writeNotes(sessionId, next);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              path,
              chars: next.length,
              mode: params.mode === "append" ? "append" : "replace",
            }),
          },
        ],
        details: { ok: true, path, chars: next.length },
      } as never;
    },
  };
}

export function createReadExplorationNotesTool(sessionId: string): ToolDefinition {
  return {
    name: "read_exploration_notes",
    label: "Read exploration notes",
    description: "Read the current project exploration notes Markdown file.",
    parameters: Type.Object({}),
    async execute() {
      await resolveSessionLayout(sessionId);
      const content = await readFile(notesPath(sessionId), "utf8").catch(() => "");
      const relative = sessionWorkRelative(sessionId, `${NOTES_DIR}/${NOTES_FILE}`);
      return {
        content: [
          {
            type: "text",
            text: content
              ? JSON.stringify({ ok: true, path: relative, content })
              : JSON.stringify({ ok: true, path: relative, content: "", note: "notes_empty" }),
          },
        ],
        details: { ok: true, chars: content.length },
      } as never;
    },
  };
}
