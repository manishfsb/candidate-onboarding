import { deliver } from "@/features/scheduling/deliver";
import { dbJson } from "@/features/screening/json";
import { explainAiError } from "@/features/screening/errors";
import { sendEmail } from "@/lib/adapters/messages";
import { isLive } from "@/lib/config";
import { getDb, type Db } from "@/lib/db";
import { analyse } from "./analysis";
import { checkFeedback, withComparison } from "./check";
import { limits } from "./config";
import { askEmail, guideEmail, remindEmail } from "./emails";
import { continueAfter } from "./feedback";
import { factsFor, writeGuide } from "./guide";
import { canRecord, collectNotes, loadSample, sendNotetaker } from "./notes";
import { dropSummary, givenUp, runStep, type Save } from "./steps";
import { backgroundOf, jobOf, loadRound, realTranscript, roundsOf, type Round } from "./store";
import { plainDisagreements, sourcesFor, whyPaused, writeSummary } from "./summary";

const HOUR = 3_600_000;
const hoursSince = (at: Date | null | undefined) => (at ? (Date.now() - at.getTime()) / HOUR : -1);

/** Supabase Cron calls this. Safe to run twice, or twice at once: every step is claimed first. */
export async function runInterviewJobs(): Promise<{ checked: number; failed: number }> {
  const db = await getDb();
  const rows = await db.query<{ id: string }>(
    `select i.id from interviews i join applications a on a.id = i.application_id
     where i.status in ('confirmed', 'completed') and a.status = 'in_interview'
       and coalesce((select max(s.ends_at) from interview_slots s where s.interview_id = i.id and s.status = 'confirmed'), i.created_at)
           > now() - make_interval(days => $1)
     order by i.created_at`, [limits.daysBack]);
  let failed = 0;
  for (let n = 0; n < rows.length; n += 5)
    for (const ok of await Promise.all(rows.slice(n, n + 5).map(({ id }) => advance(id)))) if (!ok) failed++;
  return { checked: rows.length, failed };
}

/** Does whatever is due for one interview. Also runs right after a person or Fireflies changed something. */
export async function advance(interviewId: string): Promise<boolean> {
  try {
    const db = await getDb();
    const round = await loadRound(db, interviewId);
    if (!round || !["confirmed", "completed"].includes(round.i.status) || round.i.application_status !== "in_interview") return true;
    await before(db, round);
    await during(db, round);
    await after(db, interviewId);
    return true;
  } catch (error) {
    console.error(`Interview check failed for ${interviewId}:`, error instanceof Error ? error.message : error);
    return false;
  }
}

const claude = async (work: () => Promise<Save>) => {
  try { return await work(); } catch (error) { throw explainAiError(error, "interview"); }
};

async function before(db: Db, round: Round) {
  const { i, slot } = round;
  if (i.status !== "confirmed" || !slot || slot.ends_at < new Date()) return;
  await runStep(db, i.id, "guide", () => claude(async () => {
    const [job, background, rounds] = await Promise.all([jobOf(db, i.application_id), backgroundOf(db, i.application_id), roundsOf(db, i.application_id)]);
    const guide = await writeGuide(job, factsFor(job, background, rounds.filter((r) => r.i.round < i.round)));
    return async (t) => void (await t.query("update interviews set guide = $2 where id = $1", [i.id, dbJson(guide)]));
  }));
  const [{ ready }] = await db.query<{ ready: boolean }>("select guide is not null as ready from interviews where id = $1", [i.id]);
  if (ready && slot.starts_at > new Date() && -hoursSince(slot.starts_at) <= limits.guideHoursBefore)
    await runStep(db, i.id, "guide_email", () => email(db, round, guideEmail(i), "guide"));
}

async function during(db: Db, round: Round) {
  const { i, slot } = round;
  const now = new Date();
  if (i.status !== "confirmed" || !slot || slot.starts_at > now || slot.ends_at < now || !canRecord(round)) return;
  // The bot can only join once the call is open, so a few tries are normal. Fireflies allows 3 per 20 minutes.
  await runStep(db, i.id, "notetaker", () => sendNotetaker(round), { waitMinutes: 7 });
}

async function after(db: Db, interviewId: string) {
  let round = (await loadRound(db, interviewId))!;
  const { i, slot } = round;
  const done = i.status === "completed";
  const over = done || Boolean(slot && slot.ends_at <= new Date());
  if (!over || round.not_held_at) return;

  if (!round.feedback) await runStep(db, i.id, "ask", () => email(db, round, askEmail(i), "ask"));
  await remind(db, round);

  if (!round.transcript || round.transcript.is_mock) {
    if (canRecord(round)) await runStep(db, i.id, "notes", () => collectNotes(db, round));
    // Without a notetaker, or when it failed for good, the sample stands in once someone says the interview
    // took place. After a refusal there is nothing to stand in for.
    const failed = !canRecord(round) || givenUp((await loadRound(db, i.id))!.steps, "notes");
    if (done && !round.transcript && failed && !round.steps.no_recording) await loadSample(db, i.id);
  }
  round = (await loadRound(db, interviewId))!;

  await Promise.all([analyseNotes(db, round), checkNotes(db, round)]);
  if (done) await summarise(db, (await loadRound(db, interviewId))!);
}

