import { useEffect, useState } from "react";
import type { PendingActionSummary } from "@reintest/shared";
import {
  pendingBaseUrl,
  pendingEnvironmentName,
  pendingName,
  pendingTitle,
  pendingType,
  readQuestions,
  type AnswerPayload,
  type ConfirmOverrides,
} from "../pending";

interface PendingCardProps {
  pending: PendingActionSummary;
  busy?: boolean;
  error?: string | null;
  overrides?: ConfirmOverrides;
  onReview?: () => void;
  onConfirm: (overrides: ConfirmOverrides) => void;
  onReject: () => void;
  onAnswer: (payload: AnswerPayload) => void;
  onActiveQuestion?: (questionId: string) => void;
}

const STATUS_LABEL: Record<string, string> = {
  proposed: "待确认",
  confirmed: "已确认",
  rejected: "已拒绝",
  expired: "已过期",
  executing: "执行中",
  succeeded: "已完成",
  failed: "失败",
};

function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

function ConfirmCard({
  pending,
  busy,
  error,
  overrides,
  onReview,
  onConfirm,
  onReject,
}: PendingCardProps) {
  const proposed = pending.status === "proposed";
  const name = overrides?.name || pendingName(pending) || "this project";
  const type = (overrides?.type || pendingType(pending) || "frontend").toLowerCase();
  const baseUrl = overrides?.baseUrl || pendingBaseUrl(pending) || "";
  const environmentName =
    overrides?.environmentName || pendingEnvironmentName(pending) || "默认";

  return (
    <section className="pending-card" aria-label="待确认操作">
      <div className="pending-card-head">
        <span className="pending-glyph" aria-hidden="true">◈</span>
        <div className="pending-heading">
          <strong className="pending-title">{pendingTitle(pending)}</strong>
          <span className="pending-sub">
            {proposed ? "提案中，尚未创建" : statusLabel(pending.status)}
          </span>
        </div>
        {!proposed && (
          <span className={`pending-status pending-status-${pending.status}`}>
            {statusLabel(pending.status)}
          </span>
        )}
      </div>

      <div className="pending-details">
        <span><b>名称</b>{name}</span>
        <span><b>类型</b>{type === "frontend" ? "前端" : type}</span>
        {baseUrl && <span><b>环境</b>{environmentName} · {baseUrl}</span>}
      </div>

      {error && <div className="pending-error">{error}</div>}

      <div className="pending-actions">
        <button
          type="button"
          className="secondary-button"
          disabled={busy || !proposed}
          onClick={onReject}
        >
          暂不
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={busy || !proposed}
          onClick={onReview}
        >
          查看
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={busy || !proposed}
          onClick={() => onConfirm(overrides ?? {})}
        >
          {busy ? "创建中…" : "创建项目"}
        </button>
      </div>
    </section>
  );
}

