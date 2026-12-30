import { useEffect, useState } from "react";
import type { PendingActionSummary } from "@reintest/shared";
import { readA2UISurfaceBundle, roleDisplayName } from "@reintest/shared";
import { PendingA2UIQuestions } from "./A2UI";
import {
  pendingBaseUrl,
  pendingEnvironmentName,
  pendingName,
  pendingTitle,
  pendingType,
  readQuestions,
  readSecretMeta,
  type AnswerPayload,
  type ConfirmOverrides,
  type SecretPayload,
} from "../pending";
import { looksLikeSecretInput, SECRET_CHAT_WARNING } from "../secret-guard";

interface PendingCardProps {
  pending: PendingActionSummary;
  busy?: boolean;
  error?: string | null;
  overrides?: ConfirmOverrides;
  onReview?: () => void;
  onConfirm: (overrides: ConfirmOverrides) => void;
  onReject: () => void;
  onAnswer: (payload: AnswerPayload) => void;
  onSubmitSecret: (payload: SecretPayload) => void;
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
  const freeTextAllowed =
    current.sensitive !== true && current.allowFreeText !== false;

  useEffect(() => {
    onActiveQuestion?.(current.id);
  }, [current.id, onActiveQuestion]);

  const a2uiBundle = readA2UISurfaceBundle(pending.display);
  if (a2uiBundle) {
    return (
      <section className="pending-card question-card question-card-a2ui" aria-label="待确认操作">
        <div className="pending-card-head">
          <span className="pending-glyph" aria-hidden="true">◇</span>
          <div className="pending-heading">
            <strong className="pending-title">{pendingTitle(pending)}</strong>
            <span className="pending-sub">
              {proposed ? "等待你的回答 · A2UI" : statusLabel(pending.status)}
            </span>
          </div>
          {!proposed && (
            <span className={`pending-status pending-status-${pending.status}`}>
              {statusLabel(pending.status)}
            </span>
          )}
        </div>
        {error && <div className="pending-error">{error}</div>}
        <PendingA2UIQuestions
          messages={a2uiBundle.messages}
          surfaceId={a2uiBundle.surfaceId}
          questions={questions}
          busy={busy}
          proposed={proposed}
          onAnswer={onAnswer}
        />
      </section>
    );
  }

