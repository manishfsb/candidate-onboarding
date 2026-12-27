import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { listCandidates } from "@/features/dashboard/candidates";
import { InterviewRows } from "@/features/dashboard/interview-rows";
import { migrate, openLocal, type Db } from "@/lib/db";
import { seed } from "@/lib/db/seed";
import { transition } from "@/lib/status";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [RACHEL, RILEY] = [id(1), id(900)];
let db: Db;

beforeAll(async () => {
  db = await openLocal();
  await migrate(db);
  await seed(db);
  vi.stubGlobal("__db", Promise.resolve(db));
});

beforeEach(async () => {
  await db.query("truncate candidates cascade");
  await db.query("insert into candidates (id, full_name, email) values ($1, 'Riley Demo', 'riley@example.com')", [RILEY]);
  await db.query(
    `insert into applications (id, candidate_id, job_id, status, linkedin_url, resume_path, resume_filename, resume_mime, screening_state)
     select $1, $1, id, 'in_interview', 'https://linkedin.example.com/in/riley', 'r', 'r.pdf', 'application/pdf', 'done'
     from jobs where slug = 'ai-product-operator-new-york-city'`, [RILEY]);
});

interface Options { round?: number; status?: string; hours?: number; rsvp?: string; offered?: boolean }
/** `hours` is when the interview starts, from now. */
async function interview({ round = 1, status = "confirmed", hours, rsvp = "accepted", offered = true }: Options = {}) {
  const [{ id: created }] = await db.query<{ id: string }>(
    `insert into interviews (application_id, interviewer_id, round, status, candidate_token, interviewer_token, candidate_rsvp, offered_at)
     values ($1, $2, $3, $4, gen_random_uuid(), gen_random_uuid(), $5, case when $6 then now() end) returning id`,
    [RILEY, RACHEL, round, status, rsvp, offered]);
  if (hours !== undefined) await db.query(
    `insert into interview_slots (interview_id, interviewer_id, starts_at, ends_at, status)
     values ($1, $2, now() + $3 * interval '1 hour', now() + $3 * interval '1 hour' + interval '45 minutes', 'confirmed')`,
    [created, RACHEL, hours]);
  return created;
}
const feedback = (interviewId: string, recommendation: string) =>
  db.query("insert into feedback (interview_id, author, recommendation, notes) values ($1, 'Rachel Stone', $2, 'notes')", [interviewId, recommendation]);
const transcript = (interviewId: string, content: string, mock = false) =>
  db.query("insert into transcripts (interview_id, source, content, summary, is_mock) values ($1, 'fireflies', $2, '', $3)", [interviewId, content, mock]);

const row = async () => (await listCandidates()).rows.find((r) => r.id === RILEY)!;
const latest = async () => (await row()).interviews[0];
const html = async () => renderToStaticMarkup(createElement(InterviewRows, {
  interviews: (await row()).interviews, candidate: { id: RILEY, name: "Riley Demo" },
}));

describe("before an interview", () => {
  it("puts the clock on whoever has to act on the time", async () => {
    const created = await interview({ status: "awaiting_candidate" });
    await db.query("update applications set status = 'shortlisted'");
    expect(await latest()).toMatchObject({ state: "unbooked", candidate: { mark: "waiting" }, interviewer: { mark: null } });
    expect(await html()).toContain("No time yet");
    await db.query("update interviews set status = 'awaiting_interviewer' where id = $1", [created]);
    expect(await latest()).toMatchObject({ state: "unbooked", candidate: { mark: null }, interviewer: { mark: "waiting" } });
  });

  it("does not say it waits for a candidate who was not invited yet", async () => {
    await interview({ status: "awaiting_candidate", offered: false });
    expect((await latest()).candidate).toEqual({ mark: null, note: "not invited yet" });
  });

  it.each([["accepted", "yes"], ["declined", "no"], ["tentative", "waiting"], ["needs_action", "waiting"]])(
    "shows an invite that is %s as %s, with the time and zone", async (rsvp, mark) => {
      await interview({ hours: 48, rsvp });
      expect(await latest()).toMatchObject({ state: "booked", candidate: { mark }, interviewer: { mark: "yes" }, vote: null });
      expect(await html()).toMatch(/\d\d:\d\d UTC/);
      expect(await html()).not.toContain("Feedback");
    });

  it("still counts as booked while it is running", async () => {
    await interview({ hours: -0.5 });
    expect((await latest()).state).toBe("booked");
  });
});