async function email(db: Db, { i }: Round, content: Omit<Parameters<typeof sendEmail>[0], "to" | "dedupeKey">, name: string) {
  const result = await deliver(db, { ...content, to: i.interviewer_email, dedupeKey: `interview-${name}:${i.id}`, applicationId: i.application_id });
  if (result !== "sent") throw new Error("The email may not have arrived, because the app stopped while sending it");
}

/** One reminder, for missing feedback or for flagged passages that nobody has answered. */
async function remind(db: Db, round: Round) {
  const { i, feedback, steps } = round;
  if (feedback?.settled_at || (feedback && !feedback.bias_check)) return;
  const since = feedback ? feedback.created_at : steps.ask?.done_at;
  if (hoursSince(since) >= limits.remindAfterHours)
    await runStep(db, i.id, "remind", () => email(db, round, remindEmail(i, Boolean(feedback)), "remind"));
}

async function analyseNotes(db: Db, { i, transcript }: Round) {
  // A sample analysis from before there was a key is replaced by a real one.
  const again = Boolean(transcript?.analysis?.is_mock) && isLive.ai();
  if (!transcript || (transcript.analysis && !again)) return;
  await runStep(db, i.id, again ? "analysis_again" : "analysis", () => claude(async () => {
    const job = await jobOf(db, i.application_id);
    const analysis = await analyse({ title: job.title, requirements: job.requirements, transcript: transcript.content, people: { candidate: i.candidate_name, interviewer: i.interviewer_name } });
    return async (t) => {
      // Fireflies' free plan writes only a few summaries, so Claude's fills the gap.
      const replaced = transcript.analysis?.summary ?? "";
      await t.query("update transcripts set analysis = $2, summary = case when summary in ('', $4) then $3 else summary end where interview_id = $1",
        [i.id, dbJson(analysis), analysis.summary, replaced]);
      await dropSummary(t, i.id);
    };
  }));
}

async function checkNotes(db: Db, round: Round) {
  const { i, feedback } = round;
  const transcript = realTranscript(round);
  if (!feedback) return;
  const first = feedback.bias_check;
  if (first) {
    // Feedback often comes before the transcript. The recruiter sees what differs. The interviewer is not asked again.
    if (transcript && first.compared === "nothing")
      await runStep(db, i.id, "compare", async () => {
        const job = await jobOf(db, i.application_id);
        const second = await checkFeedback({ notes: feedback.notes, recommendation: feedback.recommendation, requirements: job.requirements, transcript });
        if (second.words_only) throw new Error("Claude could not compare the feedback with the transcript");
        return async (t) => {
          await t.query("update feedback set bias_check = $2 where interview_id = $1 and notes = $3", [i.id, dbJson(withComparison(first, second)), feedback.notes]);
          await dropSummary(t, i.id);
        };
      });
    return;
  }
  await runStep(db, i.id, "check", async () => {
    const job = await jobOf(db, i.application_id);
    const check = await checkFeedback({ notes: feedback.notes, recommendation: feedback.recommendation, requirements: job.requirements, transcript });
    // Nothing flagged: the feedback counts as it is.
    return async (t) => void (await t.query("update feedback set bias_check = $2, settled_at = case when $3 then now() end where interview_id = $1 and settled_at is null",
      [i.id, dbJson(check), check.flags.length === 0]));
  });
}

/** Waits for settled feedback and the transcript analysis, unless those have been given up. */
async function summarise(db: Db, round: Round) {
  const { i, feedback, transcript, steps } = round;
  if (feedback && !feedback.settled_at) return;
  if (transcript ? !transcript.analysis && !givenUp(steps, "analysis") : canRecord(round) && !givenUp(steps, "notes")) return;
  let paused: string | null = null;
  const finished = await runStep(db, i.id, "summary", () => claude(async () => {
    const [job, background, rounds] = await Promise.all([jobOf(db, i.application_id), backgroundOf(db, i.application_id), roundsOf(db, i.application_id)]);
    const past = rounds.filter((r) => r.i.status === "completed" && r.i.round <= i.round);
    const plain = plainDisagreements(past, background);
    const opinions = feedback ? past.flatMap((r) => r.feedback?.recommendation ?? []) : [];
    const summary = await writeSummary(job, sourcesFor(past, background), plain.map((d) => d.text), opinions);
    paused = whyPaused(plain, summary);
    return async (t) => void (await t.query("update interviews set decision_summary = $2 where id = $1", [i.id, dbJson(summary)]));
  }));
  if (finished && feedback) await continueAfter(db, i, feedback.recommendation, paused);
}
