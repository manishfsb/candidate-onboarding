import { z } from "zod";
import type { Db } from "./index";
import snapshot from "./fixtures/niural-jobs.json";

// Recognize the original demo even on databases created before the JSON fixtures.
const originals = [
  ["00000000-0000-4000-8000-000000000011", "ai-product-operator"],
  ["00000000-0000-4000-8000-000000000012", "backend-engineer-payroll"],
  ["00000000-0000-4000-8000-000000000013", "customer-success-manager"],
];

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

// Validate the bundled data before setup writes files or opens a transaction.
const parsed = z.array(posting).min(1).parse(snapshot.jobs);
for (const key of ["id", "slug"] as const) {
  if (new Set(parsed.map((job) => job[key])).size !== parsed.length) {
    throw new Error(`niural-jobs.json: duplicate job ${key}`);
  }
}
const postings = parsed.map((job) => {
  const bullets = (field: "responsibilities" | "requirements") => {
    const items = job.sections.flatMap((s) => s.field === field ? s.bullets ?? [] : []);
    if (!items.length) throw new Error(`niural-jobs.json: ${job.slug} has no ${field}`);
    return items;
  };
  return {
    id: job.id, slug: job.slug, title: job.title, team: job.team,
    location: `${job.locations.join(" or ")} (${job.workplace})`,
    experience_level: job.experience_level, summary: job.summary,
    responsibilities: bullets("responsibilities"), requirements: bullets("requirements"),
  };
});

/** Run inside seed's transaction. Never replace jobs that already have applicants. */
export async function seedPostings(tx: Db): Promise<boolean> {
  await tx.query("select pg_advisory_xact_lock(7242)");
  const demo = await tx.query<{ id: string; slug: string; interviewer_id: string }>(
    "select id, slug, interviewer_id from jobs where id = any($1::uuid[]) order by id for update",
    [originals.map(([id]) => id)],
  );
  if (!originals.every(([id, slug], i) => demo[i]?.id === id && demo[i].slug === slug)) return false;

  const installed = await tx.query<{ id: string }>("select id from jobs where id = any($1::uuid[])", [
    postings.map((job) => job.id),
  ]);
  const ids = new Set(installed.map((row) => row.id));
  const missing = postings.filter((job) => !ids.has(job.id));
  if (!missing.length) return false;

  const rows = missing.map((job) => ({
    ...job, interviewer_id: demo[job.team === "Engineering" ? 1 : 0].interviewer_id,
  }));
  await tx.query(
    `insert into jobs (id, slug, title, team, location, experience_level, summary,
       responsibilities, requirements, interviewer_id)
     select id, slug, title, team, location, experience_level, summary,
       responsibilities, requirements, interviewer_id
     from jsonb_populate_recordset(null::jobs, $1::jsonb)`,
    [JSON.stringify(rows)],
  );
  if (!ids.size) {
    await tx.query("update jobs set status = 'closed' where id = any($1::uuid[]) and status = 'open'",
      [demo.map((job) => job.id)]);
  }
  return true;
}