  const answered = (questionId: string): boolean => {
    const question = questions.find((item) => item.id === questionId);
    const canFreeText =
      question && question.sensitive !== true && question.allowFreeText !== false;
    if (canFreeText && freeText[questionId]?.trim()) return true;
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
      const canFreeText =
        question.sensitive !== true && question.allowFreeText !== false;
      const free = freeText[question.id]?.trim();
      if (canFreeText && free) {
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
  const currentFreeText = freeText[current.id] ?? "";
  const secretWarning = looksLikeSecretInput(currentFreeText);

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

      {freeTextAllowed ? (
        <div className="pending-freetext">
          <span className="pending-freetext-hint">或输入你自己的回答</span>
          <input
            type="text"
            value={currentFreeText}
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
          {secretWarning && (
            <div className="pending-error">{SECRET_CHAT_WARNING}</div>
          )}
        </div>
      ) : (
        <div className="pending-freetext-hint">
          此问题仅支持上方结构化选项；账号密码请提交后在安全卡片中输入。
        </div>
      )}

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
          disabled={primaryDisabled || secretWarning}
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

function SecretCard({
  pending,
  busy,
  error,
  onReject,
  onSubmitSecret,
}: PendingCardProps) {
  const proposed = pending.status === "proposed";
  const meta = readSecretMeta(pending);
  const rawArgs =
    pending.args && typeof pending.args === "object"
      ? (pending.args as Record<string, unknown>)
      : {};
  const rawDisplay =
    pending.display && typeof pending.display === "object"
      ? (pending.display as Record<string, unknown>)
      : {};
  const role =
    typeof rawDisplay.role === "string" && rawDisplay.role.trim()
      ? rawDisplay.role.trim()
      : typeof rawArgs.role === "string" && rawArgs.role.trim()
        ? rawArgs.role.trim()
        : undefined;
  const environmentId =
    meta.environmentId ??
    (typeof rawArgs.environmentId === "string"
      ? rawArgs.environmentId
      : undefined);
  const environmentName =
    meta.environmentName ??
    (typeof rawArgs.environmentName === "string"
      ? rawArgs.environmentName
      : undefined);
  const [username, setUsername] = useState(meta.username ?? "");
  const [password, setPassword] = useState("");
  const [loginUrl, setLoginUrl] = useState(meta.loginUrl ?? "");

  useEffect(() => {
    setUsername(meta.username ?? "");
    setPassword("");
    setLoginUrl(meta.loginUrl ?? "");
  }, [pending.id, meta.username, meta.loginUrl]);

  const canSubmit = proposed && !busy && password.length > 0;

  return (
    <section className="pending-card secret-card" aria-label="待确认操作">
      <div className="pending-card-head">
        <span className="pending-glyph" aria-hidden="true">✦</span>
        <div className="pending-heading">
          <strong className="pending-title">{pendingTitle(pending)}</strong>
          <span className="pending-sub">
            {proposed ? "安全卡片 · 加密直存" : statusLabel(pending.status)}
          </span>
        </div>
        {!proposed && (
          <span className={`pending-status pending-status-${pending.status}`}>
            {statusLabel(pending.status)}
          </span>
        )}
      </div>

      <div className="pending-details">
        {environmentName && (
          <span>
            <b>环境</b>
            {environmentName}
            {meta.baseUrl ? ` · ${meta.baseUrl}` : ""}
            {role ? ` · 角色：${roleDisplayName(role)}` : ""}
          </span>
        )}
        {!environmentName && role && (
          <span><b>角色</b>{roleDisplayName(role)}</span>
        )}
        {meta.reason && <span><b>说明</b>{meta.reason}</span>}
      </div>

      <div className="pending-secret-fields">
        <label>
          <span>
            测试账号用户名
            {role ? `（${roleDisplayName(role)}）` : ""}
          </span>
          <input
            className="setup-input"
            type="text"
            value={username}
            placeholder="例如 admin@example.com"
            autoComplete="username"
            disabled={busy || !proposed}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label>
          <span>
            测试账号密码
            {role ? `（${roleDisplayName(role)}）` : ""}
          </span>
          <input
            className="setup-input"
            type="password"
            value={password}
            placeholder="密码只提交到服务端并加密保存"
            autoComplete="new-password"
            disabled={busy || !proposed}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <label>
          <span>登录页 URL（可选）</span>
          <input
            className="setup-input"
            type="text"
            value={loginUrl}
            placeholder="例如 https://app.example.com/login"
            disabled={busy || !proposed}
            onChange={(event) => setLoginUrl(event.target.value)}
          />
        </label>
        <p className="muted" style={{ fontSize: 11.5, margin: 0 }}>
          密码仅提交到服务端并加密写入当前环境{role ? `的「${roleDisplayName(role)}」角色` : ""}，不会出现在对话、事件、日志或 Agent 上下文中。
        </p>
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
          className="primary-button"
          disabled={!canSubmit}
          onClick={() => {
            onSubmitSecret({
              password,
              ...(username.trim() ? { username: username.trim() } : {}),
              ...(loginUrl.trim() ? { loginUrl: loginUrl.trim() } : {}),
              ...(role ? { role } : {}),
              ...(environmentId ? { environmentId } : {}),
              ...(environmentName ? { environmentName } : {}),
            });
            setPassword("");
          }}
        >
          {busy ? "保存中…" : "保存密码"}
        </button>
      </div>
    </section>
  );
}

export function PendingCard(props: PendingCardProps) {
  if (props.pending.kind === "question") {
    return <QuestionCard {...props} />;
  }
  if (props.pending.kind === "secret") {
    return <SecretCard {...props} />;
  }
  return <ConfirmCard {...props} />;
}
