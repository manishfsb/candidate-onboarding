import { headers } from "next/headers";
import { safeEqual } from "./crypto";

/** Checks the browser's user name and password prompt. User name: admin. */
export function isAdmin(authorization: string | null): boolean {
  const password = process.env.ADMIN_PASSWORD;
  // Open on a developer's machine, closed when deployed without a password.
  if (!password) return process.env.NODE_ENV !== "production";
  if (!authorization?.startsWith("Basic ")) return false;
  const given = Buffer.from(authorization.slice(6), "base64").toString("utf8");
  return safeEqual(given, `admin:${password}`);
}

/** Call first in every admin server action. src/proxy.ts only protects pages and API routes. */
export async function requireAdmin() {
  if (!isAdmin((await headers()).get("authorization"))) throw new Error("Not allowed");
}

/** For the timed-job endpoint, which Supabase Cron calls with this secret. */
export function isCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  return safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`);
}
