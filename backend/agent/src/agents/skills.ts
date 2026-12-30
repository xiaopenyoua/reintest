import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENT_SKILL_CATALOG,
  skillsForAgentKey,
} from "@reintest/shared";

const SKILLS_ROOT = fileURLToPath(new URL("../../skills/", import.meta.url));
const cache = new Map<string, string | null>();

export interface AgentSkillText {
  key: string;
  name: string;
  text: string;
}

/**
 * Skill paths handed to Pi's DefaultResourceLoader.additionalSkillPaths.
 *
 * Pi only advertises each skill's name/description/location in the system
 * prompt; the full SKILL.md is read on demand by the agent through `read`.
 * This helper returns the explicit skill directories bound to one agent.
 */
export function skillPathsForAgentKey(agentKey: string): string[] {
  return skillsForAgentKey(agentKey)
    .map((key) => join(SKILLS_ROOT, key))
    .filter((dir) => existsSync(join(dir, "SKILL.md")));
}

/**
 * Detect a `read` tool call that loads a bound SKILL.md so the session event
 * log can record the real skill-load action.
 */
export function skillKeyForReadPath(
  agentKey: string,
  value: unknown,
): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = value.trim().replace(/\\/g, "/");
  for (const key of skillsForAgentKey(agentKey)) {
    const relative = `skills/${key}/SKILL.md`;
    const absolute = join(SKILLS_ROOT, key, "SKILL.md").replace(/\\/g, "/");
    if (
      normalized === relative ||
      normalized === `./${relative}` ||
      normalized === absolute ||
      normalized.endsWith(`/${relative}`)
    ) {
      return key;
    }
  }
  return null;
}

export function createSkillReadTracker(agentKey: string) {
  const pending = new Map<string, string>();
  return {
    start(toolCallId: string, toolName: string, args: unknown): void {
      if (toolName !== "read" || !args || typeof args !== "object") return;
      const skill = skillKeyForReadPath(
        agentKey,
        (args as { path?: unknown }).path,
      );
      if (skill) pending.set(toolCallId, skill);
    },
    end(toolCallId: string, isError: boolean): string | null {
      const skill = pending.get(toolCallId) ?? null;
      pending.delete(toolCallId);
      return skill && !isError ? skill : null;
    },
  };
}

/**
 * Validation helper: load full skill text for checks/tests. Runtime loading is
 * handled by Pi's lazy skill catalog (skillPathsForAgentKey).
 */
export function loadSkillText(key: string): string | null {
  if (cache.has(key)) return cache.get(key) ?? null;
  const info = AGENT_SKILL_CATALOG.find((skill) => skill.key === key);
  if (!info) {
    cache.set(key, null);
    return null;
  }
  const skillDir = join(SKILLS_ROOT, info.key);
  try {
    const parts = [readFileSync(join(skillDir, "SKILL.md"), "utf8").trim()];
    const referencesDir = join(skillDir, "references");
    let references: string[] = [];
    try {
      references = readdirSync(referencesDir)
        .filter((name) => name.endsWith(".md"))
        .sort();
    } catch {
      references = [];
    }
    for (const name of references) {
      parts.push(
        `\n\n## Reference: ${name}\n\n${readFileSync(
          join(referencesDir, name),
          "utf8",
        ).trim()}`,
      );
    }
    const text = parts.join("\n");
    cache.set(key, text);
    return text;
  } catch (error) {
    console.warn(`[agent] failed to load skill ${key}`, error);
    cache.set(key, null);
    return null;
  }
}

export function agentSkillTexts(agentKey: string): AgentSkillText[] {
  const skills: AgentSkillText[] = [];
  for (const key of skillsForAgentKey(agentKey)) {
    const info = AGENT_SKILL_CATALOG.find((skill) => skill.key === key);
    const text = loadSkillText(key);
    if (info && text) skills.push({ key, name: info.name, text });
  }
  return skills;
}
