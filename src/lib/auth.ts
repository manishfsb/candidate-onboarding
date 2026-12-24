import { headers } from "next/headers";
import { safeEqual } from "./crypto";

const adminPassword = () => process.env.ADMIN_PASSWORD?.trim();

/** Without a password the dashboard stays closed, on a developer's machine too. */
export const isAdminSetUp = () => Boolean(adminPassword());

/** Checks the browser's user name and password prompt. User name: admin. */
export function isAdmin(authorization: string | null): boolean {
  const password = adminPassword();
  if (!password || !authorization?.startsWith("Basic ")) return false;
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
