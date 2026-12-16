/**
 * Best-effort detection for secrets pasted into ordinary chat input. Secrets
 * must go through the dedicated secret card so they never enter session
 * events, model context or logs.
 */
export function looksLikeSecretInput(text: string): boolean {
  if (!text) return false;
  const normalized = text.replace(/：/g, ":").replace(/／/g, "/");
  const labeledCredential =
    /(?:\b(?:password|passwd|pwd)\b|密码|口令)\s*(?:是|为|[:=])\s*\S{4,}/i;
  const accountPasswordPair =
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\s*\/\s*[^\s/]{4,}/;
  const labeledToken =
    /(?:\b(?:api[_-]?key|access[_-]?token|secret[_-]?key|token)\b)\s*(?:是|为|[:=])\s*["']?[A-Za-z0-9_\-./+=]{12,}/i;
  return (
    labeledCredential.test(normalized) ||
    accountPasswordPair.test(normalized) ||
    labeledToken.test(normalized)
  );
}

export const SECRET_CHAT_WARNING =
  "这看起来像密码或密钥。请不要在对话里发送密码，稍后会在安全卡片中直接输入并加密保存。";
