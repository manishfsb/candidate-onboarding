import { Fragment } from "react";
import { MockLabel } from "@/components/panel";
import { Icon } from "@/features/dashboard/icons";
import { LocalTime } from "@/features/dashboard/local-time";
import { RunButton } from "@/features/screening/run-button";
import { isLive } from "@/lib/config";
import { getDb } from "@/lib/db";
import type { Status } from "@/lib/status";
import { bookAgreed, cancelInterview, markHandled, sendNewTimes, startNow } from "./actions";
import type { Limits, Window } from "./availability";
import { isPlaced } from "./events";
import { PhoneForm } from "./forms";
import type { HeldTime } from "./held-days";
import { HeldTimes, Timeline } from "./progress";
import { interviewerHabit, type Habit } from "./preferences";
import { interviewsOf, interviewType, offerOf, openNotices, slotsOf, type Interview, type Slot, type TimeRequest } from "./store";
import { sentFor, stepsOf, type Step } from "./timeline";
import { zoneLabel } from "./zones";
import s from "./scheduling.module.css";

const RSVP = {
  needs_action: "No answer to the calendar invite yet",
  accepted: "Accepted the calendar invite",
  declined: "Declined the calendar invite",
  tentative: "Answered Maybe to the calendar invite",
};

/** Shown inside the hiring stages of the candidate. */
export interface SchedulingParts {
  /** What is being arranged and what a recruiter can do about it. It belongs to the current stage. */
  now: React.ReactNode;
  /** The messages about finished and cancelled interviews, by round. */
  past: Record<number, React.ReactNode>;
}

export async function schedulingParts(applicationId: string): Promise<SchedulingParts> {
  const db = await getDb();
  const [application] = await db.query<{ status: Status; rounds: number }>(
    "select a.status, j.interview_rounds as rounds from applications a join jobs j on j.id = a.job_id where a.id = $1",
    [applicationId],
  );
  const interviews = await interviewsOf(db, applicationId);
  const open = interviews.filter(isOpen);
  const now = new Date();
  const canStart =
    application && ["shortlisted", "in_interview"].includes(application.status) && !open.length &&
    new Set(interviews.filter((i) => i.status === "completed").map((i) => i.round)).size < application.rounds;

  const past: SchedulingParts["past"] = {};
  for (const round of new Set(interviews.map((i) => i.round))) {
    const told = interviews.filter((i) => i.round === round && !isOpen(i) && (i.status === "cancelled" || i.requests.some((r) => !r.picked)));
    if (told.length) past[round] = <div key={round} className={s.panel}>{told.map((i) => <Past key={i.id} i={i} />)}</div>;
  }
  if (!open.length && !canStart) return { now: null, past };
  return {
    now: (
      // The daily message and the homepage link to this id.
      <div id="scheduling" className={s.panel}>
        {canStart && (
          <form action={startNow.bind(null, applicationId)} className={s.actions}>
            <p className={s.sub}>No interview is being arranged.</p>
            <RunButton label="Send interview times" busy="Finding times..." />
          </form>
        )}
        {await Promise.all(open.map(async (i) => {
          const [slots, sent, habit] = await Promise.all([slotsOf(db, i.id), sentFor(db, i), interviewerHabit(db, i.interviewer_id, i.interviewer_timezone)]);
          return <InterviewCard key={i.id} i={i} habit={habit} slots={slots} steps={stepsOf(i, slots, sent, now)} now={now} />;
        }))}
        {!isLive.google() && <p className={s.mock}><MockLabel /> No Google key, so calendar events and emails are not real.</p>}
      </div>
    ),
    past,
  };
}

const isOpen = (i: Interview) => !["completed", "cancelled"].includes(i.status);

function Past({ i }: { i: Interview }) {
  const title = i.status === "cancelled" ? `Cancelled: ${interviewType(i.round)} with ${i.interviewer_name}` : "Messages about the time";
  if (!i.requests.length) return <p className={s.cancel}>{title}</p>;
  // Closing it cleared the old notices, so this is about the closing itself, such as an email that may not have arrived.
  const notices = i.status === "cancelled" && i.attention ? openNotices(i) : [];
  if (notices.length) return (
    <div className={s.cancel}>
      <p>{title}</p>
      {notices.map((notice) => <div key={notice} role="alert" className={s.attention}><strong>Needs you.</strong> {notice}</div>)}
      <form action={markHandled.bind(null, i.id)}><RunButton label="Mark as handled" busy="Saving..." /></form>
      {i.requests.map((r) => <Message key={r.id} r={r} i={i} />)}
    </div>
  );
  return <details className={s.cancel}><summary>{title}</summary>{i.requests.map((r) => <Message key={r.id} r={r} i={i} />)}</details>;
}

/** A booked interview has its own card with the interviewer and the time. */
function headline(i: Interview) {
  switch (i.status) {
    case "awaiting_candidate": return i.offered_at ? `Waiting for ${i.candidate_name} to choose${offerOf(i) ? " one of the interviewer’s times" : " times"}` : i.flagged_at ? "The invitation may not have arrived" : "Finding times";
    case "awaiting_interviewer": return `Waiting for ${i.interviewer_name} to confirm a time`;
  }
}

/** Times that still block the calendar. A booked time has its own card, so it is only here next to a time that may replace it. */
function blocked(slots: Slot[], now: Date): HeldTime[] {
  const open = slots.filter((slot): slot is Slot & HeldTime => slot.status !== "released" && slot.ends_at > now);
  return open.some((slot) => slot.status !== "confirmed")
    ? open.map(({ id, starts_at, ends_at, status }) => ({ id, starts_at, ends_at, status })) : [];
}

