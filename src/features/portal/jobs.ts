import { getDb } from "@/lib/db";
import snapshot from "@/lib/db/fixtures/niural-jobs.json";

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
  requirements: string[];
  status: "open" | "paused" | "closed";
}

export type Listing = Omit<Job, "summary" | "responsibilities" | "requirements" | "status">;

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
  return db.query<Omit<Job, "status">>(
    `select id, slug, title, team, location, experience_level, summary, responsibilities, requirements
     from jobs where status = 'open' order by title, location`,
  );
}

export async function findJob(slug: string) {
  const db = await getDb();
  const [job] = await db.query<Job>(
    `select id, slug, title, team, location, experience_level, summary, responsibilities, requirements, status
     from jobs where slug = $1`,
    [slug],
  );
  return job && { ...job, posting: postings.get(job.id) };
}
