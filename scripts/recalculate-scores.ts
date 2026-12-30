/**
 * Brings saved scores up to date after a job, the threshold or the points change. Makes no Claude calls.
 * Safe to run more than once.
 *   npm run scores:recalculate
 * On the live site, the timed check then researches everyone this shortlists, for about 5 cents each.
 * To research everyone who is shortlisted and has no research yet, however long ago:
 *   npm run scores:recalculate -- --research
 */
import { missedResearch, runResearch, STUCK_AFTER_MINUTES } from "@/features/screening/research";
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

  // Read first, so someone the timed check takes in between is not counted as left out.
  const soon = new Set(await missedResearch(db));
  const waiting = await db.query<{ id: string; name: string }>(
    `select a.id, c.full_name as name from applications a join candidates c on c.id = a.candidate_id
     left join lateral (select result->>'state' as state, created_at from research_profiles
                        where application_id = a.id order by id desc limit 1) r on true
     where a.status = 'shortlisted' and exists (select 1 from screenings s where s.application_id = a.id)
       and (r.created_at is null or r.state = 'failed'
            or (r.state = 'running' and r.created_at < now() - make_interval(mins => $1)))
     order by c.full_name`,
    [STUCK_AFTER_MINUTES],
  );
  if (!waiting.length && !soon.size) return;
  if (!process.argv.includes("--research")) {
    const others = waiting.filter(({ id }) => !soon.has(id)).length;
    if (soon.size) console.log(`${soon.size} shortlisted lately without research. The timed check on the live site researches them by itself, for about 5 cents each.`);
    if (others) console.log(`${others} more shortlisted without research. Nothing happens to them. Add "-- --research" to research everyone listed here now, for about 5 cents each.`);
    return;
  }
  // A few at a time, to stay within the search limits.
  for (let i = 0; i < waiting.length; i += 3)
    await Promise.all(
      waiting.slice(i, i + 3).map(async ({ id, name }) =>
        // Skips anyone a recruiter has moved since the list was read.
        console.log(`${name}: research ${await runResearch(db, id, { onlyIfShortlisted: true })}`),
      ),
    );
}

main().then(
  () => process.exit(0),
  (error: Error) => {
    console.error(error.message);
    process.exit(1);
  },
);
