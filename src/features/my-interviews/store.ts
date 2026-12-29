import { openFlags, type FeedbackCheck } from "@/features/interview/check";
import { earlierThan, type Earlier } from "@/features/interview/earlier";
import { joinLink } from "@/features/interview/join";
import { canRecord } from "@/features/interview/notes";
import { personalQuestion } from "@/features/interview/quotes";
import { givenUp } from "@/features/interview/steps";
import { roundsOf, type Feedback, type Round } from "@/features/interview/store";
import { interviewType, questionOf, type Interview } from "@/features/scheduling/store";
import type { Db } from "@/lib/db";

/** What one interviewer has to do, what is booked, and what is done. Only their own interviews are ever read into a row. */

interface Row extends Pick<Interview, "id" | "application_id" | "application_status" | "round" | "status" | "interviewer_token" | "candidate_name" | "job_title" | "requests"> {
  not_held_at: Date | null;
  starts_at: Date | null;
  ends_at: Date | null;
  /** Times that still wait for this interviewer's answer. */
  asked: string[];
  /** Their own answer, never someone else's. */
  recommendation: Feedback["recommendation"] | null;
  strong: boolean | null;
  bias_check: FeedbackCheck | null;
  settled_at: Date | null;
  feedback_at: Date | null;
}

export type TaskKind = "time" | "invite" | "feedback" | "wording";

export interface Meeting {
  id: string;
  candidate: { id: string; name: string };
  job: string;
  type: string;
  starts_at: Date | null;
  /** The existing pages, opened with this interview's own secret link. */
  timePage: string;
  reviewPage: string;
}
export interface Task extends Meeting { kind: TaskKind; since: Date }
export interface Upcoming extends Meeting {
  starts_at: Date;
  ends_at: Date;
  /** Opens with the interviewer's own Google account. */
  meet_link: string | null;
  /** "refused": nobody may record. "on": a notetaker asks to join, and the candidate must hear about it first. */
  recording: "refused" | "on" | "off";
  questions: { title: string; question: string }[];
  /** The questions are sample answers, because no AI key is set. */
  is_mock: boolean;
  /** What to know about the questions: being drafted, failed or out of date. */
  plan: PlanState;
  earlier: Context[];
}
export interface Finished extends Meeting { answer: Pick<Feedback, "recommendation" | "strong"> | null; not_held: boolean }

export type PlanState = "ready" | "drafting" | "failed" | "missing" | "updating" | "outdated";
/** Claude only works on a plan until the interview starts, and until its last try has failed. After that, nothing new is promised. */
export function planState({ guide, steps, slot }: Pick<Round, "guide" | "steps" | "slot">, now: Date): PlanState {
  const coming = Boolean(slot && slot.starts_at > now) && !givenUp(steps, "guide");
  if (!guide) return !coming ? "missing" : steps.guide?.error ? "failed" : "drafting";
  if (!guide.outdated) return "ready";
  return coming ? "updating" : "outdated";
}

/** An earlier round without anyone's opinion: no stars, no written feedback, no yes or no. */
export interface Context {
  name: string;
  interviewer: string;
  topics: { topic: string; answer: string | null }[];
  open: string[];
}

const impersonal = (text: string) => !personalQuestion(text);

/** Listed field by field, so that anything new in `Earlier` stays out until someone adds it here. */
export function contextFrom(earlier: Earlier[]): Context[] {
  return earlier.map(({ name, interviewer, topics, open_questions }) => ({
    name, interviewer,
    topics: topics.filter((t) => t.shown !== "not_asked" && impersonal(t.topic))
      .map(({ topic, answer }) => ({ topic, answer: answer && impersonal(answer) ? answer : null })),
    open: open_questions.filter(impersonal),
  })).filter((past) => past.topics.length + past.open.length > 0);
}

