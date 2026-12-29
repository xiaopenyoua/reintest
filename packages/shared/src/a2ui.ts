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
  catalogId?: string;
  timestamp?: string;
  userMessage?: string;
  context?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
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

function resolveTextArg(value: unknown, model: unknown, rootModel: unknown): string {
  const resolved = resolveA2UIValue(value, model, rootModel);
  return resolved === undefined || resolved === null ? "" : String(resolved);
}

export function resolveA2UIValue(
  value: unknown,
  model: unknown,
  rootModel: unknown = model,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => resolveA2UIValue(item, model, rootModel));
  }
  if (!isRecord(value)) return value;
  if (typeof value["@path"] === "string") {
    const path = value["@path"];
    return getA2UIPointer(path.startsWith("/") ? rootModel : model, path);
  }
  if (typeof value["@call"] === "string") {
    const call = value["@call"];
    const args = isRecord(value.args) ? value.args : {};
    const resolveArg = (key: string) => resolveA2UIValue(args[key], model, rootModel);
    const validation = (valid: boolean, message?: string) =>
      message && !valid ? { valid, message } : { valid };
    if (call === "formatString" && typeof args.value === "string") {
      return args.value.replace(/\$\{([^}]+)\}/g, (match, expression: string) => {
        const trimmed = expression.trim();
        if (trimmed.startsWith("/")) {
          const resolved = getA2UIPointer(rootModel, trimmed);
          return resolved === undefined || resolved === null ? "" : String(resolved);
        }
        if (/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/.test(trimmed)) {
          const resolved = getA2UIPointer(model, trimmed);
          return resolved === undefined || resolved === null ? "" : String(resolved);
        }
        return match;
      });
    }
    if (call === "formatNumber") {
      const value = Number(resolveArg("value"));
      if (!Number.isFinite(value)) return "";
      const decimals = typeof args.decimals === "number" ? args.decimals : undefined;
      const grouping = args.grouping !== false;
      return new Intl.NumberFormat(undefined, {
        useGrouping: grouping,
        ...(decimals !== undefined
          ? { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
          : {}),
      }).format(value);
    }
    if (call === "formatCurrency") {
      const value = Number(resolveArg("value"));
      const currency = String(resolveArg("currency") ?? "USD").toUpperCase();
      if (!Number.isFinite(value)) return "";
      const decimals = typeof args.decimals === "number" ? args.decimals : undefined;
      const grouping = args.grouping !== false;
      try {
        return new Intl.NumberFormat(undefined, {
          style: "currency",
          currency,
          useGrouping: grouping,
          ...(decimals !== undefined
            ? { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
            : {}),
        }).format(value);
      } catch {
        return `${currency} ${value}`;
      }
    }
    if (call === "formatDate") {
      const raw = resolveArg("value");
      const date = raw instanceof Date ? raw : new Date(String(raw ?? ""));
      if (!Number.isFinite(date.getTime())) return "";
      const pattern = resolveTextArg(args.format, model, rootModel);
      const monthNames = ["January","February","March","April","May","June","July","August","September","October","November","December"];
      const monthShort = monthNames.map((name) => name.slice(0, 3));
      const dayNames = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
      const dayShort = dayNames.map((name) => name.slice(0, 3));
      const hours = date.getHours();
      const pad = (value: number) => String(value).padStart(2, "0");
      const tokens: Record<string, string> = {
        yyyy: String(date.getFullYear()),
        yy: String(date.getFullYear()).slice(-2),
        MMMM: monthNames[date.getMonth()]!,
        MMM: monthShort[date.getMonth()]!,
        MM: pad(date.getMonth() + 1),
        M: String(date.getMonth() + 1),
        EEEE: dayNames[date.getDay()]!,
        E: dayShort[date.getDay()]!,
        dd: pad(date.getDate()),
        d: String(date.getDate()),
        HH: pad(hours),
        H: String(hours),
        hh: pad(hours % 12 || 12),
        h: String(hours % 12 || 12),
        mm: pad(date.getMinutes()),
        ss: pad(date.getSeconds()),
        a: hours >= 12 ? "PM" : "AM",
      };
      return pattern.replace(/yyyy|yy|MMMM|MMM|MM|M|EEEE|E|dd|d|HH|H|hh|h|mm|ss|a/g, (token) => tokens[token] ?? token);
    }
    if (call === "pluralize") {
      const value = Number(resolveArg("value"));
      const exact = value === 0 ? "zero" : value === 1 ? "one" : value === 2 ? "two" : null;
      if (exact && args[exact] !== undefined) return resolveTextArg(args[exact], model, rootModel);
      if (value === 1 && args.one !== undefined) return resolveTextArg(args.one, model, rootModel);
      return resolveTextArg(args.other, model, rootModel);
    }
    if (call === "required") {
      const resolved = resolveArg("value");
      const valid =
        resolved !== undefined &&
        resolved !== null &&
        !(typeof resolved === "string" && !resolved.trim()) &&
        !(Array.isArray(resolved) && resolved.length === 0);
      return validation(valid);
    }
    if (call === "regex") {
      const value = String(resolveArg("value") ?? "");
      const pattern = typeof args.pattern === "string" ? args.pattern : "";
      try {
        return validation(new RegExp(pattern, "u").test(value));
      } catch {
        return validation(false, "Invalid regex pattern");
      }
    }
    if (call === "email") {
      const value = String(resolveArg("value") ?? "");
      return validation(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
    }
    if (call === "length") {
      const value = resolveArg("value");
      const length = typeof value === "string" ? [...value].length : Array.isArray(value) ? value.length : 0;
      const min = typeof args.min === "number" ? args.min : 0;
      const max = typeof args.max === "number" ? args.max : Number.POSITIVE_INFINITY;
      return validation(length >= min && length <= max);
    }
    if (call === "numeric") {
      const value = Number(resolveArg("value"));
      const min = typeof args.min === "number" ? args.min : Number.NEGATIVE_INFINITY;
      const max = typeof args.max === "number" ? args.max : Number.POSITIVE_INFINITY;
      return validation(Number.isFinite(value) && value >= min && value <= max);
    }
    if (call === "and" || call === "or") {
      const values = Array.isArray(args.values) ? args.values : [];
      const results = values.map((item) => {
        const result = resolveA2UIValue(item, model, rootModel);
        return typeof result === "boolean" ? result : Boolean(isRecord(result) ? result.valid : result);
      });
      return validation(call === "and" ? results.every(Boolean) : results.some(Boolean));
    }
    if (call === "not") {
      const result = resolveArg("value");
      const valid = typeof result === "boolean" ? !result : !(isRecord(result) && result.valid === true);
      return validation(valid);
    }
  }
  const resolved: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key.startsWith("@")) {
      resolved[key] = item;
      continue;
    }
    resolved[key] = resolveA2UIValue(item, model, rootModel);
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

export const A2UI_BASIC_CATALOG_GUIDE = `A2UI v1.0 basic catalog rules:
- Every message: {version:"1.0", <one of createSurface|updateComponents|updateDataModel|deleteSurface>}.
- catalogId is "${A2UI_BASIC_CATALOG_ID}" (omit or use exactly this value; do not invent catalog IDs).
- Components are a flat list with one component id "root"; ids match ^[A-Za-z_][A-Za-z0-9_]*$.
- Text: {id, component:"Text", text, variant?: "body"|"caption"}. Markdown text is supported; there is no "title"/"h2" variant or usageHint property.
- Row/Column: {children:[ids] or {path, componentId}, justify?: "start"|"center"|"end"|"spaceBetween"|"spaceAround"|"spaceEvenly"|"stretch", align?: "start"|"center"|"end"|"stretch", weight?: number}. Use justify/align, not alignment.
- Card: {child: id}; List: {children, direction?: "vertical"|"horizontal"}; Divider: {axis?: "horizontal"|"vertical"}.
- Button: {child: labelId, variant?: "default"|"primary"|"borderless", action:{event:{name, userMessage?, context?}}}. Button variant is a literal, not a data binding.
- TextField: {label, value:{"@path":"/path"}, variant?: "shortText"|"longText"|"number"|"obscured", placeholder?}; CheckBox: {label, value:{"@path":"/path"}}.
- ChoicePicker: {options:[{label, value}], value:{"@path":"/answers"}, variant?: "mutuallyExclusive"|"multipleSelection", displayStyle?: "checkbox"|"chips", filterable?: boolean, label?}. value binds to a string array.
- Slider: {min?, max, value:{"@path":"/n"}}; DateTimeInput: {value, enableDate?, enableTime?}; Image: {url, description?, fit?, variant?}.
- Tabs: {tabs:[{title, child}]}; Modal: {trigger, content}; Icon: {name}.
- Data bindings use {"@path": "/json/pointer"}; conditions/functions use {"@call": "name", "args": {...}}; input checks use "@checks": [{condition:{...}, message}].
- Prefer one createSurface with inline components/dataModel, or createSurface then updateComponents/updateDataModel. Never create a duplicate active surfaceId; use updateComponents/updateDataModel or deleteSurface first.`;

const BASIC_ICONS = new Set([
  "accountCircle","add","arrowBack","arrowForward","attachFile","calendarToday","call","camera","check","close","delete","download","edit","event","error","fastForward","favorite","favoriteOff","folder","help","home","info","locationOn","lock","lockOpen","mail","menu","moreVert","moreHoriz","notificationsOff","notifications","pause","payment","person","phone","photo","play","print","refresh","rewind","search","send","settings","share","shoppingCart","skipNext","skipPrevious","star","starHalf","starOff","stop","upload","visibility","visibilityOff","volumeDown","volumeMute","volumeOff","volumeUp","warning",
]);

const COMPONENT_ID_RE = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

const COMPONENT_PROPS: Record<string, { required: string[]; allowed: string[] }> = {
  Text: { required: ["text"], allowed: ["text", "variant"] },
  Image: { required: ["url"], allowed: ["url", "description", "fit", "variant"] },
  Icon: { required: ["name"], allowed: ["name"] },
  Video: { required: ["url"], allowed: ["url", "posterUrl"] },
  AudioPlayer: { required: ["url"], allowed: ["url", "description"] },
  Row: { required: ["children"], allowed: ["children", "justify", "align"] },
  Column: { required: ["children"], allowed: ["children", "justify", "align"] },
  List: { required: ["children"], allowed: ["children", "direction", "align"] },
  Card: { required: ["child"], allowed: ["child"] },
  Tabs: { required: ["tabs"], allowed: ["tabs"] },
  Modal: { required: ["trigger", "content"], allowed: ["trigger", "content"] },
  Divider: { required: [], allowed: ["axis"] },
  Button: { required: ["child", "action"], allowed: ["child", "variant", "action"] },
  TextField: { required: ["label", "value"], allowed: ["label", "value", "placeholder", "variant"] },
  CheckBox: { required: ["label", "value"], allowed: ["label", "value"] },
  ChoicePicker: { required: ["options", "value"], allowed: ["label", "variant", "options", "value", "displayStyle", "filterable"] },
  Slider: { required: ["value", "max"], allowed: ["label", "min", "max", "value", "steps"] },
  DateTimeInput: { required: ["value"], allowed: ["value", "enableDate", "enableTime", "min", "max", "label"] },
};

const ENVELOPE_KEYS = new Set([
  "createSurface","updateComponents","updateDataModel","deleteSurface","callRendererFunction","agentFunctionResponse",
]);
const COMPONENT_ENVELOPE_PROPS = new Set(["id", "component", "weight", "@checks", "@accessibility", "@metadata", "@catalogId"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateFunctionCall(value: unknown, path: string, errors: string[]): boolean {
  if (!isPlainObject(value) || typeof value["@call"] !== "string" || !value["@call"]) {
    errors.push(`${path} must be a function call like {"@call":"required","args":{...}}`);
    return false;
  }
  for (const key of Object.keys(value)) {
    if (!["@call", "args", "catalogId"].includes(key)) {
      errors.push(`${path} has unknown function-call property "${key}"`);
    }
  }
  if (value.args !== undefined && !isPlainObject(value.args)) {
    errors.push(`${path}.args must be an object`);
  }
  return true;
}

function validateDynamicValue(value: unknown, kind: "string" | "number" | "boolean" | "stringList" | "value", path: string, errors: string[]): void {
  if (isPlainObject(value) && "@path" in value) {
    if (typeof value["@path"] !== "string") errors.push(`${path} @path must be a string`);
    return;
  }
  if (isPlainObject(value) && "@call" in value) {
    validateFunctionCall(value, path, errors);
    return;
  }
  if (kind === "string") {
    if (typeof value !== "string") errors.push(`${path} must be a string or {"@path": "..."}`);
  } else if (kind === "number") {
    if (typeof value !== "number") errors.push(`${path} must be a number or {"@path": "..."}`);
  } else if (kind === "boolean") {
    if (typeof value !== "boolean") errors.push(`${path} must be a boolean or {"@path": "..."}`);
  } else if (kind === "stringList") {
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      errors.push(`${path} must be a string array or {"@path": "..."}`);
    }
  } else {
    if (isPlainObject(value)) {
      for (const key of Object.keys(value)) {
        if (key.startsWith("@")) errors.push(`${path} has unsupported directive "${key}"`);
        else validateDynamicValue(value[key], "value", `${path}.${key}`, errors);
      }
    } else if (!["string", "number", "boolean"].includes(typeof value) && !Array.isArray(value)) {
      errors.push(`${path} must be a literal, {"@path": "..."} or {"@call": "..."}`);
    }
  }
}

function validateEnum(value: unknown, allowed: string[], path: string, errors: string[]): void {
  if (typeof value !== "string" || !allowed.includes(value)) {
    errors.push(`${path} must be one of: ${allowed.join(", ")}`);
  }
}

function validateComponentId(value: unknown, path: string, errors: string[]): void {
  if (typeof value !== "string" || !COMPONENT_ID_RE.test(value)) {
    errors.push(`${path} must be a valid component id (found ${JSON.stringify(value)})`);
  }
}

function validateChildList(value: unknown, path: string, errors: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateComponentId(item, `${path}[${index}]`, errors));
    return;
  }
  if (isPlainObject(value) && Object.keys(value).sort().join(",") === "componentId,path" && typeof value.path === "string") {
    validateComponentId(value.componentId, `${path}.componentId`, errors);
    return;
  }
  errors.push(`${path} must be an array of component ids or {"componentId": "...", "path": "/..."}`);
}

