import { headers } from "next/headers";
import { config } from "./config";
import { hmacSha256, safeEqual } from "./crypto";

export const SESSION_COOKIE = "admin_session";
/** The page of someone who may only see their own interviews. */
export const INTERVIEWER_HOME = "/my-interviews";

/** Someone from the interviewers table. A recruiter gets the whole dashboard, an interviewer only their own interviews. */
export interface Profile { id: string; role: "recruiter" | "interviewer" }

const adminPassword = () => process.env.ADMIN_PASSWORD?.trim();
/** Signs the person and the role too, so nobody can turn their session into someone else's. */
const seal = (password: string, expires: string, profile?: Profile) =>
  hmacSha256(password, profile ? `profile-session:${expires}:${profile.role}:${profile.id}` : `admin-session:${expires}`);

/** Without a password the dashboard stays closed, on a developer's machine too. */
export const isAdminSetUp = () => Boolean(adminPassword());

/** Everyone shares one password. This is a demo sign-in: it does not prove who someone is. */
export function checkPassword(password: string) {
  const expected = adminPassword();
  return expected !== undefined && expected !== "" && safeEqual(password, expected);
}

/** The value of the sign-in cookie. Without a profile, it is the shared admin account. Changing ADMIN_PASSWORD signs everyone out. */
export function newSession(remember = false, profile?: Profile) {
  const password = adminPassword();
  if (!password) throw new Error("ADMIN_PASSWORD is not set");
  const seconds = (remember ? config.signIn.rememberedDays * 24 : config.signIn.hours) * 3600;
  const expires = String(Date.now() + seconds * 1000);
  return { value: [expires, seal(password, expires, profile), ...(profile ? [profile.role, profile.id] : [])].join("."), seconds };
}

/** Checks the sign-in cookie in a request's headers. Null = not signed in. No `profile` = the shared admin account. */
function sessionOf(from: Headers): { profile?: Profile } | null {
  const password = adminPassword();
  const cookie = from.get("cookie")?.split(/;\s*/).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  if (!password || !cookie) return null;
  const parts = cookie.slice(SESSION_COOKIE.length + 1).split(".");
  const [expires, signature = "", role, id] = parts;
  if (parts.length !== 2 && (parts.length !== 4 || (role !== "recruiter" && role !== "interviewer"))) return null;
  const profile = parts.length === 4 ? { id, role } as Profile : undefined;
  return safeEqual(signature, seal(password, expires, profile)) && Number(expires) > Date.now() ? { profile } : null;
}

/** Who picked their own profile on the sign-in page. Null for the shared admin account. */
export const profileOf = (from: Headers): Profile | null => sessionOf(from)?.profile ?? null;

/** Whether this request may see and change everything. An interviewer's session may not. */
export function isAdmin(from: Headers): boolean {
  const session = sessionOf(from);
  return session !== null && (!session.profile || session.profile.role === "recruiter");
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
