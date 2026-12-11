import { readFileSync, readdirSync } from "node:fs";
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
 * Pi's lazy skill catalog is only injected when a read/bash tool is available
 * (see system-prompt.js). Reintest agents expose only platform tools, so load
 * each bundled skill server-side and append it to the agent prompt.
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
