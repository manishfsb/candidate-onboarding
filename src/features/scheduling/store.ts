import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import type { Status } from "@/lib/status";
import { nightAround, outsideParts, type Limits } from "./availability";
import type { Reading } from "./reading";

/** Reading and locking interviews. */

export type InterviewStatus = "awaiting_candidate" | "awaiting_interviewer" | "confirmed" | "completed" | "cancelled";
export const ACTIVE: InterviewStatus[] = ["awaiting_candidate", "awaiting_interviewer", "confirmed"];

/** One message about times, what Claude understood, and what the app did with it. */
export interface TimeRequest {
  id: string;
  /** A recruiter entry records what they did and why. It is never read by Claude. */
  from: "candidate" | "interviewer" | "recruiter";
  text: string;
  at: string;
  done: boolean;
  reading: Reading | null;
  model: string | null;
  is_mock: boolean;
  /** Shown to the candidate and the recruiter. */
  outcome: string | null;
  /** The notice for a recruiter who still has to answer this. Only a recruiter's action removes it. */
  needs_person?: string | null;
  /** Sent before a time was booked, so a wish for another time no longer matters. */
  before_booking?: boolean;
  /** A note sent together with a chosen time. It goes to a recruiter and never changes the booking. */
  with_booking?: boolean;
  /** A recruiter was told that the interviewer has not answered this. */
  flagged?: boolean;
  /** The slot, when the candidate picked a later time and the interviewer answers by calendar invite. */
  invite?: string;
  /** When the interviewer said no to that invite, or let the time pass. */
  refused_at?: string;
  /** The candidate was emailed about the no, or about the times the interviewer offered. */
  told?: boolean;
  /** The candidate chose these times from the calendar. One is booked at once, or the interviewer confirms one. */
  picked?: boolean;
  /** New times were sent after this was answered, so the candidate's page no longer shows the answer. */
  before_restart?: boolean;
  /** The start time that was booked out of `proposed` without asking the interviewer. */
  booked?: string;
  /** The time the interviewer confirmed out of `proposed`, and when. A recruiter's booking by phone does not set it. */
  approved?: { start: string; at: string };
  /** The interviewer only works from 9 AM to 5 PM, so they are not asked about other hours again. */
  no_outside?: boolean;
  /** Nothing in working hours was free either, so a recruiter calls the candidate. */
  no_times?: boolean;
  /** They also chose a time in working hours. It was taken, so it is not in `proposed`. */
  in_hours?: boolean;
  /** The interviewer can make the `proposed` times, so the candidate's choice is booked at once. */
  offered?: boolean;
  /** When the interviewer was reminded to answer. */
  reminded_at?: string;
  /** A recruiter was told that every time in this question passed without an answer. */
  expired?: boolean;
  /** The candidate withdrew their application here. `told` = everyone has been emailed about it. */
  withdrew?: boolean;
  /** The booked start time that this person gave up, by withdrawing or by sending other times. */
  gave_up?: string;
  /** The recruiter still has to hear about this. They do not have to do anything. */
  tell_recruiter?: boolean;
  /** The start time a recruiter agreed on the phone and booked. */
  by_phone?: string;
  /** The start time that a booked interview was moved away from. */
  moved_from?: string;
  /** Start times the interviewer was asked about. Never suggested again for this request. */
  proposed: string[];
}

export interface Interview {
  id: string;
  application_id: string;
  application_status: Status;
  round: number;
  status: InterviewStatus;
  candidate_token: string;
  interviewer_token: string;
  candidate_name: string;
  candidate_email: string;
  candidate_timezone: string | null;
  job_title: string;
  interviewer_id: string;
  interviewer_name: string;
  interviewer_email: string;
  interviewer_timezone: string;
  calendar_id: string | null;
  offered_at: Date | null;
  nudge_sent_at: Date | null;
  flagged_at: Date | null;
  calendar_event_id: string | null;
  meet_link: string | null;
  candidate_rsvp: "needs_action" | "accepted" | "declined" | "tentative";
  rsvp_checked_at: Date | null;
  requests: TimeRequest[];
  attention: string | null;
  attention_at: Date | null;
  /** See `TOLD`. */
  told: string[];
}

export interface Slot {
  id: string;
  starts_at: Date;
  ends_at: Date;
  status: "held" | "awaiting_interviewer" | "confirmed" | "released";
  hold_event_id: string | null;
}

/**
 * The ids of requests for an adjustment that an email to this interviewer quoted, and that really went out.
 * Only a recruiter who interviews gets the words (`adjustmentLines`), so for anyone else this stays empty.
 * Needs `i` = interviews and `v` = its interviewer.
 */
