import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  discoverModels,
  type PiProviderConfig,
} from "@reintest/runtime-config";

const GENERATED_PATH = fileURLToPath(
  new URL("../../data/runtime/pi-models.json", import.meta.url),
);

export interface PiModelEntry {
  id: string;
  name?: string;
  reasoning: boolean;
  thinkingLevelMap: { off: string };
}

/**
 * Pi's official configuration is models.json; baseUrl is not env-interpolated
 * (verified against pi-coding-agent 1.8). Generate the official file from the
 * runtime provider env so .env remains the single source of truth.
 *
 * The hosted DeepSeek gateway enables reasoning by default, and long reasoning
 * turns can take minutes and consume the whole completion budget without any
 * answer. Reintest runs agents with thinkingLevel "off", so map that level to
 * `reasoning_effort: "none"` for the gateway; otherwise the gateway ignores the
 * session setting and thinks on every request.
 */
export async function ensurePiModelsFile(
  provider: PiProviderConfig,
  selectedModel: string | null,
): Promise<string | null> {
  if (!provider.baseUrl || !provider.auth.token) return null;

  const catalog = await discoverModels(provider, { timeoutMs: 3_000 });
  const models = new Map<string, PiModelEntry>();
  const add = (id: string | null | undefined, name?: string) => {
    if (!id || models.has(id)) return;
    models.set(id, {
      id,
      ...(name ? { name } : {}),
      reasoning: true,
      thinkingLevelMap: { off: "none" },
    });
  };
  if (catalog.status === "ok") {
    for (const model of catalog.models) add(model.id, model.name);
  }
  add(provider.defaultModel, provider.defaultModel ?? undefined);
  add(selectedModel, selectedModel ?? undefined);
  if (!models.size) add(selectedModel ?? provider.defaultModel ?? "default");

  const content = JSON.stringify(
    {
      $schema: "https://pi.dev/schemas/models.schema.json",
      providers: {
        reintest: {
          baseUrl: provider.baseUrl,
          api: "openai-completions",
          apiKey: "${LLM_API_KEY}",
          models: [...models.values()],
        },
      },
    },
    null,
    2,
  );

  try {
    let existing: string | null = null;
    try {
      existing = readFileSync(GENERATED_PATH, "utf8");
    } catch {
      // first run
    }
    if (existing !== content) {
      mkdirSync(dirname(GENERATED_PATH), { recursive: true });
      // Atomic replace: concurrent workers/subagents may be reading this file.
      const temporary = `${GENERATED_PATH}.${process.pid}.${randomUUID()}.tmp`;
      writeFileSync(temporary, `${content}\n`, "utf8");
      renameSync(temporary, GENERATED_PATH);
    }
    return GENERATED_PATH;
  } catch (error) {
    console.warn("[agent] failed to write generated Pi models.json", error);
    return null;
  }
}
