import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as letterRoute } from "@/app/api/admin/offers/[id]/letter/route";
import { GET as resumeRoute } from "@/app/api/admin/resumes/[id]/route";
import LoginPage from "@/app/login/page";
import MyInterviewsPage from "@/app/my-interviews/page";
import { changeStatus } from "@/features/dashboard/actions";
import { contextOf, InterviewerPage } from "@/features/interview/interviewer-page";
import { joinLink } from "@/features/interview/join";
import { roundsOf } from "@/features/interview/store";
import { recruitingInbox } from "@/features/needs-you/digest";
import { signIn } from "@/features/signin/actions";
import { listPeople, roleOf } from "@/features/signin/people";
import { isAdmin, newSession, profileOf, requireAdmin, SESSION_COOKIE, type Profile } from "@/lib/auth";
import { migrate, openLocal, type Db } from "@/lib/db";
import { proxy } from "@/proxy";
import { seedDemo } from "./helpers/demo";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error("redirect " + url); }, notFound: () => { throw new Error("not found"); }, useRouter: () => ({ refresh: vi.fn() }),
}));
const sent = vi.hoisted(() => ({ headers: new Headers() }));
const jar = vi.hoisted(() => ({ set: vi.fn(), delete: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => sent.headers, cookies: async () => jar }));
vi.mock("@/features/needs-you/digest", async (original) => ({ ...(await original<object>()), recruitingInbox: vi.fn() }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [RACHEL, MARCUS, DANA] = [1, 2, 3].map(uuid);
const app = (n: number) => uuid(200 + n);
let db: Db;

const cookieOf = (value: string) => ({ cookie: `${SESSION_COOKIE}=${value}` });
const as = (id: string, role: Profile["role"] = "interviewer") => cookieOf(newSession(false, { id, role }).value);
const signedIn = (headers: Record<string, string>) => { sent.headers = new Headers(headers); };
const visit = (path: string, headers: Record<string, string>, method = "GET") => proxy(new NextRequest(`http://localhost${path}`, { headers, method }));
const allowed = (response: Response) => response.headers.get("x-middleware-next") === "1";
const page = async () => renderToStaticMarkup(await MyInterviewsPage());
const submit = (profile: string, more: Record<string, string> = {}) => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ profile, password: "test-password", ...more })) form.set(key, value);
  return signIn(null, form);
};
/** Moves one interview to a person, and its booked time to some minutes from now. */
const give = async (n: number, id: string, minutes?: number) => {
  await db.query("alter table interview_slots drop constraint interview_slots_interview_id_interviewer_id_fkey");
  await db.query("update interviews set interviewer_id = $2 where application_id = $1", [app(n), id]);
  await db.query("update interview_slots set interviewer_id = $2 where interview_id = $1", [uuid(300 + n), id]);
  if (minutes !== undefined) await db.query(
    "update interview_slots set starts_at = now() + make_interval(mins => $2), ends_at = now() + make_interval(mins => $2 + 45) where interview_id = $1", [uuid(300 + n), minutes]);
  await db.query("alter table interview_slots add constraint interview_slots_interview_id_interviewer_id_fkey foreign key (interview_id, interviewer_id) references interviews (id, interviewer_id) on delete cascade");
};
const tokenOf = async (n: number) => (await db.query<{ interviewer_token: string }>("select interviewer_token from interviews where application_id = $1", [app(n)]))[0].interviewer_token;

beforeAll(async () => {
  for (const key of ["DATABASE_URL", "GOOGLE_REFRESH_TOKEN", "SLACK_BOT_TOKEN", "DEMO_INBOX", "ANTHROPIC_API_KEY", "FIREFLIES_API_KEY"]) vi.stubEnv(key, "");
  db = await openLocal();
  await migrate(db);
});

beforeEach(async () => {
  vi.stubEnv("ADMIN_PASSWORD", "test-password");
  vi.stubGlobal("__db", Promise.resolve(db));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.clearAllMocks();
  sent.headers = new Headers();
  await db.query("truncate interviewers, candidates cascade");
  await seedDemo(db);
});