export const TOLD = `array(
  select r->>'id' from jsonb_array_elements(i.requests) r
  where r->'reading'->>'kind' = 'accommodation' and exists (
    select 1 from messages m where m.application_id = i.application_id and m.recipient = v.email and m.status = 'sent'
      and m.dedupe_key ~ '^(approve|remind|booked|soon):' and position('“' || (r->>'text') || '”' in m.body) > 0)) as told`;

const SELECT = `
  select i.id, i.application_id, a.status as application_status, i.round, i.status, i.candidate_token,
         i.interviewer_token, c.full_name as candidate_name, c.email as candidate_email, i.candidate_timezone,
         j.title as job_title, i.interviewer_id, v.name as interviewer_name, v.email as interviewer_email,
         v.timezone as interviewer_timezone, v.calendar_id, i.offered_at, i.nudge_sent_at, i.flagged_at,
         i.calendar_event_id, i.meet_link, i.candidate_rsvp, i.rsvp_checked_at, i.requests, i.attention, i.attention_at, ${TOLD}
  from interviews i
  join applications a on a.id = i.application_id
  join candidates c on c.id = a.candidate_id
  join jobs j on j.id = a.job_id
  join interviewers v on v.id = i.interviewer_id`;

type Key = "id" | "candidate_token" | "interviewer_token";

export async function findInterview(db: Db, key: Key, value: string): Promise<Interview | null> {
  const [row] = await db.query<Interview>(`${SELECT} where i.${key} = $1`, [value]);
  return row ?? null;
}

export async function interviewsOf(db: Db, applicationId: string): Promise<Interview[]> {
  return db.query<Interview>(`${SELECT} where i.application_id = $1 order by i.created_at desc`, [applicationId]);
}

export async function slotsOf(db: Db, interviewId: string): Promise<Slot[]> {
  return db.query<Slot>(
    "select id, starts_at, ends_at, status, hold_event_id from interview_slots where interview_id = $1 order by starts_at",
    [interviewId],
  );
}

/** What this round is called on the page and in emails. */
export const interviewType = (round: number) =>
  ["Recruiter Screen", "Technical Interview", "Final Interview"][round - 1] ?? `Interview Round ${round}`;

/** Locks the application, then the interview. Everything uses this order, so two changes cannot block each other. */
export async function lockInterview(t: Db, interviewId: string): Promise<Interview> {
  await t.query(
    "select 1 from applications where id = (select application_id from interviews where id = $1) for update",
    [interviewId],
  );
  await t.query("select 1 from interviews where id = $1 for update", [interviewId]);
  const interview = await findInterview(t, "id", interviewId);
  if (!interview) throw new Error("Interview not found");
  return interview;
}

export async function saveRequests(t: Db, interviewId: string, requests: TimeRequest[]) {
  await t.query("update interviews set requests = $2 where id = $1", [interviewId, JSON.stringify(requests)]);
}

/** Tells a recruiter once that a question to the interviewer needs help. It stays away once handled, or when they answered in the meantime. */
export async function flagQuestion(db: Db, interviewId: string, requestId: string, attention: string) {
  await db.tx(async (t) => {
    const i = await lockInterview(t, interviewId);
    if (!["awaiting_interviewer", "confirmed"].includes(i.status) || openNotices(i).length) return;
    const { question } = questionOf(i);
    if (question?.id !== requestId || question.flagged || !(await slotsOf(t, i.id)).some((s) => s.status === "awaiting_interviewer")) return;
    await saveRequests(t, i.id, i.requests.map((r) => (r.id === requestId ? { ...r, flagged: true } : r)));
    await needPerson(t, i.id, attention);
  });
}

/** Keeps recruiter actions and reasons next to the messages they belong to. */
export async function recordAction(
  t: Db, i: Interview, text: string, outcome: string, more: Partial<TimeRequest> = {},
  /** Messages that still wait for a recruiter after this. By default, everything has now been dealt with. */
  stillOpen: (r: TimeRequest) => boolean = () => false,
) {
  const settled = i.requests.map((r) => (stillOpen(r) ? r : { ...r, needs_person: null }));
  await saveRequests(t, i.id, [...settled, {
    id: randomUUID(), from: "recruiter", text, at: new Date().toISOString(),
    done: true, reading: null, model: null, is_mock: false, outcome, proposed: [], ...more,
  }]);
}

/** Starts the notice for a failed step that is retried. It goes away by itself. */
/** Starts the notice about a candidate who ignored the reminder too. */
export const NO_ANSWER = "has not answered the invitation or the reminder";
export const RETRYING = "The app could not finish a step and will try again";

