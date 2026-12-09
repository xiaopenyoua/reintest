import { createDecipheriv, createHash } from "node:crypto";

export function decryptSecret(
  ciphertext: string,
  iv: string,
  masterKey: string,
): string {
  if (!masterKey) throw new Error("SECRET_MASTER_KEY is not configured");
  const key = createHash("sha256").update(masterKey).digest();
  const raw = Buffer.from(ciphertext, "base64");
  if (raw.length <= 16) throw new Error("invalid ciphertext");
  const tag = raw.subarray(raw.length - 16);
  const data = raw.subarray(0, raw.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
