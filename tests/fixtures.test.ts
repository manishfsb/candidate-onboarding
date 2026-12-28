import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openLocal, type Db } from "@/lib/db";
import interviewers from "@/lib/db/fixtures/interviewers.json";
import postings from "@/lib/db/fixtures/niural-jobs.json";
import { seed } from "@/lib/db/seed";
import { OPTIONAL_PREFIX } from "@/lib/nice-to-have";
import { seedDemo } from "./helpers/demo";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = postings.jobs.map((job) => job.id);

let db: Db;
beforeEach(async () => {
  for (const key of ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_SECRET_KEY"]) vi.stubEnv(key, "");
  db = await openLocal();
  await migrate(db);
});
afterEach(() => vi.unstubAllEnvs());

const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`))[0].n;

describe("seeding", () => {
  it("adds only the interviewers and open roles, once, even when two processes start together", async () => {
    expect((await Promise.all([seed(db), seed(db)])).sort()).toEqual([false, true]);
    expect(await count("interviewers")).toBe(interviewers.length);
    expect(await db.query("select status, count(*)::int as n from jobs group by status")).toEqual([{ status: "open", n: ids.length }]);
    for (const table of ["candidates", "applications", "interviews", "offers", "onboarding"]) expect(await count(table), table).toBe(0);
    const teams = await db.query<{ team: string; name: string }>(
      "select distinct j.team, i.name from jobs j join interviewers i on i.id = j.interviewer_id",
    );
    for (const { team, name } of teams) expect(name, team).toBe(team === "Engineering" ? "Marcus Lee" : "Rachel Stone");
  });

  it("marks only the items under a nice-to-have heading as optional", async () => {
    await seed(db);
    const optionalHeadings = ["Nice to have", "Nice to Have", "Nice-to-Have", "Bonus Points", "Preferred Skills", "Preferred / Bonus"];
    const stored = new Map((await db.query<{ id: string; requirements: string[] }>("select id, requirements from jobs")).map((job) => [job.id, job.requirements]));
    let marked = 0;
    for (const job of postings.jobs) {
      const expected = job.sections.flatMap((section) => {
        if (!("field" in section) || section.field !== "requirements") return [];
        const optional = optionalHeadings.includes(section.heading ?? section.paragraphs?.[0] ?? "");
        return (section.bullets ?? []).map((bullet) => (optional ? OPTIONAL_PREFIX : "") + bullet);
      });
      expect(stored.get(job.id), job.slug).toEqual(expected);
      expect(expected.some((item) => !item.startsWith(OPTIONAL_PREFIX)), job.slug).toBe(true);
      if (expected.some((item) => item.startsWith(OPTIONAL_PREFIX))) marked++;
    }
    expect(marked).toBe(13);
  });

  it("adds a missing role back without changing edited roles, interviewers or applicants", async () => {
    await seedDemo(db);
    await db.query("delete from jobs where id = $1", [ids[1]]);
    await db.query("update jobs set status = 'paused', title = 'Edited' where id = $1", [ids[0]]);
    await db.query("update interviewers set name = 'New Name' where id = $1", [uuid(1)]);
    const applications = await db.query("select * from applications order by id");
    expect(await seed(db)).toBe(true);
    expect(await seed(db)).toBe(false);
    expect(await db.query("select status from jobs where id = $1", [ids[1]])).toEqual([{ status: "open" }]);
    expect(await db.query("select status, title from jobs where id = $1", [ids[0]])).toEqual([{ status: "paused", title: "Edited" }]);
    expect(await db.query("select name from interviewers where id = $1", [uuid(1)])).toEqual([{ name: "New Name" }]);
    expect(await db.query("select * from applications order by id")).toEqual(applications);
  });

  it("gives one role three rounds, once, and keeps later changes", async () => {
    await seed(db);
    const rounds = () => db.query<{ slug: string; round: number; name: string }>(
      `select j.slug, p.round, i.name from job_interviewers p join jobs j on j.id = p.job_id
       join interviewers i on i.id = p.interviewer_id order by j.slug, p.round`);
    const slug = "ai-product-operator-new-york-city";
    expect(await rounds()).toEqual([
      { slug, round: 1, name: "Dana Ellis" }, { slug, round: 2, name: "Rachel Stone" }, { slug, round: 3, name: "Marcus Lee" },
    ]);
    expect(await db.query("select slug from jobs where interview_rounds <> 1")).toEqual([{ slug }]);
    await db.query("delete from job_interviewers where round = 3");
    await db.query("update jobs set interview_rounds = 2 where slug = $1", [slug]);
    expect(await seed(db)).toBe(false);
    expect(await rounds()).toHaveLength(2);
    expect(await db.query("select interview_rounds from jobs where slug = $1", [slug])).toEqual([{ interview_rounds: 2 }]);
  });

  it("adds the rounds to a database that already had the roles, without touching its people", async () => {
    await seedDemo(db);
    // As on a database set up before rounds existed.
    await db.query("delete from job_interviewers");
    await db.query("update jobs set interview_rounds = 1");
    await db.query("delete from interviewers where id = $1", [uuid(3)]);
    await db.query("update interviewers set email = 'real.address@example.org' where id = $1", [uuid(2)]);
    const interviews = await db.query("select * from interviews order by id");
    expect(await seed(db)).toBe(true);
    expect(await seed(db)).toBe(false);
    expect(await count("job_interviewers")).toBe(3);
    expect(await db.query("select email from interviewers where id = $1", [uuid(2)])).toEqual([{ email: "real.address@example.org" }]);
    expect(await db.query("select * from interviews order by id")).toEqual(interviews);
  });

  it("leaves unrelated job data alone", async () => {
    await db.query("insert into interviewers (id, name, email) values ($1, 'Test', 'test@example.com')", [uuid(1)]);
    await db.query(
      `insert into jobs (slug, title, team, location, experience_level, summary, responsibilities, requirements, interviewer_id)
       values ('other', 'Other', 'Demo', 'Remote', 'Junior', 'Test', '{}', '{}', $1)`, [uuid(1)],
    );
    expect(await seed(db)).toBe(false);
    expect(await db.query("select slug, status from jobs")).toEqual([{ slug: "other", status: "open" }]);
  });
});

describe("people for tests", () => {
  it("have known ids and sit on made-up jobs, apart from the open roles", async () => {
    await seedDemo(db);
    expect(await db.query("select status, count(*)::int as n from jobs group by status order by status")).toEqual([
      { status: "closed", n: 3 }, { status: "open", n: ids.length }, { status: "paused", n: 1 },
    ]);
    const [priya] = await db.query(
      `select a.id, c.id as candidate_id, a.job_id, a.status, i.id as interview_id
       from applications a join candidates c on c.id = a.candidate_id join interviews i on i.application_id = a.id
       where c.email = 'priya.nair@example.com'`,
    );
    expect(priya).toEqual({ id: uuid(203), candidate_id: uuid(103), job_id: uuid(11), interview_id: uuid(303), status: "shortlisted" });
    expect((await db.query<{ id: string }>("select id from offers order by id")).map((o) => o.id)).toEqual([407, 408, 409].map(uuid));
    expect(await count("onboarding")).toBe(1);
  });
});
