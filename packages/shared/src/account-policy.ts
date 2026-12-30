/**
 * Single-account capability boundary + deterministic question/secret guards
 * (optimization 005 / scheme A).
 *
 * Reintest environments configure at most one username/password pair. These
 * pure helpers keep prompts, the pending-answer API, planner/healer case
 * proposals and frontend inputs on the same rules.
 */

export type AccountCapability = "none" | "single_form_account";

export interface AccountContextSummary {
  authType: string;
  hasAccount: boolean;
  hasPassword: boolean;
  username: string | null;
  loginUrl: string | null;
  supportsSelectors: boolean;
  /** True when multiple role/account environments are configured for the project. */
  multiRole?: boolean;
  environmentCount?: number;
  /** Configured role names (explicit environment roles or legacy "default"). */
  roles?: string[];
}

export type QuestionDisposition =
  | "covered_by_context"
  | "must_use_secret_card"
  | "must_use_update_env"
  | "must_ask_user"
  | "blocked_by_account_boundary"
  | "not_blocking";

export interface MissingInfoItem {
  id?: string;
  header?: string;
  question: string;
  options?: Array<{ label: string; description?: string; recommended?: boolean }>;
  sensitive?: boolean;
  allowFreeText?: boolean;
}

export interface GateContext {
  environment: AccountContextSummary | null;
  authEnvExists: boolean;
  hasAccount: boolean;
  hasPassword: boolean;
  envCount: number;
  hasProjectMemory: boolean;
  loginUrl?: string | null;
  multiRole?: boolean;
  roles?: string[];
}

export interface GateResult {
  disposition: QuestionDisposition;
  reason: string;
  target?: "AskUserQuestion" | "request_secret" | "update_environment";
}

const ROLE_MULTI_ACCOUNT_RE =
  /多角色|多账号|多用户|第二个账号|第二账号|另一个账号|其他账号|普通用户账号|普通用户|只读用户|只读账号|切换账号|切换.{0,4}账号|权限差异|另一个角色|另一角色|两个账号|角色差异/i;
const ACCOUNT_OR_AUTH_RE =
  /测试账号|账号|登录|登陆|认证|鉴权|密码|口令|凭据|用户名|邮箱|auth|login|sign\s*in|account|credential|password|email/i;
const PASSWORD_WORD_RE = /密码|口令|password|passwd|pwd|凭据|credential/i;
const ENV_CHOICE_RE = /哪个环境|选择.{0,4}环境|环境选择|使用哪个测试环境|运行环境/i;
const SCOPE_OR_POLICY_RE =
  /覆盖哪些范围|覆盖范围|测试范围|覆盖到哪里|严格到什么程度|严格程度|验收标准|写入策略|允许.{0,8}写入|数据写入|清理策略|哪些部分|优先覆盖|重点测|测试数据.{0,8}策略|什么时候算|覆盖到哪一层/i;
const DEFAULTABLE_RE =
  /直接(?:使用|采用)?默认|按默认|默认(?:值|严格度|命名|前缀)|只有一个环境|仅有一个环境|最近一次运行|无需确认|直接使用它/i;

export function isRoleOrMultiAccountQuestion(text: string): boolean {
  if (ROLE_MULTI_ACCOUNT_RE.test(text)) return true;
  return /角色|权限/.test(text) && /(账号|登录|用户|切换)/.test(text);
}

export function isAccountOrAuthQuestion(text: string): boolean {
  return ACCOUNT_OR_AUTH_RE.test(text) || ROLE_MULTI_ACCOUNT_RE.test(text);
}

export function accountCapability(
  env: Pick<AccountContextSummary, "authType" | "hasAccount" | "hasPassword"> | null,
): AccountCapability {
  return env?.authType &&
    env.authType !== "none" &&
    env.hasAccount &&
    env.hasPassword
    ? "single_form_account"
    : "none";
}

/**
 * Deterministic minimal-question gate: decide whether missing information is
 * already covered, must use the secret card/environment tool, or truly needs
 * a user intent decision.
 */
