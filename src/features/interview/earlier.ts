import { interviewType } from "@/features/scheduling/store";
import { contains, passage } from "./quotes";
import { isSampleReview, realAnalysis, type Round } from "./store";

/** What the rounds before this one asked, heard and thought. The next plan builds on it, and the next interviewer can read it. */

export interface EarlierTopic {
  topic: string;
  /** The interviewer's own words when the transcript has them, otherwise the planned question. */
  question: string;
  /** Nobody knows whether it was asked in these words. */
  planned: boolean;
  /** Null when there is no real transcript. */
  shown: "strong" | "some" | "none" | "not_asked" | "unclear" | null;
  /** The candidate's exact words. */
  answer: string | null;
  note: string;
  stars: number | null;
}
export interface Earlier {
  round: number;
  name: string;
  interviewer: string;
  topics: EarlierTopic[];
  open_questions: string[];
  /** Null until the wording check is settled. Personal remarks are cut out. */
  feedback: string | null;
  /** Shown to the interviewer. Claude is not told, because it would doubt everything else too. */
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

/** The rounds before `round`, without samples and without feedback that is still being checked. */
export function earlierThan(rounds: Round[], round: number): Earlier[] {
  return rounds.filter(({ i }) => i.round < round).flatMap((past): Earlier[] => {
    const feedback = past.feedback?.settled_at ? past.feedback : null;
    const analysis = realAnalysis(past);
    const planned = past.guide?.questions ?? [];
    const topics = [...new Set([...planned.map((q) => q.title), ...(analysis?.topics ?? []).map((t) => t.topic)])].flatMap((topic): EarlierTopic[] => {
      const found = analysis?.topics.find((t) => t.topic === topic);
      const stars = feedback?.ratings?.find((r) => r.topic === topic)?.stars ?? null;
      // Without a transcript or a rating, nobody knows whether a planned question was asked.
      if (!found && !stars) return [];
      return [{
        topic, stars, note: found?.note ?? "", answer: found && !found.unproven ? found.quote : null,
        question: found?.asked || planned.find((q) => q.title === topic)?.question || "", planned: !found?.asked,
        shown: !found ? null : found.unproven ? "unclear" : found.evidence,
      }];
    });
    const open_questions = analysis?.open_questions ?? [];
    if (!topics.length && !open_questions.length && !feedback) return [];
    return [{ round: past.i.round, name: interviewType(past.i.round), interviewer: past.i.interviewer_name, topics, open_questions, feedback: feedback && fairNotes(past), ...(feedback && isSampleReview(feedback) && { is_mock: true }) }];
  });
}

/** What this leaves for the next interviewer to settle, newest round first. A topic that a later round showed is done. */
export function leftOpen(earlier: Earlier[]): string[] {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return earlier.toReversed().flatMap(({ round, name, interviewer, topics, open_questions, feedback }) => {
    const where = `the ${name.toLowerCase()}`;
    return [
      ...topics.filter((t) => !earlier.some((later) => later.round > round && later.topics.some((other) => same(other.topic, t.topic) && other.shown === "strong")))
        .flatMap(({ topic, shown, stars }) => {
          if (shown === "none") return [`Asked in ${where}, but the answer did not show it: ${topic}`];
          if (shown === "some") return [`Only partly shown in ${where}: ${topic}`];
          if (shown === "unclear") return [`The transcript of ${where} is not clear about: ${topic}`];
          if (stars && stars <= 2) return [`Rated ${stars} of 5 in ${where}: ${topic}`];
          return shown === "not_asked" ? [`Planned for ${where}, but not asked: ${topic}`] : [];
        }),
      ...open_questions,
      ...(feedback ? [`From ${interviewer}'s feedback on ${where}`] : []),
    ];
  });
}