describe("after an interview", () => {
  it("shows missing feedback as an hourglass and leaves unknown attendance unmarked", async () => {
    await interview({ hours: -50 });
    expect(await latest()).toMatchObject({ state: "held", candidate: { mark: null }, interviewer: { mark: null }, vote: null });
    const card = await html();
    expect(card).toMatch(/[23] days ago/);
    expect(card).toContain('aria-label="Feedback not submitted yet"');
    expect(card).not.toContain("data-mark");
  });

  it("checks only the people who spoke in the real transcript", async () => {
    const created = await interview({ hours: -30 });
    await transcript(created, "Rachel Stone: Hello, Riley.\nRiley Demo: Good to meet you too.");
    expect(await latest()).toMatchObject({ candidate: { mark: "yes" }, interviewer: { mark: "yes" } });
    await db.query("update transcripts set content = $1", ["[00:01] Rachel Stone: Hello, Riley.\n[00:09] Rachel Stone: Riley Demo: are you there?"]);
    expect(await latest()).toMatchObject({ candidate: { mark: null }, interviewer: { mark: "yes" } });
    await db.query("update transcripts set content = $1", ["demo-recruiter: Hello.\ndemo-recruiter: Hi."]);
    expect(await latest()).toMatchObject({ candidate: { mark: null }, interviewer: { mark: null } });
  });

  it("never counts the sample transcript", async () => {
    await transcript(await interview({ hours: -30 }), "Interviewer: Hi.\nCandidate: Hello.", true);
    expect(await latest()).toMatchObject({ candidate: { mark: null }, interviewer: { mark: null } });
  });

  it.each([["hire", "Yes"], ["unsure", "Not sure"], ["no_hire", "No"]])("shows the vote %s as %s", async (recommendation, label) => {
    await feedback(await interview({ status: "completed", hours: -30 }), recommendation);
    expect(await latest()).toMatchObject({ candidate: { mark: "yes" }, interviewer: { mark: "yes" } });
    const card = await html();
    expect(card).toContain(`${label}</span>`);
    expect(card).not.toContain("Feedback not submitted yet");
  });

  it("does not claim that anyone attended an interview that did not take place", async () => {
    const created = await interview({ hours: -30 });
    await db.query("update interviews set not_held_at = now() where id = $1", [created]);
    expect(await latest()).toMatchObject({ state: "not_held", candidate: { mark: null }, interviewer: { mark: null } });
    expect(await html()).toContain("The interview did not take place");
    expect(await html()).not.toContain("Feedback not submitted yet");
  });

  it("keeps the first round's vote on the second round's card", async () => {
    await feedback(await interview({ status: "completed", hours: -200 }), "hire");
    await interview({ round: 2, hours: 48 });
    const { stage, interviews } = await row();
    expect(stage).toBe("second");
    expect(interviews.map((i) => [i.round, i.vote])).toEqual([[2, null], [1, "yes"]]);
    expect(await html()).toContain("Yes</span>");
  });
});

