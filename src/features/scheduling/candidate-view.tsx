import { AutoRefresh } from "@/features/screening/auto-refresh";
import { Avatar } from "@/features/dashboard/icons";
import { RecordingNotice } from "@/features/interview/recording-notice";
import { config, isLive } from "@/lib/config";
import { HOURS, hoursFromNow, rangeOf, subtract, timeAt } from "./availability";
import { addDays, clock, roomFor, startsIn, weekAfter } from "./clock";
import { chooseOffered, chooseTimes, keepTime, requestTime, withdraw } from "./actions";
import { ChooseForm } from "./choose-form";
import { ActionButton, MessageForm, PickForm } from "./forms";
import { When } from "./local-times";
import { moveProblem } from "./move";
import { MAX_MESSAGE } from "./reading";
import { isPlaced } from "./events";
import type { OpenTimes } from "./open-times";
import { PERSON_WILL_ANSWER } from "./requests";
import { interviewType, isSettled, mayAskOutside, offerOf, RETRYING, type Interview, type Slot } from "./store";
import s from "./scheduling.module.css";

const BOX = {
  title: "Something else?",
  hint: "Tell us if you need an adjustment, such as captions or a break. If nothing on the calendar works, write three times that do, and we ask your interviewer.",
  placeholder: "For example: Tuesday 6 PM, Wednesday 7 PM or Thursday 6:30 PM. Or: I need live captions.",
};

/** The interviewer only works from 9 AM to 5 PM, so a wish for an evening goes to a recruiter. */
const HOURS_BOX = {
  ...BOX,
  hint: "Tell us if you need an adjustment, such as captions or a break. If nothing on the calendar works, write to us and a recruiter will help.",
  placeholder: "For example: none of these days work for me. Or: I need live captions.",
};

