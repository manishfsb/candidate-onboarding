import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), requireAdmin: vi.fn() }));

import { POST as slackHook } from "@/app/api/webhooks/slack/route";
import { POST as cron } from "@/app/api/cron/onboarding/route";
import OnboardingPage from "@/app/onboarding/[token]/page";
import { manageOnboarding } from "@/features/onboarding/actions";
import { advance, runOnboardingJobs } from "@/features/onboarding/flow";
import { OnboardingPanel } from "@/features/onboarding/panel";
import { findHire } from "@/features/onboarding/store";
import { plainWelcome, taskProblems, welcomeProblems, writeWelcome, type WelcomeFacts } from "@/features/onboarding/welcome";
import * as ai from "@/lib/adapters/ai";
import { requireAdmin } from "@/lib/auth";
import { hmacSha256 } from "@/lib/crypto";
import { migrate, openLocal, type Db } from "@/lib/db";
import { ONBOARDING_CHECKS } from "@/lib/status";
import { seedDemo } from "./helpers/demo";

const KEYS = ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "ANTHROPIC_API_KEY", "GOOGLE_CLIENT_ID", "SLACK_BOT_TOKEN", "SLACK_HR_CHANNEL", "SLACK_INVITE_LINK", "DEMO_INBOX", "CRON_SECRET"];
const id = "00000000-0000-4000-8000-000000000208"; // signed, not onboarded
const waiting = "00000000-0000-4000-8000-000000000207"; // offer sent, not signed

let db: Db;
let email: string;
beforeAll(async () => {
  db = await openLocal();
  await migrate(db);
  await seedDemo(db);
});
beforeEach(async () => {
  for (const key of KEYS) vi.stubEnv(key, "");
  vi.stubEnv("SLACK_SIGNING_SECRET", "secret");
  after.mockReset();
  // Back to "signed, and nothing has happened yet".
  for (const table of ["onboarding", "onboarding_check_results", "messages"]) await db.query(`delete from ${table} where application_id = $1`, [id]);
  await db.query("delete from messages where dedupe_key like 'slack-%'");
  await db.query("delete from webhook_events");
  await db.query("update applications set status = 'offer_signed' where id = $1", [id]);
  vi.stubGlobal("__db", Promise.resolve(db));
  email = (await findHire(db, id))!.email;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Answers Slack's API. Unknown methods fail, so nothing is called by surprise. */
function slack(members: Record<string, string> = {}, broken: string[] = []) {
  vi.stubEnv("SLACK_BOT_TOKEN", "test");
  vi.stubEnv("SLACK_HR_CHANNEL", "CHR");
  vi.stubEnv("SLACK_INVITE_LINK", "https://join.slack.com/t/x/shared_invite/y");
  const calls: { method: string; values: Record<string, string> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const method = String(url).split("/").pop()!;
    const values = Object.fromEntries(init.body as URLSearchParams) as Record<string, string>;
    calls.push({ method, values });
    if (broken.includes(method)) return Response.json({ ok: false, error: "missing_scope", needed: "groups:write" });
    if (method === "users.lookupByEmail") return Response.json(members[values.email] ? { ok: true, user: { id: members[values.email] } } : { ok: false, error: "users_not_found" });
    if (method === "conversations.create") return Response.json({ ok: true, channel: { id: "CTEAM", name: values.name, is_private: true } });
    if (["chat.postMessage", "conversations.invite"].includes(method)) return Response.json({ ok: true });
    throw new Error(`Unexpected call to ${method}`);
  });
  return Object.assign(calls, { sentTo: (channel: string) => calls.filter((c) => c.method === "chat.postMessage" && c.values.channel === channel).map((c) => c.values.text) });
}
function event(body: object, { secret = "secret" } = {}) {
  const text = JSON.stringify(body);
  const time = String(Math.floor(Date.now() / 1000));
  return new Request("http://localhost/api/webhooks/slack", { method: "POST", body: text, headers: {
    "x-slack-request-timestamp": time, "x-slack-signature": `v0=${hmacSha256(secret, `v0:${time}:${text}`)}`,
  } });
}
const joinEvent = (user: object, eventId = "Ev1") => ({ type: "event_callback", event_id: eventId, event: { type: "team_join", user } });
async function joins(user: object, eventId?: string) {
  const response = await slackHook(event(joinEvent(user, eventId)));
  for (const [task] of after.mock.calls.splice(0)) await task();
  return response;
}
const act = (fields: Record<string, string>, target = id) => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ note: "", by: "Rachel Stone", ...fields })) form.set(key, value);
  return manageOnboarding(target, form);
};
const clearAll = async () => { for (const check of ONBOARDING_CHECKS) expect(await act({ set: `${check}:cleared` })).toBe(""); };
const status = async (target = id) => (await db.query<{ status: string }>("select status from applications where id = $1", [target]))[0].status;
const sent = (key: string) => db.query<{ body: string; recipient: string }>("select body, recipient from messages where dedupe_key like $1 and status = 'sent'", [key]);
const panel = async () => renderToStaticMarkup(await OnboardingPanel({ applicationId: id }) as React.ReactElement);
const page = async (token: string) => renderToStaticMarkup(await OnboardingPage({ params: Promise.resolve({ token }) }));