describe("moving to the offer stage", () => {
  const vote = (interviewId: string, { recommendation = "hire", strong = true, settled = true, daysAgo = 0 } = {}) =>
    db.query(`insert into feedback (interview_id, author, recommendation, strong, notes, settled_at)
              values ($1, 'Rachel Stone', $2, $3, 'notes', case when $4 then now() - $5 * interval '1 day' end)`, [interviewId, recommendation, strong, settled, daysAgo]);
  const past = (round: number) => interview({ round, status: "completed", hours: -300 + round * 48 });
  const stage = async () => (await row()).stage;

  it("happens by itself once every round has a strong yes, and not before", async () => {
    await vote(await past(1), { daysAgo: 9 });
    expect(await stage()).toBe("first");
    await vote(await past(2), { daysAgo: 6 });
    expect(await stage()).toBe("second");
    const third = await past(3);
    expect(await stage()).toBe("third");
    await db.query("update applications set submitted_at = now() - interval '20 days'");
    await db.query("update interviews set created_at = now() - interval '15 days'");
    await vote(third, { daysAgo: 2 });
    const found = await row();
    // The saved status stays, so the letter still needs a person.
    expect(found).toMatchObject({ stage: "offer", status: "in_interview", cleared: true, days: 2 });
    expect(found.interviews.map((i) => i.vote)).toEqual(["strong_yes", "strong_yes", "strong_yes"]);
    expect((await listCandidates({ stage: "offer" })).rows).toHaveLength(1);
    expect((await listCandidates({ stage: "third" })).rows).toHaveLength(0);
  });

  it.each([
    ["a plain yes", { strong: false }], ["an unsure vote", { recommendation: "unsure", strong: false }],
    ["a no", { recommendation: "no_hire", strong: false }], ["a strong no", { recommendation: "no_hire" }],
    ["a vote whose wording check is open", { settled: false }],
  ])("does not happen with %s in any round", async (_, answer) => {
    for (const odd of [1, 2, 3]) {
      await db.query("delete from interviews");
      for (const round of [1, 2, 3]) await vote(await past(round), round === odd ? answer : {});
      expect(await stage()).toBe("third");
    }
  });

  it("does not happen when a round has no feedback or a new interview is planned", async () => {
    await vote(await past(1));
    await past(2);
    await vote(await past(3));
    expect(await stage()).toBe("third");
    await db.query("delete from interviews where round = 2");
    expect(await stage()).toBe("third");
    await vote(await past(2));
    expect(await stage()).toBe("offer");
    const extra = await interview({ round: 4, hours: 48 });
    expect(await stage()).toBe("third");
    await db.query("update interviews set status = 'cancelled' where id = $1", [extra]);
    expect(await stage()).toBe("offer");
  });

  it("needs one strong yes when the job has one round", async () => {
    await db.query("update applications set job_id = (select id from jobs where interview_rounds = 1 limit 1)");
    await vote(await past(1));
    expect(await stage()).toBe("offer");
  });

  it("does not undo a person: a withdrawn offer and a rejection stay where they were put", async () => {
    for (const round of [1, 2, 3]) await vote(await past(round));
    const by = { type: "human", name: "Hiring admin" } as const;
    await transition(db, { applicationId: RILEY, to: "offer", actor: by, reason: "Approved" });
    expect(await row()).toMatchObject({ stage: "offer", cleared: false });
    expect((await row()).interviews).toHaveLength(3);
    await transition(db, { applicationId: RILEY, to: "in_interview", actor: by, reason: "Withdrawn" });
    expect(await stage()).toBe("third");
    await transition(db, { applicationId: RILEY, to: "rejected", actor: by, reason: "Declined" });
    expect(await stage()).toBe("rejected");
  });
});

it("shows three rounds, newest first, in the third stage", async () => {
  await feedback(await interview({ status: "completed", hours: -300 }), "hire");
  await feedback(await interview({ round: 2, status: "completed", hours: -150 }), "unsure");
  await interview({ round: 3, hours: 48 });
  const { stage, interviews } = await row();
  expect(stage).toBe("third");
  expect(interviews.map((i) => [i.round, i.vote])).toEqual([[3, null], [2, "unsure"], [1, "yes"]]);
  const card = await html();
  expect(card.indexOf("Not sure</span>")).toBeLessThan(card.indexOf("Yes</span>"));
});

it("leaves out cancelled interviews and candidates outside the interview stages", async () => {
  await interview({ status: "cancelled" });
  expect((await row()).interviews).toEqual([]);
  expect(await html()).toBe("");
  await interview({ hours: 48 });
  await db.query("update applications set status = 'rejected'");
  expect((await row()).interviews).toEqual([]);
});

it("reads strong votes as soon as the database can store them", async () => {
  const created = await interview({ status: "completed", hours: -30 });
  await feedback(created, "hire");
  await db.query("alter table feedback add column if not exists strong boolean not null default false");
  expect((await latest()).vote).toBe("yes");
  await db.query("update feedback set strong = true");
  expect((await latest()).vote).toBe("strong_yes");
  await db.query("update feedback set recommendation = 'no_hire'");
  expect((await latest()).vote).toBe("strong_no");
});

it("opens on a database without the Phase 4 columns", async () => {
  await interview({ hours: 48 });
  await db.query("alter table interviews rename column not_held_at to not_held_at_hidden");
  try {
    expect((await latest()).state).toBe("booked");
  } finally {
    await db.query("alter table interviews rename column not_held_at_hidden to not_held_at");
  }
});