/** With a booking, a message goes to the recruiter, so nothing here promises that the interviewer is asked. */
const BOOKED_BOX = {
  hint: "Tell us if you need an adjustment for the interview, such as captions or a break, or if no time suits you. A recruiter reads it.",
  placeholder: "For example: I need live captions.",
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

const Leave = () => <p className={s.leave}>No longer interested? <a href="?withdraw=1">Withdraw your application</a></p>;

/** Only what the candidate may see. Never pass the interview itself to a client component. */
export function CandidateView({ interview: i, slots, open: free, changing = false, withdrawing = false }: {
  interview: Interview; slots: Slot[];
  /** Null when there is nothing to choose, or when Google did not answer. */
  open: OpenTimes | null;
  /** They pressed "Change the time" on a booked interview. */
  changing?: boolean;
  /** They pressed "Withdraw your application". Nothing happens before they confirm. */
  withdrawing?: boolean;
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
  const forRecruiter = messages.findLast((r) => (r.needs_person && !isSettled(i, r)) || (!r.done && r.with_booking));
  /** What the interviewer was told to prepare, once nobody has to answer it any more. */
  const passedOn = messages.findLast((r) => r.needs_person && isSettled(i, r));
  const open = ["shortlisted", "in_interview"].includes(i.application_status) && !["cancelled", "completed"].includes(i.status);

  if (i.application_status === "withdrawn")
    return (
      <div className={s.page}>
        <h1>You withdrew your application</h1>
        <p className={s.intro}>Thank you for your time. If this was a mistake, reply to one of our emails.</p>
      </div>
    );
  if (!open)
    return (
      <div className={s.page}>
        <h1>This interview is no longer open</h1>
        <p className={s.intro}>If you did not expect this, please contact the recruiting team.</p>
      </div>
    );

  if (withdrawing)
    return (
      <div className={s.page}>
        <h1>Withdraw your application?</h1>
        <p className={s.intro}>This ends your application for the {i.job_title} role. {booked ? "Your interview is cancelled" : "The times held for you are released"}, and we tell the recruiter{booked ? ` and ${i.interviewer_name}` : ""}.</p>
        <div className={s.section}>
          <MessageForm action={withdraw.bind(null, i.candidate_token)} label="Withdraw my application" title="Reason (optional)"
            hint="Only the recruiting team sees this." placeholder="For example: I accepted another offer." required={false}
            fallbackZone={zone} maxLength={MAX_MESSAGE} />
        </div>
        <p className={s.leave}><a href="?">Go back, keep my application</a></p>
      </div>
    );

  const sent = i.offered_at ?? new Date();
  const week = (at: Date) => weekAfter(sent, at, i.interviewer_timezone);
  const iso = ({ start, end }: OpenTimes["soon"][number]) => ({ start: start.toISOString(), end: end.toISOString() });
  /** An hour to ask for can reach into a free block of working hours that is drawn already. All of it is drawn when the rest is too short to be an interview. */
  const outside = (time: OpenTimes["soon"][number]) => {
    const [rest] = subtract([time], [...(free?.soon ?? []), ...(free?.later ?? [])]);
    return iso(rest && startsIn(rest, config.scheduling.slotMinutes).length ? rest : time);
  };
  const blocks = (times: OpenTimes["soon"] = [], ask = false) =>
    times.map((time) => ({ ...iso(time), week: week(time.start), ask, ...(ask && { drawn: outside(time) }) }));
  /** The whole day: free times, and the hours around them that they can ask for. */
  const [soon, later] = (["soon", "later"] as const).map((part) =>
    [...blocks(free?.[part]), ...blocks(free?.ask[part], true)].sort((a, b) => a.start.localeCompare(b.start)));
  const firstDay = addDays(clock(sent, i.interviewer_timezone).day, 1);
  const wholeDay = rangeOf([firstDay], i.interviewer_timezone, HOURS.wide);
  // The pictures are drawn here, so the ids behind them stay on the server. The dashboard shows the same ones.
  const form = {
    action: chooseTimes.bind(null, i.candidate_token),
    me: { name: i.candidate_name, picture: <Avatar id={i.application_id} /> },
    other: { name: i.interviewer_name, picture: <Avatar id={i.interviewer_id} />, role: "Interviewer" },
    title: `${interviewType(i.round)} - ${i.job_title}`, minutes: config.scheduling.slotMinutes, fallbackZone: zone, soon, later,
    firstDay, frame: iso(wholeDay),
  };
  const words = mayAskOutside(i) ? BOX : HOURS_BOX;
  const box = { ...words, action: requestTime.bind(null, i.candidate_token), maxLength: MAX_MESSAGE, after: last?.id ?? "", draft: "" };

  if (i.status === "confirmed" && booked) {
    const time = <When start={booked.starts_at.toISOString()} end={booked.ends_at.toISOString()} fallback={zone} />;
    const problem = moveProblem(i, booked);
    const others = [...soon, ...later].flatMap((block) => startsIn({ start: new Date(block.start), end: new Date(block.end) }, config.scheduling.slotMinutes))
      .some((start) => start.getTime() !== booked.starts_at.getTime());
    // While the interviewer is asked about a new time, there is nothing to choose.
    const asked = slots.find((slot) => slot.status === "awaiting_interviewer");
    if (changing && !problem && others && !asked)
      return (
        <ChooseForm {...form} mode="move" least={1} most={1} back="Close and keep your current time" suggested={[]} booked={{ start: booked.starts_at.toISOString(), week: week(booked.starts_at) }}
          status={<p role="status" className={s.notice}>Your interview is booked for {time}. It stays booked until you have a new time. <a href="?">Keep this time</a></p>}
          box={forRecruiter || unread ? null : { ...box, ...BOOKED_BOX }}>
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
          ) : <>
            {passedOn && <p>{i.interviewer_name} has your message: <q>{passedOn.text}</q></p>}
            <MessageForm action={requestTime.bind(null, i.candidate_token)} label="Send to the recruiter" title="Something else?"
              hint="A recruiter will read this. Your interview stays booked until they reply."
              placeholder="For example: I need live captions." required
              fallbackZone={zone} maxLength={MAX_MESSAGE} />
          </>}
        </div>
        <Leave />
      </div>
    );
  }

  const { minChoices, maxChoices, noticeHours, slotMinutes } = config.scheduling;
  // A suggestion that something else took on the interviewer's calendar is left out.
  const held = slots.filter((slot) => slot.status === "held" && slot.starts_at > hoursFromNow(noticeHours) && !free?.taken.has(slot.id));
  const waiting = i.status === "awaiting_interviewer" && !working;
  if (waiting) {
    const asked = slots.filter((slot) => slot.status === "awaiting_interviewer" && slot.starts_at > new Date());
    return (
      <div className={s.page}>
        <h1>Waiting for {i.interviewer_name}</h1>
        <p className={s.intro}>{intro}</p>
        {asked.length > 0 ? (
          <>
            <p role="status" className={s.notice}>We asked {i.interviewer_name} to confirm {asked.length === 1 ? "this time" : "one of these times"}. You will get a calendar invite when they do.</p>
            <ul className={s.asked}>
              {asked.map((slot) => <li key={slot.id}><When start={slot.starts_at.toISOString()} end={slot.ends_at.toISOString()} fallback={zone} /></li>)}
            </ul>
          </>
        ) : <p role="status" className={s.notice}>We are asking {i.interviewer_name} for other times. We will email you when they answer.</p>}
        <p className={s.intro}>You can close this tab. If {i.interviewer_name} cannot make {asked.length === 1 ? "it" : "any of them"}, you will get an email with times they can make. If your plans change, reply to our email.</p>
        {isLive.notetaker() && <div className={s.section}><RecordingNotice interview={i} /></div>}
        {messages.length > 0 && <Sent text={(forRecruiter ?? messages.at(-1)!).text} byRecruiter={Boolean(forRecruiter)} />}
        <Leave />
      </div>
    );
  }
  const offer = offerOf(i);
  if (offer) {
    // Only an answer to these times takes the form away. An earlier note is shown next to it.
    const answer = i.requests.slice(i.requests.indexOf(offer) + 1).findLast((r) => r.from === "candidate" && r.text);
    return (
      <div className={s.page}>
        {working && <AutoRefresh />}
        <h1>{held.length ? `${i.interviewer_name} can make these times` : "A recruiter will contact you"}</h1>
        <p className={s.intro}>{intro}</p>
        {offer.gave_up && <p role="status" className={s.notice}>{i.interviewer_name} cannot make <When start={offer.gave_up} end={timeAt(offer.gave_up).end.toISOString()} fallback={zone} /> any more. That interview is cancelled.</p>}
        {held.length > 0 ? (
          <div className={s.section}>
            <PickForm action={chooseOffered.bind(null, i.candidate_token)} label="Book this time" fallbackZone={zone}
              options={held.map((slot) => ({ id: slot.id, start: slot.starts_at.toISOString(), end: slot.ends_at.toISOString() }))} />
          </div>
        ) : <p className={s.notice}>The times {i.interviewer_name} sent are no longer available. A recruiter will contact you to agree a time.</p>}
        <div className={s.divided}>
          {answer ? <Sent text={answer.text} byRecruiter /> : (
            <MessageForm action={requestTime.bind(null, i.candidate_token)} label="Send to the recruiter" title={held.length ? "None of these work?" : "Something to add?"}
              hint="Write which days and hours you can do. A recruiter will contact you to agree a time." placeholder="For example: I can do any day after 4 PM." required
              fallbackZone={zone} maxLength={MAX_MESSAGE} />
          )}
          {!answer && forRecruiter && <div className={s.section}><Sent text={forRecruiter.text} byRecruiter /></div>}
        </div>
        <Leave />
      </div>
    );
  }
  const canWrite = !working && (i.offered_at || held.length > 0);
  // The page with a calendar has its own box, because a note there is sent together with the times.
  const writeForm = canWrite && (
    <MessageForm action={requestTime.bind(null, i.candidate_token)} label="Send" title={words.title}
      hint={words.hint} placeholder={words.placeholder} required
      fallbackZone={zone} maxLength={MAX_MESSAGE} />
  );
  // While they can choose, times they sent before are only news when the interviewer turned out not to be free.
  const outdated = last?.before_restart || (last?.picked && !last.refused_at);
  const choices = held.length + soon.length + later.length > 0;
  const status = working ? (
    <p role="status" className={s.notice}>We are looking for a time that matches your message. This takes a few seconds.</p>
  ) : (
    last?.outcome && !outdated && <p role="status" className={s.notice}>{last.outcome}</p>
  );

  if (!choices)
    return (
      <div className={s.page}>
        {working && <AutoRefresh />}
        <h1>Your interview</h1>
        <p className={s.intro}>{intro}</p>
        {status}
        {!working && !(last?.no_outside && free) && <p className={s.section}>We are finding times for you. We will email you when they are ready.</p>}
        {writeForm && <div className={s.divided}>{writeForm}</div>}
        <Leave />
      </div>
    );

  return (
    <>
      {working && <AutoRefresh />}
      <ChooseForm {...form} mode="choose" most={maxChoices} atOnce={config.scheduling.bookAtOnce}
        // Fewer are fine when the calendar has no room for more.
        least={Math.max(1, Math.min(minChoices, free ? roomFor([...soon, ...later], slotMinutes) : held.length))}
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
      <Leave />
    </>
  );
}
