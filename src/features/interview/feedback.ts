import { beginScheduling } from "@/features/scheduling";
import { lockInterview, needPerson, recordAction, releaseSlots, slotsOf, type Interview } from "@/features/scheduling/store";
import type { Db } from "@/lib/db";
import { limits } from "./config";
import { contains } from "./quotes";
import { dropSummary } from "./steps";
import type { FeedbackCheck } from "./check";
import { RECOMMENDATIONS, type Recommendation } from "./store";

/** What the interviewer and the recruiter do. Each change happens in one transaction. */

/** A problem that is shown to the person who caused it. */
export class FeedbackError extends Error {}

const clean = (text: string) => text.replaceAll("\0", "").trim().slice(0, limits.maxNotes);

async function lockByToken(t: Db, token: string) {
  const [row] = await t.query<{ id: string }>("select id from interviews where interviewer_token = $1", [token]);
  if (!row) throw new FeedbackError("This link is not valid.");
  const i = await lockInterview(t, row.id);
  if (!["confirmed", "completed"].includes(i.status) || i.application_status === "rejected")
    throw new FeedbackError("This interview is closed, so feedback is not needed anymore.");
  return i;
}

async function hasStarted(t: Db, interviewId: string) {
  const slot = (await slotsOf(t, interviewId)).find((s) => s.status === "confirmed");
  return !slot || slot.starts_at <= new Date();
}

async function finish(t: Db, interviewId: string) {
  await t.query("update interviews set status = 'completed', not_held_at = null, not_held_note = null where id = $1", [interviewId]);
  // A wish to move the interview no longer matters.
  await releaseSlots(t, interviewId, ["held", "awaiting_interviewer"]);
}

export async function submitFeedback(db: Db, token: string, input: { recommendation: string; notes: string }): Promise<string> {
  const notes = clean(input.notes);
  if (!Object.hasOwn(RECOMMENDATIONS, input.recommendation)) throw new FeedbackError("Choose a recommendation.");
  if (notes.length < 20) throw new FeedbackError("Please write at least a sentence about what you saw.");
  return db.tx(async (t) => {
    const i = await lockByToken(t, token);
    if (i.status === "confirmed" && !(await hasStarted(t, i.id))) throw new FeedbackError("The interview has not started yet.");
    const [saved] = await t.query(
      `insert into feedback (interview_id, author, recommendation, notes) values ($1, $2, $3, $4)
       on conflict (interview_id) do nothing returning id`, [i.id, i.interviewer_name, input.recommendation as Recommendation, notes]);
    if (!saved) throw new FeedbackError("Your feedback was already saved.");
    if (i.attention?.includes(NOT_HELD)) await needPerson(t, i.id, null);
    await finish(t, i.id);
    // A summary written without this feedback is out of date.
    await dropSummary(t, i.id);
    return i.id;
  });
}

const NOT_HELD = "says the interview did not take place";

export async function reportNotHeld(db: Db, token: string, note: string): Promise<string> {
  return db.tx(async (t) => {
    const i = await lockByToken(t, token);
    if (i.status !== "confirmed") throw new FeedbackError("This interview is already marked as finished.");
    if (!(await hasStarted(t, i.id))) throw new FeedbackError("The interview has not started yet.");
    const why = clean(note);
    await t.query("update interviews set not_held_at = now(), not_held_note = $2 where id = $1", [i.id, why || null]);
    await needPerson(t, i.id, `${i.interviewer_name} ${NOT_HELD}.${why && ` Reason: “${why}”`} Suggested: ask ${i.candidate_name}, then cancel this interview and send new times.`);
    return i.id;
  });
}

/** After the check: the interviewer edits what was flagged, or keeps it and says why. */
export async function settleFeedback(db: Db, token: string, input: { notes: string; reason: string }): Promise<string> {
  const [notes, reason] = [clean(input.notes), clean(input.reason)];
  if (notes.length < 20) throw new FeedbackError("Please write at least a sentence about what you saw.");
  return db.tx(async (t) => {
    const i = await lockByToken(t, token);
    const [saved] = await t.query<{ bias_check: FeedbackCheck | null; settled_at: Date | null }>(
      "select bias_check, settled_at from feedback where interview_id = $1 for update", [i.id]);
    if (!saved?.bias_check) throw new FeedbackError("Your feedback is still being checked.");
    if (saved.settled_at) throw new FeedbackError("Your feedback was already saved.");
    const left = saved.bias_check.flags.filter((flag) => contains(notes, flag.quote));
    if (left.length && !reason) throw new FeedbackError(`Edit “${left[0].quote}”, or write why you want to keep it.`);
    await t.query(
      `update feedback set original_notes = case when notes = $2 then original_notes else notes end, notes = $2,
              kept_reason = $3, settled_at = now() where interview_id = $1`, [i.id, notes, left.length ? reason : null]);
    return i.id;
  });
}

/** For a recruiter, when the interviewer never answers. The missing feedback is shown in the summary. */
export async function finishWithoutFeedback(db: Db, interviewId: string, note: string): Promise<void> {
  await db.tx(async (t) => {
    const i = await lockInterview(t, interviewId);
    if (i.status !== "confirmed" || !clean(note)) return;
    await finish(t, i.id);
    await recordAction(t, i, clean(note), "Marked the interview as finished.");
    await needPerson(t, i.id, null);
  });
}

/** A clear yes starts the next round by itself. Anything else waits for a person. */
export async function continueAfter(db: Db, i: Interview, recommendation: Recommendation) {
  if (recommendation !== "hire") return;
  // A next round that a recruiter cancelled is not started again.
  const [next] = await db.query("select 1 from interviews where application_id = $1 and round > $2", [i.application_id, i.round]);
  if (!next) await beginScheduling(i.application_id);
}
