import type { Db } from "@/lib/db";
import type { ResearchResult, ScreeningResult } from "@/lib/contracts";
import { findInterview, slotsOf, type Interview, type Slot } from "@/features/scheduling/store";
import type { Analysis } from "./analysis";
import { limits } from "./config";
import type { FeedbackCheck } from "./check";
import type { Guide } from "./guide";
import type { Summary } from "./summary";
import { stepsOf, type Steps } from "./steps";

export interface Transcript {
  external_id: string | null;
  source: string;
  content: string;
  summary: string;
  analysis: Analysis | null;
  is_mock: boolean;
  created_at: Date;
  /** What Fireflies sent, when a corrected copy took its place. */
  original: string | null;
  original_note: string | null;
}

export type Recommendation = "hire" | "no_hire" | "unsure";
export const RECOMMENDATIONS: Record<Recommendation, string> = { hire: "Hire", unsure: "Not sure", no_hire: "Do not hire" };

/** The interviewer's five answers. Everything after it works with three, and "strong" is only shown. */
export const ANSWERS: Record<string, { label: string; recommendation: Recommendation; strong: boolean }> = {
  strong_no: { label: "Strong no", recommendation: "no_hire", strong: true },
  no_hire: { label: "No", recommendation: "no_hire", strong: false },
  unsure: { label: "Not sure", recommendation: "unsure", strong: false },
  hire: { label: "Yes", recommendation: "hire", strong: false },
  strong_yes: { label: "Strong yes", recommendation: "hire", strong: true },
};
export const answerKey = ({ recommendation, strong }: Pick<Feedback, "recommendation" | "strong">) =>
  Object.keys(ANSWERS).find((key) => ANSWERS[key].recommendation === recommendation && ANSWERS[key].strong === Boolean(strong)) ?? recommendation;
export const answerOf = (feedback: Pick<Feedback, "recommendation" | "strong">) => ANSWERS[answerKey(feedback)].label;

/** Takes the saved text apart again, for showing each note next to its topic. */
export function splitNotes(notes: string, topics: string[]): { takeaways: string; byTopic: Record<string, string> } {
  const byTopic: Record<string, string> = {};
  const rest = notes.split("\n\n").filter((part) => {
    const topic = topics.find((title) => part.startsWith(`${title}: `) && !byTopic[title]);
    if (topic) byTopic[topic] = part.slice(topic.length + 2);
    return !topic;
  });
  return { takeaways: rest.join("\n\n"), byTopic };
}

export interface Rating { topic: string; stars: number }

export interface Feedback {
  author: string;
  recommendation: Recommendation;
  strong: boolean;
  /** Only for topics that the interviewer rated. */
  ratings: Rating[];
  /** The takeaways, then one line per topic note. */
  notes: string;
  bias_check: FeedbackCheck | null;
  original_notes: string | null;
  kept_reason: string | null;
  settled_at: Date | null;
  created_at: Date;
}

/** One interview with everything this phase knows about it. */
export interface Round {
  i: Interview;
  slot: Slot | null;
  guide: Guide | null;
  decision_summary: Summary | null;
  not_held_at: Date | null;
  not_held_note: string | null;
  transcript: Transcript | null;
  feedback: Feedback | null;
  steps: Steps;
}

export interface Job {
  title: string;
  summary: string;
  responsibilities: string[];
  requirements: string[];
  rounds: number;
}

export async function loadRound(db: Db, interviewId: string): Promise<Round | null> {
  const [i, slots, [extra], [transcript], [feedback], steps] = await Promise.all([
    findInterview(db, "id", interviewId),
    slotsOf(db, interviewId),
    db.query<Pick<Round, "guide" | "decision_summary" | "not_held_at" | "not_held_note">>(
      "select guide, decision_summary, not_held_at, not_held_note from interviews where id = $1", [interviewId]),
    db.query<Transcript>(
      "select external_id, source, content, summary, analysis, is_mock, created_at, original, original_note from transcripts where interview_id = $1", [interviewId]),
    db.query<Feedback>(
      `select author, recommendation, strong, ratings, notes, bias_check, original_notes, kept_reason, settled_at, created_at
       from feedback where interview_id = $1`, [interviewId]),
    stepsOf(db, interviewId),
  ]);
  if (!i) return null;
  return {
    i, ...extra, steps, transcript: transcript ?? null, feedback: feedback ?? null,
    slot: slots.find((slot) => slot.status === "confirmed") ?? null,
  };
}

