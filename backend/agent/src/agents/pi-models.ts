import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
}

/**
 * Pi's official configuration is models.json; baseUrl is not env-interpolated
 * (verified against pi-coding-agent 1.8). Generate the official file from the
 * runtime provider env so .env remains the single source of truth.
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
    models.set(id, { id, ...(name ? { name } : {}) });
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
      writeFileSync(GENERATED_PATH, `${content}\n`, "utf8");
    }
    return GENERATED_PATH;
  } catch (error) {
    console.warn("[agent] failed to write generated Pi models.json", error);
    return null;
  }
}