export function classifyMissingInfo(
  item: MissingInfoItem,
  ctx: GateContext,
): GateResult {
  const text = `${item.header ?? ""} ${item.question}`;

  if (isRoleOrMultiAccountQuestion(text)) {
    if (ctx.multiRole || (ctx.roles?.length ?? 0) > 1 || ctx.envCount > 1) {
      return {
        disposition: "must_use_update_env",
        reason:
          "multiple roles live inside one environment: declare them with update_environment(roles:[...]) on the current/new environment and collect each role's password through request_secret(environmentName, role); test cases declare their role",
        target: "update_environment",
      };
    }
    return {
      disposition: "blocked_by_account_boundary",
      reason:
        "question requests multi-account/role switching; no second role is configured yet (declare roles with update_environment(roles:[...]) and collect each role's password through request_secret with role)",
    };
  }

  if (DEFAULTABLE_RE.test(text)) {
    return {
      disposition: "not_blocking",
      reason: "default value is safe and can be reviewed in the plan proposal",
      target: "AskUserQuestion",
    };
  }

  if (SCOPE_OR_POLICY_RE.test(text)) {
    return {
      disposition: "must_ask_user",
      reason:
        "user intent (scope, strictness, data-write/cleanup policy) requires explicit choice",
      target: "AskUserQuestion",
    };
  }

  if (ACCOUNT_OR_AUTH_RE.test(text) || PASSWORD_WORD_RE.test(text)) {
    if (ctx.hasAccount && ctx.hasPassword) {
      return {
        disposition: "covered_by_context",
        reason:
          "environment already has username + password configured; connector can auto-login without asking",
        target: "AskUserQuestion",
      };
    }
    if (ctx.authEnvExists) {
      return {
        disposition: "must_use_secret_card",
        reason:
          "environment authType already says login is required; missing credentials belong in request_secret, not AskUserQuestion",
        target: "request_secret",
      };
    }
    if (PASSWORD_WORD_RE.test(text)) {
      return {
        disposition: "must_use_secret_card",
        reason: "password/credential values must be collected through request_secret",
        target: "request_secret",
      };
    }
    return {
      disposition: "must_ask_user",
      reason:
        "no environment/auth context exists yet; whether login is needed is genuinely unknown",
      target: "AskUserQuestion",
    };
  }

  if (ENV_CHOICE_RE.test(text) && ctx.envCount > 1) {
    return {
      disposition: "must_ask_user",
      reason:
        "multiple environments exist and target environment cannot be inferred",
      target: "AskUserQuestion",
    };
  }

  return {
    disposition: "must_ask_user",
    reason:
      "user intent (scope, strictness, data-write policy, branch) requires explicit choice",
    target: "AskUserQuestion",
  };
}

export interface SecretFieldInput {
  question: {
    id: string;
    header: string;
    question: string;
    sensitive?: boolean;
    allowFreeText?: boolean;
  };
  fieldKey: string;
  freeText: string;
}

export interface SecretGuardResult {
  allowed: boolean;
  code: string;
  reason: string;
}

/**
 * Extended secret detector shared by frontend hints, API guards and prompt
 * defenses. Field-level policy (`sensitive`/`allowFreeText`) remains the
 * primary control; patterns are defense in depth.
 */