/** Booked or held, and the candidate is still in the interviews. Otherwise the interviewer has nothing to do or read here. */
export const isOpen = (i: Pick<Interview, "status" | "application_status">) =>
  ["confirmed", "completed"].includes(i.status) && i.application_status === "in_interview";

/**
 * Whether the call is over. Interviews run short or long, so the notetaker decides: its transcript only comes
 * after the call. The planned end counts when there is no transcript.
 */
export const hasEnded = ({ i, slot, transcript }: Pick<Round, "i" | "slot" | "transcript">, now = new Date()) =>
  i.status === "completed" || Boolean(slot && (slot.ends_at <= now || (slot.starts_at <= now && realTranscript({ transcript }))));

/** The sample transcript is not this conversation, so it never counts for or against anyone. */
export const realTranscript = ({ transcript }: Pick<Round, "transcript">) => (transcript && !transcript.is_mock ? transcript : null);

/** Sample answers, given when no AI key is set, count as little as the sample transcript. */
export const realAnalysis = (round: Pick<Round, "transcript">) => {
  const analysis = realTranscript(round)?.analysis;
  return analysis && !analysis.is_mock ? analysis : null;
};

/** A made-up review of a demo candidate. A real review that was checked without an AI key is not one. */
export const isSampleReview = (feedback: Pick<Feedback, "bias_check">) => feedback.bias_check?.model === "sample";

/** The interviewer ignored the reminder too, so a recruiter has to step in. */
export function isLate({ steps, feedback }: Round): boolean {
  const reminded = steps.remind?.done_at;
  return Boolean(reminded) && !feedback?.settled_at && Date.now() - reminded!.getTime() > limits.lateAfterReminderHours * 3_600_000;
}

/** Being arranged, without a time yet. The candidate can still be Shortlisted. */
export const UNBOOKED = ["awaiting_candidate", "awaiting_interviewer"];
export const isUnbooked = ({ i }: Pick<Round, "i">) => UNBOOKED.includes(i.status);

/** The interview that is being arranged, if there is one. */
export async function unbookedOf(db: Db, applicationId: string): Promise<Round | null> {
  const [row] = await db.query<{ id: string }>(
    "select id from interviews where application_id = $1 and status = any($2::text[]) order by round desc limit 1", [applicationId, UNBOOKED]);
  return row ? loadRound(db, row.id) : null;
}

/** Booked and finished interviews of one application, first round first. */
export async function roundsOf(db: Db, applicationId: string): Promise<Round[]> {
  const rows = await db.query<{ id: string }>(
    "select id from interviews where application_id = $1 and status in ('confirmed', 'completed') order by round, created_at", [applicationId]);
  return (await Promise.all(rows.map(({ id }) => loadRound(db, id)))).filter((round) => round !== null);
}

export async function jobOf(db: Db, applicationId: string): Promise<Job> {
  const [job] = await db.query<Job>(
    `select j.title, j.summary, j.responsibilities, j.requirements, j.interview_rounds as rounds
     from jobs j join applications a on a.job_id = j.id where a.id = $1`, [applicationId]);
  // A job post can hold headings such as "Hands-on experience with:". They are not something to ask about.
  return job && { ...job, requirements: job.requirements.filter((text) => !/:\s*$/.test(text)) };
}

/** What the transcript is held against: the interviewer's plan. Without one, the job's requirements. */
export const topicsOf = ({ guide }: Pick<Round, "guide">, job: Pick<Job, "requirements">): { title: string; question: string; listen_for: string }[] =>
  guide?.questions.length ? guide.questions : job.requirements.slice(0, limits.maxTopics).map((title) => ({ title, question: "", listen_for: "" }));

export interface Background {
  screening: { score: number; threshold: number; result: ScreeningResult } | null;
  /** Null until research has finished. */
  research: ResearchResult | null;
}

export async function backgroundOf(db: Db, applicationId: string): Promise<Background> {
  const [[screening], [research]] = await Promise.all([
    db.query<NonNullable<Background["screening"]>>(
      "select score, threshold, result from screenings where application_id = $1 order by id desc limit 1", [applicationId]),
    db.query<{ result: ResearchResult }>(
      `select result from research_profiles where application_id = $1 and result->>'state' is null order by id desc limit 1`, [applicationId]),
  ]);
  return { screening: screening ?? null, research: research?.result ?? null };
}
