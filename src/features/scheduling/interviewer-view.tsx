import { Avatar } from "@/features/dashboard/icons";
import { AutoRefresh } from "@/features/screening/auto-refresh";
import type { TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import { approve, cannotDoHours, decline, moveBooked, offerOthers } from "./actions";
import { HOURS, outsideHours, outsideParts, rangeOf } from "./availability";
import { ChooseForm } from "./choose-form";
import { addDays, clock, roomFor, weekAfter } from "./clock";
import { outsideNote } from "./emails";
import { isInvited, isPlaced } from "./events";
import { ActionButton, MessageForm } from "./forms";
import { giveUpProblem } from "./move";
import { When } from "./local-times";
import type { OpenTimes } from "./open-times";
import { MAX_MESSAGE } from "./reading";
import { adjustmentsOf, askedWith, interviewType, offerOf, partsAsked, questionOf, RETRYING, type Interview, type Slot } from "./store";
import s from "./scheduling.module.css";

/** Only when the calendar has nothing to click on. */
const WORDS = {
  title: "Write when you can",
  hint: "We look for free times that match and send them to the candidate.",
  placeholder: "For example: any morning next week, or Thursday after 2 PM.",
};

/** The interviewer clicks one of the candidate's times on their own calendar, or gives times of their own. */
export function InterviewerView({ interview: i, slots, options, taken, choosing, moving, toRecruiter, offerSent, busy, open: free }: {
  interview: Interview; slots: Slot[];
  /** The times they can still confirm. */
  options: Slot[];
  /** How many of the candidate's times were left out, because something else is on the calendar now. */
  taken: number;
  /** They are choosing times of their own. */
  choosing: boolean;
  /** They cannot make the booked interview any more and choose other times. */
  moving: boolean;
  /** This interviewer is a recruiter, who may read what the candidate wrote about an adjustment. */
  toRecruiter: boolean;
  /** The email with their own times really went out to the candidate. */
  offerSent: boolean;
  /** Their own meetings around the candidate's times. Null when there is nothing to confirm, or when Google did not answer. */
  busy: TimeRange[] | null;
  /** Null when they are not choosing, or when Google did not answer. */
  open: OpenTimes | null;
}) {
  const zone = i.interviewer_timezone;
  const booked = slots.find((slot) => slot.status === "confirmed");
  const inPipeline = ["shortlisted", "in_interview"].includes(i.application_status);
  const { question } = questionOf(i);
  const message = askedWith(i);
  const range = (slot: Slot) => <When start={slot.starts_at.toISOString()} end={slot.ends_at.toISOString()} fallback={zone} />;

  const adjustments = adjustmentsOf(i);
  const prepare = adjustments.length > 0 && (
    <div role="note" className={s.notice}>
      <strong>Please prepare:</strong> {i.candidate_name} asked for an adjustment.{" "}
      {toRecruiter ? <q>{adjustments.join(" ")}</q> : "The recruiting team will tell you what to arrange."}
    </div>
  );
  const now = new Date();
  const firstDay = addDays(clock(now, zone).day, 1);
  const blocks = (times: OpenTimes["soon"] = []) =>
    times.map((time) => ({ start: time.start.toISOString(), end: time.end.toISOString(), week: weekAfter(now, time.start, zone) }));
  const [soon, later] = [blocks(free?.soon), blocks(free?.later)];
  const { minChoices, maxChoices, slotMinutes } = config.scheduling;
  const form = {
    mode: "offer", suggested: [], soon, later, firstDay,
    me: { name: i.interviewer_name, picture: <Avatar id={i.interviewer_id} /> },
    other: { name: i.candidate_name, picture: <Avatar id={i.application_id} />, role: "Candidate" },
    least: Math.max(1, Math.min(minChoices, roomFor([...soon, ...later], slotMinutes))), most: maxChoices,
    title: `${interviewType(i.round)} - ${i.job_title}`, minutes: slotMinutes, fallbackZone: zone,
  } as const;
  const noTimes = free ? "Your calendar has no free time in the next four weeks." : "We could not read your calendar just now. Reload the page to try again";

  if (inPipeline && moving && booked)
    return soon.length + later.length > 0 ? (
      <ChooseForm {...form} suggested={[]} action={moveBooked.bind(null, i.interviewer_token, booked.id)} box={null} back="Keep the booked time"
        status={<p role="status" className={s.notice}>{i.candidate_name} gets your times by email and chooses one. When you send them, the interview on {range(booked)} is cancelled.</p>} />
    ) : (
      <div className={s.page}>
        <h1>Choose other times</h1>
        <p role="status" className={s.notice}>{noTimes}{free ? "" : "."} The interview stays booked for {range(booked)}. If you cannot make it, please tell the recruiting team.</p>
        <p className={s.divided}><a href="?">Back to the interview</a></p>
      </div>
    );

  if (inPipeline && slots.some((slot) => slot.status === "awaiting_interviewer" && slot.starts_at > new Date() && isInvited(i, slot.id)))
    return (
      <div className={s.page}>
        <h1>Please answer the calendar invite</h1>
        <p className={s.intro}>{i.candidate_name} chose a time and it is in your Google Calendar. Answer Yes to confirm it, or No if you cannot make it.</p>
      </div>
    );

  // Google and email run after the page has answered, so they can still be on their way, or failing.
  const retrying = i.attention?.startsWith(RETRYING);
  const delayed = "This is taking longer than usual. We keep trying, and you do not have to do anything.";
  if (inPipeline && i.status === "confirmed" && booked)
    return (
      <div className={s.page}>
        {!isPlaced(i.calendar_event_id) && !retrying && <AutoRefresh />}
        <h1>Interview booked</h1>
        <p className={s.intro}>{i.candidate_name}, {i.job_title}</p>
        <div className={s.booked}>
          <strong>{range(booked)}</strong>
          <p>{isPlaced(i.calendar_event_id) ? `The invite is on your calendar and was sent to ${i.candidate_name}.` : retrying ? delayed : "The calendar invite is on its way."}</p>
        </div>
        {prepare}
        {!giveUpProblem(i, booked) && <p className={s.divided}>Something came up? <a href="?other=1">Choose other times</a></p>}
      </div>
    );

  const sent = slots.filter((slot) => slot.status === "held");
  const offer = offerOf(i);
  if (inPipeline && i.status === "awaiting_candidate" && offer && sent.length) {
    // `told` without a sent email: the app stopped while sending, and a recruiter was asked to check.
    const news = offerSent ? `We sent ${i.candidate_name} these times.`
      : offer.told ? `Our email to ${i.candidate_name} may not have arrived. A recruiter is checking it, and you do not have to do anything.`
      : retrying ? delayed : `We are sending ${i.candidate_name} these times.`;
    return (
      <div className={s.page}>
        {!offerSent && !offer.told && !retrying && <AutoRefresh />}
        <h1>Waiting for {i.candidate_name}</h1>
        <p role="status" className={s.notice}>{news} They choose one, and you then get the invite.</p>
        <ul className={s.asked}>{sent.map((slot) => <li key={slot.id}>{range(slot)}</li>)}</ul>
      </div>
    );
  }

  if (!inPipeline || i.status !== "awaiting_interviewer" || !question)
    return (
      <div className={s.page}>
        <h1>Nothing is waiting for your answer</h1>
        <p className={s.intro}>We will email you if we need you again.</p>
      </div>
    );

  if (i.requests.some((r) => !r.done && r.from === "interviewer"))
    return (
      <div className={s.page}>
        <AutoRefresh />
        <h1>We are reading your message</h1>
        <p className={s.intro}>This takes a few seconds.</p>
      </div>
    );

  const others = `${taken === 1 ? "One time is" : `${taken} times are`} no longer free on your calendar and ${taken === 1 ? "is" : "are"} left out.`;
  // The calendar below then only has the part of the day that the candidate asked for. See `openTimes`.
  const outside = partsAsked(i);
  /** Other evenings are no help to someone who never works in the evening. */
  const never = outsideParts(question.proposed, zone).length > 0 && <ActionButton action={cannotDoHours.bind(null, i.interviewer_token, question.id)} label="I can only do 9 AM to 5 PM" />;
  if (!choosing) {
    const wholeDay = rangeOf([firstDay], zone, HOURS.wide);
    return (
      <ChooseForm {...form} mode="confirm" least={1} most={1} action={approve.bind(null, i.interviewer_token)} box={null}
        suggested={options.map((slot) => ({ id: slot.id, start: slot.starts_at.toISOString(), week: weekAfter(now, slot.starts_at, zone) }))}
        frame={{ start: wholeDay.start.toISOString(), end: wholeDay.end.toISOString() }}
        busy={(busy ?? []).map((meeting) => ({ start: meeting.start.toISOString(), end: meeting.end.toISOString() }))}
        status={
          <>
            <p className={s.intro}>
              {i.candidate_name} can do {options.length === 1 ? "this time" : `any of these ${options.length} times`}. {options.length === 1 ? "It is" : "They are"} held on your calendar.
              {options.some((slot) => outsideHours(slot.starts_at, zone)) && ` ${outsideNote(i, options.map((slot) => slot.starts_at))}`}
              {taken > 0 && ` ${others}`}
            </p>
            {!busy && <p role="status" className={s.notice}>We could not read your calendar just now, so your meetings are missing here. Reload the page to try again.</p>}
            {message && <blockquote className={s.quote}>{message}</blockquote>}
            {prepare}
          </>
        }
        below={<>None of these work? <a href="?other=1">Choose times that suit you</a>{never}</>} />
    );
  }

  const shown = outside.map(({ start }) => (start === HOURS.end ? "5 PM to 10 PM" : "7 AM to 9 AM")).join(" and ");
  const words = outside.length ? { ...WORDS, placeholder: "For example: any evening until 8 PM, or Tuesday at 7 PM." } : WORDS;
  const answer = i.requests.findLast((r) => r.from === "interviewer");
  const unclear = answer && i.requests.indexOf(answer) > i.requests.indexOf(question);
  const status = (
    <p role="status" className={s.notice}>
      {unclear ? "We could not tell from your message which free times you can make. Please choose them on the calendar. A recruiter knows about it too."
        : options.length && outside.length ? `No free time from 9 AM to 5 PM suits ${i.candidate_name}, so your calendar shows ${shown}. Choose only times you can make. ${i.candidate_name} gets them by email and chooses one.`
        : options.length ? `${i.candidate_name} gets your times by email and chooses one.`
        : `${taken ? `Something else is on your calendar at the times ${i.candidate_name} chose.` : `It is too late for the times ${i.candidate_name} chose.`} Please choose others.`}
    </p>
  );
  if (!soon.length && !later.length)
    return (
      <div className={s.page}>
        <h1>When can you do it?</h1>
        <p className={s.intro}>{interviewType(i.round)} with {i.candidate_name} for the {i.job_title} role.</p>
        <p role="status" className={s.notice}>{noTimes}{free ? "" : ", or write to us below."}</p>
        {never}
        <div className={s.divided}>
          <MessageForm {...words} action={decline.bind(null, i.interviewer_token)} label="Send" required seen={slots.filter((slot) => slot.status === "awaiting_interviewer").map((slot) => slot.id)} fallbackZone={zone} maxLength={MAX_MESSAGE} />
        </div>
      </div>
    );
  return (
    <ChooseForm {...form} suggested={[]} action={offerOthers.bind(null, i.interviewer_token, question.id)}
      back={options.length ? `Back to the times ${i.candidate_name} chose` : null} status={status} box={null} below={never || undefined} />
  );
}