describe("a session cannot become another one", () => {
  const rachel = () => newSession(false, { id: RACHEL, role: "interviewer" }).value;

  it("keeps the person and the role", () => {
    expect(profileOf(new Headers(cookieOf(rachel())))).toEqual({ id: RACHEL, role: "interviewer" });
    expect(isAdmin(new Headers(as(DANA, "recruiter")))).toBe(true);
  });

  it("still accepts a cookie from before there were profiles", () => {
    // Built by hand, so a change to newSession() cannot hide that old cookies stopped working.
    const expires = String(Date.now() + 60_000);
    const old = new Headers(cookieOf(`${expires}.${createHmac("sha256", "test-password").update(`admin-session:${expires}`).digest("hex")}`));
    expect(isAdmin(old)).toBe(true);
    expect(profileOf(old)).toBeNull();
  });

  it.each<[string, (value: string) => string]>([
    ["Marcus's id", (v) => v.replace(RACHEL, MARCUS)],
    ["the recruiter role", (v) => v.replace("interviewer", "recruiter")],
    ["an unknown role", (v) => v.replace("interviewer", "admin")],
    ["a later end", (v) => v.replace(/^\d+/, "9999999999999")],
    ["no person, like the admin cookie", (v) => v.split(".").slice(0, 2).join(".")],
    ["no id", (v) => v.split(".").slice(0, 3).join(".")],
    ["an extra part", (v) => `${v}.x`],
  ])("refuses it with %s", (_name, change) => {
    const headers = new Headers(cookieOf(change(rachel())));
    expect(isAdmin(headers)).toBe(false);
    expect(profileOf(headers)).toBeNull();
  });

  it("does not turn an admin cookie into a person", () => {
    const headers = new Headers(cookieOf(`${newSession().value}.recruiter.${DANA}`));
    expect(profileOf(headers)).toBeNull();
    expect(isAdmin(headers)).toBe(false);
  });

  it("ends when the password changes", () => {
    const old = new Headers(cookieOf(rachel()));
    vi.stubEnv("ADMIN_PASSWORD", "new-password");
    expect(profileOf(old)).toBeNull();
  });
});

describe("an interviewer and the dashboard", () => {
  it.each(["/admin", "/admin/candidates/1", "/admin/outbox", "/admin/insights"])("is sent from %s to their own page", (path) => {
    expect(visit(path, as(RACHEL)).headers.get("location")).toBe("http://localhost/my-interviews");
  });

  it("cannot post to a dashboard page or call an admin route", async () => {
    expect(visit("/admin", as(RACHEL), "POST").status).toBe(401);
    expect(visit("/api/admin/resumes/1", as(RACHEL)).status).toBe(401);
    // The routes check again, in case the proxy is skipped.
    const get = (path: string) => new Request(`http://localhost${path}`, { headers: as(RACHEL) });
    expect((await resumeRoute(get("/api/admin/resumes/x"), { params: Promise.resolve({ id: app(5) }) })).status).toBe(401);
    expect((await letterRoute(get("/api/admin/offers/x/letter"), { params: Promise.resolve({ id: uuid(407) }) })).status).toBe(401);
  });

  it("cannot run an admin action that works for the recruiter", async () => {
    const statusOf = async () => (await db.query<{ status: string }>("select status from applications where id = $1", [app(5)]))[0].status;
    const from = await statusOf();
    const reject = () => {
      const form = new FormData();
      for (const [key, value] of Object.entries({ applicationId: app(5), from, to: "rejected", note: "Not a fit for this role." })) form.set(key, value);
      return changeStatus(form);
    };
    signedIn(as(RACHEL));
    await expect(requireAdmin()).rejects.toThrow("Not allowed");
    await expect(reject()).rejects.toThrow("Not allowed");
    expect(await statusOf()).toBe(from);
    signedIn(as(DANA, "recruiter"));
    expect(await reject()).toHaveProperty("message");
    expect(await statusOf()).toBe("rejected");
  });

  it("lets the recruiter through", async () => {
    expect(allowed(visit("/admin/candidates", as(DANA, "recruiter")))).toBe(true);
    signedIn(as(DANA, "recruiter"));
    await expect(requireAdmin()).resolves.toBeUndefined();
  });
});