describe("after signing", () => {
  it("invites a signed hire once, even when two runs overlap, and nobody else", async () => {
    slack();
    await Promise.all([advance(id), advance(id), runOnboardingJobs()]);
    await runOnboardingJobs();
    await advance(waiting);
    const invites = await sent("slack-invite:%");
    expect(invites).toHaveLength(1);
    expect(invites[0].recipient).toBe(email);
    expect(invites[0].body).toContain("https://join.slack.com/t/x/shared_invite/y");
    expect(invites[0].body).toContain(email); // which address to join with
    expect(await db.query("select 1 from onboarding where application_id = $1", [waiting])).toEqual([]);
    expect(await status()).toBe("offer_signed");
  });

  it("shows a missing invite link, and sends the invite once it is there", async () => {
    slack();
    vi.stubEnv("SLACK_INVITE_LINK", "");
    expect(await advance(id)).toBe(false);
    expect(await panel()).toContain("SLACK_INVITE_LINK is empty");
    vi.stubEnv("SLACK_INVITE_LINK", "https://join.slack.com/t/x/shared_invite/y");
    expect(await advance(id)).toBe(true);
    expect(await sent("slack-invite:%")).toHaveLength(1);
    expect(await panel()).not.toContain("SLACK_INVITE_LINK");
  });

  it("asks a person about an invite that was interrupted, instead of sending it twice", async () => {
    slack();
    await db.query("insert into messages (dedupe_key, channel, recipient, body, status, application_id, attempted_at) values ($1, 'email', 'x', 'x', 'sending', $2, now() - interval '1 hour')", [`slack-invite:${id}`, id]);
    expect(await advance(id)).toBe(false);
    expect((await findHire(db, id))!.row!.problem).toContain("may or may not have arrived");
    expect(await act({ intent: "retry" })).toBe("");
    expect(await sent("slack-invite:%")).toHaveLength(1);
  });
});

describe("joining Slack", () => {
  it("welcomes the hire and tells HR, but does not onboard them or open a channel", async () => {
    const calls = slack();
    await advance(id);
    expect(await (await joins({ id: "U1", profile: { email: email.toUpperCase(), real_name: "Someone" } })).json()).toEqual({ result: "processed" });
    expect(calls.sentTo("U1")).toHaveLength(1);
    const { hire, name, row } = (await findHire(db, id))!;
    for (const fact of [name.split(" ")[0], hire.title, hire.managerName.split(" ")[0], `/onboarding/${row!.page_token}`]) expect(calls.sentTo("U1")[0]).toContain(fact);
    expect(calls.sentTo("CHR")).toEqual([expect.stringContaining("Not onboarded yet")]);
    expect(await status()).toBe("offer_signed");
    expect(calls.some((c) => c.method.startsWith("conversations."))).toBe(false);
  });

  it("does nothing when Slack repeats the event or sends another one for the same person", async () => {
    const calls = slack();
    await advance(id);
    const user = { id: "U1", profile: { email } };
    await joins(user);
    expect(await (await joins(user)).json()).toEqual({ result: "duplicate" });
    await joins(user, "Ev2");
    await runOnboardingJobs();
    expect(calls.sentTo("U1")).toHaveLength(1);
    expect(calls.sentTo("CHR").filter((text) => text.includes("Not onboarded yet"))).toHaveLength(1);
  });

  it("finds the person without Slack's event", async () => {
    const calls = slack({ [email]: "U1" });
    await advance(id);
    await runOnboardingJobs();
    expect(calls.sentTo("U1")).toHaveLength(1);
  });

  it("tells HR about an unknown address, suggests the same name, and lets HR link it", async () => {
    const calls = slack({ "private@home.test": "U9" });
    await advance(id);
    const { name } = (await findHire(db, id))!;
    await joins({ id: "U9", profile: { email: "private@home.test", real_name: name.toUpperCase() } });
    expect(calls.sentTo("CHR")).toEqual([expect.stringMatching(/matches no new hire[\s\S]*probably the same person/)]);
    expect((await findHire(db, id))!.row!.joined_at).toBeNull(); // a name alone is never enough
    expect(await panel()).toContain("private@home.test");
    expect(await act({ intent: "link", email: "nobody@home.test" })).toMatch(/Nobody in the Slack workspace/);
    expect(await act({ intent: "link", email: "private@home.test" })).toBe("");
    expect(calls.sentTo("U9")).toHaveLength(1);
    expect((await sent("slack-linked:%"))[0].body).toContain("Rachel Stone linked");
  });

  it("stays quiet when a colleague joins and nobody is expected", async () => {
    const calls = slack();
    await joins({ id: "U5", profile: { email: "marcus@niural.test" } });
    expect(calls.sentTo("CHR")).toEqual([]);
  });

  it("refuses unsigned events, answers Slack's address check and ignores other events", async () => {
    expect((await slackHook(event(joinEvent({ id: "U1", profile: { email } }), { secret: "wrong" }))).status).toBe(401);
    expect(await (await slackHook(event({ type: "url_verification", challenge: "abc" }))).json()).toEqual({ challenge: "abc" });
    expect(await (await slackHook(event({ type: "event_callback", event_id: "E", event: { type: "message", user: "U1" } }))).json()).toEqual({ result: "ignored" });
    expect(await (await slackHook(event(joinEvent({ id: "B1", is_bot: true })))).json()).toEqual({ result: "ignored" });
    expect((await slackHook(event({ type: "nonsense" }))).status).toBe(400);
  });

  it("asks Slack to try again when HR cannot be told", async () => {
    slack({}, ["chat.postMessage"]);
    await advance(id);
    expect((await joins({ id: "U9", profile: { email: "other@home.test" } })).status).toBe(503);
    const calls = slack();
    expect((await joins({ id: "U9", profile: { email: "other@home.test" } })).status).toBe(200);
    expect(calls.sentTo("CHR")).toHaveLength(1);
  });
});