function validateChecks(comp: Record<string, unknown>, path: string, errors: string[]): void {
  if (comp["@checks"] === undefined) return;
  if (!Array.isArray(comp["@checks"])) {
    errors.push(`${path}["@checks"] must be an array`);
    return;
  }
  comp["@checks"].forEach((rule, index) => {
    const rulePath = `${path}["@checks"][${index}]`;
    if (!isPlainObject(rule)) {
      errors.push(`${rulePath} must be an object`);
      return;
    }
    for (const key of Object.keys(rule)) {
      if (!["condition", "message"].includes(key)) errors.push(`${rulePath} has unknown property "${key}"`);
    }
    if (!isPlainObject(rule.condition) || (!("@path" in rule.condition) && !("@call" in rule.condition))) {
      errors.push(`${rulePath}.condition must be {"@path": "..."} or {"@call": "..."}`);
    }
    if (rule.message !== undefined && typeof rule.message !== "string") {
      errors.push(`${rulePath}.message must be a string`);
    }
  });
}

function validateComponent(comp: unknown, path: string, errors: string[]): void {
  if (!isPlainObject(comp)) {
    errors.push(`${path} must be an object`);
    return;
  }
  validateComponentId(comp.id, `${path}.id`, errors);
  if (typeof comp.component !== "string" || !COMPONENT_PROPS[comp.component]) {
    errors.push(`${path}.component must be one of: ${Object.keys(COMPONENT_PROPS).join(", ")}`);
    return;
  }
  const name = comp.component;
  const spec = COMPONENT_PROPS[name]!;
  const allowed = new Set([...spec.allowed, ...COMPONENT_ENVELOPE_PROPS]);
  for (const key of Object.keys(comp)) {
    if (!allowed.has(key)) {
      errors.push(`${path} (${name}) has unknown property "${key}"; allowed properties: ${[...allowed].join(", ")}`);
    }
  }
  for (const key of spec.required) {
    if (comp[key] === undefined) errors.push(`${path} (${name}) requires "${key}"`);
  }
  if (comp.weight !== undefined && typeof comp.weight !== "number") errors.push(`${path}.weight must be a number`);
  if (comp["@catalogId"] !== undefined && comp["@catalogId"] !== A2UI_BASIC_CATALOG_ID) {
    errors.push(`${path}["@catalogId"] must be "${A2UI_BASIC_CATALOG_ID}"`);
  }
  if (comp["@accessibility"] !== undefined && !isPlainObject(comp["@accessibility"])) errors.push(`${path}["@accessibility"] must be an object`);
  if (comp["@metadata"] !== undefined && !isPlainObject(comp["@metadata"])) errors.push(`${path}["@metadata"] must be an object`);
  if (comp["@checks"] !== undefined) validateChecks(comp, path, errors);

  switch (name) {
    case "Text":
      if (comp.text !== undefined) validateDynamicValue(comp.text, "string", `${path}.text`, errors);
      if (comp.variant !== undefined) validateEnum(comp.variant, ["caption", "body"], `${path}.variant`, errors);
      break;
    case "Image":
      if (comp.url !== undefined) validateDynamicValue(comp.url, "string", `${path}.url`, errors);
      if (comp.description !== undefined) validateDynamicValue(comp.description, "string", `${path}.description`, errors);
      if (comp.fit !== undefined) validateEnum(comp.fit, ["contain", "cover", "fill", "none", "scaleDown"], `${path}.fit`, errors);
      if (comp.variant !== undefined) validateEnum(comp.variant, ["icon", "avatar", "smallFeature", "mediumFeature", "largeFeature", "header"], `${path}.variant`, errors);
      break;
    case "Icon":
      if (typeof comp.name === "string") {
        if (!BASIC_ICONS.has(comp.name)) errors.push(`${path}.name is not a basic-catalog icon: ${comp.name}`);
      } else if (isPlainObject(comp.name) && "svgPath" in comp.name) {
        if (Object.keys(comp.name).length !== 1) errors.push(`${path}.name.svgPath object has extra properties`);
        validateDynamicValue(comp.name.svgPath, "string", `${path}.name.svgPath`, errors);
      } else {
        validateDynamicValue(comp.name, "string", `${path}.name`, errors);
      }
      break;
    case "Video":
      if (comp.url !== undefined) validateDynamicValue(comp.url, "string", `${path}.url`, errors);
      if (comp.posterUrl !== undefined) validateDynamicValue(comp.posterUrl, "string", `${path}.posterUrl`, errors);
      break;
    case "AudioPlayer":
      if (comp.url !== undefined) validateDynamicValue(comp.url, "string", `${path}.url`, errors);
      if (comp.description !== undefined) validateDynamicValue(comp.description, "string", `${path}.description`, errors);
      break;
    case "Row":
    case "Column":
      if (comp.children !== undefined) validateChildList(comp.children, `${path}.children`, errors);
      if (comp.justify !== undefined) validateEnum(comp.justify, ["start", "center", "end", "spaceBetween", "spaceAround", "spaceEvenly", "stretch"], `${path}.justify`, errors);
      if (comp.align !== undefined) validateEnum(comp.align, ["start", "center", "end", "stretch"], `${path}.align`, errors);
      break;
    case "List":
      if (comp.children !== undefined) validateChildList(comp.children, `${path}.children`, errors);
      if (comp.direction !== undefined) validateEnum(comp.direction, ["vertical", "horizontal"], `${path}.direction`, errors);
      if (comp.align !== undefined) validateEnum(comp.align, ["start", "center", "end", "stretch"], `${path}.align`, errors);
      break;
    case "Card":
      if (comp.child !== undefined) validateComponentId(comp.child, `${path}.child`, errors);
      break;
    case "Tabs":
      if (comp.tabs !== undefined) {
        if (!Array.isArray(comp.tabs) || comp.tabs.length === 0) {
          errors.push(`${path}.tabs must be a non-empty array of {title, child}`);
        } else {
          comp.tabs.forEach((tab, index) => {
            const tabPath = `${path}.tabs[${index}]`;
            if (!isPlainObject(tab)) { errors.push(`${tabPath} must be an object`); return; }
            for (const key of Object.keys(tab)) if (!["title", "child"].includes(key)) errors.push(`${tabPath} has unknown property "${key}"`);
            if (tab.title === undefined) errors.push(`${tabPath} requires title`);
            else validateDynamicValue(tab.title, "string", `${tabPath}.title`, errors);
            if (tab.child === undefined) errors.push(`${tabPath} requires child`);
            else validateComponentId(tab.child, `${tabPath}.child`, errors);
          });
        }
      }
      break;
    case "Modal":
      if (comp.trigger !== undefined) validateComponentId(comp.trigger, `${path}.trigger`, errors);
      if (comp.content !== undefined) validateComponentId(comp.content, `${path}.content`, errors);
      break;
    case "Divider":
      if (comp.axis !== undefined) validateEnum(comp.axis, ["horizontal", "vertical"], `${path}.axis`, errors);
      break;
    case "Button": {
      if (comp.child !== undefined) validateComponentId(comp.child, `${path}.child`, errors);
      if (comp.variant !== undefined) validateEnum(comp.variant, ["default", "primary", "borderless"], `${path}.variant`, errors);
      if (comp.action !== undefined) {
        if (!isPlainObject(comp.action)) { errors.push(`${path}.action must be an object`); break; }
        const keys = Object.keys(comp.action);
        if (keys.length !== 1 || !["event", "functionCall"].includes(keys[0]!)) {
          errors.push(`${path}.action must contain exactly one of event or functionCall`);
          break;
        }
        if (keys[0] === "event") {
          const event = comp.action.event;
          if (!isPlainObject(event)) { errors.push(`${path}.action.event must be an object`); break; }
          for (const key of Object.keys(event)) if (!["name", "userMessage", "context"].includes(key)) errors.push(`${path}.action.event has unknown property "${key}"`);
          if (typeof event.name !== "string" || !event.name) errors.push(`${path}.action.event.name is required`);
          if (event.userMessage !== undefined) validateDynamicValue(event.userMessage, "string", `${path}.action.event.userMessage`, errors);
          if (event.context !== undefined) {
            if (!isPlainObject(event.context)) errors.push(`${path}.action.event.context must be an object`);
            else for (const [key, value] of Object.entries(event.context)) validateDynamicValue(value, "value", `${path}.action.event.context.${key}`, errors);
          }
        } else {
          validateFunctionCall(comp.action.functionCall, `${path}.action.functionCall`, errors);
        }
      }
      break;
    }
    case "TextField":
      if (comp.label !== undefined) validateDynamicValue(comp.label, "string", `${path}.label`, errors);
      if (comp.value !== undefined) validateDynamicValue(comp.value, "string", `${path}.value`, errors);
      if (comp.placeholder !== undefined) validateDynamicValue(comp.placeholder, "string", `${path}.placeholder`, errors);
      if (comp.variant !== undefined) validateEnum(comp.variant, ["longText", "number", "shortText", "obscured"], `${path}.variant`, errors);
      break;
    case "CheckBox":
      if (comp.label !== undefined) validateDynamicValue(comp.label, "string", `${path}.label`, errors);
      if (comp.value !== undefined) validateDynamicValue(comp.value, "boolean", `${path}.value`, errors);
      break;
    case "ChoicePicker":
      if (comp.options !== undefined) {
        if (!Array.isArray(comp.options)) errors.push(`${path}.options must be an array`);
        else comp.options.forEach((option, index) => {
          const optionPath = `${path}.options[${index}]`;
          if (!isPlainObject(option)) { errors.push(`${optionPath} must be an object`); return; }
          for (const key of Object.keys(option)) if (!["label", "value"].includes(key)) errors.push(`${optionPath} has unknown property "${key}"`);
          if (option.label === undefined) errors.push(`${optionPath} requires label`);
          else validateDynamicValue(option.label, "string", `${optionPath}.label`, errors);
          if (typeof option.value !== "string") errors.push(`${optionPath}.value must be a string`);
        });
      }
      if (comp.value !== undefined) validateDynamicValue(comp.value, "stringList", `${path}.value`, errors);
      if (comp.label !== undefined) validateDynamicValue(comp.label, "string", `${path}.label`, errors);
      if (comp.variant !== undefined) validateEnum(comp.variant, ["multipleSelection", "mutuallyExclusive"], `${path}.variant`, errors);
      if (comp.displayStyle !== undefined) validateEnum(comp.displayStyle, ["checkbox", "chips"], `${path}.displayStyle`, errors);
      if (comp.filterable !== undefined && typeof comp.filterable !== "boolean") errors.push(`${path}.filterable must be a boolean`);
      break;
    case "Slider":
      if (comp.value !== undefined) validateDynamicValue(comp.value, "number", `${path}.value`, errors);
      if (typeof comp.max !== "number") errors.push(`${path}.max must be a number`);
      if (comp.min !== undefined && typeof comp.min !== "number") errors.push(`${path}.min must be a number`);
      if (comp.steps !== undefined && (!Number.isInteger(comp.steps) || (comp.steps as number) < 1)) errors.push(`${path}.steps must be a positive integer`);
      if (comp.label !== undefined) validateDynamicValue(comp.label, "string", `${path}.label`, errors);
      break;
    case "DateTimeInput":
      if (comp.value !== undefined) validateDynamicValue(comp.value, "string", `${path}.value`, errors);
      if (comp.enableDate !== undefined && typeof comp.enableDate !== "boolean") errors.push(`${path}.enableDate must be a boolean`);
      if (comp.enableTime !== undefined && typeof comp.enableTime !== "boolean") errors.push(`${path}.enableTime must be a boolean`);
      if (comp.min !== undefined) validateDynamicValue(comp.min, "string", `${path}.min`, errors);
      if (comp.max !== undefined) validateDynamicValue(comp.max, "string", `${path}.max`, errors);
      if (comp.label !== undefined) validateDynamicValue(comp.label, "string", `${path}.label`, errors);
      break;
  }
}

