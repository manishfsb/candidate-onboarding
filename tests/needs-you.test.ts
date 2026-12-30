import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", async (original) => ({ ...(await original<object>()), getDb: async () => get.db }));

import { POST } from "@/app/api/cron/needs-you/route";
import { ageOf } from "@/features/dashboard/relative";
import { foldRows, needsYou, type Waiting } from "@/features/needs-you";
import { digestText, problemWith, sendDigest, whereToStart } from "@/features/needs-you/digest";
import type { Facts, InterviewFacts } from "@/features/needs-you/facts";
import { findNeeds, type Need } from "@/features/needs-you/rules";
import { ADMIN } from "@/features/signin/people";
import * as ai from "@/lib/adapters/ai";
import { migrate, openLocal, type Db } from "@/lib/db";
import { STATUSES } from "@/lib/status";
import { seedDemo } from "./helpers/demo";

const now = new Date("2026-12-28T15:00:00Z"); // 10:00 in New York
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);

const interview = (over: Partial<InterviewFacts> = {}): InterviewFacts => ({
  id: "i1", application_id: "a1", round: 1, interviewer_id: "v1", status: "completed", interviewer: "Rachel Stone", created_at: ago(200), offered_at: ago(190), nudge_sent_at: null,
  candidate_rsvp: "accepted", attention: null, attention_at: null, requests: [], not_held_at: null, decision_summary: null, starts_at: ago(100), ends_at: ago(99),
  move_open: false, recommendation: "hire", strong: false, feedback_at: ago(98), checked: true, settled_at: ago(98), reminded_at: null, broken: [], ...over,
});
/** A booked interview that nobody has given feedback on. */
const noFeedback = { status: "confirmed", recommendation: null, strong: null, feedback_at: null, checked: false, settled_at: null } as const;
const person = (over: Partial<Facts> = {}): Facts => ({
  id: "a1", name: "Ethan Parker", phone: null, job: "AI Product Operator", status: "in_interview", stage_since: ago(200), cleared: false, rounds_needed: 3,
  screening_state: "done", screening_error: null, screening_started_at: ago(300), score: 87, threshold: 60, held: null, interviews: [], offer: null, onboarding: null, checks: {}, unsent: [], ...over,
});
const kinds = (p: Partial<Facts>) => findNeeds(person(p), now).map((n) => `${n.group}:${n.kind}${n.urgent ? "!" : ""}`);
const request = { token: "t", name: "Marcus Lee", email: "marcus.lee@example.com" };
const offer = (over: Partial<NonNullable<Facts["offer"]>> = {}): Facts["offer"] => ({
  application_id: "a1", status: "draft", terms: { start_date: "2027-01-26" }, has_letter: true, created_at: ago(2), sent_at: null, signed_at: null, reminded_at: null, ...over,
});

