export type PiAuthKind = "bearer" | "none";

export interface PiProviderConfig {
  baseUrl: string;
  auth: { kind: PiAuthKind; token: string | null };
  defaultModel: string | null;
  /** Environment variable names that produced this config (no values). */
  envKeys: string[];
}

export interface DiscoveredModel {
  id: string;
  name?: string;
}

export interface ModelCatalog {
  status: "ok" | "error" | "unconfigured";
  baseUrlHost: string;
  models: DiscoveredModel[];
  error?: string;
  fetchedAt?: number;
}

type Env = Record<string, string | undefined>;

function value(env: Env, key: string): string | undefined {
  const raw = env[key]?.trim();
  return raw || undefined;
}

/**
 * Pi's official configuration is models.json (baseUrl/apiKey/models) plus
 * settings.defaultModel, not environment variables. The project already uses
 * LLM_BASE_URL / LLM_API_KEY / LLM_MODEL; those are reused to generate the
 * official models.json at runtime.
 */
export function resolvePiProvider(
  env: Env = (globalThis as { process?: { env?: Env } }).process?.env ?? {},
): PiProviderConfig {
  const baseUrl = value(env, "LLM_BASE_URL") ?? "";
  const token = value(env, "LLM_API_KEY") ?? null;
  const defaultModel = value(env, "LLM_MODEL") ?? null;
  return {
    baseUrl,
    auth: token ? { kind: "bearer", token } : { kind: "none", token: null },
    defaultModel,
    envKeys: ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"],
  };
}

export function isProviderConfigured(provider: PiProviderConfig): boolean {
  return Boolean(provider.baseUrl && provider.auth.token);
}

function authHeaders(provider: PiProviderConfig): Record<string, string> {
  return provider.auth.token
    ? { Authorization: `Bearer ${provider.auth.token}` }
    : {};
}

export function modelListUrls(baseUrl: string): string[] {
  const base = baseUrl.replace(/\/+$/, "");
  if (!base) return [];
  if (/\/v\d+$/.test(base)) return [`${base}/models`];
  return [`${base}/v1/models`, `${base}/models`];
}

function parseModels(body: unknown): DiscoveredModel[] {
  if (!body || typeof body !== "object") return [];
  const value = body as { data?: unknown; models?: unknown };
  const list = Array.isArray(value.data)
    ? value.data
    : Array.isArray(value.models)
      ? value.models
      : [];
  const models: DiscoveredModel[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item === "string") {
      if (item && !seen.has(item)) {
        seen.add(item);
        models.push({ id: item });
      }
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const record = item as { id?: unknown; name?: unknown; model?: unknown };
    const id =
      typeof record.id === "string"
        ? record.id
        : typeof record.model === "string"
          ? record.model
          : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      ...(typeof record.name === "string" && record.name.trim()
        ? { name: record.name.trim() }
        : {}),
    });
  }
  return models;
}

let cache: { value: ModelCatalog; expiresAt: number } | null = null;

export interface DiscoverModelsOptions {
  refresh?: boolean;
  ttlMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Fetch the model list from the configured Pi base URL. Server-side only:
 * the response is reduced to ids/names before reaching the UI.
 */
export async function discoverModels(
  provider: PiProviderConfig,
  options: DiscoverModelsOptions = {},
): Promise<ModelCatalog> {
  const ttlMs = options.ttlMs ?? 5 * 60_000;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const now = Date.now();
  if (!options.refresh && cache && cache.expiresAt > now) {
    return cache.value;
  }

  let host = "";
  try {
    host = provider.baseUrl ? new URL(provider.baseUrl).host : "";
  } catch {
    host = provider.baseUrl;
  }

  if (!isProviderConfigured(provider)) {
    const value: ModelCatalog = {
      status: "unconfigured",
      baseUrlHost: host,
      models: [],
      error: !provider.baseUrl ? "未配置 base URL" : "未配置认证 token",
    };
    cache = { value, expiresAt: now + ttlMs };
    return value;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const urls = modelListUrls(provider.baseUrl);
  let lastError = "模型列表获取失败";
  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: "application/json",
          ...authHeaders(provider),
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
        continue;
      }
      const models = parseModels(await response.json());
      const value: ModelCatalog = {
        status: "ok",
        baseUrlHost: host,
        models,
        fetchedAt: now,
      };
      cache = { value, expiresAt: now + ttlMs };
      return value;
    } catch (error) {
      lastError =
        error instanceof Error && error.name === "AbortError"
          ? "请求超时"
          : error instanceof Error
            ? error.message
            : String(error);
    } finally {
      clearTimeout(timer);
    }
  }

  const value: ModelCatalog = {
    status: "error",
    baseUrlHost: host,
    models: [],
    error: lastError,
  };
  cache = { value, expiresAt: now + ttlMs };
  return value;
}

export function clearModelCatalogCache(): void {
  cache = null;
}
