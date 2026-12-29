import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  applyA2UIMessages,
  getA2UIPointer,
  resolveA2UIValue,
  type A2UIActionEvent,
  type A2UIComponent,
  type A2UISurfaceState,
} from "@reintest/shared";
import type { PendingQuestion } from "../pending";
import type { AnswerPayload } from "../pending";
import { looksLikeSecretInput, SECRET_CHAT_WARNING } from "../secret-guard";
import { MarkdownText } from "./MarkdownText";

export interface A2UIActionHelpers {
  model: unknown;
  updateModel: (path: string, value: unknown) => void;
}

export interface A2UIViewProps {
  messages: unknown[];
  surfaceId?: string;
  interactive?: boolean;
  className?: string;
  onAction?: (action: A2UIActionEvent, helpers: A2UIActionHelpers) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function pointerToken(value: string): string {
  return value.replace(/~/g, "~0").replace(/\//g, "~1");
}

function textOf(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function resolveText(value: unknown, model: unknown, rootModel: unknown): string {
  return textOf(resolveA2UIValue(value, model, rootModel));
}

function cssAlignment(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  switch (value) {
    case "start":
      return "flex-start";
    case "end":
      return "flex-end";
    case "center":
      return "center";
    case "stretch":
      return "stretch";
    case "spaceBetween":
      return "space-between";
    case "spaceAround":
      return "space-around";
    case "spaceEvenly":
      return "space-evenly";
    default:
      return undefined;
  }
}

function evaluateChecks(
  comp: A2UIComponent,
  model: unknown,
  rootModel: unknown,
): string[] {
  const checks = comp["@checks"];
  if (!Array.isArray(checks)) return [];
  const errors: string[] = [];
  for (const check of checks) {
    if (!isRecord(check)) continue;
    const result = resolveA2UIValue(check.condition, model, rootModel);
    const valid =
      typeof result === "boolean"
        ? result
        : isRecord(result)
          ? result.valid === true
          : Boolean(result);
    if (!valid) {
      errors.push(
        typeof check.message === "string" && check.message
          ? check.message
          : "输入不符合校验要求",
      );
    }
  }
  return errors;
}

function safeMediaUrl(raw: string, kind: "image" | "video" | "audio"): string {
  const url = raw.trim();
  if (!url || /[\s\\]/.test(url) || url.startsWith("//")) return "";
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "http:" || parsed.protocol === "https:" ? url : "";
    } catch {
      return "";
    }
  }
  if (url.startsWith("/") || url.startsWith("./") || url.startsWith("../")) return url;
  if (/^data:/i.test(url)) {
    const prefix = kind === "image" ? "data:image/" : kind === "video" ? "data:video/" : "data:audio/";
    if (!url.toLowerCase().startsWith(prefix)) return "";
    if (kind === "image" && /^data:image\/svg/i.test(url)) return "";
    return url;
  }
  return "";
}

function withWeight(comp: A2UIComponent, node: ReactNode): ReactNode {
  if (typeof comp.weight !== "number") return node;
  return <div style={{ flexGrow: comp.weight, minWidth: 0 }}>{node}</div>;
}

function weightStyle(comp: A2UIComponent): CSSProperties {
  return typeof comp.weight === "number" ? { flexGrow: comp.weight, minWidth: 0 } : {};
}

interface NodeContext {
  components: Record<string, A2UIComponent>;
  model: unknown;
  rootModel: unknown;
  updateModel: (path: string, value: unknown) => void;
  onAction?: (action: A2UIActionEvent, helpers: A2UIActionHelpers) => void;
  surfaceId: string;
  catalogId: string;
  sendDataModel: boolean;
  interactive: boolean;
  depth: number;
}

function renderChildren(comp: A2UIComponent, props: NodeContext): ReactNode {
  const { components, model, rootModel } = props;
  const children = comp.children;
  if (Array.isArray(children)) {
    return children.map((childId) => (
      <ComponentNode
        key={String(childId)}
        id={String(childId)}
        {...props}
      />
    ));
  }
  if (
    isRecord(children) &&
    typeof children.path === "string" &&
    typeof children.componentId === "string"
  ) {
    const path = children.path;
    const list = getA2UIPointer(path.startsWith("/") ? rootModel : model, path);
    if (!Array.isArray(list)) return null;
    return list.map((item, index) => (
      <ComponentNode
        key={`${children.componentId}-${index}`}
        id={children.componentId as string}
        {...props}
        model={item}
      />
    ));
  }
  return null;
}

const ICON_GLYPHS: Record<string, string> = {
  accountCircle: "◯",
  add: "+",
  arrowBack: "←",
  arrowForward: "→",
  attachFile: "📎",
  calendarToday: "📅",
  call: "☎",
  camera: "📷",
  check: "✓",
  close: "✕",
  delete: "🗑",
  download: "⤓",
  edit: "✎",
  event: "📅",
  error: "⚠",
  fastForward: "⏩",
  favorite: "♥",
  favoriteOff: "♡",
  folder: "📁",
  help: "?",
  home: "⌂",
  info: "ℹ",
  locationOn: "📍",
  lock: "🔒",
  lockOpen: "🔓",
  mail: "✉",
  menu: "☰",
  moreHoriz: "⋯",
  moreVert: "⋮",
  notifications: "🔔",
  notificationsOff: "🔕",
  pause: "⏸",
  payment: "💳",
  person: "👤",
  phone: "☎",
  photo: "🖼",
  play: "▶",
  print: "🖨",
  refresh: "↻",
  search: "⌕",
  send: "➤",
  settings: "⚙",
  share: "⇪",
  shoppingCart: "🛒",
  skipNext: "⏭",
  skipPrevious: "⏮",
  star: "★",
  starHalf: "⯨",
  starOff: "☆",
  stop: "■",
  upload: "⤒",
  visibility: "👁",
  visibilityOff: "🙈",
  volumeDown: "🔉",
  volumeMute: "🔇",
  volumeOff: "🔇",
  volumeUp: "🔊",
  warning: "⚠",
};

function IconNode({ comp, ctx }: { comp: A2UIComponent; ctx: NodeContext }) {
  const name = comp.name;
  if (isRecord(name) && typeof name.svgPath === "string") {
    const path = resolveText(name.svgPath, ctx.model, ctx.rootModel);
    return (
      <svg className="a2ui-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path d={path} fill="currentColor" />
      </svg>
    );
  }
  const resolved = resolveText(name, ctx.model, ctx.rootModel);
  return (
    <span className="a2ui-icon" aria-label={resolved}>
      {ICON_GLYPHS[resolved] ?? "•"}
    </span>
  );
}

function ChoicePickerNode({ comp, ctx }: { comp: A2UIComponent; ctx: NodeContext }) {
  const { model, rootModel, updateModel, interactive } = ctx;
  const [filter, setFilter] = useState("");
  const valuePath =
    isRecord(comp.value) && typeof comp.value["@path"] === "string"
      ? String(comp.value["@path"])
      : null;
  const rawValue = resolveA2UIValue(comp.value, model, rootModel);
  const selected = Array.isArray(rawValue)
    ? rawValue.map((item) => textOf(item)).filter(Boolean)
    : typeof rawValue === "string" && rawValue
      ? [rawValue]
      : [];
  const multi = comp.variant === "multipleSelection";
  const rawOptions = Array.isArray(comp.options) ? comp.options.filter(isRecord) : [];
  const options = rawOptions
    .map((option) => ({
      label: resolveText(option.label ?? option.value, model, rootModel),
      value: textOf(option.value ?? option.label),
    }))
    .filter(
      (option) =>
        !filter.trim() ||
        option.label.toLowerCase().includes(filter.trim().toLowerCase()),
    );
  const update = (next: string[]) => {
    if (valuePath) updateModel(valuePath, next);
  };
  const toggle = (value: string) => {
    if (multi) {
      update(selected.includes(value)
        ? selected.filter((item) => item !== value)
        : [...selected, value]);
    } else {
      update([value]);
    }
  };
  const label = comp.label !== undefined ? resolveText(comp.label, model, rootModel) : "";
  const errors = evaluateChecks(comp, model, rootModel);
  const displayStyle = comp.displayStyle === "checkbox" ? "checkbox" : "chips";
  return (
    <div className="a2ui-field">
      {label && (
        <span className="a2ui-field-label">
          {label}
          {multi ? "（可多选）" : ""}
        </span>
      )}
      {comp.filterable === true && (
        <input
          className="a2ui-input"
          type="search"
          placeholder="筛选选项…"
          value={filter}
          disabled={!interactive}
          onChange={(event) => setFilter(event.target.value)}
        />
      )}
      {displayStyle === "checkbox" ? (
        <div className="a2ui-choice-list">
          {options.map((option) => {
            const checked = selected.includes(option.value);
            return (
              <label key={option.value} className="a2ui-choice-row">
                <input
                  type={multi ? "checkbox" : "radio"}
                  name={`${ctx.surfaceId}-${String(comp.id)}`}
                  checked={checked}
                  disabled={!interactive}
                  onChange={() => toggle(option.value)}
                />
                <span>{option.label}</span>
              </label>
            );
          })}
        </div>
      ) : (
        <div className="a2ui-choices">
          {options.map((option) => {
            const checked = selected.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                role={multi ? "checkbox" : "radio"}
                aria-checked={checked}
                className={`a2ui-choice ${checked ? "selected" : ""}`}
                disabled={!interactive}
                onClick={() => toggle(option.value)}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}
      {errors.map((message, index) => (
        <div key={index} className="a2ui-field-error">{message}</div>
      ))}
    </div>
  );
}

function TabsNode({ comp, ctx }: { comp: A2UIComponent; ctx: NodeContext }) {
  const [selected, setSelected] = useState(0);
  const tabs = Array.isArray(comp.tabs) ? comp.tabs.filter(isRecord) : [];
  if (!tabs.length) return null;
  const active = tabs[Math.min(selected, tabs.length - 1)]!;
  return (
    <div className="a2ui-tabs" style={weightStyle(comp)}>
      <div className="a2ui-tab-list" role="tablist">
        {tabs.map((tab, index) => (
          <button
            key={index}
            type="button"
            role="tab"
            aria-selected={index === selected}
            className={`a2ui-tab ${index === selected ? "active" : ""}`}
            onClick={() => setSelected(index)}
          >
            {resolveText(tab.title, ctx.model, ctx.rootModel)}
          </button>
        ))}
      </div>
      <div className="a2ui-tab-panel" role="tabpanel">
        {typeof active.child === "string" && (
          <ComponentNode id={active.child} {...ctx} />
        )}
      </div>
    </div>
  );
}

function ModalNode({ comp, ctx }: { comp: A2UIComponent; ctx: NodeContext }) {
  const [open, setOpen] = useState(false);
  const trigger = typeof comp.trigger === "string" ? comp.trigger : null;
  const content = typeof comp.content === "string" ? comp.content : null;
  return (
    <>
      {trigger && (
        <span
          className="a2ui-modal-trigger"
          onClickCapture={(event) => {
            if (!open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(true);
            }
          }}
        >
          <ComponentNode id={trigger} {...ctx} />
        </span>
      )}
      {open && content && (
        <div className="a2ui-modal-backdrop" role="presentation" onClick={() => setOpen(false)}>
          <div
            className="a2ui-modal"
            role="dialog"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="a2ui-modal-close"
              aria-label="关闭"
              onClick={() => setOpen(false)}
            >
              ✕
            </button>
            <ComponentNode id={content} {...ctx} />
          </div>
        </div>
      )}
    </>
  );
}

function ComponentNode({
  id,
  components,
  model,
  rootModel,
  updateModel,
  onAction,
  surfaceId,
  catalogId,
  sendDataModel,
  interactive,
  depth,
}: NodeContext & { id: string }) {
  if (depth > 40) return null;
  const comp = components[id];
  if (!comp) return null;
  const ctx: NodeContext = {
    components,
    model,
    rootModel,
    updateModel,
    onAction,
    surfaceId,
    catalogId,
    sendDataModel,
    interactive,
    depth: depth + 1,
  };

  switch (comp.component) {
    case "Text": {
      const text = resolveText(comp.text, model, rootModel);
      const variant = comp.variant === "caption" ? "caption" : "body";
      return (
        <div className={`a2ui-text a2ui-text-${variant}`} style={weightStyle(comp)}>
          <MarkdownText text={text} />
        </div>
      );
    }
    case "Card":
      return (
        <div className="a2ui-card" style={weightStyle(comp)}>
          {typeof comp.child === "string" ? (
            <ComponentNode id={comp.child} {...ctx} />
          ) : (
            renderChildren(comp, ctx)
          )}
        </div>
      );
    case "Column": {
      const style: CSSProperties = {
        ...weightStyle(comp),
        justifyContent: cssAlignment(comp.justify),
        alignItems: cssAlignment(comp.align),
      };
      return (
        <div className="a2ui-column" style={style}>
          {renderChildren(comp, ctx)}
        </div>
      );
    }
    case "Row": {
      const style: CSSProperties = {
        ...weightStyle(comp),
        justifyContent: cssAlignment(comp.justify),
        alignItems: cssAlignment(comp.align),
      };
      return (
        <div className="a2ui-row" style={style}>
          {renderChildren(comp, ctx)}
        </div>
      );
    }
    case "List": {
      const direction = comp.direction === "horizontal" ? "horizontal" : "vertical";
      const style: CSSProperties = {
        ...weightStyle(comp),
        alignItems: cssAlignment(comp.align),
      };
      return (
        <div className={`a2ui-list a2ui-list-${direction}`} style={style}>
          {renderChildren(comp, ctx)}
        </div>
      );
    }
    case "Divider":
      return comp.axis === "vertical" ? (
        <span className="a2ui-divider a2ui-divider-vertical" />
      ) : (
        <hr className="a2ui-divider" />
      );
    case "Button": {
      const variant = typeof comp.variant === "string" ? comp.variant : "default";
      const event = isRecord(comp.action) && isRecord(comp.action.event)
        ? comp.action.event
        : null;
      const errors = evaluateChecks(comp, model, rootModel);
      const handleClick = () => {
        if (!event || !interactive || !onAction) return;
        const context = isRecord(event.context)
          ? (resolveA2UIValue(event.context, model, rootModel) as Record<string, unknown>)
          : undefined;
        const metadata: Record<string, unknown> = isRecord(event.metadata)
          ? { ...event.metadata }
          : {};
        if (sendDataModel) metadata.a2uiRendererDataModel = rootModel;
        onAction(
          {
            name: typeof event.name === "string" ? event.name : "action",
            surfaceId,
            catalogId,
            sourceComponentId: comp.id,
            timestamp: new Date().toISOString(),
            userMessage:
              event.userMessage !== undefined
                ? resolveText(event.userMessage, model, rootModel)
                : undefined,
            context,
            ...(Object.keys(metadata).length ? { metadata } : {}),
          },
          { model, updateModel },
        );
      };
      return withWeight(
        comp,
        <button
          type="button"
          className={`a2ui-button a2ui-button-${variant}`}
          disabled={!interactive || errors.length > 0}
          title={errors.join("；") || undefined}
          onClick={handleClick}
        >
          {typeof comp.child === "string" ? (
            <ComponentNode id={comp.child} {...ctx} />
          ) : (
            renderChildren(comp, ctx)
          )}
        </button>,
      );
    }
    case "TextField": {
      const valuePath =
        isRecord(comp.value) && typeof comp.value["@path"] === "string"
          ? String(comp.value["@path"])
          : null;
      const value = resolveText(comp.value, model, rootModel);
      const label = comp.label !== undefined ? resolveText(comp.label, model, rootModel) : "";
      const placeholder =
        comp.placeholder !== undefined
          ? resolveText(comp.placeholder, model, rootModel)
          : undefined;
      const variant = typeof comp.variant === "string" ? comp.variant : "shortText";
      const errors = evaluateChecks(comp, model, rootModel);
      const onChange = (next: string) => {
        if (valuePath) updateModel(valuePath, next);
      };
      return withWeight(
        comp,
        <label className="a2ui-field">
          {label && <span className="a2ui-field-label">{label}</span>}
          {variant === "longText" ? (
            <textarea
              className="a2ui-input"
              rows={3}
              value={value}
              disabled={!interactive}
              placeholder={placeholder}
              onChange={(event) => onChange(event.target.value)}
            />
          ) : (
            <input
              className="a2ui-input"
              type={variant === "obscured" ? "password" : variant === "number" ? "number" : "text"}
              value={value}
              disabled={!interactive}
              placeholder={placeholder}
              onChange={(event) => onChange(event.target.value)}
            />
          )}
          {errors.map((message, index) => (
            <span key={index} className="a2ui-field-error">{message}</span>
          ))}
        </label>,
      );
    }
    case "CheckBox": {
      const valuePath =
        isRecord(comp.value) && typeof comp.value["@path"] === "string"
          ? String(comp.value["@path"])
          : null;
      const value = Boolean(resolveA2UIValue(comp.value, model, rootModel));
      const label = resolveText(comp.label, model, rootModel);
      const errors = evaluateChecks(comp, model, rootModel);
      return withWeight(
        comp,
        <div className="a2ui-checkbox-wrap">
          <label className="a2ui-checkbox">
            <input
              type="checkbox"
              checked={value}
              disabled={!interactive}
              onChange={(changeEvent) => {
                if (valuePath) updateModel(valuePath, changeEvent.target.checked);
              }}
            />
            <span>{label}</span>
          </label>
          {errors.map((message, index) => (
            <span key={index} className="a2ui-field-error">{message}</span>
          ))}
        </div>,
      );
    }
    case "ChoicePicker":
      return withWeight(comp, <ChoicePickerNode comp={comp} ctx={ctx} />);
    case "Slider": {
      const valuePath =
        isRecord(comp.value) && typeof comp.value["@path"] === "string"
          ? String(comp.value["@path"])
          : null;
      const raw = Number(resolveA2UIValue(comp.value, model, rootModel));
      const min = typeof comp.min === "number" ? comp.min : 0;
      const max = typeof comp.max === "number" ? comp.max : 100;
      const step = typeof comp.steps === "number" && comp.steps > 1
        ? (max - min) / (comp.steps - 1)
        : undefined;
      const label = comp.label !== undefined ? resolveText(comp.label, model, rootModel) : "";
      const errors = evaluateChecks(comp, model, rootModel);
      return withWeight(
        comp,
        <label className="a2ui-field">
          {label && <span className="a2ui-field-label">{label}：{Number.isFinite(raw) ? raw : min}</span>}
          <input
            className="a2ui-slider"
            type="range"
            min={min}
            max={max}
            step={step ?? 1}
            value={Number.isFinite(raw) ? raw : min}
            disabled={!interactive}
            onChange={(event) => {
              if (valuePath) updateModel(valuePath, Number(event.target.value));
            }}
          />
          {errors.map((message, index) => (
            <span key={index} className="a2ui-field-error">{message}</span>
          ))}
        </label>,
      );
    }
    case "DateTimeInput": {
      const valuePath =
        isRecord(comp.value) && typeof comp.value["@path"] === "string"
          ? String(comp.value["@path"])
          : null;
      const value = resolveText(comp.value, model, rootModel);
      const label = comp.label !== undefined ? resolveText(comp.label, model, rootModel) : "";
      const enableDate = comp.enableDate !== false;
      const enableTime = comp.enableTime === true;
      const inputType = enableDate && enableTime
        ? "datetime-local"
        : enableDate
          ? "date"
          : "time";
      const displayValue = enableDate && enableTime
        ? value.slice(0, 16)
        : enableDate
          ? value.slice(0, 10)
          : value.slice(0, 8);
      const errors = evaluateChecks(comp, model, rootModel);
      return withWeight(
        comp,
        <label className="a2ui-field">
          {label && <span className="a2ui-field-label">{label}</span>}
          <input
            className="a2ui-input"
            type={inputType}
            value={displayValue}
            disabled={!interactive}
            onChange={(event) => {
              if (valuePath) updateModel(valuePath, event.target.value);
            }}
          />
          {errors.map((message, index) => (
            <span key={index} className="a2ui-field-error">{message}</span>
          ))}
        </label>,
      );
    }
    case "Icon":
      return withWeight(comp, <IconNode comp={comp} ctx={ctx} />);
    case "Image": {
      const rawUrl = resolveText(comp.url, model, rootModel);
      const src = safeMediaUrl(rawUrl, "image");
      if (!src) return null;
      const fit =
        comp.fit === "contain" ||
        comp.fit === "cover" ||
        comp.fit === "none" ||
        comp.fit === "scaleDown"
          ? comp.fit
          : "fill";
      const variant = typeof comp.variant === "string" ? comp.variant : "mediumFeature";
      return withWeight(
        comp,
        <img
          className={`a2ui-image a2ui-image-${variant}`}
          src={src}
          alt={resolveText(comp.description ?? "", model, rootModel)}
          style={{ objectFit: fit === "scaleDown" ? "scale-down" : fit }}
        />,
      );
    }
    case "Video": {
      const src = safeMediaUrl(resolveText(comp.url, model, rootModel), "video");
      if (!src) return null;
      const poster = comp.posterUrl !== undefined
        ? safeMediaUrl(resolveText(comp.posterUrl, model, rootModel), "image")
        : "";
      return withWeight(
        comp,
        <video className="a2ui-video" controls preload="metadata" src={src} poster={poster || undefined} />,
      );
    }
    case "AudioPlayer": {
      const src = safeMediaUrl(resolveText(comp.url, model, rootModel), "audio");
      if (!src) return null;
      return withWeight(
        comp,
        <div className="a2ui-audio">
          {comp.description !== undefined && (
            <span className="a2ui-field-label">{resolveText(comp.description, model, rootModel)}</span>
          )}
          <audio controls preload="metadata" src={src} />
        </div>,
      );
    }
    case "Tabs":
      return <TabsNode comp={comp} ctx={ctx} />;
    case "Modal":
      return <ModalNode comp={comp} ctx={ctx} />;
    default:
      return typeof comp.child === "string" ? (
        <ComponentNode id={comp.child} {...ctx} />
      ) : (
        <div className="a2ui-group">{renderChildren(comp, ctx)}</div>
      );
  }
}

export function A2UIView({ messages, surfaceId, interactive = true, className, onAction }: A2UIViewProps) {
  const serialized = useMemo(() => JSON.stringify(messages), [messages]);
  const initial = useMemo(() => applyA2UIMessages({}, messages).surfaces, [serialized]);
  const [surfaces, setSurfaces] = useState<Record<string, A2UISurfaceState>>(initial);
  const lastSerialized = useRef(serialized);
  useEffect(() => {
    if (lastSerialized.current === serialized) return;
    lastSerialized.current = serialized;
    setSurfaces(applyA2UIMessages({}, messages).surfaces);
  }, [serialized, messages]);
  const surface =
    (surfaceId ? surfaces[surfaceId] : undefined) ?? Object.values(surfaces)[0];
  if (!surface) return null;
  const updateModel = (path: string, value: unknown) => {
    setSurfaces((previous) => {
      const existing = previous[surface.surfaceId];
      if (!existing) return previous;
      return {
        ...previous,
        [surface.surfaceId]: {
          ...existing,
          dataModel: ((): unknown => {
            const service = applyA2UIMessages(previous, [
              {
                version: "1.0",
                updateDataModel: {
                  surfaceId: existing.surfaceId,
                  path,
                  value: value === undefined ? null : value,
                },
              },
            ]);
            return service.surfaces[existing.surfaceId]?.dataModel ?? existing.dataModel;
          })(),
        },
      };
    });
  };
  return (
    <div className={`a2ui-surface ${className ?? ""}`} data-surface-id={surface.surfaceId}>
      {Object.keys(surface.components).includes("root") ? (
        <ComponentNode
          id="root"
          components={surface.components}
          model={surface.dataModel}
          rootModel={surface.dataModel}
          updateModel={updateModel}
          onAction={onAction}
          surfaceId={surface.surfaceId}
          catalogId={surface.catalogId}
          sendDataModel={surface.sendDataModel}
          interactive={interactive}
          depth={0}
        />
      ) : null}
    </div>
  );
}

export function PendingA2UIQuestions({
  messages,
  surfaceId,
  questions,
  busy,
  proposed,
  onAnswer,
}: {
  messages: unknown[];
  surfaceId: string;
  questions: PendingQuestion[];
  busy?: boolean;
  proposed: boolean;
  onAnswer: (payload: AnswerPayload) => void;
}) {
  const [localError, setLocalError] = useState<string | null>(null);

  const handleAction = (action: A2UIActionEvent, helpers: A2UIActionHelpers) => {
    setLocalError(null);
    const context = action.context ?? {};
    if (action.name === "select_option") {
      const questionId = String(context.questionId ?? "");
      const questionKey = String(context.questionKey ?? "");
      const optionKey = String(context.optionKey ?? "");
      const optionLabel = String(context.optionLabel ?? "");
      const multi = context.multiSelect === true;
      if (!questionId || !questionKey || !optionKey) return;
      const token = pointerToken(questionId);
      const previousAnswer = getA2UIPointer(helpers.model, `/answers/${token}`);
      let nextAnswer: string | string[];
      if (multi) {
        const current = Array.isArray(previousAnswer)
          ? (previousAnswer as unknown[]).map(String)
          : [];
        nextAnswer = current.includes(optionLabel)
          ? current.filter((item) => item !== optionLabel)
          : [...current, optionLabel];
      } else {
        nextAnswer = optionLabel;
      }
      helpers.updateModel(`/answers/${token}`, nextAnswer);
      helpers.updateModel(`/freeText/${token}`, "");
      const variants = getA2UIPointer(helpers.model, `/variants/${questionKey}`);
      if (isRecord(variants)) {
        if (multi) {
          const selected = Array.isArray(nextAnswer) && nextAnswer.includes(optionLabel);
          helpers.updateModel(`/variants/${questionKey}/${optionKey}`, selected ? "primary" : "default");
        } else {
          for (const key of Object.keys(variants)) {
            helpers.updateModel(
              `/variants/${questionKey}/${key}`,
              key === optionKey ? "primary" : "default",
            );
          }
        }
      }
      return;
    }
    if (action.name === "submit_questions") {
      const rawAnswers = isRecord(context.answers) ? context.answers : {};
      const rawFreeText = isRecord(context.freeText) ? context.freeText : {};
      const answers: Record<string, string | string[]> = {};
      const freeText: Record<string, string> = {};
      for (const question of questions) {
        const rawAnswer = rawAnswers[question.id];
        if (Array.isArray(rawAnswer)) {
          const values = rawAnswer
            .filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
          if (values.length) {
            if (question.multiSelect) answers[question.id] = values;
            else answers[question.id] = values[0]!;
          }
        } else if (typeof rawAnswer === "string" && rawAnswer.trim()) {
          answers[question.id] = rawAnswer;
        }
        if (question.sensitive !== true && question.allowFreeText !== false) {
          const rawText = rawFreeText[question.id];
          if (typeof rawText === "string" && rawText.trim()) {
            if (looksLikeSecretInput(rawText)) {
              setLocalError(SECRET_CHAT_WARNING);
              return;
            }
            freeText[question.id] = rawText.trim();
          }
        }
      }
      const missing = questions.filter(
        (question) => !answers[question.id] && !freeText[question.id],
      );
      if (missing.length) {
        setLocalError(
          `请先回答：${missing.map((question) => question.header || question.id).join("、")}`,
        );
        return;
      }
      onAnswer(
        Object.keys(freeText).length > 0
          ? { answers, freeText }
          : { answers },
      );
    }
  };

  return (
    <div className="pending-a2ui">
      {localError && <div className="pending-error">{localError}</div>}
      <A2UIView
        messages={messages}
        surfaceId={surfaceId}
        interactive={proposed && !busy}
        onAction={handleAction}
      />
    </div>
  );
}
