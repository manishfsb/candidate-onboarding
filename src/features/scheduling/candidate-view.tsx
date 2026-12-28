import { AutoRefresh } from "@/features/screening/auto-refresh";
import { Avatar } from "@/features/dashboard/icons";
import { RecordingNotice } from "@/features/interview/recording-notice";
import { config, isLive } from "@/lib/config";
import { addDays, clock, startsIn, weekAfter } from "./clock";
import { chooseTime, keepTime, requestTime } from "./actions";
import { ChooseForm } from "./choose-form";
import { ActionButton, MessageForm } from "./forms";
import { When } from "./local-times";
import { moveProblem } from "./move";
import { MAX_MESSAGE } from "./reading";
import { isPlaced } from "./events";
import type { OpenTimes } from "./open-times";
import { PERSON_WILL_ANSWER } from "./requests";
import { interviewType, RETRYING, type Interview, type Slot } from "./store";
import s from "./scheduling.module.css";

const BOX = {
  title: "Something else?",
  hint: "Tell us if you need an adjustment for the interview, such as captions or a break, or if no time suits your time zone.",
  placeholder: "For example: I need live captions. Or: I'm in Kathmandu and can do 7 to 9 AM on weekdays.",
};

/** What they wrote stays on the page until it is answered. */
function Sent({ text, byRecruiter }: { text: string; byRecruiter: boolean }) {
  return (
    <div role="status" className={s.sent}>
      <strong>Your message</strong>
      <blockquote className={s.quote}>{text}</blockquote>
      {byRecruiter && <p>{PERSON_WILL_ANSWER}</p>}
    </div>
  );
}

