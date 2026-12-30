import { getDb, type Db } from "@/lib/db";
import { OUT, transition, type Status } from "@/lib/status";
import { settle } from "./settle";
import { ACTIVE, lockInterview, needPerson, openNotices, recordAction, releaseSlots, saveRequests, SUPERSEDED } from "./store";

/** In one of these, no interview should be open. */
const LEFT: Status[] = ["applied", "screened", ...OUT];

/**
 * Frees everything held for someone who left the interview stage. Does nothing for a person who is
 * back in it, in case two quick changes finish out of order. Never throws; the timed job retries.
 */
export async function cancelInterviews(applicationId: string): Promise<void> {
  try {
    const db = await getDb();
    const open = await db.query<{ id: string }>(
      `select i.id from interviews i join applications a on a.id = i.application_id
       where i.application_id = $1 and i.status = any($2::text[]) and a.status = any($3::text[])`,
      [applicationId, ACTIVE, LEFT],
    );
    for (const { id } of open) if (await closeInterview(db, id, { onlyIfLeft: true })) await settle(id);
  } catch (error) {
    console.error(`Could not cancel interviews for ${applicationId}:`, error instanceof Error ? error.message : error);
  }
}

/** Marks the interview as cancelled and frees its times. `settle` then removes the calendar events. */
export async function closeInterview(
  db: Db,
  interviewId: string,
  options: { onlyIfLeft?: boolean; note?: string } = {},
): Promise<boolean> {
  return db.tx(async (t) => {
    const i = await lockInterview(t, interviewId);
    if (!ACTIVE.includes(i.status)) return false;
    if (options.onlyIfLeft && !LEFT.includes(i.application_status)) return false;
    await releaseSlots(t, i.id, ["held", "awaiting_interviewer", "confirmed"]);
    await t.query("update interviews set status = 'cancelled', attention = null, attention_at = null where id = $1", [i.id]);
    if (options.note) await recordAction(t, i, options.note, "Cancelled the interview.");
    // A recruiter called off a booked first interview, so the candidate is waiting for one again.
    if (options.note && i.status === "confirmed" && i.round === 1 && i.application_status === "in_interview")
      await transition(t, {
        applicationId: i.application_id, to: "shortlisted",
        actor: { type: "human", name: "Hiring admin" }, reason: options.note,
      });
    return true;
  });
}

/** Frees the old options so that a new set can be sent. */
export async function resetOptions(db: Db, interviewId: string, byRecruiter = false): Promise<boolean> {
  return db.tx(async (t) => {
    const i = await lockInterview(t, interviewId);
    if (!["awaiting_candidate", "awaiting_interviewer"].includes(i.status)) return false;
    await releaseSlots(t, i.id, ["held", "awaiting_interviewer"]);
    await t.query(
      `update interviews set status = 'awaiting_candidate', offered_at = null, nudge_sent_at = null, flagged_at = null where id = $1`,
      [i.id],
    );
    // The interviewer's own times are gone, so the next choice needs their confirmation again. A message
    // of theirs that is still being read is about the old times, and would block that choice.
    i.requests = i.requests.map((r) => ({
      ...r, ...(r.done && { before_restart: true }), ...(r.offered && { offered: false }), ...(r.from === "interviewer" && !r.done && { done: true, outcome: SUPERSEDED }),
    }));
    await saveRequests(t, i.id, i.requests);
    // Whether an email then goes out is shown by the status, not claimed here.
    if (byRecruiter) await recordAction(t, i, openNotices(i).join("\n"), "Asked the app to offer new times.");
    await needPerson(t, i.id, null);
    return true;
  });
}

/** Clears the notice and keeps what it said. */
export async function resolveNotice(db: Db, interviewId: string): Promise<void> {
  await db.tx(async (t) => {
    const i = await lockInterview(t, interviewId);
    if (!openNotices(i).length) return;
    await recordAction(t, i, openNotices(i).join("\n"), "Marked as handled.");
    await needPerson(t, i.id, null);
  });
}
