import { asc, eq } from "drizzle-orm";
import { Type } from "typebox";
import type { ToolDefinition } from "./tool-types.js";
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_VERSION,
  applyA2UIMessages,
  type A2UIMessage,
  type A2UISurfaceState,
} from "@reintest/shared";
import { db } from "./db.js";
import { sessionEvents } from "@reintest/db";
import { appendAgentEvent } from "./pending.js";

export interface A2UIQuestionOption {
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface A2UIQuestion {
  id: string;
  header?: string;
  question?: string;
  options?: A2UIQuestionOption[];
  multiSelect?: boolean;
  sensitive?: boolean;
  allowFreeText?: boolean;
}

export interface QuestionA2UIBundle {
  surfaceId: string;
  catalogId: string;
  messages: A2UIMessage[];
}

function safeId(value: string, fallback: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_]/g, "_").replace(/^[^A-Za-z_]/, "_$&");
  return cleaned || fallback;
}

function pointerToken(value: string): string {
  return value.replace(/~/g, "~0").replace(/\//g, "~1");
}

/**
 * Build an A2UI v1.0 surface for AskUserQuestion. The wire payload stays in
 * the pending action's `display.a2ui` bundle so the renderer can draw it with
 * the basic catalog and submit structured answers through existing pending
 * action endpoints.
 */
export function buildQuestionA2UI(
  surfaceId: string,
  questions: A2UIQuestion[],
): QuestionA2UIBundle {
  const components: Array<Record<string, unknown>> = [];
  const rootChildren: string[] = [];
  const variants: Record<string, Record<string, string>> = {};
  const answers: Record<string, unknown> = {};
  const freeText: Record<string, string> = {};

  const titleId = `${safeId(surfaceId, "questions")}_title`;
  const subtitleId = `${safeId(surfaceId, "questions")}_subtitle`;
  components.push({
    id: titleId,
    component: "Text",
    text: "Agent 需要你的确认",
    variant: "title",
  });
  components.push({
    id: subtitleId,
    component: "Text",
    text: "请选择或填写以下信息，提交后 Agent 会继续生成测试用例。",
    variant: "body",
  });
  rootChildren.push(titleId, subtitleId);

  questions.forEach((question, index) => {
    const qKey = `q${index}`;
    const cardId = `${qKey}_card`;
    const columnId = `${qKey}_col`;
    const headerId = `${qKey}_header`;
    const promptId = `${qKey}_prompt`;
    const columnChildren: string[] = [];

    components.push({
      id: headerId,
      component: "Text",
      text: question.header?.trim() || `问题 ${index + 1}`,
      variant: "title",
    });
    components.push({
      id: promptId,
      component: "Text",
      text: question.question?.trim() || "请选择或填写回答",
      variant: "body",
    });
    columnChildren.push(headerId, promptId);

    variants[qKey] = {};
    answers[question.id] = "";
    freeText[question.id] = "";

    const options = Array.isArray(question.options) ? question.options : [];
    if (question.multiSelect) {
      const hintId = `${qKey}_multi_hint`;
      components.push({
        id: hintId,
        component: "Text",
        text: "可多选",
        variant: "caption",
      });
      columnChildren.push(hintId);
    }
    options.forEach((option, optionIndex) => {
      const optionKey = `o${optionIndex}`;
      const buttonId = `${qKey}_opt_${optionIndex}`;
      const labelId = `${qKey}_opt_${optionIndex}_label`;
      variants[qKey]![optionKey] = "default";
      const description = option.description?.trim() ? `\n${option.description.trim()}` : "";
      components.push({
        id: labelId,
        component: "Text",
        text: `${option.label}${option.recommended ? "（推荐）" : ""}${description}`,
        variant: "body",
      });
      components.push({
        id: buttonId,
        component: "Button",
        child: labelId,
        variant: { "@path": `/variants/${qKey}/${optionKey}` },
        action: {
          event: {
            name: "select_option",
            userMessage: `选择 ${option.label}`,
            context: {
              questionId: question.id,
              questionIndex: index,
              optionLabel: option.label,
              optionIndex,
              multiSelect: question.multiSelect === true,
              questionKey: qKey,
              optionKey,
            },
          },
        },
      });
      columnChildren.push(buttonId);
    });

    const freeTextAllowed =
      question.sensitive !== true && question.allowFreeText !== false;
    if (freeTextAllowed) {
      const fieldId = `${qKey}_free_text`;
      components.push({
        id: fieldId,
        component: "TextField",
        label: options.length ? "或输入你自己的回答" : "输入你的回答",
        value: { "@path": `/freeText/${pointerToken(question.id)}` },
        variant: "shortText",
      });
      columnChildren.push(fieldId);
    } else {
      const noteId = `${qKey}_restricted_note`;
      components.push({
        id: noteId,
        component: "Text",
        text: question.sensitive
          ? "此问题仅支持结构化选项；账号密码请提交后在安全卡片中输入。"
          : "此问题仅支持结构化选项。",
        variant: "caption",
      });
      columnChildren.push(noteId);
    }

    components.push({
      id: columnId,
      component: "Column",
      children: columnChildren,
    });
    components.push({
      id: cardId,
      component: "Card",
      child: columnId,
    });
    rootChildren.push(cardId);
  });

  const submitLabelId = `${safeId(surfaceId, "questions")}_submit_label`;
  const submitButtonId = `${safeId(surfaceId, "questions")}_submit`;
  components.push({
    id: submitLabelId,
    component: "Text",
    text: "提交回答",
    variant: "body",
  });
  components.push({
    id: submitButtonId,
    component: "Button",
    child: submitLabelId,
    variant: "primary",
    action: {
      event: {
        name: "submit_questions",
        userMessage: "提交回答",
        context: {
          answers: { "@path": "/answers" },
          freeText: { "@path": "/freeText" },
        },
      },
    },
  });
  const submitRowId = `${safeId(surfaceId, "questions")}_submit_row`;
  components.push({
    id: submitRowId,
    component: "Row",
    children: [submitButtonId],
    justify: "end",
  });
  rootChildren.push(submitRowId);

  components.unshift({
    id: "root",
    component: "Column",
    children: rootChildren,
  });

  const message = {
    version: A2UI_VERSION,
    createSurface: {
      surfaceId,
      catalogId: A2UI_BASIC_CATALOG_ID,
      sendDataModel: true,
      components,
      dataModel: { answers, freeText, variants },
    },
  } as unknown as A2UIMessage;

  return {
    surfaceId,
    catalogId: A2UI_BASIC_CATALOG_ID,
    messages: [message],
  };
}

const surfaceCache = new Map<string, Record<string, A2UISurfaceState>>();

async function loadSessionSurfaces(
  sessionId: string,
): Promise<Record<string, A2UISurfaceState>> {
  const cached = surfaceCache.get(sessionId);
  if (cached) return cached;
  let surfaces: Record<string, A2UISurfaceState> = {};
  try {
    const rows = await db
      .select({ payload: sessionEvents.payload })
      .from(sessionEvents)
      .where(eq(sessionEvents.sessionId, sessionId))
      .orderBy(asc(sessionEvents.seq));
    for (const row of rows) {
      const payload = row.payload as { messages?: unknown[] } | null;
      if (!Array.isArray(payload?.messages)) continue;
      surfaces = applyA2UIMessages(surfaces, payload.messages).surfaces;
    }
  } catch {
    // A missing session or transient DB error should not prevent rendering in
    // tests; the in-memory cache still tracks later updates.
  }
  surfaceCache.set(sessionId, surfaces);
  return surfaces;
}

const renderA2UIParams = Type.Object({
  messages: Type.Array(Type.Record(Type.String(), Type.Unknown()), {
    minItems: 1,
    maxItems: 50,
    description:
      "A2UI v1.0 agent-to-renderer messages. Each object has version '1.0' and exactly one of createSurface / updateComponents / updateDataModel / deleteSurface. Follow the A2UI basic catalog component names (Column, Row, Card, Text, Button, TextField, ChoicePicker, Divider, List).",
  }),
});

/**
 * Let the agent render richer user-facing interfaces during test-case
 * test generation (progress cards, case summaries, selectable options, forms) using
 * Google's declarative A2UI v1.0 protocol. No executable client code is sent.
 */
export function createRenderA2UITool(
  sessionId: string,
  agentKey = "orchestrator",
): ToolDefinition {
  return {
    name: "render_a2ui",
    label: "Render A2UI surface",
    description:
      "Render or update a declarative A2UI v1.0 surface in the session UI (Google A2UI protocol) to communicate with the user during test-case generation. Send messages createSurface/updateComponents/updateDataModel/deleteSurface using basic catalog components. For interactive buttons, use action.event.name/context; user actions arrive back as messages. Prefer this over plain Markdown when presenting choices, summaries, review checklists or progress cards.",
    parameters: renderA2UIParams,
    async execute(_toolCallId, params) {
      const messages = (params as { messages?: unknown[] }).messages ?? [];
      const existing = await loadSessionSurfaces(sessionId);
      const result = applyA2UIMessages(existing, messages);
      if (result.errors.length > 0) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: false,
                error: "invalid_a2ui_messages",
                errors: result.errors.slice(0, 10),
                hint: "Each message must be {version:'1.0', createSurface|updateComponents|updateDataModel|deleteSurface:{...}}. Create a surface before updating it.",
              }),
            },
          ],
          details: { ok: false, errors: result.errors },
          isError: true,
        } as never;
      }
      surfaceCache.set(sessionId, result.surfaces);
      await appendAgentEvent(sessionId, "a2ui", {
        messages,
        surfaceIds: Object.keys(result.surfaces),
        agentKey,
        updatedAt: new Date().toISOString(),
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              renderedMessages: messages.length,
              surfaceIds: Object.keys(result.surfaces),
              hint: "A2UI surface rendered. Keep the surface updated as work progresses; delete surfaces that are no longer relevant.",
            }),
          },
        ],
        details: {
          ok: true,
          surfaceIds: Object.keys(result.surfaces),
          renderedMessages: messages.length,
        },
      } as never;
    },
  };
}
