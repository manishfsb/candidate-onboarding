import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveFile } from "@/lib/adapters/storage";
import { migrate, openLocal, type Db } from "@/lib/db";
import { parseFixtures, rawFixtures, type Fixtures } from "@/lib/db/fixtures/schema";
import { seed } from "@/lib/db/seed";
import postings from "@/lib/db/fixtures/niural-jobs.json";

// Resumes are captured here, so tests never write to the app's local files.
vi.mock("@/lib/adapters/storage", async (original) => ({
  ...(await original<typeof import("@/lib/adapters/storage")>()),
  prepareStorage: vi.fn(),
  saveFile: vi.fn(),
}));

const copy = () => structuredClone(rawFixtures) as unknown as Fixtures;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The error for the demo data after one change. */
function errorAfter(change: (data: Fixtures) => void): string {
  const data = copy();
  change(data);
  try {
    parseFixtures(data);
  } catch (error) {
    return (error as Error).message;
  }
  return "no error";
}

describe("demo data files", () => {
  it("are valid, with some portfolio links filled in and some empty", () => {
    const { candidates } = parseFixtures(rawFixtures);
    expect(candidates.some((c) => c.portfolio_url)).toBe(true);
    expect(candidates.some((c) => !c.portfolio_url)).toBe(true);
  });

  it("allow the portfolio link to be left out", () => {
    expect(errorAfter((d) => delete d.candidates[2].portfolio_url)).toBe("no error");
  });

  it.each<[string, (d: Fixtures) => void, string]>([
    ["a bad email", (d) => (d.candidates[2].email = "priya"), "candidates.json, record 3 (Priya Nair), email: "],
    ["capitals in an email", (d) => (d.candidates[0].email = "Maya@example.com"), "record 1 (Maya Torres), email: Use lowercase"],
    ["a link that is not LinkedIn", (d) => (d.candidates[0].linkedin_url = "https://example.com/in/maya"), "linkedin_url: Use https://www.linkedin.com/in/name"],
    ["an unsafe portfolio link", (d) => (d.candidates[0].portfolio_url = "javascript:alert(1)"), "portfolio_url: "],
    ["an unknown status", (d) => (d.candidates[0].status = "hired" as never), "record 1 (Maya Torres), status: "],
    ["a score above 100", (d) => (d.candidates[1].screening.score = 101), "record 2 (Daniel Reyes), screening.score: "],
    ["a misspelled field", (d) => Object.assign(d.candidates[0], { portfolio: "x" }), "record 1 (Maya Torres): Unrecognized key"],
    ["an unknown job status", (d) => (d.jobs[0].status = "archived" as never), "jobs.json, record 1 (AI Product Operator), status: "],
    ["a bad time", (d) => (d.interviews[0].slots[0].utc_time = "2pm"), "slots.0.utc_time: Use 24-hour time"],
    ["a missing file", (d) => delete (d as Partial<Fixtures>).offers, "offers.json: "],
  ])("refuse %s", (_name, change, message) => {
    expect(errorAfter(change)).toContain(message);
  });

  it.each<[string, (d: Fixtures) => void, string]>([
    ["interviewer id", (d) => (d.interviewers[1].id = 1), "interviewers.json: id 1 is used more than once"],
    ["job id", (d) => (d.jobs[1].id = 11), "jobs.json: id 11 is used more than once"],
    ["job slug", (d) => (d.jobs[1].slug = d.jobs[0].slug), "jobs.json: slug ai-product-operator is used more than once"],
    ["candidate id", (d) => (d.candidates[1].id = 1), "candidates.json: id 1 is used more than once"],
    ["candidate email", (d) => (d.candidates[1].email = d.candidates[0].email), "email maya.torres@example.com is used more than once"],
    ["interview for one candidate", (d) => d.interviews.push(d.interviews[1]), "interviews.json: candidate_id 5 is used more than once"],
    ["offer for one candidate", (d) => d.offers.push(d.offers[0]), "offers.json: candidate_id 7 is used more than once"],
  ])("refuse a duplicate %s", (_name, change, message) => {
    expect(errorAfter(change)).toContain(message);
  });

  it.each<[string, (d: Fixtures) => void, string]>([
    ["job's interviewer", (d) => (d.jobs[0].interviewer_id = 99), "jobs.json, AI Product Operator: interviewer_id 99 is not in interviewers.json"],
    ["applied role", (d) => (d.candidates[0].applied_role = "chef"), 'candidates.json, Maya Torres: applied_role "chef" is not a slug in jobs.json'],
    ["person who decided", (d) => (d.candidates[9].decision!.interviewer_id = 99), "Kevin Brooks: decision.interviewer_id 99 is not in interviewers.json"],
    ["interview's candidate", (d) => (d.interviews[0].candidate_id = 99), "interviews.json, record 1: candidate_id 99 is not in candidates.json"],
    ["interview's interviewer", (d) => (d.interviews[0].interviewer_id = 99), "interviews.json, record 1: interviewer_id 99 is not in interviewers.json"],
    ["offer's candidate", (d) => (d.offers[0].candidate_id = 99), "offers.json, record 1: candidate_id 99 is not in candidates.json"],
    ["offer's manager", (d) => (d.offers[0].manager_id = 99), "offers.json, record 1: manager_id 99 is not in interviewers.json"],
  ])("refuse a missing %s", (_name, change, message) => {
    expect(errorAfter(change)).toContain(message);
  });

  it.each<[string, (d: Fixtures) => void, string]>([
    ["a screened candidate without a score", (d) => (d.candidates[1].screening.score = null), "status screened needs a screening.score"],
    ["a new applicant with a score", (d) => (d.candidates[0].screening.score = 80), "must be null while the status is applied"],
    ["a shortlisted candidate below the threshold", (d) => (d.candidates[2].screening.score = 60), "needs a score of at least 75"],
    ["a rejection without a reason", (d) => delete d.candidates[9].decision, "status rejected needs a decision"],
    ["an onboarded candidate without Slack details", (d) => delete d.candidates[8].onboarding, "status onboarded needs onboarding details"],
    ["an interviewed candidate without an interview", (d) => d.interviews.splice(1, 1), "Grace Kim: status in_interview needs a record in interviews.json"],
    ["an offer status without an offer", (d) => d.offers.splice(0, 1), "Lena Fischer: status offer needs a record in offers.json"],
    ["an unsigned offer for a signed candidate", (d) => (d.offers[1].status = "sent"), "does not fit Samuel Wright, whose status is offer_signed"],
    ["a completed interview without feedback", (d) => delete d.interviews[2].feedback, "status completed needs feedback"],
    ["a completed interview in the future", (d) => (d.interviews[2].slots[0].business_days_from_now = 2), "must be negative"],
    ["overlapping slots for one interviewer", (d) => (d.interviews[1].slots[0].utc_time = "14:30"), "the 14:30 slot overlaps one in interviews.json, record 1"],
  ])("refuse %s", (_name, change, message) => {
    expect(errorAfter(change)).toContain(message);
  });

  it("report every problem at once", () => {
    const message = errorAfter((d) => {
      d.jobs[0].interviewer_id = 99;
      d.offers[0].manager_id = 98;
    });
    expect(message).toContain("interviewer_id 99");
    expect(message).toContain("manager_id 98");
  });
});

