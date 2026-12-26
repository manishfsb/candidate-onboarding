/**
 * Brings saved scores up to date after a job, the threshold or the points change. Makes no Claude calls
 * and starts no research. Safe to run more than once.
 *   npm run scores:recalculate
 */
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
}

main().then(
  () => process.exit(0),
  (error: Error) => {
    console.error(error.message);
    process.exit(1);
  },
);
