import { unstable_doesMiddlewareMatch as proxyRunsOn, unstable_getResponseFromNextConfig as redirectOf } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { AdminNavigation } from "@/features/dashboard/navigation";
import RootLayout, { metadata as publicMetadata } from "@/app/layout";
import LoginPage from "@/app/login/page";
import { signIn, signOut } from "@/features/signin/actions";
import { ADMIN } from "@/features/signin/people";
import { config as settings } from "@/lib/config";
import { dashboardPath, isAdmin, isCronRequest, newSession, requireAdmin, SESSION_COOKIE } from "@/lib/auth";
import { config, proxy } from "@/proxy";
import nextConfig from "../next.config";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin", useSearchParams: () => new URLSearchParams(),
  redirect: (url: string) => { throw new Error("redirect " + url); },
}));
const sent = vi.hoisted(() => ({ headers: new Headers() }));
const jar = vi.hoisted(() => ({ set: vi.fn(), delete: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => sent.headers, cookies: async () => jar }));

const withSession = (value: string) => ({ cookie: `other=1; ${SESSION_COOKIE}=${value}` });
const recruiter = () => withSession(newSession().value);
const basic = `Basic ${Buffer.from("admin:test-password").toString("base64")}`;
const visit = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  proxy(new NextRequest(`http://localhost${path}`, { headers, method }));
const allowed = (response: Response) => response.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("ADMIN_PASSWORD", "test-password");
  vi.stubGlobal("__db", Promise.resolve({ query: async () => [] }));
  sent.headers = new Headers();
  vi.clearAllMocks();
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe.each(["development", "production"])("dashboard access in %s", (mode) => {
  beforeEach(() => vi.stubEnv("NODE_ENV", mode));

  it("sends anonymous visitors to the sign-in page, and back afterwards", () => {
    expect(visit("/admin").headers.get("location")).toBe("http://localhost/login");
    expect(visit("/admin/candidates?role=1&tab=post").headers.get("location"))
      .toBe("http://localhost/login?next=%2Fadmin%2Fcandidates%3Frole%3D1%26tab%3Dpost");
  });

  it("refuses downloads and actions without a redirect", () => {
    expect(visit("/api/admin/resumes/1").status).toBe(401);
    expect(visit("/admin", {}, "POST").status).toBe(401);
  });

  it.each([
    ["a made-up session", () => withSession("made-up")],
    ["an empty session", () => withSession("")],
    ["a longer expiry with the old signature", () => withSession(newSession().value.replace(/^\d+/, "9999999999999"))],
    ["the old browser password prompt", () => ({ authorization: basic })],
  ])("refuses %s", (_name, headers) => {
    expect(visit("/admin", headers()).status).toBe(307);
  });

  it("lets a signed-in recruiter through", () => {
    expect(allowed(visit("/admin", recruiter()))).toBe(true);
    expect(allowed(visit("/admin", recruiter(), "POST"))).toBe(true);
  });

  it.each([["missing", undefined], ["empty", ""], ["blank", "  "]])("stays closed when the password is %s", async (_name, value) => {
    const old = recruiter();
    vi.stubEnv("ADMIN_PASSWORD", value);
    for (const headers of [{}, old]) {
      expect(allowed(visit("/admin", headers))).toBe(false);
      expect(isAdmin(new Headers(headers))).toBe(false);
    }
    for (const password of ["", "  ", "undefined"]) expect(await submit({ password })).toHaveProperty("error");
    await expect(requireAdmin()).rejects.toThrow("Not allowed");
    expect(await loginPage()).toContain("Set ADMIN_PASSWORD");
  });

  it("checks server actions as well as pages", async () => {
    await expect(requireAdmin()).rejects.toThrow("Not allowed");
    sent.headers = new Headers(recruiter());
    await expect(requireAdmin()).resolves.toBeUndefined();
  });
});

function submit(fields: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ profile: ADMIN.id, password: "test-password", ...fields })) form.set(key, value);
  return signIn(null, form);
}
const loginPage = async (next?: string) => renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({ next }) }));