describe("choosing a profile", () => {
  it("shows only a picture for each person above the password", async () => {
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    for (const gone of ["Demo sign-in", "Looking for a job", "/careers"]) expect(html).not.toContain(gone);
    const [admin, dana, rachel, marcus] = ["Admin", "Dana", "Rachel", "Marcus"].map((name) => html.indexOf(`<strong>${name}</strong>`));
    expect([admin, dana, rachel, marcus].every((at) => at > 0)).toBe(true);
    expect([admin, dana, rachel, marcus]).toEqual([admin, dana, rachel, marcus].toSorted((a, b) => a - b));
    expect(html).not.toContain("@example.com");
    // A picture of each person, and the plain symbol for the shared account.
    for (const id of [DANA, RACHEL, MARCUS]) expect(html).toMatch(new RegExp(`value="${id}"/><svg[^>]*viewBox="0 0 40 40"`));
  });

  it("still offers the admin account when the database does not answer", async () => {
    vi.stubGlobal("__db", Promise.reject(new Error("down")));
    expect(renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }))).toContain("<strong>Admin</strong>");
  });

  it("opens the dashboard for Dana and their own page for the others", async () => {
    await expect(submit(DANA, { next: "/admin/events" })).rejects.toThrow("redirect /admin/events");
    await expect(submit(RACHEL, { next: "/admin/events" })).rejects.toThrow("redirect /my-interviews");
    const [dana, rachel] = jar.set.mock.calls.map(([, value]) => profileOf(new Headers(cookieOf(value))));
    expect([dana, rachel]).toEqual([{ id: DANA, role: "recruiter" }, { id: RACHEL, role: "interviewer" }]);
  });

  it("says what to do when the database does not answer, and still opens the admin account", async () => {
    vi.stubGlobal("__db", Promise.reject(new Error("down")));
    expect(await submit(RACHEL)).toEqual({ error: expect.stringContaining("choose Admin"), profile: RACHEL });
    await expect(submit("admin")).rejects.toThrow("redirect /admin");
  });

  it("needs the password and a known person", async () => {
    expect(await submit(DANA, { password: "wrong" })).toEqual({ error: "That password is not right.", profile: DANA });
    expect(await submit(uuid(9))).toHaveProperty("error");
    expect(jar.set).not.toHaveBeenCalled();
  });

  it("opens from an email with the interviewer chosen, also when someone else is signed in", async () => {
    const login = async (query: Record<string, string>) => renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve(query) }));
    const chosen = (html: string) => /<input[^>]*checked=""[^>]*value="([^"]+)"|<input[^>]*value="([^"]+)"[^>]*checked=""/.exec(html)?.slice(1).find(Boolean);
    expect(chosen(await login({}))).toBe("admin");
    expect(chosen(await login({ as: RACHEL }))).toBe(RACHEL);
    signedIn(cookieOf(newSession().value));
    expect(chosen(await login({ as: RACHEL }))).toBe(RACHEL);
    signedIn(as(MARCUS));
    expect(chosen(await login({ as: RACHEL }))).toBe(RACHEL);
    signedIn(as(RACHEL));
    await expect(login({ as: RACHEL })).rejects.toThrow("redirect /my-interviews");
    // An unknown person changes nothing.
    await expect(login({ as: uuid(9) })).rejects.toThrow("redirect /my-interviews");
    // The recruiter interviews too, and lands on their own interviews.
    await expect(submit(DANA, { next: "/my-interviews" })).rejects.toThrow("redirect /my-interviews");
    await expect(submit("admin", { next: "/my-interviews" })).rejects.toThrow("redirect /admin");
  });

  it("skips the form for someone who is signed in", async () => {
    signedIn(as(RACHEL));
    await expect(LoginPage({ searchParams: Promise.resolve({ next: "/admin" }) })).rejects.toThrow("redirect /my-interviews");
  });
});

