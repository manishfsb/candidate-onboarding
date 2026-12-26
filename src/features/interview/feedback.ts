import { beginScheduling } from "@/features/scheduling";
import { lockInterview, needPerson, recordAction, releaseSlots, slotsOf, type Interview } from "@/features/scheduling/store";
import type { Db } from "@/lib/db";
import { limits } from "./config";
import { contains } from "./quotes";
import { dropSummary, resetSteps } from "./steps";
import { checkFeedback, openFlags, type FeedbackCheck } from "./check";
import { dbJson } from "@/features/screening/json";
import { jobOf, loadRound, realTranscript, RECOMMENDATIONS, type Feedback, type Recommendation } from "./store";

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

/**
 * After the check: the interviewer edits what was flagged, or keeps it and says why. Edited text is
 * checked again before it counts, so an edit cannot bring in something new. True when it is final.
 */
export async function settleFeedback(db: Db, token: string, input: { notes: string; reason: string }): Promise<{ id: string; final: boolean }> {
  const [notes, reason] = [clean(input.notes), clean(input.reason)];
  if (notes.length < 20) throw new FeedbackError("Please write at least a sentence about what you saw.");
  const load = async (t: Db, interviewId: string) => {
    const [saved] = await t.query<Pick<Feedback, "notes" | "recommendation" | "bias_check" | "settled_at">>(
      "select notes, recommendation, bias_check, settled_at from feedback where interview_id = $1 for update", [interviewId]);
    if (!saved?.bias_check) throw new FeedbackError("Your feedback is still being checked.");
    if (saved.settled_at) throw new FeedbackError("Your feedback was already saved.");
    return { ...saved, check: saved.bias_check };
  };
  const { i, saved } = await db.tx(async (t) => {
    const interview = await lockByToken(t, token);
    return { i: interview, saved: await load(t, interview.id) };
  });
  const left = saved.check.flags.filter((flag) => contains(notes, flag.quote));
  const unexplained = left.filter((flag) => !saved.check.kept?.includes(flag.quote));
  if (unexplained.length && !reason) throw new FeedbackError(`Edit “${unexplained[0].quote}”, or write why you want to keep it.`);

  let check: FeedbackCheck = saved.check;
  let transcriptUsed: string | null | undefined;
  if (notes !== saved.notes) {
    const [round, job] = await Promise.all([loadRound(db, i.id), jobOf(db, i.application_id)]);
    // Outside the transaction, because Claude takes a few seconds.
    const transcript = round && realTranscript(round);
    transcriptUsed = transcript?.content ?? null;
    const again = await checkFeedback({ notes, recommendation: saved.recommendation, requirements: job.requirements, transcript });
    // What was kept stays on record, also when Claude does not flag it a second time. A longer passage is a new one.
    check = { ...again, flags: [...left, ...again.flags.filter((flag) => !left.some((l) => contains(l.quote, flag.quote)))] };
  }
  check = { ...check, kept: left.map((flag) => flag.quote) };
  const final = openFlags(check).length === 0;
  await db.tx(async (t) => {
    await lockByToken(t, token);
    const now = await load(t, i.id);
    // The candidate may have refused recording, or a transcript may have arrived, while Claude was reading.
    const [transcript] = await t.query<{ content: string }>("select content from transcripts where interview_id = $1 and not is_mock", [i.id]);
    const moved = transcriptUsed !== undefined && (transcript?.content ?? null) !== transcriptUsed;
    if (moved || now.notes !== saved.notes || JSON.stringify(now.check) !== JSON.stringify(saved.check))
      throw new FeedbackError("Something changed while your feedback was being checked. Please look at it again and save once more.");
    await t.query(
      `update feedback set original_notes = case when notes = $2 then original_notes else coalesce(original_notes, notes) end, notes = $2,
              kept_reason = case when $3::text <> '' then concat_ws(' / ', kept_reason, $3::text) else kept_reason end,
              bias_check = $4, settled_at = case when $5 then now() end where interview_id = $1`,
      [i.id, notes, unexplained.length ? reason : "", dbJson(check), final]);
    // The text changed, so an earlier comparison with a late transcript is out of date.
    await resetSteps(t, i.id, ["compare"]);
    if (final) await dropSummary(t, i.id);
  });
  return { id: i.id, final };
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

/** A clear yes that nothing contradicts starts the next round by itself. Anything else waits for a person. */
export async function continueAfter(db: Db, i: Interview, recommendation: Recommendation, paused: string | null) {
  if (recommendation !== "hire" || paused) return;
  // A next round that a recruiter cancelled is not started again.
  const [next] = await db.query("select 1 from interviews where application_id = $1 and round > $2", [i.application_id, i.round]);
  if (!next) await beginScheduling(i.application_id);
}