describe("seeding", () => {
  let db: Db;
  beforeEach(async () => {
    for (const key of ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_SECRET_KEY"]) vi.stubEnv(key, "");
    vi.mocked(saveFile).mockClear();
    db = await openLocal();
    await migrate(db);
  });
  afterEach(() => vi.unstubAllEnvs());

  const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`))[0].n;

  it("adds every record, keeps the known ids, and changes nothing the second time", async () => {
    expect(await seed(db)).toBe(true);
    const tables = ["interviewers", "candidates", "interviews", "offers"] as const;
    for (const table of tables) expect(await count(table)).toBe(rawFixtures[table].length);
    expect(await count("jobs")).toBe(rawFixtures.jobs.length + postings.jobs.length);
    expect(await db.query("select status, count(*)::int as n from jobs group by status order by status")).toEqual([
      { status: "closed", n: 3 }, { status: "open", n: 33 }, { status: "paused", n: 1 },
    ]);
    expect(await count("onboarding")).toBe(1);
    expect(saveFile).toHaveBeenCalledTimes(rawFixtures.candidates.length);

    const [priya] = await db.query(
      `select a.id, c.id as candidate_id, a.job_id, a.status, a.linkedin_url, a.portfolio_url, i.id as interview_id
       from applications a join candidates c on c.id = a.candidate_id join interviews i on i.application_id = a.id
       where c.email = 'priya.nair@example.com'`,
    );
    expect(priya).toEqual({
      id: uuid(203), candidate_id: uuid(103), job_id: uuid(11), interview_id: uuid(303), status: "shortlisted",
      linkedin_url: "https://www.linkedin.com/in/priya-nair-example", portfolio_url: "https://github.com/priya-nair-example",
    });
    expect((await db.query<{ id: string }>("select id from offers order by id")).map((o) => o.id)).toEqual([407, 408, 409].map(uuid));

    expect(await seed(db)).toBe(false);
    expect(await count("jobs")).toBe(rawFixtures.jobs.length + postings.jobs.length);
    for (const table of tables) expect(await count(table)).toBe(rawFixtures[table].length);
    expect(saveFile).toHaveBeenCalledTimes(rawFixtures.candidates.length);
  });

  it("upgrades the original demo once without changing applications, offers, files or later edits", async () => {
    await seed(db);
    const ids = postings.jobs.map((job) => job.id);
    await db.query("delete from jobs where id = any($1::uuid[])", [ids]);
    await db.query("update jobs set status = 'open' where status = 'closed'");
    const applications = await db.query("select * from applications order by id");
    const offers = await db.query("select * from offers order by id");
    vi.mocked(saveFile).mockClear();
    expect((await Promise.all([seed(db), seed(db)])).sort()).toEqual([false, true]);
    expect(await db.query("select id from jobs where status = 'open'")).toHaveLength(33);
    expect(await db.query("select * from applications order by id")).toEqual(applications);
    expect(await db.query("select * from offers order by id")).toEqual(offers);
    expect(saveFile).not.toHaveBeenCalled();
    await db.query("update jobs set status = 'paused' where id = $1", [ids[0]]);
    await db.query("update jobs set status = 'open' where id = $1", [uuid(11)]);
    expect(await seed(db)).toBe(false);
    expect(await db.query("select status from jobs where id = $1", [ids[0]])).toEqual([{ status: "paused" }]);
    expect(await db.query("select status from jobs where id = $1", [uuid(11)])).toEqual([{ status: "open" }]);
  });

  it("leaves unrelated job data alone", async () => {
    await db.query("insert into interviewers (id, name, email) values ($1, 'Test', 'test@example.com')", [uuid(1)]);
    await db.query(
      `insert into jobs (slug, title, team, location, experience_level, summary, responsibilities, requirements, interviewer_id)
       values ('other', 'Other', 'Demo', 'Remote', 'Junior', 'Test', '{}', '{}', $1)`, [uuid(1)],
    );
    expect(await seed(db)).toBe(false);
    expect(await db.query("select slug, status from jobs")).toEqual([{ slug: "other", status: "open" }]);
    expect(saveFile).not.toHaveBeenCalled();
  });

  it("saves nothing when a file has a problem", async () => {
    const [job] = rawFixtures.jobs;
    const original = job.interviewer_id;
    job.interviewer_id = 99;
    try {
      await expect(seed(db)).rejects.toThrow(/interviewer_id 99 is not in interviewers\.json/);
    } finally {
      job.interviewer_id = original;
    }
    expect(await count("interviewers")).toBe(0);
    expect(await count("jobs")).toBe(0);
    expect(saveFile).not.toHaveBeenCalled();
  });
});