describe("who the recruiter is, with Google", () => {
  const roles = async () => {
    const people = await listPeople(db);
    return Object.fromEntries(await Promise.all(people.map(async (p) => [p.name.split(" ")[0], await roleOf(p, people)])));
  };
  const address = (id: string, email: string) => db.query("update interviewers set email = $2 where id = $1", [id, email]);
  const nobody = { Dana: "interviewer", Rachel: "interviewer", Marcus: "interviewer" };
  beforeEach(() => {
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "x");
    vi.mocked(recruitingInbox).mockResolvedValue("hiring@gmail.com");
  });

  it("is the person who uses the recruiting inbox", async () => {
    await address(DANA, "hiring+dana.ellis@gmail.com");
    expect(await roles()).toEqual({ ...nobody, Dana: "recruiter" });
  });

  it("is nobody when no address matches, or when two do", async () => {
    expect(await roles()).toEqual(nobody);
    await address(DANA, "hiring+dana@gmail.com");
    await address(MARCUS, "hiring+marcus@gmail.com");
    expect(await roles()).toEqual(nobody);
  });

  it("is nobody because of the demo inbox", async () => {
    vi.stubEnv("DEMO_INBOX", "hiring@gmail.com");
    expect(await roles()).toEqual(nobody);
    vi.stubEnv("DEMO_INBOX", "");
  });

  it("is nobody when Google does not answer", async () => {
    await address(DANA, "hiring+dana.ellis@gmail.com");
    vi.mocked(recruitingInbox).mockRejectedValue(new Error("Google is down"));
    expect(await roles()).toEqual(nobody);
  });

  it("does not take the made-up address for the recruiter", async () => {
    vi.mocked(recruitingInbox).mockResolvedValue("recruiting@example.com");
    expect(await roles()).toEqual(nobody);
  });
});