export function looksLikeSecretInput(text: string): boolean {
  if (!text) return false;
  const normalized = text.replace(/：/g, ":").replace(/／/g, "/");
  const patterns: RegExp[] = [
    /(?:\b(?:password|passwd|pwd)\b|密码|口令)\s*(?:是|为|[:=])\s*\S{4,}/i,
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\s*\/\s*[^\s/]{4,}/,
    /(?:密码|口令|password|passwd|pwd)\s+(?=[A-Za-z0-9!@#$%^&*._-]{8,})\S+/i,
    /(?:账号|用户名)\s*密码\s*[:=]?\s*\S{2,}\s*\/\s*\S{4,}/i,
    /(?:账号|用户名|登录名)\s*[:=是为]?\s*[A-Za-z0-9._@-]{2,}\s*\/\s*[^\s/]{4,}/i,
    /(?:\b(?:api[_-]?key|access[_-]?token|secret[_-]?key|token|bearer)\b|密钥)\s*(?:是|为|[:=])?\s*["']?[A-Za-z0-9_\-./+=]{12,}/i,
    /\bsk-[A-Za-z0-9_-]{10,}\b/,
    /\bghp_[A-Za-z0-9]{10,}\b/,
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/,
    /\bcookie\s*[:=]\s*\S{8,}/i,
  ];
  return patterns.some((pattern) => pattern.test(normalized));
}

/** Server-side guard for AskUserQuestion freeText answers. */
export function guardQuestionFreeText(field: SecretFieldInput): SecretGuardResult {
  const questionText = `${field.question.header ?? ""} ${field.question.question ?? ""}`;
  const empty = !field.freeText || !field.freeText.trim();
  const policyForbids =
    field.question.sensitive === true ||
    field.question.allowFreeText === false ||
    isAccountOrAuthQuestion(questionText);
  if (policyForbids && !empty) {
    return {
      allowed: false,
      code:
        field.question.sensitive === true || field.question.allowFreeText === false
          ? "sensitive_question_free_text_forbidden"
          : "account_question_free_text_forbidden",
      reason:
        "account/credential questions do not allow free text; credentials must use request_secret and non-sensitive answers must use structured options",
    };
  }
  if (!empty && looksLikeSecretInput(field.freeText)) {
    return {
      allowed: false,
      code: "sensitive_free_text_rejected",
      reason:
        "freeText matches credential/secret pattern; reject and route to secret card",
    };
  }
  return { allowed: true, code: "allowed", reason: "allowed by policy" };
}

/* -------------------------------------------------------------------------- */
/* Planner / Healer single-account case boundary validator                    */
/* -------------------------------------------------------------------------- */

export interface AccountBoundaryInput {
  title: string;
  description?: string | null;
  steps: Array<{ type: string; description: string }>;
  runSettings?: unknown;
}

export interface BoundaryViolation {
  code: string;
  stepIndex?: number;
  value?: string;
  hint: string;
}

export interface BoundaryValidationResult {
  ok: boolean;
  violations: BoundaryViolation[];
  warnings: BoundaryViolation[];
}

const PLACEHOLDER_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const ALLOWED_ACCOUNT_PLACEHOLDERS = new Set(["TEST_USERNAME", "TEST_PASSWORD"]);
const ACCOUNT_SEMANTIC_PLACEHOLDER_RE =
  /(USER|USERNAME|EMAIL|LOGIN|PASS|PASSWORD|PWD|ACCOUNT|ROLE|ADMIN|VIEWER|EDITOR|READONLY|GUEST|TEST_USER)/i;

export function findPlaceholders(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    if (match[1]) names.push(match[1]);
  }
  return names;
}

function collectPlaceholderViolations(input: AccountBoundaryInput): BoundaryViolation[] {
  const violations: BoundaryViolation[] = [];
  const chunks: Array<{ text: string; stepIndex?: number }> = [
    { text: input.title },
    { text: input.description ?? "" },
    ...input.steps.map((step, index) => ({ text: step.description, stepIndex: index })),
  ];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    for (const name of findPlaceholders(chunk.text)) {
      if (!ACCOUNT_SEMANTIC_PLACEHOLDER_RE.test(name)) continue;
      if (ALLOWED_ACCOUNT_PLACEHOLDERS.has(name)) continue;
      const key = `${chunk.stepIndex ?? "meta"}:${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      violations.push({
        code: "unknown_account_placeholder",
        stepIndex: chunk.stepIndex,
        value: `\${${name}}`,
        hint: `use only \${TEST_USERNAME} / \${TEST_PASSWORD} while the environment is single-account; configure a named account before using \${${name}}`,
      });
    }
  }
  return violations;
}

interface ActionPattern {
  code: string;
  re: RegExp;
  hint: string;
}

const MULTI_ACCOUNT_ACTION_PATTERNS: ActionPattern[] = [
  {
    code: "multi_account_unsupported",
    re: /(?:切换|更换|换用|改用)\s*(?:账号|用户|身份|角色)/i,
    hint: "switching accounts/roles inside one case is unsupported with the single-account model",
  },
  {
    code: "multi_account_unsupported",
    re: /(?:另|第二|第二个|其他|别的|另一个)\s*(?:账号|用户|角色)/i,
    hint: "second account/role is not configured; keep the case on the single environment account",
  },
  {
    code: "multi_account_unsupported",
    re: /多角色|多账号|多用户(?:协作|登录)|两个账号|双账号/i,
    hint: "multi-account/multi-role scenarios are outside the current environment capability",
  },
  {
    code: "multi_account_unsupported",
    re: /(?:同时|并行)\s*(?:打开|登录|使用).{0,30}(?:账号|用户|管理员|Admin)/i,
    hint: "concurrent multi-account sessions are outside the current environment capability",
  },
  {
    code: "multi_account_unsupported",
    re: /(?:以|作为)\s*(?:普通用户|只读用户|只读账号|Viewer|Editor|只读)\s*身份/i,
    hint: "logging in as another role is unsupported; verify role configuration using the current account instead",
  },
  {
    code: "multi_account_unsupported",
    re: /(?:使用|用|以)\s*(?:普通用户|只读用户|只读账号|Viewer|Editor|只读角色|普通用户账号|Viewer\s*账号|Editor\s*账号|另一个账号|第二.{0,2}账号|新.{0,4}账号|刚注册.{0,4}账号|临时.{0,4}账号)[^。；;\n]{0,24}(?:登录|登入|登陆|重新登录|访问|进入|身份)/i,
    hint: "steps require logging in with a role/account other than the configured single account",
  },
  {
    code: "multi_account_unsupported",
    re: /(?:登录|登入|登陆|重新登录|sign\s*in|log\s*in)\s*(?:为|成|使用|用|as)\s*(?:普通用户|只读用户|只读账号|Viewer|Editor|另一个账号|第二.{0,2}账号|新.{0,2}账号|临时.{0,2}账号|只读角色)/i,
    hint: "steps require logging in as another role/account",
  },
  {
    code: "multi_account_unsupported",
    re: /(?:管理员|Admin)[^。；;\n]{0,20}(?:登出|退出|logout)[^。；;\n]{0,30}(?:Editor|Viewer|普通用户|只读|另一个|第二)[^。；;\n]{0,16}(?:登录|登入|登陆)/i,
    hint: "logging out and back in as a different role is unsupported",
  },
  {
    code: "multi_account_unsupported",
    re: /(?:使用|用|以)\s*(?:新创建|新建|刚注册|临时|该|这个)的?(?:用户|账号)[^。；;\n]{0,12}(?:登录|登入|登陆)/i,
    hint: "temporary/second account creation followed by login is unsupported; verify account creation UI without logging in as the new user",
  },
  {
    code: "multi_account_unsupported",
    re: /(?:创建|新建|注册)[^。；;\n]{0,20}(?:用户|账号)[^。；;\n]{0,50}(?:使用|用|以)[^。；;\n]{0,10}(?:该|这个|新|刚注册|临时)?(?:用户|账号)[^。；;\n]{0,10}(?:登录|登入|登陆)/i,
    hint: "temporary/second account creation followed by login is unsupported",
  },
  {
    code: "multi_account_unsupported",
    re: /(?:普通用户|只读用户|Viewer|Editor)\s*(?:身份|账号|角色)?\s*(?:登录|登入|登陆)/i,
    hint: "steps require logging in with another role",
  },
];

function collectEnvWarnings(
  input: AccountBoundaryInput,
  env: AccountContextSummary,
): BoundaryViolation[] {
  const warnings: BoundaryViolation[] = [];
  const allText = [
    input.title,
    input.description ?? "",
    ...input.steps.map((step) => step.description),
  ].join("\n");
  const mentionsLogin = /登录|登入|登陆|login|sign\s*in|认证|auth/i.test(allText);
  const usesTestCreds = /\$\{TEST_(?:USERNAME|PASSWORD)\}/.test(allText);
  if (env.authType === "none" && mentionsLogin) {
    warnings.push({
      code: "login_without_auth_env",
      hint: "environment authType is none; confirm this is an anonymous/login-page negative test",
    });
  }
  if (usesTestCreds && (!env.hasPassword || !env.hasAccount)) {
    warnings.push({
      code: "account_not_configured",
      hint: "case references ${TEST_USERNAME}/${TEST_PASSWORD} but credentials are not configured; use request_secret first",
    });
  }
  return warnings;
}

/**
 * Action-semantic single-account boundary validator. Legitimate role
 * configuration cases ("select Viewer in the permissions dropdown") pass;
 * cases requiring another login identity are rejected deterministically.
 */
export function validateCaseAccountBoundary(
  input: AccountBoundaryInput,
  env: AccountContextSummary,
): BoundaryValidationResult {
  const violations = collectPlaceholderViolations(input);
  const chunks: Array<{ text: string; stepIndex?: number }> = [
    { text: input.title },
    { text: input.description ?? "" },
    ...input.steps.map((step, index) => ({ text: step.description, stepIndex: index })),
  ];
  const allowMultiRole = env.multiRole || (env.roles?.length ?? 0) > 1;
  for (const chunk of chunks) {
    const effectiveText = chunk.text
      .replace(
        /(?:不|无需|不要|不用|并不|未)[^。；;\n]{0,12}(?:登录|登入|登陆)/g,
        " ",
      )
      .replace(
        /(?:不覆盖|不包括|不包含|不涉及|不验证|不测试|不测|排除)[^。；;\n]{0,48}/g,
        " ",
      );
    for (const pattern of MULTI_ACCOUNT_ACTION_PATTERNS) {
      if (allowMultiRole) break;
      const match = effectiveText.match(pattern.re);
      if (!match) continue;
      const duplicate = violations.some(
        (item) =>
          item.code === pattern.code &&
          item.stepIndex === chunk.stepIndex &&
          item.value === match[0],
      );
      if (duplicate) continue;
      violations.push({
        code: pattern.code,
        stepIndex: chunk.stepIndex,
        value: match[0],
        hint: pattern.hint,
      });
    }
  }
  const warnings = collectEnvWarnings(input, env);
  return { ok: violations.length === 0, violations, warnings };
}

export function defaultAccountContext(
  overrides: Partial<AccountContextSummary> = {},
): AccountContextSummary {
  return {
    authType: "none",
    hasAccount: false,
    hasPassword: false,
    username: null,
    loginUrl: null,
    supportsSelectors: false,
    ...overrides,
  };
}