describe("who is on the list", () => {
  it("lists missing feedback after a day, and hands it to the recruiter when the reminder did not help", () => {
    expect(kinds({ interviews: [interview({ ...noFeedback, ends_at: ago(23) })] })).toEqual([]);
    expect(kinds({ interviews: [interview({ ...noFeedback, ends_at: ago(25) })] })).toEqual(["others:feedback"]);
    expect(kinds({ interviews: [interview({ ...noFeedback, ends_at: ago(60), reminded_at: ago(10) })] })).toEqual(["others:feedback"]);
    expect(kinds({ interviews: [interview({ ...noFeedback, ends_at: ago(60), reminded_at: ago(25) })] })).toEqual(["you:feedback"]);
  });

  it("shows Claude's reason without the codes of its sources", () => {
    const decision_summary = { action: "another_interview", action_reason: "S10 leaves payroll open.", is_mock: false } as InterviewFacts["decision_summary"];
    const shown = JSON.stringify(findNeeds(person({ interviews: [interview({ decision_summary })] }), now));
    expect(shown).toContain("An earlier note leaves payroll open.");
    expect(shown).not.toContain("S10");
  });

  it("counts from the end of the interview, not from the start of the stage", () => {
    expect(findNeeds(person({ interviews: [interview({ ...noFeedback, ends_at: ago(30) })] }), now)[0].since).toEqual(ago(30));
  });

  it("leaves someone alone whose interview is booked, however long they have been in the stage", () => {
    expect(kinds({ interviews: [interview({ ...noFeedback, starts_at: ago(-100), ends_at: ago(-101) })] })).toEqual([]);
  });

  it("warns when an invite is unanswered the day before", () => {
    const soon = { ...noFeedback, starts_at: ago(-5), ends_at: ago(-6) };
    expect(kinds({ interviews: [interview({ ...soon, candidate_rsvp: "needs_action" })] })).toEqual(["others:invite!"]);
    expect(kinds({ interviews: [interview({ ...soon, candidate_rsvp: "declined" })] })).toEqual(["others:invite!"]);
    expect(kinds({ interviews: [interview(soon)] })).toEqual([]);
    // The last one says it already.
    expect(kinds({ interviews: [interview({ ...soon, candidate_rsvp: "declined", attention: "Ethan Parker declined the calendar invite. Suggested: ask why.", attention_at: ago(1) })] })).toEqual(["you:notice"]);
  });

  it("drops a request for an adjustment once the recruiter's own interview is booked", () => {
    const text = "Ethan Parker needs an adjustment for the interview. Suggested: agree with them what to arrange before the interview.";
    type Message = InterviewFacts["requests"][number];
    const note = (over: object = {}, reading: object = {}) => ({
      id: "r1", from: "candidate", at: ago(5).toISOString(), text: "I am hard of hearing", done: true, proposed: [], needs_person: text,
      reading: { kind: "accommodation", confidence: "high", problem: null, quote: "hard of hearing", limits: null, ...reading }, ...over,
    }) as unknown as Message;
    const pick = { id: "p1", from: "candidate", at: ago(4).toISOString(), text: "", done: true, picked: true, proposed: [ago(-30).toISOString()], reading: null } as unknown as Message;
    const booked = { ...noFeedback, interviewer: "Dana Ellis", interviewer_id: ADMIN.id, starts_at: ago(-30), ends_at: ago(-31), attention: text, attention_at: ago(1) };
    const needs = (over: Partial<InterviewFacts>) => findNeeds(person({ interviews: [interview({ ...booked, requests: [note(), pick], ...over })] }), now);
    const list = (over: Partial<InterviewFacts>) => needs(over).map((n) => n.kind);
    expect(list({})).toEqual([]);
    // Not booked yet, or someone else interviews and only knows that something has to be arranged, also in the first round.
    expect(list({ status: "awaiting_interviewer", starts_at: null, ends_at: null })).toContain("notice");
    expect(list({ interviewer_id: "v1" })).toEqual(["notice"]);
    // Written after the times were sent, so the email with the times did not have it.
    expect(list({ requests: [pick, note()] })).toEqual(["notice"]);
    // Claude was not sure, so the email did not have it either. It keeps its own waiting time next to a newer, settled message.
    expect(list({ requests: [note({}, { confidence: "low" }), pick] })).toEqual(["notice"]);
    expect(needs({ requests: [note({ at: ago(50).toISOString() }, { confidence: "low" }), note({ id: "r2" }), pick] })).toMatchObject([{ kind: "notice", since: ago(50) }]);
    // Anything else stays.
    expect(list({ requests: [note({ needs_person: "Ethan Parker asked a question." }, { kind: "question" }), pick], attention: null })).toEqual(["notice"]);
    expect(list({ attention: "Ethan Parker declined the calendar invite." })).toEqual(["notice"]);
  });

  it("shows a scheduling notice at once, with its suggestion apart", () => {
    const [need] = findNeeds(person({ interviews: [interview({ ...noFeedback, status: "awaiting_candidate", starts_at: null, ends_at: null, attention: "Ethan Parker asked for a step-free room. Suggested: reply by email", attention_at: ago(1) })] }), now);
    expect(need).toMatchObject({ kind: "notice", text: "Ethan Parker asked for a step-free room.", suggestion: "Reply by email.", section: "scheduling" });
  });

  it("keeps every unanswered message, and ignores a retry that just started", () => {
    const message = { id: "r", from: "candidate" as const, text: "", at: ago(3).toISOString(), done: true, reading: null, model: null, is_mock: false, outcome: null, proposed: [], needs_person: "They have a question. Suggested: reply." };
    const waiting = { ...noFeedback, status: "awaiting_candidate", starts_at: null, ends_at: null } as const;
    expect(kinds({ interviews: [interview({ ...waiting, requests: [message], attention: "Another thing.", attention_at: ago(1) })] })).toEqual(["you:notice", "you:notice"]);
    expect(kinds({ interviews: [interview({ ...waiting, offered_at: ago(2), attention: "The app could not finish a step and will try again: 503", attention_at: ago(0.2) })] })).toEqual([]);
  });

  it("says when nothing is being arranged", () => {
    expect(kinds({ status: "shortlisted", stage_since: ago(0.5) })).toEqual([]);
    expect(kinds({ status: "shortlisted", stage_since: ago(2) })).toEqual(["you:not_invited"]);
    expect(kinds({})).toEqual(["you:not_invited"]);
  });

  it("waits a day for the candidate and says if they were reminded", () => {
    const waiting = { ...noFeedback, status: "awaiting_candidate", starts_at: null, ends_at: null } as const;
    expect(kinds({ status: "shortlisted", interviews: [interview({ ...waiting, offered_at: ago(20) })] })).toEqual([]);
    expect(kinds({ status: "shortlisted", interviews: [interview({ ...waiting, offered_at: ago(30) })] })).toEqual(["others:choose_time"]);
    expect(findNeeds(person({ interviews: [interview({ ...waiting, offered_at: ago(60), nudge_sent_at: ago(12) })] }), now)[0]).toMatchObject({ group: "others", reminded: ago(12), call: true, suggestion: expect.not.stringMatching(/new times/) });
    // The notice that was saved before the wording changed is replaced too.
    const ignored = { ...waiting, offered_at: ago(100), nudge_sent_at: ago(50), attention_at: ago(2) };
    for (const todo of ["call them, send new times, or cancel.", "call them to check that the email arrived and the link opens."])
      expect(findNeeds(person({ interviews: [interview({ ...ignored, attention: `Ethan Parker has not answered the invitation or the reminder. Their times are still held. Suggested: ${todo}` })] }), now))
        .toMatchObject([{ kind: "notice", group: "you", reminded: ago(50), call: true, suggestion: expect.not.stringMatching(/new times/) }]);
  });

  it("shows a next round that is on hold, with the answer that stopped it", () => {
    const [need] = findNeeds(person({ interviews: [interview({ recommendation: "no_hire", strong: true })] }), now);
    expect(need).toMatchObject({ kind: "round_on_hold", group: "you" });
    expect(need.text).toContain("“Strong no”");
  });

  it("asks for a decision when every round is finished", () => {
    const rounds = [1, 2, 3].map((round) => interview({ id: `i${round}`, round, strong: true }));
    expect(kinds({ interviews: rounds, cleared: true })).toEqual(["you:decide!"]);
    const mixed = findNeeds(person({ interviews: [rounds[0], rounds[1], interview({ round: 3, recommendation: "no_hire" })] }), now);
    expect(mixed[0].text).toContain("Strong yes, Strong yes, No");
    // Flagged words come first.
    expect(kinds({ interviews: [rounds[0], rounds[1], interview({ round: 3, settled_at: null })] })).toEqual(["others:wording"]);
  });

  it("follows the offer from the manager to the signature", () => {
    const interviews = [1, 2, 3].map((round) => interview({ round }));
    expect(kinds({ interviews, offer: offer({ has_letter: false, terms: { request: { ...request, sent_at: ago(5).toISOString() } } }) })).toEqual([]);
    expect(kinds({ interviews, offer: offer({ has_letter: false, terms: { request: { ...request, sent_at: ago(30).toISOString() } } }) })).toEqual(["others:offer_terms"]);
    expect(kinds({ interviews, offer: offer({ has_letter: false, terms: { request: { ...request, sent_at: ago(15 * 24).toISOString() } } }) })).toEqual(["you:offer_terms"]);
    // The app reminds them first. The recruiter is asked only when that did not help.
    const reminded = (hours: number) => kinds({ interviews, offer: offer({ has_letter: false, reminded_at: ago(hours), terms: { request: { ...request, sent_at: ago(24 + hours).toISOString() } } }) });
    expect(reminded(2)).toEqual(["others:offer_terms"]);
    expect(reminded(25)).toEqual(["you:offer_terms"]);
    expect(kinds({ interviews, offer: offer({ created_at: ago(30) }) })).toEqual(["you:offer_draft"]);
    const sent = (hours: number) => kinds({ status: "offer", interviews, offer: offer({ status: "sent", sent_at: ago(hours) }) });
    expect(sent(5)).toEqual([]);
    expect(sent(6.9 * 24)).toEqual([]); // time to think
    expect(sent(7 * 24)).toEqual(["others:offer_unsigned"]);
    // The start date closes the link sooner than the usual 14 days.
    expect(kinds({ status: "offer", interviews, offer: offer({ status: "sent", sent_at: ago(5), terms: { start_date: "2026-12-29" } }) })).toEqual(["others:offer_unsigned!"]);
    expect(kinds({ status: "offer", offer: offer({ status: "sent", sent_at: ago(30) }), unsent: [{ kind: "offer", channel: "email", status: "failed", subject: "Your offer", attempted_at: ago(30) }] })).toEqual(["you:message_failed"]);
    expect(sent(12 * 24)).toEqual(["others:offer_unsigned!"]);
    expect(sent(15 * 24)).toEqual(["you:offer_expired!"]);
  });

  it("watches the checks between signing and the first day", () => {
    const signed = (start_date: string, hours: number, more: Partial<Facts> = {}) =>
      kinds({ status: "offer_signed", offer: offer({ status: "signed", signed_at: ago(hours), sent_at: ago(hours + 5), terms: { start_date } }), ...more });
    expect(signed("2027-01-26", 5)).toEqual([]);
    expect(signed("2027-01-26", 30)).toEqual(["you:checks_open"]);
    expect(signed("2026-12-30", 5)).toEqual(["you:checks_open!"]);
    expect(signed("2027-01-26", 5, { checks: { background: "failed" } })).toEqual(["you:check_failed!"]);
    const row = { application_id: "a1", problem: null, created_at: ago(30), invite_sent_at: ago(30), joined_at: null };
    expect(signed("2027-01-26", 5, { onboarding: row })).toEqual(["others:join_slack"]);
    expect(signed("2027-01-26", 5, { onboarding: { ...row, problem: "The Slack invite was not sent: 500." } })).toEqual(["you:onboarding_problem!"]);
  });

  it("reports failed screening, failed steps and emails that never left", () => {
    expect(kinds({ status: "applied", screening_state: "failed", screening_error: "The resume has no readable text", stage_since: ago(1) })).toEqual(["you:screening_failed"]);
    expect(kinds({ status: "applied", screening_state: "pending", screening_started_at: null, stage_since: ago(0.5) })).toEqual([]);
    expect(kinds({ status: "applied", screening_state: "running", screening_started_at: ago(2) })).toEqual(["you:screening_failed"]);
    expect(kinds({ status: "screened", stage_since: ago(5), unsent: [{ kind: "application-confirmation", channel: "email", status: "failed", subject: "Thank you", attempted_at: ago(5) }] })).toEqual(["you:message_failed", "you:below_threshold"]);
    expect(kinds({ interviews: [interview({ broken: ["summary", "ask"] })] })).toEqual(["you:round_on_hold", "you:step_failed"]);
  });

  it("lists someone below the threshold right after the screening, and counts them with the others", () => {
    const screened = (id: string, hours: number) => person({ id, status: "screened", score: 58, stage_since: ago(hours) });
    expect(findNeeds(screened("new", 0.01), now)).toMatchObject([{ kind: "below_threshold", group: "you", text: "Scored 58, below the 60 needed. Nobody has decided yet." }]);
    const list = [110, 109, 108, 107, 0.01].map((hours, n): Waiting => ({
      id: `p${n}`, name: `Person ${n}`, phone: null, job: "Any", stage: "Screened", stageSince: ago(hours), needs: findNeeds(screened(`p${n}`, hours), now) as Waiting["needs"] }));
    expect(foldRows(list)).toMatchObject([{ text: "5 people are in Screened, and nobody has decided yet." }]);
  });

  it("asks at once for a person when a resume was held, whatever the score", () => {
    const held = "the resume contains text that a reader cannot see";
    const [need, ...rest] = findNeeds(person({ status: "screened", stage_since: ago(0.1), held }), now);
    expect(rest).toEqual([]);
    expect(need).toMatchObject({ kind: "resume_held", group: "you", text: `Scored 87, enough for the 60 needed. Not decided by the app, because ${held}.`, suggestion: "Read the resume yourself, then shortlist or reject." });
    expect(findNeeds(person({ status: "screened", stage_since: ago(30), held, score: 20 }), now)).toMatchObject([{ kind: "resume_held", text: expect.stringContaining("below the 60 needed") }]);
    // Once a person has moved them on, the usual rules apply.
    expect(kinds({ status: "shortlisted", stage_since: ago(0.5), held: null })).toEqual([]);
  });

  it("never loses anyone: a day without news and without a booking is always on the list", () => {
    const states: Partial<InterviewFacts>[] = [{}, { ...noFeedback }, { ...noFeedback, status: "completed" }, { settled_at: null }, { settled_at: null, checked: false },
      { ...noFeedback, status: "awaiting_candidate", starts_at: null, ends_at: null }, { ...noFeedback, status: "awaiting_candidate", offered_at: null, starts_at: null, ends_at: null },
      { ...noFeedback, status: "awaiting_interviewer", starts_at: null, ends_at: null }, { ...noFeedback, not_held_at: ago(50) }];
    const offers = [null, offer({ created_at: ago(50) }), offer({ has_letter: false, created_at: ago(50), terms: {} }), offer({ status: "sent", created_at: ago(55), sent_at: ago(50) }), offer({ status: "signed", created_at: ago(65), sent_at: ago(60), signed_at: ago(50) })];
    let seen = 0;
    for (const status of STATUSES.filter((s) => !["onboarded", "rejected", "withdrawn"].includes(s)))
      for (const screening_state of ["pending", "running", "done", "failed"] as const)
        for (const o of offers)
          for (const rounds of [[], ...states.map((s) => [interview(s)]), ...states.map((s) => [interview(), interview({ ...s, round: 2 }), interview({ ...s, round: 3 })])]) {
            // Someone with an open offer has time to think. That has its own test.
            if (status === "offer" && o?.status === "sent") continue;
            seen++;
            expect(findNeeds(person({ status, screening_state, offer: o, interviews: rounds }), now).length, JSON.stringify({ status, screening_state, o, rounds })).toBeGreaterThan(0);
          }
    expect(seen).toBeGreaterThan(2000);
    expect(kinds({ status: "rejected" })).toEqual([]);
    expect(kinds({ status: "onboarded" })).toEqual([]);
  });
});

