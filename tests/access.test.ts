import { unstable_doesMiddlewareMatch as proxyRunsOn } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { AdminNavigation } from "@/features/dashboard/navigation";
import RootLayout, { metadata as publicMetadata } from "@/app/layout";
import { isAdmin, isCronRequest, requireAdmin } from "@/lib/auth";
import { config, proxy } from "@/proxy";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin", useSearchParams: () => new URLSearchParams() }));
const sent = vi.hoisted(() => ({ authorization: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(sent.authorization ? { authorization: sent.authorization } : {}),
}));

const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
const recruiter = basic("admin", "test-password");
const visit = (path: string, authorization?: string) =>
  proxy(new NextRequest(`http://localhost${path}`, { headers: authorization ? { authorization } : {} }));
const allowed = (response: Response) => response.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("ADMIN_PASSWORD", "test-password");
  sent.authorization = null;
});
afterEach(() => vi.unstubAllEnvs());

describe.each(["development", "production"])("dashboard access in %s", (mode) => {
  beforeEach(() => vi.stubEnv("NODE_ENV", mode));

  it("asks anonymous visitors to sign in", () => {
    const response = visit("/admin");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/^Basic/);
  });

  it.each([
    ["a wrong password", basic("admin", "wrong")],
    ["a wrong user name", basic("someone", "test-password")],
    ["an empty password", basic("admin", "")],
    ["another sign-in method", "Bearer test-password"],
  ])("refuses %s", (_name, authorization) => {
    expect(visit("/admin", authorization).status).toBe(401);
  });

  it("lets a signed-in recruiter through", () => {
    expect(allowed(visit("/admin", recruiter))).toBe(true);
  });

  it.each([["missing", undefined], ["empty", ""], ["blank", "  "]])("stays closed when the password is %s", async (_name, value) => {
    vi.stubEnv("ADMIN_PASSWORD", value);
    for (const authorization of [undefined, basic("admin", ""), basic("admin", "  "), basic("admin", "undefined")]) {
      expect(visit("/admin", authorization).status).toBe(403);
      expect(isAdmin(authorization ?? null)).toBe(false);
    }
    await expect(requireAdmin()).rejects.toThrow("Not allowed");
  });

  it("checks server actions as well as pages", async () => {
    await expect(requireAdmin()).rejects.toThrow("Not allowed");
    sent.authorization = recruiter;
    await expect(requireAdmin()).resolves.toBeUndefined();
  });
});

describe("which addresses need sign-in", () => {
  it.each(["/admin", "/admin/", "/admin/outbox", "/admin/candidates/1", "/admin/any/new/page", "/admin?x=1", "/api/admin", "/api/admin/export"])(
    "%s does", (url) => expect(proxyRunsOn({ config, url })).toBe(true),
  );
  it.each(["/", "/jobs/ai-product-operator", "/jobs/ai-product-operator/apply", "/api/applications"])(
    "%s does not", (url) => expect(proxyRunsOn({ config, url })).toBe(false),
  );
});

describe("navigation", () => {
  it("shows applicants nothing about internal tools", () => {
    const html = renderToStaticMarkup(RootLayout({ children: "page" }));
    expect(html).toContain('href="/"');
    expect(html).toContain("Careers");
    expect(html + JSON.stringify(publicMetadata)).not.toMatch(/admin|dashboard|outbox|onboarding|slack/i);
  });

  it("keeps the recruiter navigation inside the dashboard", () => {
    const html = renderToStaticMarkup(createElement(AdminNavigation, { roles: [] }));
    expect(html).toContain('href="/admin"');
    expect(html).toContain('href="/admin/candidates"');
    expect(html).toContain('href="/admin/notifications"');
    expect(html).not.toContain('href="/"');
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
    expect(isCronRequest(job(recruiter))).toBe(false);
  });
});
