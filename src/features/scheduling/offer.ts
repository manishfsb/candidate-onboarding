import { newToken } from "@/lib/crypto";
import { getDb, type Db } from "@/lib/db";
import type { Status } from "@/lib/status";
import { settle } from "./settle";

/**
 * Starts scheduling for someone who was just shortlisted, or who finished one round and has another.
 * Safe to call again: it continues what is already there. Never throws, so it cannot undo the caller's work.
 */
export async function beginScheduling(applicationId: string): Promise<void> {
  try {
    const id = await openInterview(await getDb(), applicationId);
    if (id) await settle(id);
  } catch (error) {
    // The profile still shows a button to start by hand.
    console.error(`Scheduling did not start for ${applicationId}:`, error instanceof Error ? error.message : error);
  }
}

/** Creates the interview for the next round, or returns the one that is already open. */
export async function openInterview(db: Db, applicationId: string): Promise<string | null> {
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
    if (round > application.rounds) return null;
    const [created] = await t.query<{ id: string }>(
      `insert into interviews (application_id, interviewer_id, round, candidate_token, interviewer_token)
       select a.id, coalesce((select p.interviewer_id from job_interviewers p
                              where p.job_id = j.id and p.round = $2 order by p.position limit 1), j.interviewer_id), $2, $3, $4
       from applications a join jobs j on j.id = a.job_id where a.id = $1 returning id`,
      [applicationId, round, newToken(), newToken()],
    );
    return created.id;
  });
}
