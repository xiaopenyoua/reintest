import { createCodexRuntimeSession } from "./codex-runtime.js";
import type { CreateRuntimeInput, RuntimeSession } from "./runtime.js";

export async function createRuntimeSession(
  input: CreateRuntimeInput,
): Promise<RuntimeSession> {
  return createCodexRuntimeSession(input);
}
