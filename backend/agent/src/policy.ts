import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

const ALLOWED = new Set([
  "echo",
  "create_project",
  "AskUserQuestion",
  "control_panel",
  "get_project_context",
  "get_run_context",
  "propose_test_plan",
  "read_web_page",
  "browser_open",
  "browser_click",
  "browser_read",
  "gitea_tree",
  "gitea_read_file",
  "gitea_search_code",
  "get_repo_summary",
  "run_specialist",
]);

export const policyExtension: ExtensionFactory = (pi) => {
  pi.on("tool_call", async (event) => {
    if (!ALLOWED.has(event.toolName)) {
      return {
        block: true,
        reason: `Tool ${event.toolName} is not enabled`,
        terminate: true,
      };
    }
    return;
  });

  pi.on("tool_result", async (event) => ({
    content: event.content.map((part) =>
      part.type === "text"
        ? {
            ...part,
            text: part.text.replace(
              /\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{20,})\b/g,
              "[redacted-secret]",
            ),
          }
        : part,
    ),
    details: event.details,
  }));
};