function QuestionCard({
  pending,
  busy,
  error,
  onAnswer,
  onActiveQuestion,
}: PendingCardProps) {
  const questions = readQuestions(pending);
  const proposed = pending.status === "proposed";
  const [tabIndex, setTabIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [freeText, setFreeText] = useState<Record<string, string>>({});

  useEffect(() => {
    setTabIndex(0);
    setAnswers({});
    setFreeText({});
  }, [pending.id]);

  if (questions.length === 0) {
    return (
      <section className="pending-card" aria-label="待确认操作">
        <div className="pending-card-head">
          <span className="pending-glyph" aria-hidden="true">◇</span>
          <div className="pending-heading">
            <strong className="pending-title">等待你的回答</strong>
            <span className="pending-sub">{pending.status}</span>
          </div>
        </div>
        {error && <div className="pending-error">{error}</div>}
      </section>
    );
  }

  const safeIndex = Math.min(tabIndex, questions.length - 1);
  const current = questions[safeIndex]!;
  const isLast = safeIndex === questions.length - 1;

  useEffect(() => {
    onActiveQuestion?.(current.id);
  }, [current.id, onActiveQuestion]);

  const answered = (questionId: string): boolean => {
    if (freeText[questionId]?.trim()) return true;
    const selection = answers[questionId];
    if (Array.isArray(selection)) return selection.length > 0;
    return Boolean(selection);
  };
  const currentAnswered = answered(current.id);
  const allAnswered = questions.every((question) => answered(question.id));

  const submit = () => {
    const payloadAnswers: Record<string, string | string[]> = {};
    const payloadFreeText: Record<string, string> = {};
    for (const question of questions) {
      const free = freeText[question.id]?.trim();
      if (free) {
        payloadFreeText[question.id] = free;
        continue;
      }
      const selection = answers[question.id];
      if (selection !== undefined && (!Array.isArray(selection) || selection.length > 0)) {
        payloadAnswers[question.id] = selection;
      }
    }
    onAnswer(
      Object.keys(payloadFreeText).length > 0
        ? { answers: payloadAnswers, freeText: payloadFreeText }
        : { answers: payloadAnswers },
    );
  };

  const toggleOption = (label: string) => {
    setAnswers((previous) => {
      if (current.multiSelect) {
        const existing = Array.isArray(previous[current.id])
          ? (previous[current.id] as string[])
          : [];
        const next = existing.includes(label)
          ? existing.filter((item) => item !== label)
          : [...existing, label];
        return { ...previous, [current.id]: next };
      }
      return { ...previous, [current.id]: label };
    });
    setFreeText((previous) => {
      if (!previous[current.id]) return previous;
      const next = { ...previous };
      delete next[current.id];
      return next;
    });
    if (!current.multiSelect && !isLast) {
      setTabIndex((index) => Math.min(index + 1, questions.length - 1));
    }
  };

  const selected = (label: string): boolean => {
    const selection = answers[current.id];
    if (Array.isArray(selection)) return selection.includes(label);
    return selection === label;
  };

  const primaryDisabled =
    busy || !proposed || (isLast ? !allAnswered : !currentAnswered);

  return (
    <section className="pending-card question-card" aria-label="待确认操作">
      <div className="pending-card-head">
        <span className="pending-glyph" aria-hidden="true">◇</span>
        <div className="pending-heading">
          <strong className="pending-title">{pendingTitle(pending)}</strong>
          <span className="pending-sub">
            {proposed ? "等待你的回答" : statusLabel(pending.status)}
          </span>
        </div>
        {!proposed && (
          <span className={`pending-status pending-status-${pending.status}`}>
            {statusLabel(pending.status)}
          </span>
        )}
      </div>

      <div className="question-tabs" role="tablist" aria-label="Agent 的问题">
        {questions.map((question, index) => (
          <button
            key={question.id}
            type="button"
            role="tab"
            aria-selected={index === safeIndex}
            className={`question-tab ${index === safeIndex ? "active" : ""} ${answered(question.id) ? "answered" : ""}`}
            onClick={() => setTabIndex(index)}
          >
            {question.header}
          </button>
        ))}
      </div>

      <h2 className="pending-question">{current.question}</h2>

      <div className="pending-options">
        {current.options.map((option) => {
          const isSelected = selected(option.label);
          return (
            <button
              key={option.label}
              type="button"
              aria-pressed={isSelected}
              className={`pending-option ${isSelected ? "selected" : ""}`}
              disabled={busy || !proposed}
              onClick={() => toggleOption(option.label)}
            >
              <span className="option-label">
                {option.label}
                {option.recommended && <em className="recommended">（推荐）</em>}
              </span>
              {option.description && (
                <span className="option-desc">{option.description}</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="pending-freetext">
        <span className="pending-freetext-hint">或输入你自己的回答</span>
        <input
          type="text"
          value={freeText[current.id] ?? ""}
          placeholder="输入你的回答"
          disabled={busy || !proposed}
          onChange={(event) => {
            const value = event.target.value;
            setFreeText((previous) => ({ ...previous, [current.id]: value }));
            if (value) {
              setAnswers((previous) => {
                if (previous[current.id] === undefined) return previous;
                const next = { ...previous };
                delete next[current.id];
                return next;
              });
            }
          }}
        />
      </div>

      {error && <div className="pending-error">{error}</div>}

      <div className="pending-actions pending-actions-end">
        {safeIndex > 0 && (
          <button
            type="button"
            className="secondary-button"
            disabled={busy || !proposed}
            onClick={() => setTabIndex((index) => Math.max(index - 1, 0))}
          >
            上一步
          </button>
        )}
        <button
          type="button"
          className="primary-button"
          disabled={primaryDisabled}
          onClick={() => {
            if (isLast) {
              submit();
            } else {
              setTabIndex((index) => Math.min(index + 1, questions.length - 1));
            }
          }}
        >
          {busy ? "提交中…" : isLast ? "提交" : "下一步"}
        </button>
      </div>
    </section>
  );
}

export function PendingCard(props: PendingCardProps) {
  if (props.pending.kind === "question") {
    return <QuestionCard {...props} />;
  }
  return <ConfirmCard {...props} />;
}