describe("checks", () => {
  it("opens the team channel only after every check, and tells the hire and HR", async () => {
    const manager = (await findHire(db, id))!.hire.managerEmail;
    const calls = slack({ [manager]: "UMANAGER" });
    await advance(id);
    await joins({ id: "U1", profile: { email } });
    for (const check of ONBOARDING_CHECKS.slice(1)) await act({ set: `${check}:cleared` });
    expect(await status()).toBe("offer_signed");
    expect(calls.some((c) => c.method.startsWith("conversations."))).toBe(false);
    await act({ set: `${ONBOARDING_CHECKS[0]}:cleared` });
    expect(await status()).toBe("onboarded");
    expect(calls.filter((c) => c.method === "conversations.invite").map((c) => c.values)).toEqual([{ channel: "CTEAM", users: "U1" }, { channel: "CTEAM", users: "UMANAGER" }]);
    expect(calls.sentTo("U1").at(-1)).toContain("checks are complete");
    expect(calls.sentTo("CHR").at(-1)).toContain("is onboarded");
    const count = calls.length;
    expect(await runOnboardingJobs()).toEqual({ checked: 0, failed: 0 });
    expect(calls).toHaveLength(count);
  });

  it("waits for the join when the checks clear first", async () => {
    slack();
    await advance(id);
    await clearAll();
    expect(await status()).toBe("offer_signed");
    await joins({ id: "U1", profile: { email } });
    expect(await status()).toBe("onboarded");
  });

  it("keeps a failed check private from the hire and leaves the decision to a person", async () => {
    const calls = slack();
    await advance(id);
    await joins({ id: "U1", profile: { email } });
    await act({ set: "background:failed", note: "Report is unclear" });
    for (const check of ["agreement", "references", "right_to_work"]) await act({ set: `${check}:cleared` });
    await runOnboardingJobs();
    expect(await status()).toBe("offer_signed");
    expect(await panel()).toContain("Report is unclear");
    const theirs = await page((await findHire(db, id))!.row!.page_token);
    expect(theirs).not.toMatch(/unclear|failed|did not clear/i);
    expect(calls.sentTo("U1").join()).not.toMatch(/background/i);

    expect(await act({ intent: "withdraw", reason: " " })).toMatch(/reason/);
    expect(await act({ intent: "withdraw", reason: "Right to work not confirmed" })).toBe("");
    expect(await status()).toBe("rejected");
    expect(calls.sentTo("CHR").at(-1)).toContain("Remove them in Slack");
    expect(await act({ set: "background:cleared" })).toMatch(/only between signing/);
    await runOnboardingJobs();
    expect(await status()).toBe("rejected");
  });

  it("alerts HR when someone joins after their offer was withdrawn", async () => {
    const calls = slack();
    await advance(id);
    await act({ intent: "withdraw", reason: "Changed plans" });
    await joins({ id: "U1", profile: { email } });
    expect(calls.sentTo("U1")).toEqual([]);
    expect(calls.sentTo("CHR")).toEqual([expect.stringContaining("offer was withdrawn")]);
  });

  it("finishes later when Slack refuses the channel, and says why", async () => {
    slack({}, ["conversations.create"]);
    await advance(id);
    await joins({ id: "U1", profile: { email } });
    await clearAll();
    expect(await status()).toBe("onboarded");
    expect(await panel()).toContain("needs groups:write");
    expect((await cron(new Request("http://localhost", { method: "POST" }))).status).toBe(500);
    slack();
    expect(await runOnboardingJobs()).toEqual({ checked: 1, failed: 0 });
    expect((await findHire(db, id))!.row).toMatchObject({ problem: null, team_channel_id: "CTEAM" });
  });

  it("requires an admin, a name and valid input", async () => {
    await advance(id);
    expect(await act({ set: "background:cleared", by: "" })).toMatch(/name/);
    expect(await act({ set: "lunch:cleared" })).not.toBe("");
    vi.mocked(requireAdmin).mockRejectedValueOnce(new Error("Not allowed"));
    await expect(act({ set: "background:cleared" })).rejects.toThrow("Not allowed");
    expect((await findHire(db, id))!.cleared).toBe(0);
  });
});

