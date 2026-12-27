import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Calendar, TimeRange } from "@/lib/adapters/calendar";

const box = vi.hoisted(() => ({ db: null as unknown, meetings: [] as { start: Date; end: Date }[], holds: new Map<string, { start: Date; end: Date; calendar: string }>(), down: false, onHold: null as null | (() => Promise<void>) }));
vi.mock("@/lib/db", async (original) => ({ ...(await original<object>()), getDb: async () => box.db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), requireAdmin: vi.fn() }));
const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after }));
vi.mock("@/lib/adapters/calendar", () => {
  const fake: Partial<Calendar> = {
    async busy(calendar, range): Promise<TimeRange[]> {
      if (box.down) throw new Error("Google Calendar returned 503");
      return [...box.meetings, ...[...box.holds.values()].filter((h) => h.calendar === String(calendar))].filter((e) => e.start < range.end && e.end > range.start);
    },
    async createHold(calendar, { key, start, end }) { await box.onHold?.(); box.holds.set(key, { start, end, calendar: String(calendar) }); return `hold-${box.holds.size}`; },
    async deleteEvent() {},
  };
  return { calendar: () => fake };
});

import { needsYou } from "@/features/needs-you";
import { inviteAll } from "@/features/needs-you/actions";
import { limits } from "@/features/needs-you/config";
import { previewInvites, sendInvites, startInvites } from "@/features/needs-you/invite";
import { runSchedulingJobs } from "@/features/scheduling/jobs";
import { requireAdmin } from "@/lib/auth";
import { config } from "@/lib/config";
import { migrate, openLocal, type Db } from "@/lib/db";
import { transition } from "@/lib/status";
import { seed } from "@/lib/db/seed";

let db: Db;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Shortlisted people for one job, the first one longest ago. */
async function shortlist(count: number, slug = "manual-qa-nepal", from = 1) {
  for (let n = from; n < from + count; n++) {
    await db.query("insert into candidates (id, full_name, email) values ($1, $2, $3)", [id(n), `Person ${n}`, `person-${n}@example.com`]);
    await db.query(
      `insert into applications (id, candidate_id, job_id, status, linkedin_url, resume_path, resume_filename, resume_mime, screening_state, submitted_at)
       select $1, $1, id, 'shortlisted', 'https://www.linkedin.com/in/example', 'x', 'x.pdf', 'application/pdf', 'done', now() - make_interval(days => 40 - $2) from jobs where slug = $3`, [id(n), n, slug]);
  }
}
const emails = () => db.query<{ recipient: string; body: string; status: string }>("select recipient, body, status from messages order by created_at");
const run = async (ids: string[]) => { const started = await startInvites(db, ids); await sendInvites(db, started); return started; };
const form = (ids: string[]) => { const f = new FormData(); ids.forEach((one) => f.append("applicationId", one)); return f; };

