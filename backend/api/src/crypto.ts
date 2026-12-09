import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const master = process.env.SECRET_MASTER_KEY ?? "";
const key = createHash("sha256").update(master).digest();

export function encryptSecret(value: string): { ciphertext: string; iv: string } {
  if (!master) throw new Error("SECRET_MASTER_KEY is not configured");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: Buffer.concat([encrypted, tag]).toString("base64"),
    iv: iv.toString("base64"),
  };
}

export function decryptSecret(ciphertext: string, iv: string): string {
  if (!master) throw new Error("SECRET_MASTER_KEY is not configured");
  const raw = Buffer.from(ciphertext, "base64");
  const tag = raw.subarray(raw.length - 16);
  const data = raw.subarray(0, raw.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
