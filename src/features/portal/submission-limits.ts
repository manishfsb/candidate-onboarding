import { isIP } from "node:net";

export const submissionLimits = {
  attemptsPerIp: 10,
  attemptWindowMs: 10 * 60_000,
  maxAddresses: 2048,
};

const attempts = new Map<string, { count: number; expires: number }>();

/** Reading a resume, comparing it and sending the form are counted apart, so one cannot use up the other. */
export type Attempt = "submit" | "read" | "compare";

// Count attempts per IP on this server using Vercel's client address.
export function allowAttempt(headers: Headers, kind: Attempt) {
  const ip = headers.get("x-vercel-forwarded-for");
  if (!process.env.VERCEL || !ip || !isIP(ip)) return true;
  const now = Date.now();
  const key = `${kind}:${ip}`;
  const entry = attempts.get(key);
  if (entry && entry.expires > now) return ++entry.count <= submissionLimits.attemptsPerIp;

  // Fixed windows expire in insertion order.
  for (const [address, window] of attempts) {
    if (window.expires > now) break;
    attempts.delete(address);
  }
  // Bound memory without blocking an unrelated applicant when the cache fills.
  if (attempts.size >= submissionLimits.maxAddresses) {
    const oldest = attempts.keys().next().value;
    if (oldest) attempts.delete(oldest);
  }
  attempts.set(key, { count: 1, expires: now + submissionLimits.attemptWindowMs });
  return true;
}

export const busy = { status: 429, errors: { form: "Too many submissions. Please try again later." } };