beforeEach(async () => {
  for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN", "GOOGLE_CALENDAR_ID", "DEMO_INBOX", "ANTHROPIC_API_KEY"]) vi.stubEnv(key, "");
  Object.assign(box, { meetings: [], holds: new Map(), down: false, onHold: null });
  after.mockReset();
  db = await openLocal();
  await migrate(db);
  await seed(db);
  box.db = db;
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("inviting everyone at once", () => {
  it("previews without holding or sending, then gives each person their own email and private link", async () => {
    await shortlist(4);
    const { people } = await previewInvites(db);
    expect(people.map((p) => [p.name, p.times])).toEqual([1, 2, 3, 4].map((n) => [`Person ${n}`, "fits"]));
    expect(await emails()).toHaveLength(0);
    expect(await db.query("select 1 from interviews")).toHaveLength(0);

    expect(await run(people.map((p) => p.id))).toMatchObject({ skipped: 0 });
    const sent = await emails();
    expect(sent.map((m) => m.recipient).sort()).toEqual([1, 2, 3, 4].map((n) => `person-${n}@example.com`));
    const tokens = await db.query<{ email: string; candidate_token: string }>(
      "select c.email, i.candidate_token from interviews i join applications a on a.id = i.application_id join candidates c on c.id = a.candidate_id");
    for (const { email, candidate_token } of tokens)
      expect(sent.filter((m) => m.body.includes(candidate_token)).map((m) => m.recipient)).toEqual([email]);
    const held = await db.query<{ n: number }>("select count(*)::int as n from interview_slots where status = 'held' group by interview_id");
    expect(held.map((h) => h.n)).toEqual([3, 3, 3, 3]);
    expect((await previewInvites(db)).people).toEqual([]);
  });

  it("sends nothing twice after a double click or a repeated run", async () => {
    await shortlist(3);
    const ids = [id(1), id(2), id(3)];
    const both = await Promise.all([startInvites(db, ids), startInvites(db, [...ids, id(1)])]);
    expect(both.flatMap((s) => s.interviews)).toHaveLength(3);
    await Promise.all([...both, both[0]].map((started) => sendInvites(db, started)));
    await runSchedulingJobs();
    expect(await emails()).toHaveLength(3);
    expect(await db.query("select 1 from interviews")).toHaveLength(3);
  });

  it("lets the timed job finish when the app stops right after the click", async () => {
    await shortlist(2);
    await startInvites(db, [id(1), id(2)]);
    expect(await emails()).toHaveLength(0);
    await runSchedulingJobs();
    expect(await emails()).toHaveLength(2);
  });

  it("holds everyone's times before the first email, so the timed job cannot take more in between", async () => {
    await shortlist(4);
    let ran = false;
    box.onHold = async () => {
      if (ran) return;
      ran = true;
      expect(await db.query("select 1 from interview_slots where status = 'held'")).toHaveLength(12);
      await runSchedulingJobs();
    };
    await run([1, 2, 3, 4].map(id));
    expect(ran).toBe(true);
    expect(await emails()).toHaveLength(4);
    expect(await db.query("select 1 from interview_slots where status = 'held'")).toHaveLength(12);
  });

  it("skips people who were rejected or invited after the preview, and unknown ids", async () => {
    await shortlist(3);
    await transition(db, { applicationId: id(1), to: "rejected", actor: { type: "human", name: "Rachel Stone" }, reason: "Withdrew" });
    await run([id(2)]);
    expect(await startInvites(db, [id(1), id(2), id(3), id(99)])).toMatchObject({ interviews: [expect.any(String)], skipped: 3 });
  });

  it("leaves out someone whose interview was cancelled before, because a person decides about them", async () => {
    await shortlist(2);
    await run([id(1)]);
    await db.query("update interviews set status = 'cancelled'");
    const preview = await previewInvites(db);
    expect(preview.people.map((p) => p.name)).toEqual(["Person 2"]);
    expect(preview.cancelled.map((p) => p.name)).toEqual(["Person 1"]);
    expect(await startInvites(db, [id(1)])).toEqual({ interviews: [], skipped: 1 });
  });

  it("predicts who gets times when the calendar is nearly full, and tells the recruiter about the rest", async () => {
    await shortlist(30);
    const { people } = await previewInvites(db);
    const fits = people.filter((p) => p.times === "fits").map((p) => p.id);
    expect(fits.length).toBeGreaterThan(5);
    expect(fits.length).toBeLessThan(30);
    await run(people.map((p) => p.id));
    const offered = await db.query<{ application_id: string }>("select application_id from interviews where offered_at is not null");
    expect(offered.map((o) => o.application_id).sort()).toEqual([...fits].sort());
    // Everyone else has a notice, so they are on the list and not lost.
    const list = await needsYou(db);
    const left = people.filter((p) => !fits.includes(p.id));
    for (const person of left) expect(list.find((p) => p.id === person.id)?.needs[0], person.name).toMatchObject({ kind: "notice", group: "you" });
  });

  it("goes on when Google is down, and the timed job sends everything later", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await shortlist(2);
    box.down = true;
    expect((await previewInvites(db)).people.map((p) => p.times)).toEqual(["unknown", "unknown"]);
    await run([id(1), id(2)]);
    expect(await emails()).toHaveLength(0);
    box.down = false;
    await runSchedulingJobs();
    expect(await emails()).toHaveLength(2);
  });

  it("invites a very long list in parts, the longest wait first", async () => {
    await shortlist(limits.inviteAtOnce + 3);
    const preview = await previewInvites(db);
    expect(preview.people).toHaveLength(limits.inviteAtOnce);
    expect(preview.people[0].name).toBe("Person 1");
    expect(preview.later).toBe(3);
  });

  it("holds the smallest number of times that is still a choice", () => expect(config.scheduling.minOptions).toBe(3));
});

describe("the button", () => {
  it("answers at once and sends afterwards, only to the names that were confirmed", async () => {
    await shortlist(3);
    expect(await inviteAll(form([id(1), id(2)]))).toEqual({ message: "Sending interview times to 2 people." });
    expect(await emails()).toHaveLength(0);
    await after.mock.calls[0][0]();
    expect((await emails()).map((m) => m.recipient).sort()).toEqual(["person-1@example.com", "person-2@example.com"]);
    expect(await inviteAll(form([id(1)]))).toEqual({ message: "Nobody was invited. 1 no longer needs an invitation." });
  });

  it("refuses strangers and bad input", async () => {
    for (const ids of [[], ["x"], Array.from({ length: limits.inviteAtOnce + 1 }, (_, n) => id(n))]) expect(await inviteAll(form(ids))).toHaveProperty("error");
    vi.mocked(requireAdmin).mockRejectedValueOnce(new Error("Not allowed"));
    await expect(inviteAll(form([id(1)]))).rejects.toThrow("Not allowed");
  });
});
