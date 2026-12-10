import { createReintestSession } from "./session.js";

const session = await createReintestSession({ inMemory: true });

const unsubscribe = session.subscribe(async (event) => {
  switch (event.type) {
    case "message_update":
      if (event.assistantMessageEvent?.type === "text_delta") {
        process.stdout.write(event.assistantMessageEvent.delta ?? "");
      }
      break;
    case "tool_execution_start":
      console.log(`\n[tool:start] ${event.toolName}`);
      break;
    case "tool_execution_end":
      console.log(`[tool:end] ${event.toolName} isError=${event.isError}`);
      break;
    case "agent_settled":
      console.log("\n[agent:settled]");
      break;
  }
});

try {
  await session.prompt(
    "Call the echo tool with the text 'hello from pi', then reply with exactly what it echoed.",
  );
  console.log("\nlast assistant text:", session.getLastAssistantText());
} finally {
  unsubscribe();
  await session.dispose();
}