function InterviewCard({ i, habit, slots, steps, now }: { i: Interview; habit: Habit | null; slots: Slot[]; steps: Step[]; now: Date }) {
  const notices = openNotices(i);
  const title = headline(i);
  return (
    <article>
      {title && <h3>{interviewType(i.round)} with {i.interviewer_name}: {title}</h3>}
      {notices.map((notice) => (
        <div key={notice} role="alert" className={s.attention}>
          <strong>Needs you.</strong> {notice}
        </div>
      ))}
      <Timeline steps={steps} now={now} />
      <HeldTimes slots={blocked(slots, now)} />
      {habit && i.status === "awaiting_candidate" && !offerOf(i) && (
        <p className={`${s.sub} ${s.habit}`}>
          <Icon name="clock" size={14} />
          <span>{i.interviewer_name} chose the {habit.part} {habit.times} of the last {habit.of} times, so new suggestions lean that way. The candidate can still choose any free time.</span>
        </p>
      )}
      {i.status === "confirmed" && (
        <p className={s.sub}>
          {isPlaced(i.calendar_event_id) ? RSVP[i.candidate_rsvp] : "Sending the calendar invite"}
          {i.rsvp_checked_at && <> (checked <LocalTime at={i.rsvp_checked_at} />)</>}
          {i.meet_link && <> · <a href={i.meet_link}>Meeting link</a></>}
        </p>
      )}
      {i.requests.map((r) => <Message key={r.id} r={r} i={i} />)}
      <div className={s.actions}>
        {i.status !== "confirmed" && (
          <form action={sendNewTimes.bind(null, i.id)}>
            <RunButton label="Send new times" busy="Finding times..." icon={<Icon name="refresh" size={15} />} />
          </form>
        )}
        {notices.length > 0 && <form action={markHandled.bind(null, i.id)}><RunButton label="Mark as handled" busy="Saving..." /></form>}
      </div>
      {i.status !== "confirmed" && notices.length > 0 && <PhoneForm action={bookAgreed.bind(null, i.id)} place={zoneLabel(i.interviewer_timezone, now)} />}
      <form action={cancelInterview.bind(null, i.id)} className={s.stop}>
        <textarea name="note" required maxLength={2000} rows={2} aria-label="Reason for cancelling" placeholder="Reason for cancelling" />
        <RunButton label="Cancel interview" busy="Cancelling..." icon={<Icon name="x" size={16} />} />
      </form>
    </article>
  );
}

function Message({ r, i }: { r: TimeRequest; i: Interview }) {
  if (r.from === "recruiter")
    return (
      <div className={s.request}>
        <p><strong>Recruiter:</strong> {r.outcome} <span className={s.sub}><LocalTime at={new Date(r.at)} /></span></p>
        {r.text && <blockquote className={s.quote}>{r.text}</blockquote>}
      </div>
    );
  const reading = r.reading;
  return (
    <div className={s.request}>
      <p>
        <strong>{r.from === "candidate" ? i.candidate_name : i.interviewer_name}</strong>{" "}
        {r.withdrew ? "withdrew" : r.moved_from ? "moved the interview" : r.invite ? "chose a new time" : r.picked ? `chose ${r.proposed.length === 1 ? "1 time" : `${r.proposed.length} times`}` : r.with_booking ? "added a note when choosing times"
          : r.from === "candidate" ? "wrote" : r.gave_up ? "cannot make the booked time and sent others" : r.proposed.length ? "sent other times" : r.text ? "declined" : "declined without a reason"}{" "}
        <span className={s.sub}><LocalTime at={new Date(r.at)} /></span>
      </p>
      {r.text && <blockquote className={s.quote}>{r.text}</blockquote>}
      {reading && (
        <p>
          Claude read this as: {reading.problem ? `not usable. ${reading.problem}` : reading.limits ? describe(reading.limits) : KINDS[reading.kind]}.{" "}
          <span className={s.sub}>
            {!reading.problem && <>Based on: “{reading.quote}”. </>}
            {reading.confidence && (reading.confidence === "high" ? "High confidence." : "Low confidence.")}
          </span> {r.is_mock && <MockLabel />}
        </p>
      )}
      <p className={s.sub}>
        {(r.invite || r.picked) && r.proposed.map((at, n) => <Fragment key={at}>{n > 0 && "; "}<LocalTime at={new Date(at)} /></Fragment>)}{(r.invite || r.picked) && ". "}
        {r.done ? r.outcome : "Being answered"}
      </p>
    </div>
  );
}

const KINDS = {
  times: "times", busy: "a plain no", withdraw: "a withdrawal", question: "a question",
  accommodation: "a request for an adjustment", place: "where they are, with no days or hours", unclear: "unclear",
};

export function describe({ timezone, ok, avoid }: Limits): string {
  const parts = [
    ...(ok.length ? [`can do ${ok.map(describeWindow).join(", or ")}`] : []),
    ...(avoid.length ? [`cannot do ${avoid.map(describeWindow).join(", or ")}`] : []),
  ];
  return `${parts.join("; ")} (${timezone.replaceAll("_", " ")})`;
}

function describeWindow(w: Window): string {
  const days = w.from && w.to ? (w.from === w.to ? w.from : `${w.from} to ${w.to}`) : w.from ? `from ${w.from}` : w.to ? `until ${w.to}` : "";
  const hours = w.start && w.end ? (w.start === w.end ? `at ${w.start}` : `${w.start} to ${w.end}`) : w.start ? `after ${w.start}` : w.end ? `before ${w.end}` : "";
  return [days, w.weekdays.join(" and "), hours].filter(Boolean).join(", ") || "any time";
}
