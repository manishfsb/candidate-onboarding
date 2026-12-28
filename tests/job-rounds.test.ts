import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import CandidatesPage from "@/app/admin/candidates/page";
import { jobRounds, saveRounds } from "@/features/dashboard/job-rounds";
import { changeRounds } from "@/features/dashboard/job-rounds-actions";
import { openInterview } from "@/features/scheduling/offer";
import { newSession, SESSION_COOKIE } from "@/lib/auth";
import { migrate, openLocal, type Db } from "@/lib/db";
import { seedDemo } from "./helpers/demo";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/candidates", useRouter: () => ({ refresh() {} }), useSearchParams: () => new URLSearchParams(), redirect: vi.fn(),
}));
const auth = vi.hoisted(() => new Headers());
vi.mock("next/headers", () => ({ headers: async () => auth }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));

const app = (n: number) => `00000000-0000-4000-8000-${String(200 + n).padStart(12, "0")}`;
let db: Db;
let job: string;
/** Dana, Marcus and Rachel by name. */
let who: Record<string, string>;

beforeAll(async () => {
  for (const key of ["DATABASE_URL", "GOOGLE_REFRESH_TOKEN", "SLACK_BOT_TOKEN", "DEMO_INBOX"]) vi.stubEnv(key, "");
  vi.stubEnv("ADMIN_PASSWORD", "test-password");
  db = await openLocal();
  await migrate(db);
  vi.stubGlobal("__db", Promise.resolve(db));
});

beforeEach(async () => {
  auth.set("cookie", `${SESSION_COOKIE}=${newSession().value}`);
  await db.query("truncate interviewers, candidates cascade");
  await seedDemo(db);
  await db.query("delete from interviews");
  await db.query("insert into interviewers (name, email) values ('Dana Ellis', 'dana.ellis@example.com') on conflict do nothing");
  who = Object.fromEntries((await db.query<{ id: string; name: string }>("select id, name from interviewers")).map((p) => [p.name.split(" ")[0], p.id]));
  [{ job }] = await db.query<{ job: string }>("select job_id as job from applications where id = $1", [app(3)]);
  await db.query("update applications set status = 'shortlisted' where id = $1", [app(3)]);
  await db.query("delete from job_interviewers where job_id = $1", [job]);
  await db.query("update jobs set interview_rounds = 1, interviewer_id = $2 where id = $1", [job, who.Rachel]);
});

const leads = async () => (await jobRounds(db, job)).leads;
const change = async (...to: string[]) => saveRounds(db, job, to.map((name) => who[name]), await leads());
const named = (ids: string[]) => ids.map((id) => Object.entries(who).find(([, value]) => value === id)![0]);
/** Opens the next interview and returns who runs it. */
const next = async (n = 3) => {
  const id = await openInterview(db, app(n));
  if (!id) return null;
  const [row] = await db.query<{ round: number; interviewer_id: string }>("select round, interviewer_id from interviews where id = $1", [id]);
  return { id, round: row.round, by: named([row.interviewer_id])[0] };
};

