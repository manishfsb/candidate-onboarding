import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Unguessable value for links sent to candidates and interviewers. */
export const newToken = () => randomBytes(24).toString("base64url");
export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
export const hmacSha256 = (secret: string, text: string) =>
  createHmac("sha256", secret).update(text, "utf8").digest("hex");

/** Compares secrets without leaking how much of them matched. */
export function safeEqual(a: string, b: string) {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}
