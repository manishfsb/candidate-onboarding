import { fetchNotes, findMeeting, joinMeeting, mockNotes, sameMeeting, type MeetingNotes } from "@/lib/adapters/notetaker";
import { isLive } from "@/lib/config";
import type { Db } from "@/lib/db";
import { dbJson } from "@/features/screening/json";
import { openFlags, type FeedbackCheck } from "./check";
import { limits } from "./config";
import { transcriptChanged, resetSteps, type Save, type StepName } from "./steps";
import type { Round } from "./store";

/** The notetaker: joining the call, and saving the transcript however it arrives. */

/** Only a real Google Meet call can be recorded, and only while the candidate has not refused. */
export const canRecord = ({ i, steps }: Pick<Round, "i" | "steps">) =>
  isLive.notetaker() && /^https:\/\/meet\.google\.com\//.test(i.meet_link ?? "") && !steps.no_recording;

/** Started again when the transcript changes, so that no running attempt saves what it read before. */
const READS_TRANSCRIPT: StepName[] = ["analysis", "analysis_again", "check", "compare"];

/** The candidate's or recruiter's choice. A refusal also removes what Fireflies already sent. */
export async function setRecording(db: Db, interviewId: string, allowed: boolean) {
  await db.tx(async (t) => {
    await t.query("select 1 from interviews where id = $1 for update", [interviewId]);
    await resetSteps(t, interviewId, ["no_recording"]);
    if (allowed) return resetSteps(t, interviewId, ["notetaker"]);
    await t.query("insert into interview_steps (interview_id, step, done_at) values ($1, 'no_recording', now())", [interviewId]);
    const removed = await t.query(
      "delete from transcripts where interview_id = $1 and source = 'fireflies' and not is_mock returning id", [interviewId]);
    await t.query("update transcripts set original = null, original_note = null where interview_id = $1", [interviewId]);
    if (!removed.length) return;
    await resetSteps(t, interviewId, READS_TRANSCRIPT);
    await forgetComparison(t, interviewId);
    await transcriptChanged(t, interviewId);
  });
}

export async function sendNotetaker(db: Db, { i }: Round): Promise<Save> {
  // Asked again right before the call: the candidate may have refused a moment ago.
  const [refused] = await db.query("select 1 from interview_steps where interview_id = $1 and step = 'no_recording'", [i.id]);
  if (refused) return async () => {};
  await joinMeeting(i.meet_link!, `${i.candidate_name}, ${i.job_title}`.slice(0, 256));
  return async (t) => void (await t.query("update interviews set notetaker_requested_at = now() where id = $1", [i.id]));
}

/** The webhook normally brings the notes first. This finds them when it got lost. */
export async function collectNotes(db: Db, { i, slot }: Round) {
  const id = await findMeeting(i.meet_link!, new Date((slot?.starts_at.getTime() ?? Date.now()) - 3_600_000));
  if (!id) throw new Error("Fireflies has no transcript of this meeting yet");
  await saveNotes(db, i.id, await fetchNotes(id), "fireflies");
}

export const loadSample = (db: Db, interviewId: string) => saveNotes(db, interviewId, mockNotes(`mock:${interviewId}`), "fireflies");

const clean = (text: string) => text.replaceAll("\0", "");

/**
 * Saves a transcript. A real one replaces the sample, and a newer version replaces the older one.
 * Of two recordings of the same call, the longer one stays. What a recruiter pasted is only replaced
 * by another paste, and nothing from Fireflies is kept after a refusal. New words are analysed again.
 */
export async function saveNotes(db: Db, interviewId: string, notes: MeetingNotes, source: "fireflies" | "pasted"): Promise<boolean> {
  const content = clean(notes.content).slice(0, limits.maxTranscript);
  return db.tx(async (t) => {
    await t.query("select 1 from interviews where id = $1 for update", [interviewId]);
    const [refused] = await t.query("select 1 from interview_steps where interview_id = $1 and step = 'no_recording'", [interviewId]);
    if (refused && source === "fireflies" && !notes.isMock) return false;
    const [old] = await t.query<{ source: string; external_id: string | null; content: string; summary: string; is_mock: boolean }>(
      "select source, external_id, content, summary, is_mock from transcripts where interview_id = $1", [interviewId]);
    const summary = clean(notes.summary).replaceAll("**", "").trim(); // Fireflies marks headings with stars.
    if (old) {
      const newer = notes.externalId === old.external_id || source === "pasted" || content.length > old.content.length;
      if (notes.isMock || (!old.is_mock && !newer) || (old.source === "pasted" && source !== "pasted")) return false;
    }
    await t.query(
      `insert into transcripts (interview_id, external_id, source, content, summary, is_mock) values ($1, $2, $3, $4, $5, $6)
       on conflict (interview_id) do update set external_id = excluded.external_id, source = excluded.source, content = excluded.content,
         summary = case when excluded.summary = '' and excluded.content = transcripts.content then transcripts.summary else excluded.summary end,
         is_mock = excluded.is_mock,
         -- A corrected copy never hides what Fireflies really sent.
         original = case when excluded.source <> 'pasted' then null
           when transcripts.source = 'fireflies' and not transcripts.is_mock then transcripts.content else transcripts.original end,
         original_note = case when excluded.content = transcripts.content then transcripts.original_note end,
         analysis = case when excluded.content = transcripts.content then transcripts.analysis end`,
      [interviewId, notes.externalId, source, content, summary, notes.isMock],
    );
    if (old?.content !== content) {
      await resetSteps(t, interviewId, READS_TRANSCRIPT);
      await forgetComparison(t, interviewId);
      await transcriptChanged(t, interviewId);
    }
    return true;
  });
}

/** What an earlier transcript showed about the feedback does not hold for this one. It is compared again. */
async function forgetComparison(t: Db, interviewId: string) {
  const [row] = await t.query<{ bias_check: FeedbackCheck | null }>("select bias_check from feedback where interview_id = $1 for update", [interviewId]);
  if (row?.bias_check?.compared !== "transcript") return;
  const flags = row.bias_check.flags.filter((flag) => !["contradicted", "unsupported"].includes(flag.kind));
  const check: FeedbackCheck = { ...row.bias_check, compared: "nothing", flags };
  await t.query("update feedback set bias_check = $2, settled_at = case when $3 then coalesce(settled_at, now()) else settled_at end where interview_id = $1",
    [interviewId, dbJson(check), openFlags(check).length === 0]);
}

/** Called by the webhook. Returns the interview, or null when the meeting is not one of ours. */
export async function receiveNotes(db: Db, meetingId: string): Promise<string | null> {
  const notes = await fetchNotes(meetingId);
  const rows = await db.query<{ id: string; external_id: string | null; meet_link: string | null }>(
    `select i.id, t.external_id, i.meet_link from interviews i left join transcripts t on t.interview_id = i.id
     where i.status in ('confirmed', 'completed') and (t.external_id = $1 or i.meet_link is not null)`, [notes.externalId]);
  const match = rows.find((row) => row.external_id === notes.externalId) ?? rows.find((row) => sameMeeting(row.meet_link, notes.meetingLink));
  if (!match || notes.isMock) return null;
  await saveNotes(db, match.id, notes, "fireflies");
  return match.id;
}