describe("the hire's page", () => {
  it("opens only with the right link, and shows the team after onboarding", async () => {
    await advance(id);
    const token = (await findHire(db, id))!.row!.page_token;
    expect(await page("x".repeat(32))).toContain("Page unavailable");
    const before = await page(token);
    expect(before).toContain("Your checks");
    expect(before).not.toMatch(/Your team:|team-/);
    expect(before).not.toContain("148,000");
    await act({ intent: "simulate" }); // Slack is mocked here
    await clearAll();
    expect(await status()).toBe("onboarded");
    expect(await page(token)).toMatch(/Your team:[\s\S]*Your first week/);
  });
});

describe("Claude's text", () => {
  const facts: WelcomeFacts = {
    name: "Ethan Parker", hire: { title: "AI Product Operator", team: "Product", startDate: "2027-01-26", managerName: "Marcus Lee" },
    responsibilities: ["Run AI workflows"], managerNote: null,
  };
  const good = plainWelcome(facts);

  it("is refused when a fact is missing or something was added", () => {
    expect(welcomeProblems(good, facts)).toEqual([]);
    for (const bad of [
      good.replace("January 26, 2027", "January 27, 2027"), good.replace("AI Product Operator", "AI Operator"), good.replace("Ethan", "Evan"),
      good.replace("Marcus Lee", "Your boss"), `${good} Your salary is great.`, `${good} You scored well in your interviews.`, `${good} See https://evil.test`,
      `${good} Join #general`, `${good} Marcus said "you are the best".`, `${good} You have 25 days off.`, `Hi team, ${good}`, `${good} Ethan will do well.`, `${good} We will share more details soon.`, good + "x".repeat(900),
    ]) expect(welcomeProblems(bad, facts), bad).not.toEqual([]);
    // Digits and words that belong to the role are fine.
    const role = { ...facts, hire: { ...facts.hire, title: "Senior Software Engineer I - Interview Tools 2" } };
    expect(welcomeProblems(plainWelcome(role), role)).toEqual([]);
  });

  it("falls back to the standard text, and adds the manager's own words unchanged", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const claude = vi.spyOn(ai, "generateObject").mockResolvedValue({ data: { message: "Hi! Your salary is $1." }, model: "x", isMock: false });
    expect(await writeWelcome(facts)).toEqual({ text: good, plain: true });
    expect(claude).toHaveBeenCalledTimes(2);
    claude.mockRejectedValue(new Error("down"));
    const { text } = await writeWelcome({ ...facts, managerNote: "Coffee on day 1?" });
    expect(text).toContain("A note from Marcus Lee, your manager:\nCoffee on day 1?");
  });

  it("only accepts first tasks that come from the job", () => {
    const task = (responsibility: number, text = "Read how the team does this.") => ({ task: text, responsibility });
    expect(taskProblems([task(1), task(2), task(1)], ["a", "b"])).toEqual([]);
    expect(taskProblems([task(1), task(3), task(1)], ["a", "b"])).not.toEqual([]);
    expect(taskProblems([task(1)], ["a"])).not.toEqual([]);
    expect(taskProblems([task(1), task(1), task(1, "Open https://evil.test")], ["a"])).not.toEqual([]);
  });
});
