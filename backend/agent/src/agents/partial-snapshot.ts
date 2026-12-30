import { readdir } from "node:fs/promises";
import { listProjectContextMeta, loadProjectContext } from "../project-context.js";
import { sessionWorkspaceDir } from "../workspace.js";
import { resolveSessionLayout } from "../storage-paths.js";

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
    await resolveSessionLayout(input.sessionId);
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

/**
 * Deterministic partial Evidence Brief for a discovery run that hit its time
 * budget before saving one. Built from active project memory so the Planner
 * still receives structured, honestly-marked (unverified/partial) evidence.
 */
export async function buildPartialEvidenceBrief(input: {
  task: string;
  projectId?: string | null;
}): Promise<Record<string, unknown>> {
  const facts: Array<Record<string, unknown>> = [];
  const refsByArea = new Map<string, string[]>();
  const areaForCategory: Record<string, string> = {
    app_structure: "navigation",
    auth: "auth",
    business_rules: "crud_forms",
    test_data: "test_data",
    known_issues: "known_issues",
    conventions: "conventions",
    repair_lessons: "repair_lessons",
    sources: "repo_docs",
  };
  if (input.projectId) {
    try {
      const entries = await loadProjectContext(input.projectId, ["active"]);
      for (const entry of entries.slice(0, 12)) {
        const factId = `F${facts.length + 1}`;
        const sourceRef = (entry.sourceRef ?? "").trim();
        const isUrl = /^https?:\/\//i.test(sourceRef);
        const refValue = sourceRef || `project_memory:${entry.category}/${entry.title}`;
        const verified = entry.confidence === "verified";
        facts.push({
          id: factId,
          grade: verified ? "verified" : "code_inferred",
          claim: clip(`${entry.title}：${entry.content}`, 380),
          refs: [{ kind: isUrl ? "url" : "doc", value: clip(refValue, 280) }],
        });
        const area = areaForCategory[entry.category] ?? entry.category;
        const list = refsByArea.get(area) ?? [];
        list.push(factId);
        refsByArea.set(area, list);
      }
    } catch {
      // ignore memory lookup failures
    }
  }
  if (!facts.length) {
    facts.push({
      id: "F1",
      grade: "unverified",
      claim: clip(`探索在时限内未产出可验证事实。任务：${input.task}`, 380),
      refs: [],
    });
  }
  const coverage: Array<Record<string, unknown>> = [];
  if (refsByArea.size) {
    for (const [area, refs] of refsByArea.entries()) {
      coverage.push({ area, status: "covered", refs });
    }
    coverage.push({
      area: "exploration",
      status: "partial",
      refs: [facts[0]!.id as string],
    });
  } else {
    coverage.push({
      area: "exploration",
      status: "partial",
      refs: [facts[0]!.id as string],
    });
  }
  return {
    v: 1,
    goal: clip(input.task, 300),
    scope: { in: [], out: [] },
    coverage,
    facts,
    behaviors: [],
    unverified: [
      {
        id: "U1",
        question: "探索超时前未完成的关键页面/流程事实有哪些？",
        why: "discovery reached its time budget before saving a complete Brief",
        neededFrom: "planner_probe",
      },
    ],
    suggestedRelations: [],
    suggestedData: {
      prefix: "DISC-${TIMESTAMP}-",
      create: [],
      cleanup: [],
      destructive: [],
    },
  };
}
