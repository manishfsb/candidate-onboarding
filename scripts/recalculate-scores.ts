/**
 * Brings saved scores up to date after a job, the threshold or the points change. Makes no Claude calls.
 * Safe to run more than once.
 *   npm run scores:recalculate
 * To also research everyone who is shortlisted and has no research yet, for about 5 cents each:
 *   npm run scores:recalculate -- --research
 */
import { researchApplication } from "@/features/screening";
import { recalculate } from "@/features/screening/recalculate";
import { getDb } from "@/lib/db";

async function main() {
  const db = await getDb();
  const people = await db.query<{ id: string; name: string; title: string }>(
    `select a.id, c.full_name as name, j.title from applications a
     join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     where exists (select 1 from screenings s where s.application_id = a.id) order by j.title, c.full_name`,
  );
  const score = async (id: string) =>
    (await db.query<{ score: number }>("select score from screenings where application_id = $1 order by id desc limit 1", [id]))[0].score;
  for (const { id, name, title } of people) {
    const before = await score(id);
    const outcome = await recalculate(db, id);
    console.log(`${title}: ${name}, ${before} to ${await score(id)}, ${outcome}`);
  }

  const waiting = await db.query<{ id: string; name: string }>(
    `select a.id, c.full_name as name from applications a join candidates c on c.id = a.candidate_id
     where a.status = 'shortlisted' and exists (select 1 from screenings s where s.application_id = a.id)
       and not exists (select 1 from research_profiles r where r.application_id = a.id
                       and coalesce(r.result->>'state', 'done') <> 'failed')
     order by c.full_name`,
  );
  if (!waiting.length) return;
  if (!process.argv.includes("--research")) {
    console.log(`${waiting.length} shortlisted without research. Add "-- --research" to research them.`);
    return;
  }
  // A few at a time, to stay within the search limits.
  for (let i = 0; i < waiting.length; i += 3)
    await Promise.all(
      waiting.slice(i, i + 3).map(async ({ id, name }) => console.log(`${name}: research ${await researchApplication(id)}`)),
    );
}

main().then(
  () => process.exit(0),
  (error: Error) => {
    console.error(error.message);
    process.exit(1);
  },
);
