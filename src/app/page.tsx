import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Placeholder. Phase 1 replaces this page. */
export default async function CareersPage() {
  const db = await getDb();
  const jobs = await db.query<{ id: string; title: string; team: string; location: string }>(
    "select id, title, team, location from jobs where status = 'open' order by title",
  );
  return (
    <>
      <h1 className="text-2xl font-semibold">Open roles</h1>
      <ul className="mt-6 divide-y divide-stone-200">
        {jobs.map((job) => (
          <li key={job.id} className="py-4">
            <p className="font-medium">{job.title}</p>
            <p className="text-sm text-stone-600">{job.team}, {job.location}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