/** What this interview still needs from its interviewer. The same conditions as on the pages it links to. */
export function tasksOf(row: Row, now: Date): Pick<Task, "kind" | "since">[] {
  const tasks: Pick<Task, "kind" | "since">[] = [];
  if (!["shortlisted", "in_interview"].includes(row.application_status)) return tasks;
  const { question } = questionOf(row);
  if (row.requests.some((r) => r.invite && row.asked.includes(r.invite))) {
    tasks.push({ kind: "invite", since: question ? new Date(question.at) : now });
  } else if (row.status === "awaiting_interviewer" && question && !row.requests.some((r) => !r.done && r.from === "interviewer")) {
    tasks.push({ kind: "time", since: new Date(question.at) });
  }
  if (row.application_status !== "in_interview" || !isOver(row, now)) return tasks;
  if (!row.feedback_at) {
    if (!row.not_held_at) tasks.push({ kind: "feedback", since: row.ends_at ?? now });
  } else if (!row.settled_at && row.bias_check && openFlags(row.bias_check).length) {
    tasks.push({ kind: "wording", since: row.feedback_at });
  }
  return tasks;
}

const isOver = (row: Row, now: Date) =>
  row.status === "completed" || (row.status === "confirmed" && (!row.ends_at || row.ends_at <= now));

export async function interviewsFor(db: Db, interviewerId: string, now: Date): Promise<{ tasks: Task[]; upcoming: Upcoming[]; finished: Finished[] }> {
  const rows = await db.query<Row>(
    `select i.id, i.application_id, a.status as application_status, i.round, i.status, i.interviewer_token, c.full_name as candidate_name,
            j.title as job_title, i.requests, i.not_held_at, s.starts_at, s.ends_at,
            array(select w.id::text from interview_slots w where w.interview_id = i.id and w.status = 'awaiting_interviewer' and w.starts_at > $2) as asked,
            f.recommendation, f.strong, f.bias_check, f.settled_at, f.created_at as feedback_at
     from interviews i
     join applications a on a.id = i.application_id join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     left join interview_slots s on s.interview_id = i.id and s.status = 'confirmed'
     left join feedback f on f.interview_id = i.id
     where i.interviewer_id = $1 and i.status <> 'cancelled' order by s.starts_at, i.created_at`, [interviewerId, now]);

  const tasks = rows.flatMap((row) => tasksOf(row, now).map((task): Task => ({ ...meetingOf(row), ...task })))
    .sort((a, b) => a.since.getTime() - b.since.getTime());
  const booked = rows.filter((row) => row.application_status === "in_interview" && row.status === "confirmed" && !row.feedback_at && !row.not_held_at && row.ends_at && row.ends_at > now);
  const upcoming = await Promise.all(booked.map(async (row): Promise<Upcoming[]> => {
    const rounds = await roundsOf(db, row.application_id);
    const round = rounds.find(({ i }) => i.id === row.id);
    // It was moved or cancelled a moment ago.
    if (!round?.slot) return [];
    const { i, slot, guide, steps } = round;
    return [{
      ...meetingOf(row), starts_at: slot.starts_at, ends_at: slot.ends_at, meet_link: i.meet_link && joinLink(i.meet_link, i.interviewer_email),
      recording: steps.no_recording ? "refused" : canRecord(round) ? "on" : "off",
      questions: guide?.questions.map(({ title, question }) => ({ title, question })) ?? [], is_mock: Boolean(guide?.is_mock), plan: planState(round, now),
      earlier: contextFrom(earlierThan(rounds, i.round)),
    }];
  }));
  const waiting = new Set(tasks.filter((t) => t.kind === "feedback" || t.kind === "wording").map((t) => t.id));
  const finished = rows.filter((row) => (isOver(row, now) || row.not_held_at) && !waiting.has(row.id)).reverse().map((row): Finished => ({
    ...meetingOf(row), not_held: Boolean(row.not_held_at),
    answer: row.recommendation && { recommendation: row.recommendation, strong: Boolean(row.strong) },
  }));
  return { tasks, upcoming: upcoming.flat(), finished };
}

const meetingOf = (row: Row): Meeting => ({
  id: row.id, candidate: { id: row.application_id, name: row.candidate_name }, job: row.job_title, type: interviewType(row.round), starts_at: row.starts_at,
  timePage: `/interview/review/${row.interviewer_token}`, reviewPage: `/interview/feedback/${row.interviewer_token}`,
});
