import { MockLabel } from "@/components/panel";
import { LocalTime } from "@/features/dashboard/local-time";
import { RunButton } from "@/features/screening/run-button";
import { isLive } from "@/lib/config";
import { getDb } from "@/lib/db";
import type { Status } from "@/lib/status";
import { cancelInterview, checkNow, markHandled, sendNewTimes, startNow } from "./actions";
import type { Limits, Window } from "./availability";
import { isPlaced } from "./events";
import { interviewsOf, interviewType, openNotices, slotsOf, type Interview, type TimeRequest } from "./store";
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
  const canStart =
    application && ["shortlisted", "in_interview"].includes(application.status) && !open.length &&
    new Set(interviews.filter((i) => i.status === "completed").map((i) => i.round)).size < application.rounds;

  const past: SchedulingParts["past"] = {};
  for (const round of new Set(interviews.map((i) => i.round))) {
    const told = interviews.filter((i) => i.round === round && !isOpen(i) && (i.status === "cancelled" || i.requests.length > 0));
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
        {await Promise.all(open.map(async (i) => <InterviewCard key={i.id} i={i} slots={await slotsOf(db, i.id)} />))}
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
  return <details className={s.cancel}><summary>{title}</summary>{i.requests.map((r) => <Message key={r.id} r={r} i={i} />)}</details>;
}

/** A booked interview has its own card with the interviewer and the time. */
function headline(i: Interview) {
  switch (i.status) {
    case "awaiting_candidate": return i.offered_at ? `Waiting for ${i.candidate_name} to choose a time` : i.flagged_at ? "The invitation may not have arrived" : "Finding times";
    case "awaiting_interviewer": return `Waiting for ${i.interviewer_name} to confirm a time`;
  }
}

function InterviewCard({ i, slots }: { i: Interview; slots: Awaited<ReturnType<typeof slotsOf>> }) {
  const notices = openNotices(i);
  const title = headline(i);
  const shown = slots.filter((slot) => slot.status !== "released" && slot.status !== "confirmed");
  return (
    <article>
      {title && <h3>{interviewType(i.round)} with {i.interviewer_name}: {title}</h3>}
      {notices.map((notice) => (
        <div key={notice} role="alert" className={s.attention}>
          <strong>Needs you.</strong> {notice}
        </div>
      ))}
      {shown.length > 0 && (
        <ul className={s.slots}>
          {shown.map((slot) => (
            <li key={slot.id}>
              <LocalTime at={slot.starts_at} />{" "}
              <span className={s.sub}>
                {slot.status === "held" ? "held for the candidate" : "waiting for the interviewer"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {i.status === "confirmed" && (
        <p className={s.sub}>
          {isPlaced(i.calendar_event_id) ? RSVP[i.candidate_rsvp] : "Sending the calendar invite"}
          {i.rsvp_checked_at && <> (checked <LocalTime at={i.rsvp_checked_at} />)</>}
          {i.meet_link && <> · <a href={i.meet_link}>Meeting link</a></>}
        </p>
      )}
      {i.nudge_sent_at && <p className={s.sub}>Reminder sent <LocalTime at={i.nudge_sent_at} /></p>}
      {i.requests.map((r) => <Message key={r.id} r={r} i={i} />)}
      <div className={s.actions}>
        <form action={checkNow.bind(null, i.id)}><RunButton label="Check now" busy="Checking..." /></form>
        {i.status !== "confirmed" && (i.offered_at || i.flagged_at || notices.length > 0) && (
          <form action={sendNewTimes.bind(null, i.id)}><RunButton label="Send new times" busy="Finding times..." /></form>
        )}
        {notices.length > 0 && <form action={markHandled.bind(null, i.id)}><RunButton label="Mark as handled" busy="Saving..." /></form>}
      </div>
      <details className={s.cancel}>
        <summary>Cancel this interview</summary>
        <form action={cancelInterview.bind(null, i.id)}>
          <input name="note" required maxLength={2000} aria-label="Reason for cancelling" placeholder="Reason, saved in the history" />
          <RunButton label="Cancel interview" busy="Cancelling..." />
        </form>
      </details>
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
        {r.moved_from ? "moved the interview" : r.invite ? "chose a later time" : r.with_booking ? "added a note when choosing a time" : r.from === "candidate" ? "wrote" : r.text ? "declined" : "declined without a reason"}{" "}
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
        {r.invite && <><LocalTime at={new Date(r.proposed[0])} />. </>}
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
