import { z } from "zod";
import type { Db } from "./index";
import interviewerData from "./fixtures/interviewers.json";
import snapshot from "./fixtures/niural-jobs.json";

/** Adds the interviewers and Niural's published roles. Applicants are never added here. */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const text = z.string().min(1);
const posting = z.object({
  id: z.uuid(),
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  title: text,
  team: text,
  locations: z.array(text).min(1),
  workplace: text,
  experience_level: text,
  summary: text,
  sourceUrl: z.url({ protocol: /^https$/, hostname: /^www\.niural\.com$/ }),
  sections: z.array(z.object({
    heading: text.optional(),
    paragraphs: z.array(text).optional(),
    bullets: z.array(text).optional(),
    field: z.enum(["responsibilities", "requirements"]).optional(),
  })).min(1),
});

/** Jobs keep one list of requirements, so optional ones say so in their text. Scoring reads this wording. */
const OPTIONAL_HEADING = /nice[ -]to[ -]have|bonus|preferred/i;
export const OPTIONAL_PREFIX = "Nice to have: ";

// Validate the bundled data before setup opens a transaction.
const person = z.object({ id: z.int(), name: text, email: z.email() });
const interviewers = z.tuple([person, person, person]).parse(interviewerData);
const [general, engineering, recruiter] = interviewers;

/** This role has three interviews, each with its own interviewer. The others have one. */
const THREE_ROUNDS = { slug: "ai-product-operator-new-york-city", interviewers: [recruiter, general, engineering] };
const parsed = z.array(posting).min(1).parse(snapshot.jobs);
for (const key of ["id", "slug"] as const) {
  if (new Set(parsed.map((job) => job[key])).size !== parsed.length) {
    throw new Error(`niural-jobs.json: duplicate job ${key}`);
  }
}
const postings = parsed.map((job) => {
  const bullets = (field: "responsibilities" | "requirements") => {
    const items = job.sections.flatMap((s) => {
      if (s.field !== field) return [];
      const prefix = field === "requirements" && OPTIONAL_HEADING.test(s.heading ?? s.paragraphs?.[0] ?? "") ? OPTIONAL_PREFIX : "";
      return (s.bullets ?? []).map((bullet) => prefix + bullet);
    });
    if (!items.length) throw new Error(`niural-jobs.json: ${job.slug} has no ${field}`);
    return items;
  };
  return {
    id: job.id, slug: job.slug, title: job.title, team: job.team,
    location: `${job.locations.join(" or ")} (${job.workplace})`,
    experience_level: job.experience_level, summary: job.summary,
    responsibilities: bullets("responsibilities"), requirements: bullets("requirements"),
    // The first interview is always the recruiter screen.
    interviewer_id: uuid(recruiter.id),
  };
});

/** Adds only what is missing. Existing jobs keep their edits. Returns whether anything was added. */
export async function seed(db: Db): Promise<boolean> {
  return db.tx(async (t) => {
    // Two processes starting together must not both add the data.
    await t.query("select pg_advisory_xact_lock(7241)");
    const existing = new Set((await t.query<{ id: string }>("select id from jobs")).map((job) => job.id));
    const missing = postings.filter((job) => !existing.has(job.id));
    // A database that has jobs but none of ours belongs to someone else.
    if (existing.size && missing.length === postings.length) return false;

    for (const i of interviewers)
      await t.query("insert into interviewers (id, name, email) values ($1, $2, $3) on conflict (id) do nothing", [uuid(i.id), i.name, i.email]);
    await t.query(
      `insert into jobs (id, slug, title, team, location, experience_level, summary,
         responsibilities, requirements, interviewer_id)
       select id, slug, title, team, location, experience_level, summary,
         responsibilities, requirements, interviewer_id
       from jsonb_populate_recordset(null::jobs, $1::jsonb)`,
      [JSON.stringify(missing)],
    );
    return (await addRounds(t)) || missing.length > 0;
  });
}

/** Once per database. A job whose interviewers were already chosen is left alone. */
async function addRounds(t: Db): Promise<boolean> {
  const { slug, interviewers } = THREE_ROUNDS;
  const [job] = await t.query<{ id: string }>(
    `update jobs set interview_rounds = $2 where slug = $1 and not exists (select 1 from job_interviewers where job_id = jobs.id) returning id`,
    [slug, interviewers.length],
  );
  if (!job) return false;
  for (const [n, i] of interviewers.entries())
    await t.query("insert into job_interviewers (job_id, round, interviewer_id) values ($1, $2, $3)", [job.id, n + 1, uuid(i.id)]);
  return true;
}
