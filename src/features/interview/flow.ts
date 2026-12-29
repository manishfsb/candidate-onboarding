import { askHiringManager } from "@/features/offer/auto-ask";
import { deliver } from "@/features/scheduling/deliver";
import { dbJson } from "@/features/screening/json";
import { explainAiError } from "@/features/screening/errors";
import { sendEmail } from "@/lib/adapters/messages";
import { isLive } from "@/lib/config";
import { getDb, type Db } from "@/lib/db";
import { analyse } from "./analysis";
import { checkFeedback, withComparison } from "./check";
import { limits } from "./config";
import { askEmail, guideEmail, readyEmail, remindEmail } from "./emails";
import { continueAfter } from "./feedback";
import { earlierThan } from "./earlier";
import { factsFor, templateFor, writeGuide } from "./guide";
import { canRecord, collectNotes, loadSample, sendNotetaker } from "./notes";
import { dropSummary, givenUp, runStep, transcriptChanged, type Save } from "./steps";
import { backgroundOf, hasEnded, isUnbooked, jobOf, loadRound, realAnalysis, realTranscript, roundsOf, topicsOf, UNBOOKED, type Round } from "./store";
import { isUncompared, plainDisagreements, sourcesFor, whyPaused, writeSummary } from "./summary";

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
       -- Nothing is due before the booking, except the questions.
       or i.status = any($2::text[]) and a.status in ('shortlisted', 'in_interview') and (i.guide is null or i.guide->>'outdated' is not null)
     order by i.created_at`, [limits.daysBack, UNBOOKED]);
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
    if (!round) return true;
    if (isUnbooked(round)) {
      if (["shortlisted", "in_interview"].includes(round.i.application_status) && !(await isResearching(db, round.i.application_id))) await draftGuide(db, round);
      return true;
    }
    if (!["confirmed", "completed"].includes(round.i.status) || round.i.application_status !== "in_interview") return true;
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

/** Research can still run when a person shortlists someone. The questions wait for it, because they ask about what it finds. */
async function isResearching(db: Db, applicationId: string): Promise<boolean> {
  const [latest] = await db.query<{ running: boolean }>(
    `select coalesce(result->>'state' = 'running', false) and created_at > now() - make_interval(mins => $2) as running
     from research_profiles where application_id = $1 order by id desc limit 1`, [applicationId, limits.researchMinutes]);
  return latest?.running ?? false;
}

async function draftGuide(db: Db, { i }: Round) {
  await runStep(db, i.id, "guide", () => claude(async () => {
    const [job, background, rounds, template] = await Promise.all([
      jobOf(db, i.application_id), backgroundOf(db, i.application_id), roundsOf(db, i.application_id), templateFor(db, i.application_id, i.round)]);
    const earlier = earlierThan(rounds, i.round);
    const guide = await writeGuide(job, factsFor(job, background, earlier, i.round), { round: i.round, template, earlier });
    // The interviewer may have written their own plan in the meantime.
    return async (t) => void (await t.query("update interviews set guide = $2 where id = $1 and guide->>'edited_at' is null", [i.id, dbJson(guide)]));
  }));
}

async function before(db: Db, round: Round) {
  const { i, slot } = round;
  // The plan is fixed once the interview starts, because the review form uses the same topics.
  if (i.status !== "confirmed" || !slot || slot.starts_at <= new Date()) return;
  await draftGuide(db, round);
  // An outdated plan waits for its replacement. After the last failed try it goes out as it is, and the page says so.
  const now = (await loadRound(db, i.id))!;
  if (now.guide && (!now.guide.outdated || givenUp(now.steps, "guide")) && -hoursSince(slot.starts_at) <= limits.guideHoursBefore)
    await runStep(db, i.id, "guide_email", () => email(db, round, guideEmail(i), "guide"));
}

async function during(db: Db, round: Round) {
  const { i, slot } = round;
  const now = new Date();
  if (i.status !== "confirmed" || !slot || -hoursSince(slot.starts_at) * 60 > limits.notetakerMinutesBefore || slot.ends_at < now || !canRecord(round)) return;
  // Fireflies can refuse a request, so a few tries are normal. It allows 3 per 20 minutes.
  await runStep(db, i.id, "notetaker", () => sendNotetaker(db, round), { waitMinutes: 7 });
  if (round.steps.notetaker?.done_at && !realTranscript(round) && hoursSince(slot.starts_at) * 60 >= limits.lookAfterMinutes) await lookForNotes(db, round);
}

const lookForNotes = (db: Db, round: Round) => runStep(db, round.i.id, "notes", () => collectNotes(db, round),
  { waitMinutes: round.slot && hoursSince(round.slot.ends_at) * 60 < limits.askWithoutNotesMinutes ? limits.lookEveryMinutes : 10 });

async function after(db: Db, interviewId: string) {
  let round = (await loadRound(db, interviewId))!;
  const { i } = round;
  const done = i.status === "completed";
  if (!hasEnded(round) || round.not_held_at) return;

  if (!round.feedback && !realAnalysis(round) && !assessmentComing(round)) await runStep(db, i.id, "ask", () => email(db, round, askEmail(i), "ask"));
  await remind(db, round);

  if (!round.transcript || round.transcript.is_mock) {
    if (canRecord(round)) await lookForNotes(db, round);
    // Without a notetaker, or when it failed for good, the sample stands in once someone says the interview
    // took place. After a refusal there is nothing to stand in for.
    const failed = !canRecord(round) || givenUp((await loadRound(db, i.id))!.steps, "notes");
    if (done && !round.transcript && failed && !round.steps.no_recording) await loadSample(db, i.id);
  }
  round = (await loadRound(db, interviewId))!;

  await Promise.all([analyseNotes(db, round), checkNotes(db, round)]);
  if (done) await askHiringManager(db, i.id, i.application_id);
  await tellReady(db, (await loadRound(db, interviewId))!);
  if (done) await summarise(db, (await loadRound(db, interviewId))!);
}

/** Then one email asks for the feedback and brings the assessment too. It must not wait forever for either. */
function assessmentComing(round: Round): boolean {
  const { slot, steps } = round;
  if (realTranscript(round)) return isLive.ai() && !round.transcript!.analysis && !givenUp(steps, "analysis");
  return canRecord(round) && Boolean(steps.notetaker?.done_at) && !givenUp(steps, "notes")
    && Boolean(slot) && hoursSince(slot!.ends_at) * 60 < limits.askWithoutNotesMinutes;
}

/** Right after Claude has read the transcript, while the interviewer still remembers the call. Also after a plain request that went out first. */
async function tellReady(db: Db, round: Round) {
  const analysis = realAnalysis(round);
  if (!analysis || round.feedback) return;
  await runStep(db, round.i.id, "ready", () => email(db, round, readyEmail(round.i, analysis), "ready"));
}

async function email(db: Db, { i }: Round, content: Omit<Parameters<typeof sendEmail>[0], "to" | "dedupeKey">, name: string) {
  const result = await deliver(db, { ...content, to: i.interviewer_email, dedupeKey: `interview-${name}:${i.id}`, applicationId: i.application_id });
  if (result !== "sent") throw new Error("The email may not have arrived, because the app stopped while sending it");
}

/** One reminder, for missing feedback or for flagged passages that nobody has answered. */
async function remind(db: Db, round: Round) {
  const { i, feedback, steps } = round;
  if (feedback?.settled_at || (feedback && !feedback.bias_check)) return;
  const since = feedback ? feedback.created_at : steps.ready?.done_at ?? steps.ask?.done_at;
  if (hoursSince(since) >= limits.remindAfterHours)
    await runStep(db, i.id, "remind", () => email(db, round, remindEmail(i, Boolean(feedback)), "remind"));
}

/** Read after the step was claimed. A later change starts the step again, so nothing old can be saved. */
async function latest(db: Db, interviewId: string) {
  const round = await loadRound(db, interviewId);
  if (!round) throw new Error("Interview not found");
  return { round, job: await jobOf(db, round.i.application_id) };
}

async function analyseNotes(db: Db, { i, transcript }: Round) {
  // A sample analysis from before there was a key is replaced by a real one.
  const again = Boolean(transcript?.analysis?.is_mock) && isLive.ai();
  if (!transcript || (transcript.analysis && !again)) return;
  await runStep(db, i.id, again ? "analysis_again" : "analysis", () => claude(async () => {
    const { round, job } = await latest(db, i.id);
    if (!round.transcript) return async () => {};
    const { content, analysis: old } = round.transcript;
    const analysis = await analyse({
      title: job.title, topics: topicsOf(round, job), transcript: content, people: { candidate: i.candidate_name, interviewer: i.interviewer_name },
    });
    return async (t) => {
      // Fireflies' free plan writes only a few summaries, so Claude's fills the gap.
      await t.query("update transcripts set analysis = $2, summary = case when summary in ('', $4) then $3 else summary end where interview_id = $1",
        [i.id, dbJson(analysis), analysis.summary, old?.summary ?? ""]);
      await transcriptChanged(t, i.id);
    };
  }));
}

async function checkNotes(db: Db, round: Round) {
  const { i, feedback } = round;
  if (!feedback) return;
  if (feedback.bias_check) {
    // Feedback often comes before the transcript. The recruiter sees what differs. The interviewer is not asked again.
    if (isUncompared(round)) await runStep(db, i.id, "compare", () => compareNotes(db, i.id));
    return;
  }
  await runStep(db, i.id, "check", async () => {
    const { round: now, job } = await latest(db, i.id);
    const { notes, recommendation } = now.feedback!;
    const check = await checkFeedback({ notes, recommendation, requirements: job.requirements, transcript: realTranscript(now) });
    return async (t) => {
      // Nothing flagged: the feedback counts as it is, also in the summary of a later round.
      await t.query("update feedback set bias_check = $2, settled_at = case when $3 then now() end where interview_id = $1 and settled_at is null",
        [i.id, dbJson(check), check.flags.length === 0]);
      await dropSummary(t, i.id);
    };
  });
}

async function compareNotes(db: Db, interviewId: string): Promise<Save> {
  const { round, job } = await latest(db, interviewId);
  const { notes, recommendation, bias_check: first } = round.feedback!;
  const second = await checkFeedback({ notes, recommendation, requirements: job.requirements, transcript: realTranscript(round) });
  if (second.words_only) throw new Error("Claude could not compare the feedback with the transcript");
  return async (t) => {
    await t.query("update feedback set bias_check = $2 where interview_id = $1", [interviewId, dbJson(withComparison(first!, second))]);
    await dropSummary(t, interviewId);
  };
}

/** Waits until everything it is based on is final: the feedback of every round, the analysis and the comparison. */
async function summarise(db: Db, round: Round) {
  const { i, feedback, transcript, steps } = round;
  const pastRounds = async () => (await roundsOf(db, i.application_id)).filter((r) => r.i.status === "completed" && r.i.round <= i.round);
  if ((await pastRounds()).some((r) => r.feedback && !r.feedback.settled_at)) return;
  if (transcript ? !transcript.analysis && !givenUp(steps, "analysis") : canRecord(round) && !givenUp(steps, "notes")) return;
  if (isUncompared(round) && !givenUp(steps, "compare")) return;
  let paused: string | null = null;
  const finished = await runStep(db, i.id, "summary", () => claude(async () => {
    const [job, background, past] = await Promise.all([jobOf(db, i.application_id), backgroundOf(db, i.application_id), pastRounds()]);
    const plain = plainDisagreements(past, background);
    const opinions = feedback ? past.flatMap((r) => r.feedback?.recommendation ?? []) : [];
    const summary = await writeSummary(job, sourcesFor(past, background), plain.map((d) => d.text), opinions, i.round);
    paused = whyPaused(past, plain, summary);
    return async (t) => void (await t.query("update interviews set decision_summary = $2 where id = $1", [i.id, dbJson(summary)]));
  }));
  if (finished && feedback) await continueAfter(db, i, feedback.recommendation, paused);
}
