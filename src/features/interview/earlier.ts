import { interviewType } from "@/features/scheduling/store";
import { contains, passage } from "./quotes";
import { isSampleReview, realAnalysis, type Round } from "./store";

/**
 * What the rounds before this one asked and heard, from their transcripts only. What an earlier interviewer
 * thought, wrote or rated never gets here, so it cannot sway the next interviewer or the questions Claude drafts.
 */

export interface EarlierTopic {
  topic: string;
  /** The interviewer's own words when the transcript has them, otherwise the planned question. */
  question: string;
  /** Nobody knows whether it was asked in these words. */
  planned: boolean;
  shown: "strong" | "some" | "none" | "not_asked" | "unclear";
  /** The candidate's exact words. */
  answer: string | null;
  note: string;
}
export interface Earlier {
  round: number;
  name: string;
  topics: EarlierTopic[];
  open_questions: string[];
  /** Nobody planned topics for that round, so these are the job's requirements. */
  unplanned?: boolean;
  /** A made-up interview of a demo candidate. People are told, Claude is not. */
  is_mock?: boolean;
}

/** Feedback without the passages that must not count. The original stays on the profile. */
export function fairNotes(round: Pick<Round, "feedback">): string {
  const { feedback } = round;
  if (!feedback) return "";
  // Longest first: a short quote inside a longer one would otherwise leave the rest of it behind.
  return (feedback.bias_check?.flags ?? []).filter((flag) => flag.kind === "personal").sort((a, b) => b.quote.length - a.quote.length)
    .reduce((notes, { quote }) => {
      // Every time it was written, not only the first.
      const cut = notes.replace(passage(quote), "[left out]");
      if (cut !== notes) return cut;
      // A quote that cannot be found as whole words takes its sentence with it.
      return notes.split(/(?<=[.!?])\s+|\n+/).map((sentence) => (contains(sentence, quote) ? "[left out]" : sentence)).join(" ");
    }, feedback.notes);
}

/** The sample transcript stands in for a real one only when the whole interview is made up. Anywhere else it is a different conversation. */
function analysisOf(past: Round) {
  const made_up = past.feedback && isSampleReview(past.feedback) && !past.transcript?.analysis?.is_mock;
  return realAnalysis(past) ?? (made_up ? past.transcript?.analysis ?? null : null);
}

/** The rounds before `round` that have a transcript. */
export function earlierThan(rounds: Round[], round: number): Earlier[] {
  return rounds.filter(({ i }) => i.round < round).flatMap((past): Earlier[] => {
    const analysis = analysisOf(past);
    if (!analysis) return [];
    const planned = past.guide?.questions ?? [];
    const topics = analysis.topics.map((found): EarlierTopic => ({
      topic: found.topic, note: found.note, answer: found.unproven ? null : found.quote,
      question: found.asked || planned.find((q) => q.title === found.topic)?.question || "", planned: !found.asked,
      shown: found.unproven ? "unclear" : found.evidence,
    }));
    return [{
      round: past.i.round, name: interviewType(past.i.round), topics, open_questions: analysis.open_questions,
      ...(!planned.length && { unplanned: true }), ...(!realAnalysis(past) && { is_mock: true }),
    }];
  });
}

export interface OpenPoint { text: string; is_mock?: boolean }

/**
 * What this leaves for the next interviewer, newest round first. A topic that a later round showed is done.
 * It never says how well an answer went: only that something was not asked, or is still open.
 */
export function leftOpen(earlier: Earlier[]): OpenPoint[] {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return earlier.toReversed().flatMap(({ round, name, topics, open_questions, unplanned, is_mock }) => [
    ...open_questions,
    // Without a plan these repeat the job's requirements, which are listed anyway. The open questions sum them up.
    ...(unplanned ? [] : topics)
      .filter((t) => t.shown !== "strong" && !earlier.some((later) => later.round > round && later.topics.some((other) => same(other.topic, t.topic) && other.shown === "strong")))
      .map(({ topic, shown }) => `${shown === "not_asked" ? "Not asked" : "Left open"} in the ${name.toLowerCase()}: ${topic}`),
  ].map((text) => ({ text, ...(is_mock && { is_mock }) })));
}
