import { and, desc, eq, inArray } from "drizzle-orm";
import { sessionEvents } from "@reintest/db";
import { db } from "./db.js";
import { encryptSecret } from "./crypto.js";

export interface CapturedPassword {
  ciphertext: string;
  iv: string;
  last4: string;
}

function normalize(text: string): string {
  return text
    .replace(/：/g, ":")
    .replace(/／/g, "/")
    .replace(/[“”]/g, '"')
    .replace(/　/g, " ");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanCandidate(value: string): string | null {
  const cleaned = value
    .replace(/^["'`]+|["'`）)\]]+$/g, "")
    .replace(/[，,。；;、]+$/g, "")
    .trim();
  if (cleaned.length < 2 || cleaned.length > 500) return null;
  if (/^(密码|口令|password|passwd|pwd|username|账号|用户名)$/i.test(cleaned)) {
    return null;
  }
  if (/(密码|账号|用户名|password|username)/i.test(cleaned)) return null;
  if (/^(需要|必须|没有|无|未知|待定|稍后|不用|不填)$/.test(cleaned)) return null;
  return cleaned;
}

function extractPassword(text: string, username: string): string | null {
  const normalized = normalize(text);
  const escaped = escapeRegExp(username);
  const candidates: string[] = [];
  const labeled =
    /(?:密码|口令|password|passwd|pwd)\s*(?:是|为|[:=])?\s*["']?([^\s,，。；;、"'<>]{2,500})/gi;
  for (const match of normalized.matchAll(labeled)) {
    if (match[1]) candidates.push(match[1]);
  }
  const slash = new RegExp(`${escaped}\\s*/\\s*([^\\s,，。；;、"'<>]{2,500})`, "gi");
  for (const match of normalized.matchAll(slash)) {
    if (match[1]) candidates.push(match[1]);
  }
  for (const raw of candidates) {
    const candidate = cleanCandidate(raw);
    if (candidate && candidate !== username) return candidate;
  }
  return null;
}

/**
 * Test credentials often arrive in the user's chat message. Never route the
 * password through model tool arguments: the tool only knows the username, and
 * this helper reads the recent user turns server-side, encrypts a match, and
 * lets the confirmation transaction decrypt it once.
 */
export async function capturePasswordFromChat(
  sessionId: string,
  username: string,
): Promise<CapturedPassword | null> {
  if (!username.trim()) return null;
  const rows = await db
    .select({ type: sessionEvents.type, payload: sessionEvents.payload })
    .from(sessionEvents)
    .where(
      and(
        eq(sessionEvents.sessionId, sessionId),
        inArray(sessionEvents.type, [
          "user_message",
          "run_started",
          "pending_result",
        ]),
      ),
    )
    .orderBy(desc(sessionEvents.seq))
    .limit(40);
  const sessionRows = rows.filter((row) => {
    if (row.type === "user_message" || row.type === "pending_result") return true;
    const payload = row.payload as { kind?: unknown };
    return payload?.kind === "user_message";
  });
  for (const row of sessionRows) {
    const payload = row.payload as { text?: unknown };
    if (typeof payload?.text !== "string") continue;
    const password = extractPassword(payload.text, username);
    if (!password) continue;
    try {
      const encrypted = encryptSecret(password);
      return { ...encrypted, last4: password.slice(-4) };
    } catch {
      return null;
    }
  }
  return null;
}
