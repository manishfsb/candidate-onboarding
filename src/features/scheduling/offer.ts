import { newToken } from "@/lib/crypto";
import { getDb, type Db } from "@/lib/db";
import type { Status } from "@/lib/status";
import { settle } from "./settle";

/**
 * Starts scheduling for someone who was just shortlisted, or who finished one round and has another.
 * Safe to call again: it continues what is already there. Never throws, so it cannot undo the caller's work.
 * `extraAfter`: a person asked for one more interview than the job has, after reading the summary of this finished one.
 */
export async function beginScheduling(applicationId: string, options: { extraAfter?: string } = {}): Promise<void> {
  try {
    const id = await openInterview(await getDb(), applicationId, options);
    if (id) await settle(id);
  } catch (error) {
    // The profile still shows a button to start by hand.
    console.error(`Scheduling did not start for ${applicationId}:`, error instanceof Error ? error.message : error);
  }
}

/** Creates the interview for the next round, or returns the one that is already open. */
export async function openInterview(db: Db, applicationId: string, { extraAfter }: { extraAfter?: string } = {}): Promise<string | null> {
  return db.tx(async (t) => {
    // Wait for the lock first. A query that waits can still see the job as it was before someone changed its rounds.
    await t.query("select 1 from applications where id = $1 for update", [applicationId]);
    const [application] = await t.query<{ status: Status; rounds: number }>(
      `select a.status, j.interview_rounds as rounds
       from applications a join jobs j on j.id = a.job_id where a.id = $1 for update of a`,
      [applicationId],
    );
    if (!application || !["shortlisted", "in_interview"].includes(application.status)) return null;
    const [open] = await t.query<{ id: string }>(
      "select id from interviews where application_id = $1 and status not in ('cancelled', 'completed')",
      [applicationId],
    );
    if (open) return open.id;
    const [{ round }] = await t.query<{ round: number }>(
      "select count(distinct round)::int + 1 as round from interviews where application_id = $1 and status = 'completed'",
      [applicationId],
    );
    if (round > application.rounds) {
      // A page that was opened earlier can still show the button, so what it was based on has to be true now.
      const [last] = await t.query<{ id: string; suggested: boolean }>(
        `select id, coalesce(decision_summary->>'action' = 'another_interview', false) as suggested from interviews
         where application_id = $1 and status = 'completed' order by round desc, created_at desc limit 1`, [applicationId]);
      if (!extraAfter || last?.id !== extraAfter || !last.suggested) return null;
    }
    const [created] = await t.query<{ id: string }>(
      `insert into interviews (application_id, interviewer_id, round, candidate_token, interviewer_token)
       select a.id, coalesce((select p.interviewer_id from job_interviewers p
                              where p.job_id = j.id and p.round = $2 order by p.position limit 1),
                             -- Nobody is planned for an extra round, so the last interviewer takes it.
                             (select x.interviewer_id from interviews x
                              where x.application_id = a.id and x.status = 'completed' and $2 > j.interview_rounds
                              order by x.round desc, x.created_at desc limit 1), j.interviewer_id), $2, $3, $4
       from applications a join jobs j on j.id = a.job_id where a.id = $1 returning id`,
      [applicationId, round, newToken(), newToken()],
    );
    return created.id;
  });
}
