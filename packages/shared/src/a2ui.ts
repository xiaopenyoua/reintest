/**
 * Google A2UI v1.0 protocol primitives shared by the agent runtime and the
 * React renderer. UI is expressed as declarative data (surfaces, catalog
 * components, data model, actions) instead of executable client code.
 */

export const A2UI_VERSION = "1.0" as const;
export const A2UI_BASIC_CATALOG_ID =
  "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

export interface A2UIComponent {
  id: string;
  component: string;
  [key: string]: unknown;
}

export interface A2UISurfaceState {
  surfaceId: string;
  catalogId: string;
  sendDataModel: boolean;
  components: Record<string, A2UIComponent>;
  dataModel: unknown;
}

export interface A2UIActionEvent {
  name: string;
  surfaceId: string;
  sourceComponentId?: string;
  timestamp?: string;
  userMessage?: string;
  context?: Record<string, unknown>;
}

export interface A2UIMessage {
  version: "1.0";
  createSurface?: Record<string, unknown>;
  updateComponents?: Record<string, unknown>;
  updateDataModel?: Record<string, unknown>;
  deleteSurface?: Record<string, unknown>;
}

export interface A2UIMessagesResult {
  surfaces: Record<string, A2UISurfaceState>;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeComponents(value: unknown): A2UIComponent[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is A2UIComponent =>
        isRecord(item) &&
        typeof item.id === "string" &&
        item.id.length > 0 &&
        typeof item.component === "string" &&
        item.component.length > 0,
    )
    .map((item) => ({ ...item }));
}

function splitPointer(path: string): string[] {
  const trimmed = path.trim();
  if (!trimmed || trimmed === "/") return [];
  return trimmed
    .replace(/^\/+/, "")
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
}

export function getA2UIPointer(model: unknown, path: string): unknown {
  const parts = splitPointer(path);
  let current: unknown = model;
  for (const part of parts) {
    if (Array.isArray(current)) {
      current = current[Number(part)];
    } else if (isRecord(current)) {
      current = current[part];
    } else {
      return undefined;
    }
    if (current === undefined) return undefined;
  }
  return current;
}

export function setA2UIPointer(model: unknown, path: string, value: unknown): unknown {
  const parts = splitPointer(path);
  if (parts.length === 0) {
    return value === null || value === undefined ? {} : value;
  }
  const root: Record<string, unknown> = isRecord(model) ? { ...model } : {};
  let current: Record<string, unknown> = root;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const key = parts[index]!;
    const next = current[key];
    current[key] = isRecord(next) ? { ...next } : {};
    current = current[key] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1]!;
  if (value === null) {
    delete current[leaf];
  } else {
    current[leaf] = value;
  }
  return root;
}

export function resolveA2UIValue(
  value: unknown,
  model: unknown,
): unknown {
  if (Array.isArray(value)) return value.map((item) => resolveA2UIValue(item, model));
  if (!isRecord(value)) return value;
  if (typeof value["@path"] === "string") {
    return getA2UIPointer(model, value["@path"]);
  }
  if (typeof value["@call"] === "string") {
    const call = value["@call"];
    const args = isRecord(value.args) ? value.args : {};
    if (call === "formatString" && typeof args.value === "string") {
      return args.value.replace(/\$\{([^}]+)\}/g, (match, expression: string) => {
        const trimmed = expression.trim();
        if (trimmed.startsWith("/")) {
          const resolved = getA2UIPointer(model, trimmed);
          return resolved === undefined || resolved === null ? "" : String(resolved);
        }
        return match;
      });
    }
    if (call === "required") {
      const resolved = resolveA2UIValue(args.value, model);
      const valid =
        resolved !== undefined &&
        resolved !== null &&
        !(typeof resolved === "string" && !resolved.trim()) &&
        !(Array.isArray(resolved) && resolved.length === 0);
      return { valid };
    }
  }
  const resolved: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key.startsWith("@")) {
      resolved[key] = item;
      continue;
    }
    resolved[key] = resolveA2UIValue(item, model);
  }
  return resolved;
}

/**
 * Apply a stream of A2UI v1.0 agent-to-renderer messages to the current
 * surface registry. Unknown or malformed messages are reported and skipped;
 * one bad message does not corrupt existing surfaces.
 */
export function applyA2UIMessages(
  current: Record<string, A2UISurfaceState>,
  messages: unknown[],
): A2UIMessagesResult {
  const surfaces: Record<string, A2UISurfaceState> = { ...current };
  const errors: string[] = [];
  for (const raw of messages) {
    if (!isRecord(raw)) {
      errors.push("message must be an object");
      continue;
    }
    if (raw.version !== A2UI_VERSION) {
      errors.push(`unsupported A2UI version: ${String(raw.version)}`);
      continue;
    }
    const keys = [
      "createSurface",
      "updateComponents",
      "updateDataModel",
      "deleteSurface",
    ].filter((key) => isRecord(raw[key]));
    if (keys.length !== 1) {
      errors.push("message must contain exactly one supported message type");
      continue;
    }
    const type = keys[0]!;
    const payload = raw[type] as Record<string, unknown>;
    if (type === "createSurface") {
      const surfaceId = typeof payload.surfaceId === "string" ? payload.surfaceId : "";
      if (!surfaceId) {
        errors.push("createSurface requires surfaceId");
        continue;
      }
      const components: Record<string, A2UIComponent> = {};
      for (const component of normalizeComponents(payload.components)) {
        components[component.id] = component;
      }
      surfaces[surfaceId] = {
        surfaceId,
        catalogId:
          typeof payload.catalogId === "string" && payload.catalogId
            ? payload.catalogId
            : A2UI_BASIC_CATALOG_ID,
        sendDataModel: payload.sendDataModel === true,
        components,
        dataModel: isRecord(payload.dataModel) ? payload.dataModel : {},
      };
      continue;
    }
    if (type === "deleteSurface") {
      const surfaceId = typeof payload.surfaceId === "string" ? payload.surfaceId : "";
      if (surfaceId) delete surfaces[surfaceId];
      continue;
    }
    const surfaceId = typeof payload.surfaceId === "string" ? payload.surfaceId : "";
    const surface = surfaces[surfaceId];
    if (!surface) {
      errors.push(`${type}: unknown surface ${surfaceId}`);
      continue;
    }
    if (type === "updateComponents") {
      const components = { ...surface.components };
      for (const component of normalizeComponents(payload.components)) {
        components[component.id] = component;
      }
      surfaces[surfaceId] = { ...surface, components };
    } else if (type === "updateDataModel") {
      const path = typeof payload.path === "string" ? payload.path : "/";
      surfaces[surfaceId] = {
        ...surface,
        dataModel: setA2UIPointer(surface.dataModel, path, payload.value ?? null),
      };
    }
  }
  return { surfaces, errors };
}

export function readA2UISurfaceBundle(
  display: unknown,
): { surfaceId: string; messages: unknown[] } | null {
  if (!isRecord(display)) return null;
  const raw = display.a2ui;
  if (!isRecord(raw)) return null;
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  const surfaceId =
    typeof raw.surfaceId === "string"
      ? raw.surfaceId
      : isRecord(messages[0]) &&
          isRecord(messages[0].createSurface) &&
          typeof messages[0].createSurface.surfaceId === "string"
        ? messages[0].createSurface.surfaceId
        : "";
  if (!surfaceId || messages.length === 0) return null;
  return { surfaceId, messages };
}
