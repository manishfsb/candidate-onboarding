import { headers } from "next/headers";
import { config } from "./config";
import { hmacSha256, safeEqual } from "./crypto";

export const USERNAME = "admin";
export const SESSION_COOKIE = "admin_session";

const adminPassword = () => process.env.ADMIN_PASSWORD?.trim();
const seal = (password: string, expires: string) => hmacSha256(password, `admin-session:${expires}`);

/** Without a password the dashboard stays closed, on a developer's machine too. */
export const isAdminSetUp = () => Boolean(adminPassword());

export function checkSignIn(username: string, password: string) {
  const expected = adminPassword();
  return Boolean(expected) && safeEqual(`${username.trim().toLowerCase()}:${password}`, `${USERNAME}:${expected}`);
}

/** The value of the sign-in cookie. Changing ADMIN_PASSWORD signs everyone out. */
export function newSession(remember = false) {
  const password = adminPassword();
  if (!password) throw new Error("ADMIN_PASSWORD is not set");
  const seconds = (remember ? config.signIn.rememberedDays * 24 : config.signIn.hours) * 3600;
  const expires = String(Date.now() + seconds * 1000);
  return { value: `${expires}.${seal(password, expires)}`, seconds };
}

/** Checks the sign-in cookie in a request's headers. */
export function isAdmin(from: Headers): boolean {
  const password = adminPassword();
  const cookie = from.get("cookie")?.split(/;\s*/).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  if (!password || !cookie) return false;
  const [expires, signature = ""] = cookie.slice(SESSION_COOKIE.length + 1).split(".");
  return safeEqual(signature, seal(password, expires)) && Number(expires) > Date.now();
}

/** Call first in every admin server action. src/proxy.ts only protects pages and API routes. */
export async function requireAdmin() {
  if (!isAdmin(await headers())) throw new Error("Not allowed");
}

/** Where to go after signing in. Only dashboard addresses are accepted, so a link cannot send people to another site. */
export const dashboardPath = (next: unknown) =>
  typeof next === "string" && /^\/admin(?:[/?]|$)/.test(next) ? next : "/admin";

/** For the timed-job endpoint, which Supabase Cron calls with this secret. */
export function isCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  return safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`);
}
