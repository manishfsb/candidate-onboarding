import type { Db } from "@/lib/db";

/** How many interviews a job has and who leads each one. Changing it never moves an interview that is already arranged. */

export const MAX_ROUNDS = 3;
export const ROUND_NAMES = ["First", "Second", "Third"];

/** Its message is safe to show to the recruiter. */
export class RoundsError extends Error {}

export interface JobRounds {
  /** The lead interviewer of each round, first round first. */
  leads: string[];
  people: { id: string; name: string }[];
  /** Interviews that are being arranged or booked. They keep their interviewer. */
  arranged: number;
}

const LEADS = `array(select coalesce((select p.interviewer_id from job_interviewers p
    where p.job_id = j.id and p.round = n order by p.position limit 1), j.interviewer_id)::text
  from generate_series(1, j.interview_rounds) n order by n)`;

export async function jobRounds(db: Db, jobId: string): Promise<JobRounds> {
  const [[job], people] = await Promise.all([
    db.query<{ leads: string[]; arranged: number }>(
      `select ${LEADS} as leads,
         (select count(*)::int from interviews i join applications a on a.id = i.application_id
          where a.job_id = j.id and i.status in ('awaiting_candidate', 'awaiting_interviewer', 'confirmed')) as arranged
       from jobs j where j.id = $1`, [jobId]),
    db.query<{ id: string; name: string }>("select id, name from interviewers order by name"),
  ]);
  if (!job) throw new RoundsError("This job no longer exists.");
  return { ...job, people };
}

const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

/** `before` = the interviewers on the page, so an old tab cannot undo a newer change. */
export async function saveRounds(db: Db, jobId: string, leads: string[], before: string[]): Promise<void> {
  if (leads.length < 1 || leads.length > MAX_ROUNDS) throw new RoundsError(`Choose 1 to ${MAX_ROUNDS} interviews.`);
  if (leads.some((id) => !id)) throw new RoundsError("Choose an interviewer for every interview.");
  await db.tx(async (t) => {
    // Everything else locks applications before the job, so the two cannot block each other.
    await t.query("select 1 from applications where job_id = $1 order by id for update", [jobId]);
    await t.query("select 1 from jobs where id = $1 for update", [jobId]);
    const now = await jobRounds(t, jobId);
    if (now.leads.join() === leads.join()) return;
    if (now.leads.join() !== before.join()) throw new RoundsError("Someone changed the interviews meanwhile. Reload the page to see them.");
    if (leads.some((id) => !now.people.some((p) => p.id === id))) throw new RoundsError("This interviewer no longer exists. Reload the page.");

    if (leads.length < now.leads.length) {
      const busy = await t.query<{ name: string }>(
        `select distinct c.full_name as name from interviews i join applications a on a.id = i.application_id join candidates c on c.id = a.candidate_id
         where a.job_id = $1 and i.round > $2 and i.status in ('awaiting_candidate', 'awaiting_interviewer', 'confirmed') order by 1`, [jobId, leads.length]);
      if (busy.length) throw new RoundsError(`An interview you want to remove is already being arranged for ${list(busy.map((p) => p.name))}. Cancel it on their page first.`);
    }
    if (leads.length > now.leads.length) {
      // Their offer was prepared because every interview was finished. One more would block it half way.
      const offers = await t.query<{ name: string }>(
        `select distinct c.full_name as name from offers o join applications a on a.id = o.application_id join candidates c on c.id = a.candidate_id
         where a.job_id = $1 and a.status = 'in_interview' and o.status <> 'withdrawn' order by 1`, [jobId]);
      if (offers.length) throw new RoundsError(`An offer is being prepared for ${list(offers.map((p) => p.name))}. Send or withdraw it before you add an interview.`);
    }

    await t.query("update jobs set interview_rounds = $2, interviewer_id = $3 where id = $1", [jobId, leads.length, leads[0]]);
    await t.query("delete from job_interviewers where job_id = $1 and round > $2", [jobId, leads.length]);
    for (const [n, lead] of leads.entries()) {
      if (lead === now.leads[n]) continue;
      // The new lead may have been the second person of this round.
      await t.query("delete from job_interviewers where job_id = $1 and round = $2 and (position = 1 or interviewer_id = $3)", [jobId, n + 1, lead]);
      await t.query("insert into job_interviewers (job_id, round, position, interviewer_id) values ($1, $2, 1, $3)", [jobId, n + 1, lead]);
    }
    // A round that used the job's first interviewer keeps that person when the first one changes.
    await t.query(
      `insert into job_interviewers (job_id, round, interviewer_id)
       select $1, n, i from unnest($2::uuid[]) with ordinality as chosen (i, n)
       where not exists (select 1 from job_interviewers p where p.job_id = $1 and p.round = n)`, [jobId, leads]);
  });
}