const need = (over: Partial<Need> = {}): Need => ({ kind: "feedback", group: "others", urgent: false, since: ago(50), text: "Rachel Stone has not sent feedback for the final interview.", suggestion: "Ask her.", ...over });
const waiting = (id: string, name: string, ...needs: Partial<Need>[]): Waiting =>
  ({ id, name, phone: null, job: "AI Product Operator", stage: "Third Interview", stageSince: ago(50), needs: (needs.length ? needs : [{}]).map(need) as Waiting["needs"] });

describe("folding", () => {
  it("folds long runs of the same need, but keeps urgent people and people with two needs apart", () => {
    const bulk = Array.from({ length: 5 }, (_, n) => waiting(`b${n}`, `Person ${n}`, { kind: "not_invited", group: "you" }));
    const two = waiting("two", "Sophia Martinez", { kind: "not_invited", group: "you" }, {});
    const rows = foldRows([waiting("e", "Ethan Parker"), two, ...bulk]);
    expect(rows.map((r) => r.people.length)).toEqual([1, 1, 5]);
    expect(rows[2].text).toBe("5 people have no interview being arranged.");
    expect(foldRows(bulk.slice(0, 3))).toHaveLength(3);
  });
  it("writes ages in plain words", () => {
    expect([0.2, 1, 23.9, 24, 71].map((h) => ageOf(ago(h), now))).toEqual(["less than an hour", "1 hour", "23 hours", "1 day", "2 days"]);
  });
});