describe("sign-in", () => {
  it.each<Record<string, string>>([{ password: "wrong" }, { password: "" }, { profile: "someone" }, { profile: "admin" }, { profile: "" }])("refuses %o", async (fields) => {
    expect(await submit(fields)).toHaveProperty("error");
    expect(jar.set).not.toHaveBeenCalled();
  });

  it("signs in with a cookie that scripts cannot read, and opens the page that was asked for", async () => {
    sent.headers = new Headers({ "x-forwarded-proto": "https" });
    await expect(submit({ next: "/admin/outbox" })).rejects.toThrow("redirect /admin/outbox");
    const [name, value, options] = jar.set.mock.calls[0];
    expect(name).toBe(SESSION_COOKIE);
    expect(options).toEqual({ httpOnly: true, sameSite: "lax", secure: true, path: "/" });
    expect(allowed(visit("/admin", withSession(value)))).toBe(true);
  });

  it("lasts longer with Remember me, and ends in both cases", async () => {
    vi.useFakeTimers();
    await expect(submit({})).rejects.toThrow("redirect /admin");
    await expect(submit({ remember: "on" })).rejects.toThrow("redirect /admin");
    const [short, long] = jar.set.mock.calls.map((call) => withSession(call[1]));
    expect(jar.set.mock.calls[1][2].maxAge).toBe(settings.signIn.rememberedDays * 86400);
    vi.advanceTimersByTime(settings.signIn.hours * 3600_000);
    expect([short, long].map((headers) => allowed(visit("/admin", headers)))).toEqual([false, true]);
    vi.advanceTimersByTime(settings.signIn.rememberedDays * 86400_000);
    expect(allowed(visit("/admin", long))).toBe(false);
  });

  it("ends every session when the password changes", () => {
    const old = recruiter();
    vi.stubEnv("ADMIN_PASSWORD", "new-password");
    expect(allowed(visit("/admin", old))).toBe(false);
  });

  it("signs out", async () => {
    await expect(signOut()).rejects.toThrow("redirect /login");
    expect(jar.delete).toHaveBeenCalledWith(SESSION_COOKIE);
  });

  it.each(["https://evil.example", "//evil.example", "/administrator", "/login", "", undefined, ["/admin"]])("does not send people to %o", (next) => {
    expect(dashboardPath(next)).toBe("/admin");
  });

  it("shows the form, and skips the form for a signed-in recruiter", async () => {
    const html = await loginPage();
    for (const text of ["Admin/recruiter", "Remember me", "Continue with Google"]) expect(html).toContain(text);
    expect(html).toMatch(new RegExp(`<input[^>]*name="profile"[^>]*checked[^>]*value="${ADMIN.id}"`));
    sent.headers = new Headers(recruiter());
    await expect(loginPage("/admin/outbox")).rejects.toThrow("redirect /admin/outbox");
  });
});

describe("which addresses need sign-in", () => {
  it.each(["/admin", "/admin/", "/admin/outbox", "/admin/candidates/1", "/admin/any/new/page", "/admin?x=1", "/api/admin", "/api/admin/export"])(
    "%s does", (url) => expect(proxyRunsOn({ config, url })).toBe(true),
  );
  it.each(["/login", "/my-interviews", "/careers", "/jobs/ai-product-operator", "/jobs/ai-product-operator/apply", "/api/applications"])(
    "%s does not", (url) => expect(proxyRunsOn({ config, url })).toBe(false),
  );
});

describe("navigation", () => {
  it("shows applicants nothing about internal tools", () => {
    const html = renderToStaticMarkup(RootLayout({ children: "page" }));
    expect(html).toContain("page");
    expect(html).not.toMatch(/<header|<nav|<a /);
    expect(html + JSON.stringify(publicMetadata)).not.toMatch(/admin|dashboard|outbox|onboarding|slack/i);
  });

  it("keeps the recruiter navigation inside the dashboard", () => {
    const html = renderToStaticMarkup(createElement(AdminNavigation, { roles: [], user: "Dana" }));
    expect(html).toMatch(/<button[^>]*aria-label="Log out"/);
    expect(html).toContain('href="/admin"');
    expect(html).toContain('href="/admin/candidates"');
    expect(html).not.toMatch(/notifications/i);
    // The only way out is the careers page, in its own tab.
    const outside = [...html.matchAll(/<a [^>]*href="(?!\/admin)[^>]*>/g)].map(([tag]) => tag);
    expect(outside).toHaveLength(1);
    expect(outside[0]).toMatch(/href="\/careers" target="_blank"/);
  });
});

describe("timed jobs", () => {
  const job = (authorization?: string) => new Request("http://localhost/api/cron", { headers: authorization ? { authorization } : {} });

  it("still run without a secret in development only", () => {
    vi.stubEnv("CRON_SECRET", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(isCronRequest(job())).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(isCronRequest(job())).toBe(false);
  });

  it("still need the secret once it is set", () => {
    vi.stubEnv("CRON_SECRET", "job-secret");
    expect(isCronRequest(job("Bearer job-secret"))).toBe(true);
    expect(isCronRequest(job("Bearer wrong"))).toBe(false);
    expect(isCronRequest(job(basic))).toBe(false);
  });
});

describe("the address for applicants", () => {
  const open = async (url: string) => (await redirectOf({ url, nextConfig })).headers.get("location");
  const careers = "https://niural-careers-demo.vercel.app";
  const main = "https://candidate-onboarding-tau.vercel.app";

  it.each(["/", "/admin", "/admin/candidates/1", "/login", "/my-interviews"])("opens the careers page instead of %s", async (path) => {
    expect(await open(careers + path)).toBe(`${careers}/careers`);
  });

  it.each(["/careers", "/jobs/designer", "/jobs/designer/apply", "/privacy"])("leaves %s alone", async (path) => {
    expect(await open(careers + path)).toBeNull();
  });

  it("changes nothing on the main address", async () => {
    expect(await open(`${main}/`)).toBe(`${main}/admin`);
    expect(await open(`${main}/admin`)).toBeNull();
    expect(await open(`${main}/login`)).toBeNull();
  });
});
