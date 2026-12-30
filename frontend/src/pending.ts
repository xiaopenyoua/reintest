import type { PendingActionSummary } from "@reintest/shared";

export interface ConfirmOverrides {
  name?: string;
  type?: string;
  baseUrl?: string;
  environmentName?: string;
  testAccount?: {
    username?: string;
    loginUrl?: string;
  };
}

export interface AnswerPayload {
  answers: Record<string, string | string[]>;
  freeText?: Record<string, string>;
}

export interface SecretPayload {
  username?: string;
  password: string;
  loginUrl?: string;
  role?: string;
  environmentId?: string;
  environmentName?: string;
}

export interface PendingQuestionOption {
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface PendingQuestion {
  id: string;
  header: string;
  question: string;
  options: PendingQuestionOption[];
  multiSelect?: boolean;
  sensitive?: boolean;
  allowFreeText?: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function readQuestions(pending: PendingActionSummary): PendingQuestion[] {
  return readQuestionsFromArgs(pending.args, pending.display);
}

export function readQuestionsFromArgs(argsInput: unknown, displayInput?: unknown): PendingQuestion[] {
  const args = asRecord(argsInput);
  const display = asRecord(displayInput);
  const raw = Array.isArray(argsInput)
    ? argsInput
    : (args?.questions ?? display?.questions);
  if (!Array.isArray(raw)) return [];

  const questions: PendingQuestion[] = [];
  raw.forEach((item, index) => {
    const question = asRecord(item);
    if (!question) return;

    const options: PendingQuestionOption[] = [];
    if (Array.isArray(question.options)) {
      for (const optionItem of question.options) {
        const option = asRecord(optionItem);
        const label = option ? asString(option.label) : undefined;
        if (!option || !label) continue;
        options.push({
          label,
          description: asString(option.description),
          recommended: option.recommended === true,
        });
      }
    }

    questions.push({
      id: asString(question.id) ?? `question-${index + 1}`,
      header: asString(question.header) ?? `Question ${index + 1}`,
      question: asString(question.question) ?? "",
      options,
      multiSelect: question.multiSelect === true,
      ...(question.sensitive === true ? { sensitive: true } : {}),
      ...(question.allowFreeText === false
        ? { allowFreeText: false }
        : question.allowFreeText === true
          ? { allowFreeText: true }
          : {}),
    });
  });

  return questions;
}

export function pendingName(pending: PendingActionSummary): string | undefined {
  const args = asRecord(pending.args);
  const display = asRecord(pending.display);
  return asString(display?.name) ?? asString(args?.name);
}

export function pendingType(pending: PendingActionSummary): string | undefined {
  const args = asRecord(pending.args);
  const display = asRecord(pending.display);
  return asString(display?.type) ?? asString(args?.type);
}

export function pendingBaseUrl(pending: PendingActionSummary): string | undefined {
  const args = asRecord(pending.args);
  const display = asRecord(pending.display);
  return asString(display?.baseUrl) ?? asString(args?.baseUrl) ?? asString(args?.url);
}

export function pendingEnvironmentName(pending: PendingActionSummary): string | undefined {
  const args = asRecord(pending.args);
  const display = asRecord(pending.display);
  return (
    asString(display?.environmentName) ??
    asString(display?.environment) ??
    asString(args?.environmentName) ??
    asString(args?.environment)
  );
}

export function pendingTitle(pending: PendingActionSummary): string {
  const display = asRecord(pending.display);
  const displayTitle = asString(display?.title);
  if (displayTitle) return displayTitle;

  if (pending.kind === "confirm") {
    const name = pendingName(pending);
    return name ? `准备创建 ${name}` : "准备创建项目";
  }
  if (pending.kind === "secret") {
    return "输入测试账号密码";
  }

  const questions = readQuestions(pending);
  if (questions.length > 0) {
    return questions.length === 1 ? "1 个问题" : `${questions.length} 个问题`;
  }

  return "等待你";
}

export interface SecretCardMeta {
  environmentName?: string;
  environmentId?: string;
  baseUrl?: string;
  username?: string;
  loginUrl?: string;
  reason?: string;
}

export function readSecretMeta(pending: PendingActionSummary): SecretCardMeta {
  const args = asRecord(pending.args) ?? {};
  const display = asRecord(pending.display) ?? {};
  const pick = (key: string): string | undefined =>
    asString(display[key]) ?? asString(args[key]);
  return {
    environmentName: pick("environmentName"),
    environmentId: pick("environmentId"),
    baseUrl: pick("baseUrl"),
    username: pick("username"),
    loginUrl: pick("loginUrl"),
    reason: pick("reason"),
  };
}

export function toOverrides(pending: PendingActionSummary): ConfirmOverrides {
  return {
    name: pendingName(pending) ?? "",
    type: pendingType(pending) ?? "frontend",
    baseUrl: pendingBaseUrl(pending) ?? "",
    environmentName: pendingEnvironmentName(pending) ?? "Default",
  };
}

export function cleanOverrides(overrides: ConfirmOverrides): ConfirmOverrides {
  const cleaned: ConfirmOverrides = {};
  if (overrides.name?.trim()) cleaned.name = overrides.name.trim();
  if (overrides.type?.trim()) cleaned.type = overrides.type.trim();
  if (overrides.baseUrl?.trim()) cleaned.baseUrl = overrides.baseUrl.trim();
  if (overrides.environmentName?.trim()) {
    cleaned.environmentName = overrides.environmentName.trim();
  }
  const username = overrides.testAccount?.username?.trim();
  const loginUrl = overrides.testAccount?.loginUrl?.trim();
  if (username || loginUrl) {
    cleaned.testAccount = {
      ...(username ? { username } : {}),
      ...(loginUrl ? { loginUrl } : {}),
    };
  }
  return cleaned;
}
