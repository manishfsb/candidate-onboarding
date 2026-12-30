import { getDb } from "@/lib/db";
import snapshot from "@/lib/db/fixtures/niural-jobs.json";
import type { Section } from "./job-sections";

/** A post from Niural's own careers page. */
export interface OriginalPost { sourceUrl: string; sections: Section[] }

// JSON imports widen the two field names to string. Check them before grouping the post.
function originalSection(section: (typeof snapshot.jobs)[number]["sections"][number]): Section {
  const { field } = section;
  if (field !== undefined && field !== "responsibilities" && field !== "requirements") {
    throw new Error("Unknown job section field in the Niural postings");
  }
  return { ...section, field };
}

const postings = new Map(snapshot.jobs.map(job => [
  job.id, { ...job, sections: job.sections.map(originalSection) },
]));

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
  why_niural: string | null;
  status: "open" | "paused" | "closed";
}

export type Listing = Omit<Job, "summary" | "responsibilities" | "requirements" | "pay" | "why_niural" | "status">;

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
  return db.query<Omit<Job, "status" | "pay" | "why_niural">>(
    `select id, slug, title, team, location, experience_level, summary, responsibilities, requirements
     from jobs where status = 'open' order by title, location`,
  );
}

export async function findJob(slug: string) {
  const db = await getDb();
  const [job] = await db.query<Job>(
    `select id, slug, title, team, location, experience_level, summary, responsibilities, requirements, pay, why_niural, status
     from jobs where slug = $1`,
    [slug],
  );
  return job && { ...job, posting: postings.get(job.id) };
}
