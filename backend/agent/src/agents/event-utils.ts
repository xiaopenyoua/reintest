const SECRET_PATTERN = /\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{20,})\b/g;

/** Remove credential-looking tokens before text is persisted or sent to a model. */
export function redactSecrets(text: string): string {
  return text.replace(SECRET_PATTERN, "[redacted-secret]");
}

export function summarizeMessage(message: unknown): Record<string, unknown> {
  if (!message || typeof message !== "object") return { message: String(message) };
  const value = message as {
    role?: string;
    content?: unknown;
    usage?: unknown;
  };
  const content = Array.isArray(value.content)
    ? value.content.map((part) => {
        if (
          part &&
          typeof part === "object" &&
          "type" in part &&
          (part as { type?: string }).type === "text" &&
          "text" in part
        ) {
          return { type: "text", text: redactSecrets((part as { text: string }).text) };
        }
        return { type: (part as { type?: string })?.type ?? "unknown" };
      })
    : typeof value.content === "string"
      ? redactSecrets(value.content)
      : value.content;
  return { role: value.role, content, usage: value.usage };
}

export function summarizeToolResult(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  const text = content
    .map((part) => {
      if (part && typeof part === "object" && "text" in part) {
        return String((part as { text: unknown }).text ?? "");
      }
      return "";
    })
    .join("\n")
    .trim();
  const redacted = redactSecrets(text);
  return redacted.length > 1200 ? `${redacted.slice(0, 1200)}…` : redacted;
}

export function summarizeToolArgs(toolName: string, args: unknown): string {
  if (args === null || args === undefined) return "";
  if (toolName === "run_specialist" && typeof args === "object") {
    const value = args as Record<string, unknown>;
    if (Array.isArray(value.tasks)) {
      return redactSecrets(
        value.tasks
          .slice(0, 4)
          .map((item) => {
            const task = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
            return `${String(task.agent ?? "subagent")}: ${String(task.task ?? "").slice(0, 120)}`;
          })
          .join(" | "),
      );
    }
    return redactSecrets(
      `${String(value.agent ?? value.role ?? "subagent")}: ${String(value.task ?? "").slice(0, 240)}`,
    );
  }
  if (typeof args === "string") {
    return /^(browser|read_web_page|browser_|gitea_|get_repo_summary|read|grep|find|ls|bash|workspace_sync)/.test(toolName)
      ? redactSecrets(args.slice(0, 300))
      : "";
  }
  if (typeof args !== "object") return "";
  const value = args as Record<string, unknown>;
  if (
    (toolName === "create_test_cases" || toolName === "update_test_cases") &&
    Array.isArray(value.cases)
  ) {
    const labels = value.cases
      .slice(0, 4)
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const record = item as { caseKey?: unknown; key?: unknown; title?: unknown };
        return String(record.caseKey ?? record.key ?? record.title ?? "");
      })
      .filter(Boolean);
    return `${value.cases.length} 条用例${labels.length ? ` · ${labels.join(", ")}` : ""}`.slice(0, 240);
  }
  if (
    (toolName === "save_test_code" ||
      toolName === "get_test_case" ||
      toolName === "get_test_case_code") &&
    typeof value.caseKey === "string"
  ) {
    return value.caseKey.slice(0, 120);
  }
  if (toolName === "AskUserQuestion" && Array.isArray(value.questions)) {
    return value.questions
      .slice(0, 3)
      .map((item) =>
        item && typeof item === "object"
          ? String((item as { header?: unknown }).header ?? "")
          : "",
      )
      .filter(Boolean)
      .join(" / ")
      .slice(0, 200);
  }
  if (toolName === "control_panel" && typeof value.tab === "string") {
    return value.tab;
  }
  if (
    (toolName === "update_environment" ||
      toolName === "create_project" ||
      toolName === "control_panel") &&
    typeof value.name === "string"
  ) {
    return value.name.slice(0, 120);
  }
  if (toolName === "browser") {
    const action = String(value.action ?? "");
    if (action === "open") return redactSecrets(String(value.url ?? "").slice(0, 300));
    if (action === "click" || action === "type") {
      const text = typeof value.text === "string" ? ` ${value.text.slice(0, 80)}` : "";
      return `${action} @${String(value.ref ?? "?")}${text}`;
    }
    return action || "snapshot";
  }
  for (const key of [
    "url",
    "target",
    "query",
    "pattern",
    "path",
    "fullName",
    "name",
    "branch",
    "command",
    "action",
    "ref",
  ]) {
    if (
      typeof value[key] === "string" &&
      /^(browser|read_web_page|browser_|gitea_|get_repo_summary|read|grep|find|ls|bash|workspace_sync|create_project|update_environment)/.test(
        toolName,
      )
    ) {
      return redactSecrets(String(value[key]).slice(0, 300));
    }
  }
  return "";
}
