import { readdir } from "node:fs/promises";
import { listProjectContextMeta } from "../project-context.js";
import { sessionWorkspaceDir } from "../workspace.js";

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Deterministic fallback product when a specialist hits its budget before
 * producing a final summary. It is explicitly marked partial/unverified and is
 * never written into long-term project memory automatically.
 */
export async function buildPartialSnapshot(input: {
  agentKey: string;
  task: string;
  sessionId: string;
  projectId?: string | null;
  toolNames?: string[];
}): Promise<string> {
  const sections: string[] = [];
  sections.push(
    `[PartialSnapshot] ${input.agentKey} 在预算耗尽前未产出完整总结。以下为平台确定性生成的未完整证据快照，标记为 partial/unverified，不能当作已完成的勘察结论。`,
  );
  sections.push(`任务摘要：${clip(input.task, 500)}`);
  const urls = [...new Set(input.task.match(/https?:\/\/[^\s"'<>)）]+/g) ?? [])].slice(0, 12);
  if (urls.length) sections.push(`任务中出现的 URL：\n${urls.map((u) => `- ${u}`).join("\n")}`);

  if (input.projectId) {
    try {
      const meta = await listProjectContextMeta(input.projectId, ["active"], {
        limit: 20,
      });
      if (meta.length) {
        sections.push(
          [
            "已写入的项目记忆（目录摘要，需 read_project_memory 看正文）：",
            ...meta.map(
              (item) =>
                `- [${item.category}] ${item.title} — ${clip(item.summary, 90)}`,
            ),
          ].join("\n"),
        );
      }
    } catch {
      // ignore memory lookup failures in fallback snapshot
    }
  }

  try {
    const entries = await readdir(sessionWorkspaceDir(input.sessionId), {
      withFileTypes: true,
    });
    const names = entries
      .filter((entry) => entry.name !== "repo")
      .slice(0, 30)
      .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name));
    if (names.length) sections.push(`会话工作区顶层：${names.join(", ")}`);
  } catch {
    // workspace may not exist
  }

  if (input.toolNames?.length) {
    const counts = new Map<string, number>();
    for (const name of input.toolNames) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const summary = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([name, count]) => `${name}×${count}`)
      .join(", ");
    sections.push(`已调用工具统计：${summary}`);
  }
  sections.push("建议下一步：基于以上线索做最小补验，或把缺失信息标记为 unverified 交回主 Agent 决策。");
  const text = sections.join("\n\n");
  return text.length > 4_000 ? `${text.slice(0, 3_990)}…` : text;
}