describe("the page of an interviewer", () => {
  beforeEach(() => {
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "");
  });

  it("is closed without a profile", async () => {
    await expect(page()).rejects.toThrow("redirect /login");
    signedIn(cookieOf(newSession().value));
    await expect(page()).rejects.toThrow("redirect /admin");
    signedIn(as(uuid(9)));
    expect(await page()).toContain("Log out");
  });

  it("shows Rachel nothing of Marcus's interviews, whatever the address says", async () => {
    await db.query("update applications set status = 'in_interview' where id = any($1)", [[app(5), app(6)]]);
    const [hers, his] = [await tokenOf(5), await tokenOf(6)];
    signedIn({ ...as(RACHEL), "next-url": `/my-interviews?id=${MARCUS}` });
    const rachel = await page();
    expect(rachel).toContain(hers);
    expect(rachel).not.toContain(his);
    signedIn(as(MARCUS));
    const marcus = await page();
    expect(marcus).toContain(his);
    expect(marcus).not.toContain(hers);
  });

  it("lists feedback that is missing first, and stops once it is sent", async () => {
    await db.query("update applications set status = 'in_interview' where id = $1", [app(5)]);
    await give(5, RACHEL, -60);
    signedIn(as(RACHEL));
    expect(await page()).toContain("Write feedback");
    await db.query("insert into feedback (interview_id, author, recommendation, strong, notes, settled_at) values ($1, 'Rachel Stone', 'hire', true, 'Clear examples of the work.', now())", [uuid(305)]);
    const html = await page();
    expect(html).not.toContain("Write feedback");
    expect(html).toContain("Strong yes");
  });

  it("moves an interview to what waits as soon as its transcript is there, before the planned end", async () => {
    await give(5, RACHEL, -20);
    signedIn(as(RACHEL));
    const waiting = async () => (await page()).split("<h2>Upcoming")[0];
    expect(await waiting()).not.toContain("Write feedback");
    await db.query("insert into transcripts (interview_id, external_id, source, content, summary, is_mock) values ($1, 'ff-9', 'fireflies', 'Rachel Stone: Hi.', '', false)", [uuid(305)]);
    expect(await waiting()).toContain("Write feedback");
    expect(await waiting()).not.toContain("Overview ready");
    await db.query("update transcripts set analysis = '{\"summary\": \"x\", \"topics\": [], \"is_mock\": false}' where interview_id = $1", [uuid(305)]);
    expect(await waiting()).toContain("Overview ready");
  });

  it("asks for a time, for an answer to the invite and for the wording", async () => {
    await db.query("update applications set status = 'in_interview' where id = any($1)", [[app(3), app(5), app(6)]]);
    for (const n of [3, 5, 6]) await give(n, RACHEL);
    const request = { id: "r1", from: "candidate", text: "", at: new Date().toISOString(), done: true, reading: null, model: null, is_mock: false, outcome: null, proposed: ["2030-01-01T15:00:00Z"] };
    await db.query("update interviews set status = 'awaiting_interviewer', requests = $2 where id = $1", [uuid(303), JSON.stringify([request])]);
    // A booked candidate chose a later time, and the interviewer answers in their calendar.
    const [slot] = await db.query<{ id: string }>(
      "insert into interview_slots (interview_id, interviewer_id, starts_at, ends_at, status) values ($1, $2, now() + interval '9 days', now() + interval '9 days 45 minutes', 'awaiting_interviewer') returning id", [uuid(305), RACHEL]);
    await db.query("update interviews set requests = $2 where id = $1", [uuid(305), JSON.stringify([{ ...request, invite: slot.id }])]);
    await db.query("update feedback set settled_at = null, bias_check = $2 where interview_id = $1", [uuid(306), JSON.stringify({
      flags: [{ kind: "personal", quote: "He is young", concern: "", suggestion: "", transcript_quote: null }], summary: "", compared: "nothing", model: "x", is_mock: false })]);
    signedIn(as(RACHEL));
    const html = await page();
    for (const [label, path, n] of [["Choose a time", "review", 3], ["Answer the invite", "review", 5], ["Check the wording", "feedback", 6]] as const) {
      expect(html).toContain(label);
      expect(html).toContain(`/interview/${path}/${await tokenOf(n)}`);
    }
  });

  it("shows what is booked with the call and the plan page, and leaves the questions and earlier rounds to that page", async () => {
    await db.query("update applications set status = 'in_interview' where id = $1", [app(5)]);
    await give(5, MARCUS, 24 * 60);
    await db.query("update interviews set round = 2, guide = $2 where id = $1", [uuid(305), JSON.stringify({
      questions: [{ title: "Failed releases", question: "How did you find the cause?", topic: "open", about: "Rated 1 of 5 in the recruiter screen: Releases", listen_for: "A cause" }], model: "x", is_mock: false, origins: true })]);
    await db.query("insert into interviews (id, application_id, interviewer_id, round, status, candidate_token, interviewer_token, requests) values ($1, $2, $3, 1, 'completed', 'c1', 'danas-token', $4)",
      [uuid(390), app(5), DANA, JSON.stringify([{ id: "a", from: "candidate", text: "I am hard of hearing", at: new Date().toISOString(), done: true, proposed: [], reading: { kind: "accommodation", confidence: "high" } }])]);
    await db.query("insert into feedback (interview_id, author, recommendation, strong, ratings, notes, settled_at) values ($1, 'Dana Ellis', 'no_hire', true, $2, 'I would not hire them. Weak on planning.', now())",
      [uuid(390), JSON.stringify([{ topic: "Planning", stars: 2 }])]);
    await db.query("insert into transcripts (interview_id, source, content, summary, analysis) values ($1, 'fireflies', 'x', 'x', $2)", [uuid(390), JSON.stringify({
      topics: [{ topic: "Planning", evidence: "none", quote: "I planned each week with sales.", note: "A thin answer.", asked: "How do you plan?" }],
      open_questions: ["Who set the priorities?", "Do they have children?"], summary: "", is_mock: false })]);
    signedIn(as(MARCUS));
    const html = await page();
    for (const text of ["Technical Interview", "https://meet.example.com/demo-5", `/interview/feedback/${await tokenOf(5)}`]) expect(html).toContain(text);
    for (const text of ["Suggested questions", "Failed releases", "How did you find the cause?", "Dana Ellis", "Planning", "I planned each week with sales.", "Who set the priorities?", "Strong no", "not hire", "Weak on", "of 5", "thin answer", "not shown", "hard of hearing", "children", "danas-token"]) expect(html).not.toContain(text);
    expect(html).not.toMatch(/\bscore/i);
  });

  it("stops offering a call that did not take place, before its end", async () => {
    await db.query("update applications set status = 'in_interview' where id = $1", [app(5)]);
    await give(5, RACHEL, -15);
    signedIn(as(RACHEL));
    expect(await page()).toContain("Join");
    await db.query("update interviews set not_held_at = now() where id = $1", [uuid(305)]);
    const html = await page();
    expect(html).toContain("Did not take place");
    expect(html).not.toContain("Join");
    expect(html).toContain(`/interview/feedback/${await tokenOf(5)}`);
  });

  it("joins with the interviewer's own Google account, on both pages", async () => {
    await db.query("update applications set status = 'in_interview' where id = $1", [app(5)]);
    await give(5, RACHEL, -15);
    await db.query("update interviews set meet_link = 'https://meet.google.com/abc-defg-hij' where id = $1", [uuid(305)]);
    await db.query("update interviewers set email = 'rachel.demo+stone@gmail.com' where id = $1", [RACHEL]);
    signedIn(as(RACHEL));
    const link = "https://meet.google.com/abc-defg-hij?authuser=rachel.demo%40gmail.com";
    const home = await page();
    const round = (await roundsOf(db, app(5))).find(({ i }) => i.id === uuid(305))!;
    const own = renderToStaticMarkup(createElement(InterviewerPage, { round, ...(await contextOf(db, round)) }));
    expect(home).toContain(`href="${link}"`);
    expect(own).toContain(`href="${link}"`);
    expect(joinLink("https://meet.example.com/x", "rachel@example.com")).toBe("https://meet.example.com/x");
  });

  it("says to tell the candidate about the notetaker, only when it comes", async () => {
    await db.query("update applications set status = 'in_interview' where id = $1", [app(5)]);
    await give(5, RACHEL, 60);
    await db.query("update interviews set meet_link = 'https://meet.google.com/abc-defg-hij' where id = $1", [uuid(305)]);
    signedIn(as(RACHEL));
    expect(await page()).not.toContain("Fireflies");
    vi.stubEnv("FIREFLIES_API_KEY", "key");
    expect(await page()).toContain("Fireflies asks to join");
    await db.query("insert into interview_steps (interview_id, step, done_at) values ($1, 'no_recording', now())", [uuid(305)]);
    const refused = await page();
    vi.stubEnv("FIREFLIES_API_KEY", "");
    expect(refused).toContain("Do not record");
    expect(refused).not.toContain("Fireflies");
  });

  it("warns when the candidate does not want to be recorded", async () => {
    await db.query("update applications set status = 'in_interview' where id = $1", [app(5)]);
    await give(5, RACHEL, 60);
    await db.query("insert into interview_steps (interview_id, step, done_at) values ($1, 'no_recording', now())", [uuid(305)]);
    signedIn(as(RACHEL));
    expect(await page()).toContain("Do not record");
  });

  it("says nothing about an offer or a rejection", async () => {
    signedIn(as(MARCUS));
    expect(await page()).not.toMatch(/offer|reject|onboard/i);
  });

  it("asks for nothing once the candidate is out", async () => {
    await give(5, RACHEL, -60);
    await db.query("update applications set status = 'withdrawn' where id = $1", [app(5)]);
    signedIn(as(RACHEL));
    expect(await page()).not.toContain("Write feedback");
  });
});
