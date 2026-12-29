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
import { onboardingDetails } from "@/features/onboarding/panel";
import { findHire } from "@/features/onboarding/store";
import { accept } from "@/features/offer/actions";
import { plainWelcome, taskProblems, welcomeProblems, writeFirstTasks, writeWelcome, type WelcomeFacts } from "@/features/onboarding/welcome";
import { headers } from "next/headers";
import * as ai from "@/lib/adapters/ai";
import { requireAdmin } from "@/lib/auth";
import { hmacSha256 } from "@/lib/crypto";
import { migrate, openLocal, type Db } from "@/lib/db";
import { ONBOARDING_CHECKS } from "@/lib/status";
import { seedDemo } from "./helpers/demo";

const KEYS = ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "ANTHROPIC_API_KEY", "GOOGLE_CLIENT_ID", "SLACK_BOT_TOKEN", "SLACK_HR_CHANNEL", "SLACK_INVITE_LINK", "DEMO_INBOX", "CRON_SECRET"];
const id = "00000000-0000-4000-8000-000000000208"; // signed, not onboarded
const waiting = "00000000-0000-4000-8000-000000000207"; // offer sent, not signed

const second = "00000000-0000-4000-8000-000000000999"; // the same person's application for another job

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
  await db.query("delete from applications where id = $1", [second]);
  await db.query("update applications set status = 'offer_signed' where id = $1", [id]);
  vi.stubGlobal("__db", Promise.resolve(db));
  email = (await findHire(db, id))!.email;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Answers Slack's API. Unknown methods fail, so nothing is called by surprise. */
