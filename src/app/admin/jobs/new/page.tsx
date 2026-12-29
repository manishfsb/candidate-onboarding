import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { THREE_INTERVIEWERS } from "@/lib/db/seed";
import { listRoles, type SearchParams } from "@/features/dashboard/candidates";
import { JobForm, type JobFields } from "@/features/dashboard/job-form";
import type { OpenJob } from "@/features/dashboard/same-job";
import s from "@/features/dashboard/workspace.module.css";

/** Reading a pasted job description takes a few seconds. */
export const maxDuration = 60;

export default async function NewJob({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { template } = await searchParams;
  const roles = await listRoles();
  const db = await getDb();
  const people = await db.query<{id: string; name: string}>("select id, name from interviewers order by name");
  const source = roles.find(j => j.id === template);
  const [defaults] = source ? await db.query<JobFields>(
    `select title, team, location, experience_level, summary, responsibilities, requirements, pay from jobs where id = $1`, [source.id],
  ) : [];

  const open = await db.query<OpenJob>("select id, title, location from jobs where status = 'open'");

  const heading = <header className={s.greeting}><div><h1>Create a job</h1>
    <p>{source ? `Based on ${source.title}. Publishing creates a separate posting.` : "Published jobs appear on the public careers page."}</p>
  </div></header>;

  if (!people.length) return <div className={s.page}>{heading}<p className={s.empty}>Add an interviewer before publishing a job.</p></div>;
  return <JobForm heading={heading} defaults={defaults} people={people} open={open} requestId={randomUUID()}
    // Also from a template. Someone who left the list has to be replaced by the recruiter.
    standard={THREE_INTERVIEWERS.map((id) => (people.some((person) => person.id === id) ? id : ""))} />;
}