describe("changing the interviews of a job", () => {
  it("uses the new interviewers for every interview that starts later", async () => {
    await change("Dana", "Rachel", "Marcus");
    expect(named(await leads())).toEqual(["Dana", "Rachel", "Marcus"]);
    for (const [round, by] of [[1, "Dana"], [2, "Rachel"], [3, "Marcus"]] as const) {
      const interview = await next();
      expect(interview).toMatchObject({ round, by });
      await db.query("update interviews set status = 'completed' where id = $1", [interview!.id]);
    }
    expect(await next()).toBeNull();
  });

  it("does not move an interview that is already being arranged", async () => {
    const first = await next();
    expect(first).toMatchObject({ round: 1, by: "Rachel" });
    expect((await jobRounds(db, job)).arranged).toBe(1);
    await change("Dana", "Marcus");
    expect(await next()).toEqual(first);
  });

  it("keeps the second person of a round, unless they now lead it", async () => {
    await change("Dana", "Rachel");
    await db.query("insert into job_interviewers (job_id, round, position, interviewer_id) values ($1, 1, 2, $2), ($1, 2, 2, $2)", [job, who.Marcus]);
    await change("Marcus", "Dana");
    expect(await db.query("select round, position, interviewer_id from job_interviewers where job_id = $1 order by 1, 2", [job])).toEqual([
      { round: 1, position: 1, interviewer_id: who.Marcus }, { round: 2, position: 1, interviewer_id: who.Dana }, { round: 2, position: 2, interviewer_id: who.Marcus },
    ]);
  });

  it("does not remove an interview that is being arranged, and says for whom", async () => {
    await change("Dana", "Rachel");
    await db.query("update interviews set status = 'completed' where id = $1", [(await next())!.id]);
    const second = await next();
    await expect(change("Dana")).rejects.toThrow(/already being arranged for Priya Nair\. Cancel it/);
    expect(await leads()).toHaveLength(2);
    await db.query("update interviews set status = 'cancelled' where id = $1", [second!.id]);
    await change("Dana");
    expect(await next()).toBeNull();
  });

  it("adds no interview while an offer is being prepared", async () => {
    await db.query("update applications set status = 'in_interview' where id = $1", [app(3)]);
    await db.query("insert into offers (application_id, terms, sign_token) values ($1, '{}', 'token-1')", [app(3)]);
    await expect(change("Rachel", "Marcus")).rejects.toThrow(/offer is being prepared for Priya Nair/);
    // Another interviewer for the same number of interviews is fine.
    await change("Dana");
    await db.query("update offers set status = 'withdrawn' where application_id = $1", [app(3)]);
    await change("Dana", "Marcus");
    expect(named(await leads())).toEqual(["Dana", "Marcus"]);
  });

  it("refuses an old tab, too many, a missing or an unknown interviewer", async () => {
    const before = await leads();
    await change("Dana");
    await expect(saveRounds(db, job, [who.Marcus], before)).rejects.toThrow(/Someone changed/);
    // The same change from a double click.
    await expect(saveRounds(db, job, [who.Dana], before)).resolves.toBeUndefined();
    await expect(change("Dana", "Dana", "Dana", "Dana")).rejects.toThrow(/1 to 3/);
    await expect(saveRounds(db, job, [who.Dana, ""], [who.Dana])).rejects.toThrow(/every interview/);
    await expect(saveRounds(db, job, [app(3)], [who.Dana])).rejects.toThrow(/no longer exists/);
    await expect(saveRounds(db, app(3), [who.Dana], [])).rejects.toThrow(/job no longer exists/);
    expect(named(await leads())).toEqual(["Dana"]);
  });

  it("is only for admins, and reports what went wrong", async () => {
    const form = (...ids: string[]) => { const data = new FormData(); ids.forEach((id) => data.append("lead", id)); return data; };
    expect(await changeRounds(job, await leads(), {}, form(who.Dana, who.Rachel))).toEqual({ saved: true });
    expect(await changeRounds(job, await leads(), {}, form())).toEqual({ error: "Choose 1 to 3 interviews." });
    expect(await changeRounds(job, await leads(), {}, form("x"))).toEqual({ error: expect.stringMatching(/Reload/) });
    auth.delete("cookie");
    await expect(changeRounds(job, await leads(), {}, form(who.Marcus))).rejects.toThrow("Not allowed");
    expect(named(await leads())).toEqual(["Dana", "Rachel"]);
  });

  it("shows the tab with the current interviewers", async () => {
    const page = async (params: Record<string, string>) => renderToStaticMarkup(await CandidatesPage({ searchParams: Promise.resolve(params) }));
    await change("Dana", "Rachel");
    await next();
    const html = await page({ role: job, tab: "rounds" });
    expect(html).toMatch(/First interview[\s\S]*<option value="[^"]*" selected="">Dana Ellis<[\s\S]*Second interview[\s\S]*selected="">Rachel Stone</);
    expect(html).toContain("1 interview is already being arranged and will not change.");
    expect(html).toContain("Add an interview");
    expect(html.match(/aria-label="Remove the /g)).toHaveLength(1);
    expect(await page({ tab: "rounds" })).not.toContain("First interview");
  });
});