function slack(members: Record<string, string | { id: string; updated: number; deleted?: boolean }> = {}, broken: string[] = [], refuses: (values: Record<string, string>) => boolean = () => false) {
  vi.stubEnv("SLACK_BOT_TOKEN", "test");
  vi.stubEnv("SLACK_HR_CHANNEL", "CHR");
  vi.stubEnv("SLACK_INVITE_LINK", "https://join.slack.com/t/x/shared_invite/y");
  const calls: { method: string; values: Record<string, string> }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const method = String(url).split("/").pop()!;
    if (String(url).includes("googleapis.com")) { calls.push({ method: `gmail.${method}`, values: {} }); return Response.json({ access_token: "x", expires_in: 3600, id: "1" }); }
    const values = Object.fromEntries(init.body as URLSearchParams) as Record<string, string>;
    calls.push({ method, values });
    if (method === "chat.postMessage" && refuses(values)) return Response.json({ ok: false, error: "channel_not_found" });
    if (broken.includes(method)) return Response.json({ ok: false, error: "missing_scope", needed: "groups:write" });
    if (method === "users.lookupByEmail") {
      const member = members[values.email];
      // Just joined, unless the test says otherwise.
      return Response.json(member ? { ok: true, user: typeof member === "string" ? { id: member, updated: Math.ceil(Date.now() / 1000) } : member } : { ok: false, error: "users_not_found" });
    }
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
const panel = async () => renderToStaticMarkup(await onboardingDetails(id) as React.ReactElement);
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

  it("starts when the candidate signs", async () => {
    const [offer] = await db.query<{ sign_token: string; letter_hash: string; full_name: string }>(
      "select o.sign_token, o.letter_hash, c.full_name from offers o join applications a on a.id = o.application_id join candidates c on c.id = a.candidate_id where a.id = $1", [waiting]);
    vi.mocked(headers).mockResolvedValue(new Headers({ "x-forwarded-for": "203.0.113.9" }) as never);
    const form = new FormData();
    form.set("signature", offer.full_name);
    form.set("consent", "on");
    expect(await accept(offer.sign_token, offer.letter_hash, form)).toBe("");
    expect(await status(waiting)).toBe("offer_signed");
    expect(await sent(`slack-invite:${waiting}`)).toHaveLength(1);
    // Out of the way of the other tests.
    await db.query("update applications set status = 'screened' where id = $1", [waiting]);
  });

  it("holds the real email until Slack is connected, and does not count a mocked invite or join", async () => {
    await advance(id);
    await act({ intent: "simulate" });
    expect((await findHire(db, id))!.row!.joined_at).not.toBeNull();
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "x");
    const calls = slack();
    expect(await advance(id)).toBe(true);
    expect(calls.filter((c) => c.method === "gmail.send")).toHaveLength(1);
    expect((await findHire(db, id))!.row).toMatchObject({ joined_at: null, slack_user_id: null });
    await runOnboardingJobs();
    expect(calls.filter((c) => c.method === "gmail.send")).toHaveLength(1);

    await db.query("delete from messages where application_id = $1", [id]);
    await db.query("delete from onboarding where application_id = $1", [id]);
    vi.stubEnv("SLACK_BOT_TOKEN", "");
    expect(await advance(id)).toBe(false);
    expect(calls.filter((c) => c.method === "gmail.send")).toHaveLength(1);
    expect(await panel()).toContain("Slack is not connected yet");
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "");
  });

  it("sends the real invite, and opens the real channel, for someone who was onboarded while everything was mocked", async () => {
    await advance(id);
    await act({ intent: "simulate" });
    await clearAll();
    expect(await status()).toBe("onboarded");
    expect(await runOnboardingJobs()).toEqual({ checked: 0, failed: 0 });
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "x");
    const calls = slack();
    await runOnboardingJobs();
    await runOnboardingJobs();
    expect(calls.filter((c) => c.method === "gmail.send")).toHaveLength(1);
    expect(calls.map((c) => c.method)).not.toContain("conversations.invite");
    expect((await findHire(db, id))!.row).toMatchObject({ joined_at: null, team_added_at: null, problem: null });
    expect(await panel()).toContain("Team access opens after");

    await joins({ id: "U1", profile: { email } });
    expect(calls.filter((c) => c.method === "conversations.invite").map((c) => c.values)).toEqual([{ channel: "CTEAM", users: "U1" }]);
    expect(calls.sentTo("U1")).toHaveLength(2);
    expect(calls.sentTo("CHR").filter((text) => text.includes("is onboarded"))).toHaveLength(1);
    expect(await runOnboardingJobs()).toEqual({ checked: 0, failed: 0 });
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"]) vi.stubEnv(key, "");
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

/** The same candidate signs for a second job. */
async function addSecond(state: string) {
  await db.query(
    `insert into applications (id, candidate_id, job_id, status, linkedin_url, resume_path, resume_filename, resume_mime)
     select $1, a.candidate_id, (select id from jobs where id <> a.job_id order by id limit 1), $3, linkedin_url, resume_path, resume_filename, resume_mime from applications a where a.id = $2`, [second, id, state]);
  await db.query(
    `insert into offers (application_id, status, terms, letter_text, letter_hash, sign_token, reviewed_by, reviewed_at, sent_at, signed_at, signature_name, signer_ip)
     select $1, status, terms, letter_text, letter_hash, 'second-token', reviewed_by, reviewed_at, sent_at, signed_at, signature_name, signer_ip from offers where application_id = $2 and status = 'signed'`, [second, id]);
}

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

  it("does not call an account from before the signature a join, and lets HR link it", async () => {
    const day = 86_400;
    const now = Math.ceil(Date.now() / 1000);
    const members = { [email]: { id: "U1", updated: now - day } };
    const calls = slack(members);
    await advance(id);
    await runOnboardingJobs();
    expect(await sent("slack-invite:%")).toHaveLength(1);
    expect((await findHire(db, id))!.row).toMatchObject({ joined_at: null, slack_user_id: null, hr_notified_at: null, problem: null });
    expect(calls.sentTo("U1")).toEqual([]);
    expect(calls.sentTo("CHR")).toHaveLength(1);
    expect(calls.sentTo("CHR")[0]).toContain("already had a Slack account before they signed");

    // Someone edits the old account's profile. That is no join either.
    members[email].updated = now + 60;
    await runOnboardingJobs();
    expect((await findHire(db, id))!.row!.joined_at).toBeNull();
    expect(calls.sentTo("CHR")).toHaveLength(1);

    expect(await act({ intent: "link", email })).toBe("");
    expect((await findHire(db, id))!.row).toMatchObject({ slack_user_id: "U1" });
    expect(calls.sentTo("U1")).toHaveLength(1);
  });

  it("ignores a deactivated account, and still sees the real join", async () => {
    const calls = slack({ [email]: { id: "U1", updated: Math.ceil(Date.now() / 1000) + 60, deleted: true } });
    await advance(id);
    expect((await findHire(db, id))!.row!.joined_at).toBeNull();
    expect(calls.sentTo("CHR")).toEqual([]);
    await joins({ id: "U2", profile: { email } });
    expect((await findHire(db, id))!.row).toMatchObject({ slack_user_id: "U2" });
    expect(calls.sentTo("CHR")[0]).toContain("joined Slack");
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

  it("does not call a known hire a stranger while someone else is expected", async () => {
    const calls = slack();
    await advance(id);
    await joins({ id: "U1", profile: { email } });
    await addSecond("offer_signed");
    await advance(second);
    await db.query("update onboarding set invited_email = 'someone.else@home.test' where application_id = $1", [second]);
    await joins({ id: "U1", profile: { email } }, "Ev2");
    expect(calls.sentTo("CHR").join()).not.toContain("matches no new hire");
  });

  it("lets a person's new application take over the account of their withdrawn one, but not of an active one", async () => {
    const calls = slack({ [email]: "U1" });
    await advance(id);
    expect((await findHire(db, id))!.row!.slack_user_id).toBe("U1");
    await addSecond("offer_signed");
    expect(await advance(second)).toBe(false);
    expect((await findHire(db, second))!.row!.problem).toContain("already belongs to another active application");
    await act({ intent: "withdraw", reason: "Chose the other role" });
    expect(await advance(second)).toBe(true);
    expect((await findHire(db, second))!.row!.slack_user_id).toBe("U1");
    await runOnboardingJobs();
    // They are staying, so HR never hears that the account should go.
    expect(calls.sentTo("CHR").join()).not.toMatch(/[Rr]emove/);
  });

  it("does not look for a withdrawn person who joined for another job", async () => {
    const members: Record<string, string> = {};
    const calls = slack(members);
    await advance(id);
    await addSecond("offer_signed");
    await act({ intent: "withdraw", reason: "Chose the other role" });
    members[email] = "U1";
    await advance(second);
    await runOnboardingJobs();
    expect((await findHire(db, second))!.row!.slack_user_id).toBe("U1");
    expect((await findHire(db, id))!.row).toMatchObject({ slack_user_id: null, problem: null });
    expect(calls.sentTo("CHR").join()).not.toMatch(/[Rr]emove/);
  });

  it("takes the reminder back when they sign for another job after it", async () => {
    const members: Parameters<typeof slack>[0] = { [email]: "U1" };
    const calls = slack(members);
    await advance(id);
    await act({ intent: "withdraw", reason: "Changed plans" });
    expect(calls.sentTo("CHR").at(-1)).toContain("Remove them");
    // The account is older than the new signature, but we know that it is theirs.
    members[email] = { id: "U1", updated: Math.ceil(Date.now() / 1000) - 86_400 };
    await addSecond("offer_signed");
    await advance(second);
    await runOnboardingJobs();
    expect((await findHire(db, second))!.row!.slack_user_id).toBe("U1");
    expect(calls.sentTo("CHR").filter((text) => text.includes("Do not remove"))).toHaveLength(1);
    expect(calls.sentTo("CHR").filter((text) => text.includes("Remove them"))).toHaveLength(1);
  });

  it("asks HR to compare the accounts when the other job uses a different one", async () => {
    const calls = slack();
    await advance(id);
    await joins({ id: "U1", profile: { email } });
    await addSecond("offer_signed");
    await advance(second);
    await db.query("update onboarding set slack_user_id = 'U2', joined_at = now() where application_id = $1", [second]);
    await act({ intent: "withdraw", reason: "Chose the other role" });
    expect(calls.sentTo("CHR").at(-1)).toContain("Compare both profiles");
    expect(calls.sentTo("CHR").join()).not.toContain("Remove them");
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
    expect(calls.sentTo("CHR")).toEqual([expect.stringContaining("was withdrawn, but they are in Slack")]);
  });

  it("tells HR to remove someone, whichever comes first: the withdrawal or the join", async () => {
    for (const order of [0, 1]) {
      const calls = slack();
      await advance(id);
      const both = [() => joins({ id: "U1", profile: { email } }, `Race${order}`), () => act({ intent: "withdraw", reason: "Changed plans" })];
      await Promise.all((order ? both.reverse() : both).map((run) => run()));
      await runOnboardingJobs();
      expect(calls.sentTo("CHR").filter((text) => text.includes("Remove them"))).toHaveLength(1);
      for (const table of ["onboarding", "messages"]) await db.query(`delete from ${table} where application_id = $1`, [id]);
      await db.query("update applications set status = 'offer_signed' where id = $1", [id]);
    }
  });

  it("keeps trying to tell HR about a removal, and shows it on the profile", async () => {
    slack();
    await advance(id);
    await joins({ id: "U1", profile: { email } });
    slack({}, ["chat.postMessage"]);
    await act({ intent: "withdraw", reason: "Changed plans" });
    expect(await panel()).toMatch(/HR was not told about their Slack account[\s\S]*has to remove them in Slack/);
    const calls = slack();
    await runOnboardingJobs();
    await runOnboardingJobs();
    expect(calls.sentTo("CHR")).toEqual([expect.stringContaining("Remove them")]);
    expect((await findHire(db, id))!.row!.problem).toBeNull();
  });

  it.each([["welcome", "Your onboarding page has"], ["HR join notice", "joined Slack. Role"], ["final message", "checks are complete, so"], ["final HR notice", "is onboarded"]])(
    "sends the %s later when only that message failed", async (_name, words) => {
      slack({}, [], ({ text }) => text.includes(words));
      await advance(id);
      await clearAll();
      await joins({ id: "U1", profile: { email } });
      expect(await status()).toBe("onboarded");
      const calls = slack();
      await runOnboardingJobs();
      expect([...calls.sentTo("U1"), ...calls.sentTo("CHR")].filter((text) => text.includes(words))).toHaveLength(1);
      expect(await runOnboardingJobs()).toEqual({ checked: 0, failed: 0 });
    });

  it("finishes later when Slack refuses the channel, and says why", async () => {
    slack({}, ["conversations.create"]);
    await advance(id);
    await joins({ id: "U1", profile: { email } });
    await clearAll();
    expect(await status()).toBe("onboarded");
    expect(await panel()).toContain("needs groups:write");
    const theirs = await page((await findHire(db, id))!.row!.page_token);
    expect(theirs).toContain("channel opens soon");
    expect(theirs).not.toMatch(/channel is open|Your team:/);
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

describe("first-week tasks", () => {
  it("still work when they were saved as a plain list", async () => {
    await advance(id);
    await act({ intent: "simulate" });
    await clearAll();
    await db.query(`update onboarding set first_tasks = '["Read the handbook"]' where application_id = $1`, [id]);
    expect(await panel()).toContain("Read the handbook");
    expect(await page((await findHire(db, id))!.row!.page_token)).toContain("Read the handbook");
    expect(await act({ intent: "tasks", tasks: "Meet the team" })).toBe("");
    expect((await findHire(db, id))!.row!.first_tasks).toMatchObject({ tasks: [{ task: "Meet the team" }], suggested: [{ task: "Read the handbook", source: null }] });
  });

  it("can be changed by a person, and keeps what was suggested", async () => {
    await advance(id);
    await act({ intent: "simulate" });
    await clearAll();
    const suggested = (await findHire(db, id))!.row!.first_tasks!.tasks;
    expect(await panel()).toContain("From the job post");
    expect(await act({ intent: "tasks", tasks: " \n " })).toMatch(/one to seven/);
    expect(await act({ intent: "tasks", tasks: `${suggested[0].task}\nMeet the design team` })).toBe("");
    const { row } = (await findHire(db, id))!;
    expect(row!.first_tasks).toMatchObject({ tasks: [suggested[0], { task: "Meet the design team", source: null }], edited_by: "Rachel Stone", suggested });
    const theirs = await page(row!.page_token);
    expect(theirs).toContain("Meet the design team");
    expect(theirs).not.toContain("From the job post");
  });
});

it("has no check button that Enter in a text field could press", async () => {
  await advance(id);
  const html = await panel();
  const form = html.slice(html.lastIndexOf("<form", html.indexOf('name="set"')));
  expect(form.match(/<button[^>]*>/)![0]).toMatch(/disabled/);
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

  it("is refused when it asks for documents or says that they are approved", () => {
    for (const bad of ["You are fully approved.", "Send your passport to HR in Slack.", "Please share your bank details.", "You are all set."])
      expect(welcomeProblems(`${good} ${bad}`, facts), bad).not.toEqual([]);
    expect(welcomeProblems(`${good} You help with document processing.`, facts)).toEqual([]);
  });

  it("is refused when the second check finds a problem or cannot run", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const message = good.replace("welcome to Niural!", "welcome to Niural! Lunch is free every day.");
    const answer = (data: object) => ({ data, model: "x", isMock: false }) as never;
    const claude = vi.spyOn(ai, "generateObject").mockImplementation(async ({ system }) =>
      answer(system.startsWith("You check") ? { problems: [{ quote: "Lunch is free every day.", reason: "Not in the facts" }] } : { message }));
    expect((await writeWelcome(facts)).plain).toBe(true);
    claude.mockImplementation(async ({ system }) => { if (system.startsWith("You check")) throw new Error("down"); return answer({ message }); });
    expect((await writeWelcome(facts)).plain).toBe(true);
    claude.mockImplementation(async ({ system }) => answer(system.startsWith("You check") ? { problems: [] } : { message }));
    expect(await writeWelcome(facts)).toEqual({ text: message, plain: false });
  });

  it("only accepts first tasks that are safe and come from the job", async () => {
    const job = ["Build internal dashboards for the operations team", "Document each workflow with its owner"];
    const task = (responsibility: number, text: string) => ({ task: text, responsibility });
    const fine = [task(1, "Read how two internal dashboards were built."), task(2, "Shadow a colleague and list the steps of their workflow."), task(1, "Ask the operations team which numbers they check daily.")];
    expect(taskProblems(fine, job)).toEqual([]);
    for (const [i, bad] of [
      task(1, "Deploy changes to production."), task(3, "Read about internal dashboards."), task(2, "Water the plants."),
      task(1, "Open https://evil.test and read the dashboards"), task(2, "Send your passport to the workflow owner."), fine[0],
    ].entries()) expect(taskProblems([...fine, bad], job), String(i)).not.toEqual([]);
    expect(taskProblems(fine.slice(0, 2), job)).not.toEqual([]);
    // Ordinary work that the first word lists refused.
    expect(taskProblems([...fine.slice(1), task(1, "Read the deployment notes of one of the dashboards.")], job)).toEqual([]);
    expect(taskProblems([1, 2, 3].map((n) => task(1, `Read how REST API number ${"abc"[n - 1]} works.`)), ["Design REST APIs"])).toEqual([]);

    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(ai, "generateObject").mockResolvedValue({ data: { tasks: [1, 1, 1].map((n) => task(n, "Deploy changes to production.")) }, model: "x", isMock: false });
    expect(await writeFirstTasks("Operator", job)).toBeNull();
  });
});
