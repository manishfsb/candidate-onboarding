import { getDb } from "@/lib/db";
import snapshot from "@/lib/db/fixtures/niural-jobs.json";
import { splitRequirements } from "@/lib/nice-to-have";

const postings = new Map(snapshot.jobs.map((job) => [job.id, job]));

export interface Job {
  id: string;
  slug: string;
  title: string;
  team: string;
  location: string;
  experience_level: string;
  summary: string;
  responsibilities: string[];
  /** Optional ones start with OPTIONAL_PREFIX. */
  requirements: string[];
  /** As the job post says it. Empty when it gives no amount. */
  pay: string | null;
  status: "open" | "paused" | "closed";
}

export type Listing = Omit<Job, "summary" | "responsibilities" | "requirements" | "pay" | "status">;

export async function openJobs() {
  const db = await getDb();
  const jobs = await db.query<Listing>(
    "select id, slug, title, team, location, experience_level from jobs where status = 'open' order by title, location",
  );
  return jobs.map((job) => ({ ...job, locations: postings.get(job.id)?.locations ?? [job.location] }));
}

/** Everything a resume is compared with. */
export async function openJobDetails() {
  const db = await getDb();
  return db.query<Omit<Job, "status" | "pay">>(
    `select id, slug, title, team, location, experience_level, summary, responsibilities, requirements
     from jobs where status = 'open' order by title, location`,
  );
}

export async function findJob(slug: string) {
  const db = await getDb();
  const [job] = await db.query<Job>(
    `select id, slug, title, team, location, experience_level, summary, responsibilities, requirements, pay, status
     from jobs where slug = $1`,
    [slug],
  );
  return job && { ...job, posting: postings.get(job.id) };
}

interface Section { heading?: string; paragraphs?: string[]; bullets?: string[] }

/** What a job post shows below its summary. Niural's own posts keep their original sections. */
export function jobSections(job: NonNullable<Awaited<ReturnType<typeof findJob>>>): Section[] {
  if (job.posting) return job.posting.sections;
  const { requirements, niceToHave } = splitRequirements(job.requirements);
  return [
    { heading: "Responsibilities", bullets: job.responsibilities },
    { heading: "Requirements", bullets: requirements },
    ...(niceToHave.length ? [{ heading: "Nice to have", bullets: niceToHave }] : []),
    ...(job.pay ? [{ heading: "Compensation", paragraphs: [job.pay] }] : []),
  ];
}