/**
 * Sets the notice for a recruiter, or clears it with null. Clearing one notice brings back the
 * notice of a message that nobody has answered yet, so those are never lost.
 */
export async function needPerson(db: Db, interviewId: string, attention: string | null) {
  await db.query(
    `with next as (
       select i.id, coalesce($2::text, (select r->>'needs_person' from jsonb_array_elements(i.requests) r
                                        where r->>'needs_person' is not null limit 1)) as notice
       from interviews i where i.id = $1)
     update interviews i set attention = next.notice, attention_at = case when next.notice is null then null else now() end
     from next where next.id = i.id and i.attention is distinct from next.notice`,
    [interviewId, attention],
  );
}

/** The outcome of an interviewer's message that nobody needs any more. */
export const SUPERSEDED = "Not used, because new times were sent to the candidate.";

/** The times the interviewer offered, while the candidate can choose one. New times from a recruiter end it. */
export const offerOf = (i: Pick<Interview, "requests">) => i.requests.findLast((r) => r.offered);

/** What the interviewer was asked last, and whether they answered it in any way. */
export function questionOf(i: Pick<Interview, "requests">): { question?: TimeRequest; answered: boolean } {
  const n = i.requests.findLastIndex((r) => r.from === "candidate" && r.proposed.length > 0);
  return { question: i.requests[n], answered: n >= 0 && i.requests.slice(n + 1).some((r) => r.from === "interviewer") };
}

/**
 * The parts of the day to show an interviewer who gives other times. Empty = working hours, because the candidate
 * chose a time there too.
 */
export function partsAsked(i: Pick<Interview, "requests" | "interviewer_timezone">) {
  const { question } = questionOf(i);
  return question && !question.in_hours ? outsideParts(question.proposed, i.interviewer_timezone) : [];
}

/** When the candidate sleeps, from their clock and the hours they clicked. Null when they wrote a message: that has its own limits. */
export function nightOf(i: Pick<Interview, "requests" | "candidate_timezone">): Limits | null {
  const { question } = questionOf(i);
  if (!question?.picked || !i.candidate_timezone) return null;
  return { timezone: i.candidate_timezone, ok: [], avoid: nightAround(question.proposed, i.candidate_timezone) };
}

/** False once the interviewer said that they only work from 9 AM to 5 PM. */
export const mayAskOutside = (i: Pick<Interview, "requests">) => !i.requests.some((r) => r.no_outside);

/** What the candidate wrote, when the times come from their message. Notes for the recruiter are not shown to the interviewer. */
export const askedWith = (i: Interview) => questionOf(i).question?.text || null;

/** Requests such as captions or a break, in the candidate's words. Only when Claude was sure: otherwise a recruiter reads the note first. */
const isAdjustment = (r: TimeRequest) =>
  Boolean(r.from === "candidate" && r.text && r.reading?.kind === "accommodation" && r.reading.confidence === "high" && !r.reading.problem);
export const adjustmentsOf = (i: Pick<Interview, "requests">) => i.requests.filter(isAdjustment).map((r) => r.text);

/** Times the interviewer said no to. They are still free on the calendar, so they must be left out. */
export const refusedTimes = (requests: TimeRequest[]) =>
  requests.filter((r, n) => r.proposed.length && (r.refused_at || requests.slice(n + 1).find((next) => next.from !== "recruiter" && !next.with_booking)?.from === "interviewer"))
    .flatMap((r) => r.proposed);

type Noticed = Pick<Interview, "status" | "attention" | "requests" | "told">;

/** An adjustment that needs nobody any more: the recruiter holds this interview, has the words by email, and the interview is booked. */
export const isSettled = (i: Noticed, r: TimeRequest) => i.status === "confirmed" && i.told.includes(r.id) && isAdjustment(r);

/** Messages that a recruiter still has to answer. */
export const openMessages = (i: Noticed) => i.requests.filter((r) => r.needs_person && !isSettled(i, r));

/** Everything a recruiter has to look at: the current notice and every unanswered message. */
export function openNotices(i: Noticed): string[] {
  // The saved notice can be the one of a message that is settled by now.
  const old = i.requests.some((r) => r.needs_person === i.attention && isSettled(i, r));
  return [...new Set([old ? null : i.attention, ...openMessages(i).map((r) => r.needs_person)])].filter((notice): notice is string => Boolean(notice));
}

export async function releaseSlots(t: Db, interviewId: string, statuses: Slot["status"][], except?: string) {
  await t.query(
    `update interview_slots set status = 'released'
     where interview_id = $1 and status = any($2::text[]) and ($3::uuid is null or id <> $3::uuid)`,
    [interviewId, statuses, except ?? null],
  );
}
