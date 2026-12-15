/**
 * Deterministic pre-classification for a failed case.
 *
 * The preparation layer runs before any healer session is created. Only
 * `script_issue` reaches the healer; everything else is routed to a cheaper or
 * more appropriate owner so we do not spend a model session on a network error
 * or a syntax typo.
 */

export type HealClassification =
  | "script_issue"
  | "generation_error"
  | "syntax_error"
  | "environment_issue"
  | "likely_flaky"
  | "product_defect"
  | "case_intent";

export type HealTarget = "healer" | "generator" | "environment" | "user";

export interface HealClassificationInput {
  failureClass?: string | null;
  failureSignature?: string | null;
  failureError?: string | null;
  failureCause?: string | null;
  scriptMode: boolean;
  /** The runner already retried the case once and it still failed. */
  retried?: boolean;
}

export interface HealClassificationResult {
  classification: HealClassification;
  target: HealTarget;
  reason: string;
}

const SYNTAX = [
  /\bSyntaxError\b/,
  /\bIndentationError\b/,
  /\bModuleNotFoundError\b/,
  /\bImportError\b/,
  /\bNameError\b/,
  /\binvalid syntax\b/,
  /cannot find (module|attribute)/i,
];

const ENVIRONMENT = [
  /net::ERR_[A-Z_]+/,
  /ECONNREFUSED/,
  /ENOTFOUND/,
  /ECONNRESET/,
  /ERR_CONNECTION/,
  /\bAuthSetupError\b/,
  /loadEnvironment|loginAndCaptureStorageState/,
  /登录失败|无法登录|账号.*错误/,
  /browser.*(launch|crash)/i,
  /ECONN|socket hang up/i,
];

const INTENT = [
  /需求变更|用例意图|用例描述|计划步骤|预期行为不一致/,
  /case (intent|description|plan step)/i,
];

export function classifyFailedCase(
  input: HealClassificationInput,
): HealClassificationResult {
  const text = [
    input.failureSignature,
    input.failureError,
    input.failureCause,
    input.failureClass,
  ]
    .filter(Boolean)
    .join("\n");

  if (input.failureClass === "environment_issue" || ENVIRONMENT.some((re) => re.test(text))) {
    return {
      classification: "environment_issue",
      target: "environment",
      reason: "失败指向环境/登录/网络问题，先检查环境或测试账号，不进入 Healer。",
    };
  }
  if (
    input.failureClass === "agent_error" ||
    /脚本生成失败|script generation|did not save a fresh script|live verification failed/i.test(
      text,
    )
  ) {
    return {
      classification: "generation_error",
      target: "generator",
      reason: "脚本还没有成功生成或未通过生成期校验，应回 Generator 重新生成，不进入 Healer。",
    };
  }
  if (input.scriptMode && SYNTAX.some((re) => re.test(text))) {
    return {
      classification: "syntax_error",
      target: "generator",
      reason: "脚本存在语法/导入错误，应回 Generator 重新生成，不进入 Healer。",
    };
  }
  if (input.retried && /Timeout \d+ms exceeded|waiting for scheduled navigations/i.test(text)) {
    return {
      classification: "likely_flaky",
      target: "user",
      reason: "首次失败在重试后仍超时，判定为疑似 flaky；建议重跑确认，不进入 Healer。",
    };
  }
  if (INTENT.some((re) => re.test(text))) {
    return {
      classification: "case_intent",
      target: "user",
      reason: "失败指向用例意图/需求变化，需要用户确认后由 Planner 修改计划。",
    };
  }
  if (input.failureClass === "product_defect") {
    return {
      classification: "product_defect",
      target: "user",
      reason: "运行器已判定为产品缺陷；保留失败并生成缺陷报告，不进入 Healer 改用例。",
    };
  }
  if (input.failureClass === "test_fragility") {
    return {
      classification: "script_issue",
      target: "healer",
      reason: "运行器判定为用例/定位器漂移（test_fragility），进入 Healer 修订自然语言用例。",
    };
  }
  return {
    classification: "script_issue",
    target: "healer",
    reason: "未命中环境/语法/flaky 规则，进入 Healer 做根因判定。",
  };
}

/** Hard cap on healer rounds per project + case. */
export const HEAL_MAX_ROUNDS = 2;
