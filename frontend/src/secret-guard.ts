/**
 * Best-effort detection for secrets pasted into ordinary chat input. Secrets
 * must go through the dedicated secret card so they never enter session
 * events, model context or logs. Shared with API/tool guards (005).
 */
export { looksLikeSecretInput } from "@reintest/shared";

export const SECRET_CHAT_WARNING =
  "这看起来像密码或密钥。请不要在对话里发送密码，稍后会在安全卡片中直接输入并加密保存。";