/** Only what the candidate may see. Never pass the interview itself to a client component. */
export function CandidateView({ interview: i, slots, open: free, changing = false }: {
  interview: Interview; slots: Slot[];
  /** Null when there is nothing to choose, or when Google did not answer. */
  open: OpenTimes | null;
  /** They pressed "Change the time" on a booked interview. */
  changing?: boolean;
}) {
  const zone = i.candidate_timezone ?? i.interviewer_timezone;
  const intro = `${interviewType(i.round)}: a ${config.scheduling.slotMinutes}-minute video call with ${i.interviewer_name} for the ${i.job_title} role.`;
  const booked = slots.find((slot) => slot.status === "confirmed");
  const last = i.requests.findLast((r) => r.from === "candidate");
  const unread = i.requests.some((r) => !r.done);
  // A note next to a chosen time does not hold anything up.
  const working = i.requests.some((r) => !r.done && !r.with_booking);
  const messages = i.requests.filter((r) => r.from === "candidate" && r.text);
  /** The message a recruiter has to answer, or will once it is read. */
  const forRecruiter = messages.findLast((r) => r.needs_person || (!r.done && r.with_booking));
  const open = ["shortlisted", "in_interview"].includes(i.application_status) && !["cancelled", "completed"].includes(i.status);

  if (!open)
    return (
      <div className={s.page}>
        <h1>This interview is no longer open</h1>
        <p className={s.intro}>If you did not expect this, please contact the recruiting team.</p>
      </div>
    );

  const sent = i.offered_at ?? new Date();
  const week = (at: Date) => weekAfter(sent, at, i.interviewer_timezone);
  const blocks = (times: OpenTimes["soon"] = []) =>
    times.map((time) => ({ start: time.start.toISOString(), end: time.end.toISOString(), week: week(time.start) }));
  const [soon, later] = [blocks(free?.soon), blocks(free?.later)];
  // The pictures are drawn here, so the ids behind them stay on the server. The dashboard shows the same ones.
  const form = {
    action: chooseTime.bind(null, i.candidate_token),
    candidate: { name: i.candidate_name, picture: <Avatar id={i.application_id} /> },
    interviewer: { name: i.interviewer_name, picture: <Avatar id={i.interviewer_id} /> },
    title: `${interviewType(i.round)} - ${i.job_title}`, minutes: config.scheduling.slotMinutes, fallbackZone: zone, soon, later,
    firstDay: addDays(clock(sent, i.interviewer_timezone).day, 1),
  };
  const box = { ...BOX, action: requestTime.bind(null, i.candidate_token), maxLength: MAX_MESSAGE, after: last?.id ?? "", draft: "" };

  if (i.status === "confirmed" && booked) {
    const time = <When start={booked.starts_at.toISOString()} end={booked.ends_at.toISOString()} fallback={zone} />;
    const problem = moveProblem(i, booked);
    const others = [...(free?.soon ?? []), ...(free?.later ?? [])].flatMap((block) => startsIn(block, config.scheduling.slotMinutes))
      .some((start) => start.getTime() !== booked.starts_at.getTime());
    // While the interviewer is asked about a new time, there is nothing to choose.
    const asked = slots.find((slot) => slot.status === "awaiting_interviewer");
    if (changing && !problem && others && !asked)
      return (
        <ChooseForm {...form} suggested={[]} booked={{ start: booked.starts_at.toISOString(), week: week(booked.starts_at) }}
          status={<p role="status" className={s.notice}>Your interview is booked for {time}. It stays booked until you have a new time. <a href="?">Keep this time</a></p>}
          box={forRecruiter || unread ? null : box}>
          {forRecruiter && <Sent text={forRecruiter.text} byRecruiter />}
        </ChooseForm>
      );
    // Only while it is news: after a later message or move it is out of date.
    const answer = last?.invite && (asked || last.refused_at) ? last.outcome : null;
    return (
      <div className={s.page}>
        {(!isPlaced(i.calendar_event_id) || unread) && !i.attention?.startsWith(RETRYING) && <AutoRefresh />}
        <h1>Your interview is booked</h1>
        <p className={s.intro}>{intro}</p>
        {answer && <p role="status" className={s.notice}>{answer}</p>}
        {changing && !problem && !asked && (
          <p role="alert" className={s.notice}>
            {free ? "There are no other free times right now. Please write to us below." : "We could not check the calendar just now. Please try again in a minute."}
          </p>
        )}
        <div className={s.booked}>
          <strong>{time}</strong>
          {i.meet_link && <p>Join here: <a href={i.meet_link}>{i.meet_link}</a></p>}
          <p>
            {i.candidate_rsvp === "accepted"
              ? "You accepted the calendar invite."
              : isPlaced(i.calendar_event_id)
                ? "We emailed you a calendar invite. Please answer Yes so we know you are coming."
                : "Your calendar invite is on its way."}
          </p>
        </div>
        {/* The interviewer can still say Yes until the interview starts, so they can still take it back. */}
        {asked && booked.starts_at > new Date() ? (
          <div className={s.bookedActions}>
            <ActionButton action={keepTime.bind(null, i.candidate_token, asked.id)} label="Keep my current time" />
          </div>
        ) : isPlaced(i.calendar_event_id) && (problem
          ? <p className={s.section}>{problem}</p>
          : <div className={s.bookedActions}><a href="?change=1" className={s.secondary}>Change the time</a></div>)}
        {isLive.notetaker() && <div className={s.section}><RecordingNotice interview={i} /></div>}
        <div className={s.divided}>
          {forRecruiter ? (
            <Sent text={forRecruiter.text} byRecruiter />
          ) : unread ? (
            <p role="status">We are reading your message.</p>
          ) : (
            <MessageForm action={requestTime.bind(null, i.candidate_token)} label="Send to the recruiter" title="Something else?"
              hint="A recruiter will read this. Your interview stays booked until they reply."
              placeholder="For example: I need live captions." required
              fallbackZone={zone} maxLength={MAX_MESSAGE} />
          )}
        </div>
      </div>
    );
  }

  const held = slots.filter((slot) => slot.status === "held" && slot.starts_at > new Date());
  const waiting = i.status === "awaiting_interviewer" && !working;
  if (waiting)
    return (
      <div className={s.page}>
        <h1>Waiting for {i.interviewer_name}</h1>
        <p className={s.intro}>{intro}</p>
        <p role="status" className={s.notice}>
          {last?.invite ? last.outcome : `We asked ${i.interviewer_name} about the time you requested. You will get a calendar invite when they approve it.`}
        </p>
        <p className={s.intro}>You can close this tab. If they cannot make it, we will get back to you about another time. If the time no longer suits you, reply to our email.</p>
        {isLive.notetaker() && <div className={s.section}><RecordingNotice interview={i} /></div>}
        {messages.length > 0 && <Sent text={(forRecruiter ?? messages.at(-1)!).text} byRecruiter={Boolean(forRecruiter)} />}
      </div>
    );
  const canWrite = !working && (i.offered_at || held.length > 0);
  // The page with a calendar has its own box, because a note there is sent together with the time.
  const writeForm = canWrite && (
    <MessageForm action={requestTime.bind(null, i.candidate_token)} label="Send" title={BOX.title}
      hint={BOX.hint} placeholder={BOX.placeholder} required
      fallbackZone={zone} maxLength={MAX_MESSAGE} />
  );
  const choices = held.length + soon.length + later.length > 0;
  const status = working ? (
    <p role="status" className={s.notice}>We are looking for a time that matches your message. This takes a few seconds.</p>
  ) : (
    last?.outcome && <p role="status" className={s.notice}>{last.outcome}</p>
  );

  if (!choices)
    return (
      <div className={s.page}>
        {working && <AutoRefresh />}
        <h1>Your interview</h1>
        <p className={s.intro}>{intro}</p>
        {status}
        {!working && <p className={s.section}>We are finding times for you. We will email you when they are ready.</p>}
        {writeForm && <div className={s.divided}>{writeForm}</div>}
      </div>
    );

  return (
    <>
      {working && <AutoRefresh />}
      <ChooseForm {...form}
        suggested={held.map((slot) => ({ id: slot.id, start: slot.starts_at.toISOString(), week: week(slot.starts_at) }))}
        status={
          <>
            {status}
            {!free && !working && <p className={s.notice}>We can only show the suggested times right now. Reload the page to see more.</p>}
          </>
        }
        box={canWrite ? {
          ...box,
          // They said where they are and we asked for hours, so they can add to what they wrote.
          draft: last?.reading?.kind === "place" && !last.reading.problem ? last.text : "",
        } : null}>
        {!canWrite && messages.length > 0 && <Sent text={(forRecruiter ?? messages.at(-1)!).text} byRecruiter={Boolean(forRecruiter)} />}
      </ChooseForm>
    </>
  );
}
