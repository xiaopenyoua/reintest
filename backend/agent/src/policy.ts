import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { redactSecrets } from "./agents/event-utils.js";

/**
 * Build a policy extension for the tools an agent definition enables.
 * The allowlist is defense in depth: custom tools are already filtered.
 */
export function createPolicyExtension(
  allowedToolNames: Iterable<string>,
): ExtensionFactory {
  const allowed = new Set(allowedToolNames);
  return (pi) => {
    pi.on("tool_call", async (event) => {
      if (!allowed.has(event.toolName)) {
        return {
          block: true,
          reason: `Tool ${event.toolName} is not enabled for this agent`,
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
              text: redactSecrets(part.text),
            }
          : part,
      ),
      details: event.details,
    }));
  };
}