function validateComponentsList(value: unknown, path: string, errors: string[]): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    errors.push(`${path} must be an array of component objects`);
    return [];
  }
  if (value.length === 0) errors.push(`${path} must not be empty`);
  const components: Record<string, unknown>[] = [];
  value.forEach((component, index) => {
    validateComponent(component, `${path}[${index}]`, errors);
    if (isPlainObject(component)) components.push(component);
  });
  return components;
}

/**
 * Strict validation for agent-authored A2UI v1.0 messages against the basic
 * catalog. Returns actionable errors instead of silently rendering invalid UI;
 * `applyA2UIMessages` stays lenient so historical session events still render.
 */
export function validateA2UIMessages(
  current: Record<string, A2UISurfaceState>,
  messages: unknown[],
): string[] {
  const errors: string[] = [];
  const surfaces: Record<string, { components: Record<string, unknown> }> = {};
  for (const [surfaceId, surface] of Object.entries(current)) {
    surfaces[surfaceId] = { components: { ...surface.components } };
  }
  messages.forEach((raw, index) => {
    const prefix = `messages[${index}]`;
    if (!isPlainObject(raw)) {
      errors.push(`${prefix} must be an object`);
      return;
    }
    if (raw.version !== A2UI_VERSION) {
      errors.push(`${prefix}.version must be "${A2UI_VERSION}"`);
    }
    const envelopeKeys = Object.keys(raw).filter((key) => key !== "version");
    const dispatchKeys = envelopeKeys.filter((key) => ENVELOPE_KEYS.has(key));
    if (envelopeKeys.length !== 1 || dispatchKeys.length !== 1) {
      errors.push(`${prefix} must contain exactly one of createSurface, updateComponents, updateDataModel, deleteSurface`);
      return;
    }
    const type = dispatchKeys[0]!;
    if (!["createSurface", "updateComponents", "updateDataModel", "deleteSurface"].includes(type)) {
      errors.push(`${prefix}.${type} is not supported by this renderer; use createSurface/updateComponents/updateDataModel/deleteSurface`);
      return;
    }
    const payload = raw[type];
    if (!isPlainObject(payload)) {
      errors.push(`${prefix}.${type} must be an object`);
      return;
    }
    const allowedPayloadKeys = type === "createSurface"
      ? ["surfaceId", "catalogId", "sendDataModel", "components", "dataModel", "metadata"]
      : type === "updateComponents"
        ? ["surfaceId", "components"]
        : type === "updateDataModel"
          ? ["surfaceId", "path", "value"]
          : ["surfaceId"];
    for (const key of Object.keys(payload)) {
      if (!allowedPayloadKeys.includes(key)) errors.push(`${prefix}.${type} has unknown property "${key}"`);
    }
    const surfaceId = payload.surfaceId;
    if (typeof surfaceId !== "string" || !surfaceId) {
      errors.push(`${prefix}.${type}.surfaceId is required`);
      return;
    }
    if (type === "createSurface") {
      if (surfaces[surfaceId]) {
        errors.push(`${prefix}.createSurface: surface "${surfaceId}" already exists; use updateComponents/updateDataModel or deleteSurface first`);
        return;
      }
      if (payload.catalogId !== undefined && payload.catalogId !== A2UI_BASIC_CATALOG_ID) {
        errors.push(`${prefix}.createSurface.catalogId must be "${A2UI_BASIC_CATALOG_ID}" (got ${JSON.stringify(payload.catalogId)})`);
      }
      if (payload.sendDataModel !== undefined && typeof payload.sendDataModel !== "boolean") {
        errors.push(`${prefix}.createSurface.sendDataModel must be a boolean`);
      }
      if (payload.dataModel !== undefined && !isPlainObject(payload.dataModel)) {
        errors.push(`${prefix}.createSurface.dataModel must be an object`);
      }
      if (payload.metadata !== undefined && !isPlainObject(payload.metadata)) {
        errors.push(`${prefix}.createSurface.metadata must be an object`);
      }
      const components: Record<string, unknown> = {};
      if (payload.components !== undefined) {
        for (const component of validateComponentsList(payload.components, `${prefix}.createSurface.components`, errors)) {
          components[String(component.id)] = component;
        }
        if (!components.root) errors.push(`${prefix}.createSurface.components must include an "id":"root" component`);
      }
      surfaces[surfaceId] = { components };
      return;
    }
    const surface = surfaces[surfaceId];
    if (!surface) {
      errors.push(`${prefix}.${type}: unknown surface "${surfaceId}" (createSurface must come first)`);
      return;
    }
    if (type === "deleteSurface") {
      delete surfaces[surfaceId];
      return;
    }
    if (type === "updateDataModel") {
      if (!Object.prototype.hasOwnProperty.call(payload, "value")) {
        errors.push(`${prefix}.updateDataModel.value is required (use null to delete at path)`);
      }
      if (payload.path !== undefined && (typeof payload.path !== "string" || !payload.path.startsWith("/"))) {
        errors.push(`${prefix}.updateDataModel.path must be a JSON Pointer starting with "/"`);
      }
      return;
    }
    // updateComponents
    if (payload.components === undefined) {
      errors.push(`${prefix}.updateComponents.components is required`);
      return;
    }
    const added = validateComponentsList(payload.components, `${prefix}.updateComponents.components`, errors);
    for (const component of added) surface.components[String(component.id)] = component;
    if (Object.keys(surface.components).length > 0 && !surface.components.root) {
      errors.push(`${prefix}.updateComponents: surface "${surfaceId}" must include an "id":"root" component`);
    }
  });
  return errors;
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