describe("the daily message", () => {
  let db: Db;
  beforeAll(async () => { db = await openLocal(); await migrate(db); await seedDemo(db); get.db = db; });
  beforeEach(async () => {
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN", "DEMO_INBOX", "ANTHROPIC_API_KEY", "CRON_SECRET"]) vi.stubEnv(key, "");
    await db.query("delete from messages");
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  const list = [waiting("1", "Ethan Parker"), waiting("2", "Sophia Martinez", { text: "Marcus Lee has not filled in the offer terms." }), waiting("3", "Priya Nair"), waiting("4", "Tom Becker"), waiting("5", "Grace Kim")];
  const claude = (first: { id: string; why: string }[]) => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    return vi.spyOn(ai, "generateObject").mockResolvedValue({ data: { first }, model: "claude", isMock: false } as never);
  };

  it("reads real rows and lists people with the board's own stage names", async () => {
    const later = new Date(Date.now() + 3 * 86_400_000);
    const found = await needsYou(db, later);
    expect(found.length).toBeGreaterThan(3);
    expect(found.every((p) => p.needs.length > 0 && !["Onboarded", "Rejected"].includes(p.stage))).toBe(true);
    expect(found.find((p) => p.name === "Maya Torres")?.needs[0].kind).toBe("screening_failed");
  });

  it("goes out once a day, after nine, and again the next day", async () => {
    const at = (iso: string) => sendDigest(new Date(iso)).then((r) => r.result);
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const next = new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10);
    expect(await at(`${day}T11:00:00Z`)).toBe("too early");
    expect(await at(`${day}T16:00:00Z`)).toBe("sent");
    expect(await at(`${day}T17:00:00Z`)).toBe("already sent");
    expect(await at(`${next}T16:00:00Z`)).toBe("sent");
    const sent = await db.query<{ channel: string; recipient: string; body: string }>("select channel, recipient, body from messages order by created_at");
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ channel: "email", recipient: "recruiting@example.com" });
    expect(sent[0].body).toContain("Start here");
  });

  it("sends once when two timers call at the same moment, and says nothing when nobody waits", async () => {
    const at = new Date(`${new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)}T16:00:00Z`);
    await Promise.all([sendDigest(at), sendDigest(at)]);
    expect(await db.query("select 1 from messages")).toHaveLength(1);
    const empty = await openLocal();
    await migrate(empty);
    get.db = empty;
    expect(await sendDigest(at)).toEqual({ result: "nothing waits" });
    get.db = db;
  });

  it("is closed without the timer's secret", async () => {
    vi.stubEnv("CRON_SECRET", "secret");
    expect((await POST(new Request("http://localhost/api/cron/needs-you", { method: "POST" }))).status).toBe(401);
  });

  it("uses Claude's reasons, and replaces a sentence that is not backed by the facts", async () => {
    claude([{ id: "P2", why: "The offer cannot go out until the terms are filled in." }, { id: "P9", why: "Unknown." }, { id: "P1", why: "Has waited 9 days for feedback." }]);
    const { picks, by } = await whereToStart(list, now);
    expect(by).toBe("claude");
    expect(picks.map((p) => p.row.people[0].name)).toEqual(["Sophia Martinez", "Ethan Parker"]);
    expect(picks[1].why).toBe(list[0].needs[0].text);
  });

  it("refuses invented numbers, other names, links and judgments", () => {
    const say = (why: string) => problemWith(why, { people: [list[0]] }, list, now);
    expect(say("Feedback has been missing for 2 days.")).toBeNull();
    expect(say("Feedback has been missing for 5 days.")).toContain("number 5");
    expect(say("Feedback has been missing for two days.")).toBeNull();
    expect(say("Feedback has been missing for five days.")).toContain("number 5");
    expect(say("Deal with Sophia Martinez first.")).toContain("another candidate");
    expect(say("See https://example.com")).toContain("link");
    expect(say("The best candidate for the role.")).toContain("judges");
    expect(say("Someone should reject this application.")).toContain("judges");
    const screened = waiting("s", "Paul Edwards", { kind: "below_threshold", suggestion: "Read the evidence, then shortlist or reject." });
    expect(problemWith("Waits for someone to shortlist or reject.", { people: [screened] }, list, now)).toBeNull();
  });

  it("puts urgent people first even when Claude leaves them out, and falls back to the rules when it fails", async () => {
    const urgent = waiting("u", "Lena Fischer", { urgent: true, kind: "offer_expired", text: "The offer was not signed in time." });
    claude([{ id: "P2", why: "Waits for feedback." }, { id: "P3", why: "Waits for feedback." }, { id: "P4", why: "Waits for feedback." }]);
    expect((await whereToStart([urgent, ...list], now)).picks.map((p) => p.row.people[0].name)).toEqual(["Lena Fischer", "Ethan Parker", "Sophia Martinez"]);
    vi.spyOn(ai, "generateObject").mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fallback = await whereToStart(list, now);
    expect(fallback).toMatchObject({ by: "rule" });
    expect(fallback.picks).toHaveLength(3);
  });

  it("gives a problem that many people share one place at the top, not all of them", async () => {
    const bulk = Array.from({ length: 6 }, (_, n) => waiting(`b${n}`, `Person ${n}`, { kind: "not_invited", group: "you" }));
    const { picks } = await whereToStart([...bulk, ...list], now);
    expect(picks.map((p) => p.row.people.length)).toEqual([6, 1, 1]);
    const text = digestText([...bulk, ...list], { picks }, now);
    expect(text).toContain("11 candidates are held up");
    expect(text).toContain("1. 6 people have no interview being arranged. The longest wait is 2 days.");
    expect(text.match(/no interview being arranged/g)).toHaveLength(1);
    expect(text).toContain("Person 0, Person 1, Person 2, Person 3, Person 4, Person 5\n");
    expect(text).toContain("/admin/candidates?stage=third");
  });

  it("names each person once and leaves nobody out", () => {
    const picks = list.slice(0, 3).map((person) => ({ row: { people: [person] as [Waiting] }, why: "Because." }));
    const text = digestText(list, { picks }, now);
    for (const { name } of list) expect(text.split(name).length - 1, name).toBe(1);
    expect(text).toContain("5 candidates are held up");
  });
});
