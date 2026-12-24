import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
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

function resolveText(value: unknown, model: unknown): string {
  return textOf(resolveA2UIValue(value, model));
}

function renderChildren(
  comp: A2UIComponent,
  props: {
    components: Record<string, A2UIComponent>;
    model: unknown;
    updateModel: (path: string, value: unknown) => void;
    onAction?: (action: A2UIActionEvent, helpers: A2UIActionHelpers) => void;
    surfaceId: string;
    interactive: boolean;
    depth: number;
  },
) {
  const { components, model } = props;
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
  if (isRecord(children) && typeof children.path === "string" && typeof children.componentId === "string") {
    const list = getA2UIPointer(model, children.path);
    if (!Array.isArray(list)) return null;
    return list.map((item, index) => (
      <ComponentNode
        key={`${children.componentId}-${index}`}
        id={children.componentId as string}
        {...props}
        // A list template creates an item scope; absolute bindings still work
        // through the root data model. Scoped relative bindings are resolved
        // against the item when it is an object.
        model={isRecord(item) ? { ...(isRecord(model) ? model : {}), ...item } : model}
      />
    ));
  }
  return null;
}

function ComponentNode({
  id,
  components,
  model,
  updateModel,
  onAction,
  surfaceId,
  interactive,
  depth,
}: {
  id: string;
  components: Record<string, A2UIComponent>;
  model: unknown;
  updateModel: (path: string, value: unknown) => void;
  onAction?: (action: A2UIActionEvent, helpers: A2UIActionHelpers) => void;
  surfaceId: string;
  interactive: boolean;
  depth: number;
}) {
  if (depth > 40) return null;
  const comp = components[id];
  if (!comp) return null;
  const common = {
    components,
    model,
    updateModel,
    onAction,
    surfaceId,
    interactive,
    depth: depth + 1,
  };
  const style: CSSProperties = {};
  if (typeof comp.justify === "string") style.justifyContent = comp.justify;
  if (typeof comp.align === "string") style.alignItems = comp.align;

  switch (comp.component) {
    case "Text": {
      const text = resolveText(comp.text, model);
      const variant = String(resolveA2UIValue(comp.variant, model) ?? "body");
      return <div className={`a2ui-text a2ui-text-${variant}`}>{text}</div>;
    }
    case "Card":
      return (
        <div className="a2ui-card">
          {typeof comp.child === "string" ? (
            <ComponentNode id={comp.child} {...common} />
          ) : (
            renderChildren(comp, common)
          )}
        </div>
      );
    case "Column":
      return (
        <div className="a2ui-column" style={style}>
          {renderChildren(comp, common)}
        </div>
      );
    case "Row":
      return (
        <div className="a2ui-row" style={style}>
          {renderChildren(comp, common)}
        </div>
      );
    case "Divider":
      return <hr className="a2ui-divider" />;
    case "Button": {
      const variant = String(resolveA2UIValue(comp.variant, model) ?? "default");
      const event = isRecord(comp.action) && isRecord(comp.action.event)
        ? comp.action.event
        : null;
      const handleClick = () => {
        if (!event || !interactive || !onAction) return;
        const context = isRecord(event.context)
          ? (resolveA2UIValue(event.context, model) as Record<string, unknown>)
          : undefined;
        onAction(
          {
            name: typeof event.name === "string" ? event.name : "action",
            surfaceId,
            sourceComponentId: comp.id,
            timestamp: new Date().toISOString(),
            userMessage:
              typeof event.userMessage === "string" ? event.userMessage : undefined,
            context,
          },
          { model, updateModel },
        );
      };
      return (
        <button
          type="button"
          className={`a2ui-button a2ui-button-${variant}`}
          disabled={!interactive}
          onClick={handleClick}
        >
          {typeof comp.child === "string" ? (
            <ComponentNode id={comp.child} {...common} />
          ) : (
            renderChildren(comp, common)
          )}
        </button>
      );
    }
    case "TextField": {
      const valuePath =
        isRecord(comp.value) && typeof comp.value["@path"] === "string"
          ? String(comp.value["@path"])
          : null;
      const value = resolveText(comp.value, model);
      const label = typeof comp.label === "string" ? comp.label : undefined;
      return (
        <label className="a2ui-field">
          {label && <span className="a2ui-field-label">{label}</span>}
          <input
            className="a2ui-input"
            type="text"
            value={value}
            disabled={!interactive}
            placeholder={typeof comp.placeholder === "string" ? comp.placeholder : undefined}
            onChange={(changeEvent) => {
              if (valuePath) updateModel(valuePath, changeEvent.target.value);
            }}
          />
        </label>
      );
    }
    case "CheckBox": {
      const valuePath =
        isRecord(comp.value) && typeof comp.value["@path"] === "string"
          ? String(comp.value["@path"])
          : null;
      const value = Boolean(resolveA2UIValue(comp.value, model));
      const label = resolveText(comp.label, model);
      return (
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
      );
    }
    case "ChoicePicker": {
      const valuePath =
        isRecord(comp.value) && typeof comp.value["@path"] === "string"
          ? String(comp.value["@path"])
          : null;
      const rawOptions = resolveA2UIValue(comp.options, model);
      const options = Array.isArray(rawOptions)
        ? rawOptions
            .filter(isRecord)
            .map((option) => ({
              label: textOf(option.label ?? option.value),
              value: textOf(option.value ?? option.label),
            }))
        : [];
      const rawValue = resolveA2UIValue(comp.value, model);
      const multi = Array.isArray(rawValue);
      const selectedValues = multi
        ? (rawValue as unknown[]).map((item) => textOf(item))
        : [textOf(rawValue)];
      const label = typeof comp.label === "string" ? comp.label : undefined;
      if (multi) {
        return (
          <div className="a2ui-field">
            {label && <span className="a2ui-field-label">{label}</span>}
            <div className="a2ui-choices">
              {options.map((option) => {
                const selected = selectedValues.includes(option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    className={`a2ui-choice ${selected ? "selected" : ""}`}
                    disabled={!interactive}
                    onClick={() => {
                      if (!valuePath) return;
                      const next = selected
                        ? selectedValues.filter((item) => item !== option.value)
                        : [...selectedValues, option.value];
                      updateModel(valuePath, next);
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        );
      }
      return (
        <label className="a2ui-field">
          {label && <span className="a2ui-field-label">{label}</span>}
          <select
            className="a2ui-input"
            value={selectedValues[0] ?? ""}
            disabled={!interactive}
            onChange={(changeEvent) => {
              if (valuePath) updateModel(valuePath, changeEvent.target.value);
            }}
          >
            <option value="">请选择…</option>
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      );
    }
    case "Image": {
      const src = resolveText(comp.url ?? comp.src, model);
      if (!src) return null;
      return <img className="a2ui-image" src={src} alt={resolveText(comp.alt, model)} />;
    }
    case "List":
    case "Modal":
    case "Tabs":
      return <div className="a2ui-group">{renderChildren(comp, common)}</div>;
    default:
      return typeof comp.child === "string" ? (
        <ComponentNode id={comp.child} {...common} />
      ) : (
        <div className="a2ui-group">{renderChildren(comp, common)}</div>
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
          updateModel={updateModel}
          onAction={onAction}
          surfaceId={surface.surfaceId}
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
        if (question.multiSelect && Array.isArray(rawAnswer)) {
          const values = rawAnswer
            .filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
          if (values.length) answers[question.id] = values;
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
        (question) =>
          !answers[question.id] &&
          !freeText[question.id],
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
