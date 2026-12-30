import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { Type } from "typebox";
import type { ToolDefinition } from "./tool-types.js";
import { SandboxBashOperations } from "./sandbox.js";

const MAX_READ_LINES = 2000;
const MAX_OUTPUT_CHARS = 24_000;
const MAX_FILE_BYTES = 2_000_000;
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".reintest",
  "codex-home",
  "dist",
  "build",
  ".next",
  "coverage",
  ".turbo",
]);

function truncateOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n…[output truncated]`;
}

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/");
  let regex = "";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index]!;
    if (char === "*") {
      if (normalized[index + 1] === "*") {
        if (normalized[index + 2] === "/") {
          regex += "(?:.*/)?";
          index += 2;
        } else {
          regex += ".*";
          index += 1;
        }
      } else {
        regex += "[^/]*";
      }
    } else if (char === "?") {
      regex += "[^/]";
    } else {
      regex += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${regex}$`);
}

async function walkFiles(
  root: string,
  options: { maxFiles?: number; ignoreDirs?: boolean } = {},
): Promise<string[]> {
  const maxFiles = options.maxFiles ?? 4000;
  const files: string[] = [];
  const stack = [root];
  while (stack.length && files.length < maxFiles) {
    const current = stack.pop()!;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      const name = String(entry.name);
      if (options.ignoreDirs !== false && IGNORED_DIRS.has(name)) continue;
      const full = join(current, name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  return files;
}

const readParams = Type.Object({
  path: Type.String({ description: "Path to the file to read (relative to the workspace or absolute)." }),
  offset: Type.Optional(Type.Number({ description: "Line number to start reading from (1-indexed)." })),
  limit: Type.Optional(Type.Number({ description: "Maximum number of lines to read." })),
});

const grepParams = Type.Object({
  pattern: Type.String({ description: "Regular expression to search for." }),
  path: Type.Optional(Type.String({ description: "Optional file or directory to search." })),
  glob: Type.Optional(Type.String({ description: "Optional file glob filter, e.g. '*.ts'." })),
  limit: Type.Optional(Type.Number({ description: "Maximum number of matching lines." })),
  context: Type.Optional(Type.Number({ description: "Lines of context around each match." })),
});

const findParams = Type.Object({
  pattern: Type.String({ description: "Glob pattern to match file names/paths, e.g. '**/*.ts'." }),
  path: Type.Optional(Type.String({ description: "Optional directory to search." })),
  limit: Type.Optional(Type.Number({ description: "Maximum number of paths." })),
});

const lsParams = Type.Object({
  path: Type.Optional(Type.String({ description: "Directory to list (default workspace root)." })),
  limit: Type.Optional(Type.Number({ description: "Maximum number of entries." })),
});

const bashParams = Type.Object({
  command: Type.String({ description: "Shell command to execute inside the session sandbox." }),
  timeout: Type.Optional(Type.Number({ description: "Timeout in seconds." })),
});

export function createWorkspaceToolDefinitions(
  workspaceDir: string,
  toolNames: string[],
  sessionId: string,
): ToolDefinition[] {
  const wanted = new Set(toolNames);
  const tools: ToolDefinition[] = [];
  const resolveTarget = (value: string | undefined) =>
    resolve(workspaceDir, value && value.trim() ? value : ".");

  if (wanted.has("read")) {
    const readTool: ToolDefinition<typeof readParams> = {
      name: "read",
      label: "Read file",
      description:
        "Read a text file from the session workspace (or a bound skill file) with optional line offset and limit.",
      parameters: readParams,
      async execute(_toolCallId, params) {
        if (!params.path || !params.path.trim()) {
          return { content: [{ type: "text", text: "read: path is required" }], isError: true, details: {} };
        }
        const absolute = resolveTarget(params.path);
        const text = await readFile(absolute, "utf8");
        const allLines = text.split(/\r?\n/);
        const start = Math.max(0, Math.floor(params.offset ?? 1) - 1);
        const limit = Math.max(1, Math.floor(params.limit ?? MAX_READ_LINES));
        const end = Math.min(allLines.length, start + limit);
        const selected = allLines
          .slice(start, end)
          .map((line) => (line.length > 2000 ? `${line.slice(0, 2000)}…` : line))
          .join("\n");
        const suffix =
          end < allLines.length
            ? `\n\n[${allLines.length - end} more lines in file; use offset=${end + 1}]`
            : "";
        return {
          content: [{ type: "text", text: `${selected}${suffix}` }],
          details: { path: params.path, lines: end - start, totalLines: allLines.length },
        };
      },
    };
    tools.push(readTool as ToolDefinition);
  }

  if (wanted.has("grep")) {
    const grepTool: ToolDefinition<typeof grepParams> = {
      name: "grep",
      label: "Search files",
      description: "Search text files in the session workspace with a regular expression.",
      parameters: grepParams,
      async execute(_toolCallId, params, signal) {
        if (signal?.aborted) throw new Error("aborted");
        const root = resolveTarget(params.path);
        const matcher = new RegExp(params.pattern);
        const globMatcher = params.glob ? globToRegExp(params.glob) : null;
        const limit = Math.max(1, Math.floor(params.limit ?? 200));
        const contextLines = Math.max(0, Math.floor(params.context ?? 0));
        let rootStat;
        try {
          rootStat = await stat(root);
        } catch {
          return { content: [{ type: "text", text: `grep: path not found: ${params.path}` }], isError: true, details: {} };
        }
        const files = rootStat.isFile()
          ? [root]
          : await walkFiles(root, { maxFiles: 2000 });
        const lines: string[] = [];
        let matches = 0;
        for (const file of files) {
          if (signal?.aborted) throw new Error("aborted");
          if (lines.length >= limit) break;
          const rel = relative(workspaceDir, file).split(sep).join("/");
          if (globMatcher && !globMatcher.test(rel) && !globMatcher.test(rel.split("/").pop() ?? "")) {
            continue;
          }
          let info;
          try {
            info = await stat(file);
          } catch {
            continue;
          }
          if (info.size > MAX_FILE_BYTES) continue;
          let content: string;
          try {
            const buffer = await readFile(file);
            if (buffer.includes(0)) continue;
            content = buffer.toString("utf8");
          } catch {
            continue;
          }
          const fileLines = content.split(/\r?\n/);
          const matchedIndexes: number[] = [];
          for (let index = 0; index < fileLines.length; index += 1) {
            if (matcher.test(fileLines[index]!)) matchedIndexes.push(index);
          }
          if (!matchedIndexes.length) continue;
          const emitted = new Set<number>();
          for (const index of matchedIndexes) {
            if (lines.length >= limit) break;
            matches += 1;
            const start = Math.max(0, index - contextLines);
            const end = Math.min(fileLines.length - 1, index + contextLines);
            for (let cursor = start; cursor <= end; cursor += 1) {
              if (emitted.has(cursor) && contextLines === 0 && cursor !== index) continue;
              const sepMark = cursor === index ? ":" : "-";
              lines.push(`${rel}${sepMark}${cursor + 1}${sepMark} ${fileLines[cursor]!.slice(0, 300)}`);
              emitted.add(cursor);
              if (lines.length >= limit * 3) break;
            }
          }
        }
        if (!lines.length) {
          return { content: [{ type: "text", text: "No matches found." }], details: { matches: 0 } };
        }
        return {
          content: [{ type: "text", text: truncateOutput(lines.join("\n")) }],
          details: { matches },
        };
      },
    };
    tools.push(grepTool as ToolDefinition);
  }

  if (wanted.has("find")) {
    const findTool: ToolDefinition<typeof findParams> = {
      name: "find",
      label: "Find files",
      description: "Find files in the session workspace using a glob pattern.",
      parameters: findParams,
      async execute(_toolCallId, params, signal) {
        if (signal?.aborted) throw new Error("aborted");
        const root = resolveTarget(params.path);
        const matcher = globToRegExp(params.pattern);
        const limit = Math.max(1, Math.floor(params.limit ?? 200));
        const files = await walkFiles(root, { maxFiles: 4000 });
        const matches: string[] = [];
        for (const file of files) {
          if (signal?.aborted) throw new Error("aborted");
          const rel = relative(root, file).split(sep).join("/");
          if (matcher.test(rel) || matcher.test(rel.split("/").pop() ?? "")) {
            matches.push(rel);
            if (matches.length >= limit) break;
          }
        }
        return {
          content: [
            {
              type: "text",
              text: matches.length ? truncateOutput(matches.join("\n")) : "No files found.",
            },
          ],
          details: { count: matches.length },
        };
      },
    };
    tools.push(findTool as ToolDefinition);
  }

  if (wanted.has("ls")) {
    const lsTool: ToolDefinition<typeof lsParams> = {
      name: "ls",
      label: "List directory",
      description: "List files and directories in the session workspace.",
      parameters: lsParams,
      async execute(_toolCallId, params) {
        const root = resolveTarget(params.path);
        const entries = await readdir(root, { withFileTypes: true });
        const limit = Math.max(1, Math.floor(params.limit ?? 200));
        const sorted = [...entries].sort((a, b) => {
          if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
          return String(a.name).localeCompare(String(b.name));
        });
        const lines = sorted
          .slice(0, limit)
          .map((entry) => `${entry.isDirectory() ? "[DIR] " : ""}${String(entry.name)}`);
        return {
          content: [
            {
              type: "text",
              text: lines.length ? truncateOutput(lines.join("\n")) : "(empty directory)",
            },
          ],
          details: { count: lines.length },
        };
      },
    };
    tools.push(lsTool as ToolDefinition);
  }

  if (wanted.has("bash")) {
    const operations = new SandboxBashOperations(sessionId);
    const bashTool: ToolDefinition<typeof bashParams> = {
      name: "bash",
      label: "Run sandbox command",
      description:
        "Execute a shell command inside the session's Docker sandbox (only the session workspace is mounted).",
      parameters: bashParams,
      async execute(_toolCallId, params, signal) {
        const chunks: Buffer[] = [];
        const timeoutMs =
          typeof params.timeout === "number" && params.timeout > 0
            ? params.timeout * 1000
            : 300_000;
        let exitCode: number | null = null;
        try {
          const result = await operations.exec(params.command, workspaceDir, {
            onData: (data: Buffer) => {
              if (chunks.length < 2000) chunks.push(Buffer.from(data));
            },
            signal,
            timeout: timeoutMs,
          });
          exitCode = result.exitCode;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            content: [{ type: "text", text: `Command failed: ${message}` }],
            isError: true,
            details: { exitCode: null },
          };
        }
        let output = Buffer.concat(chunks).toString("utf8");
        if (output.length > 30_000) output = output.slice(-30_000);
        return {
          content: [
            {
              type: "text",
              text: `Exit code: ${exitCode ?? "null"}\n${output || "(no output)"}`,
            },
          ],
          details: { exitCode },
        };
      },
    };
    tools.push(bashTool as ToolDefinition);
  }

  return tools;
}
