import { AutoRefresh } from "@/features/screening/auto-refresh";
import { config } from "@/lib/config";
import { chooseTime, requestTime } from "./actions";
import { MessageForm, PickForm } from "./forms";
import { When } from "./local-times";
import { MAX_MESSAGE } from "./reading";
import { isPlaced } from "./events";
import { PERSON_WILL_ANSWER } from "./requests";
import { RETRYING, type Interview, type Slot } from "./store";
import s from "./scheduling.module.css";

/** Only what the candidate may see. Never pass the interview itself to a client component. */
export function CandidateView({ interview: i, slots }: { interview: Interview; slots: Slot[] }) {
  const zone = i.candidate_timezone ?? i.interviewer_timezone;
  const intro = `${config.scheduling.slotMinutes}-minute video interview with ${i.interviewer_name} for the ${i.job_title} role.`;
  const booked = slots.find((slot) => slot.status === "confirmed");
  const last = i.requests.findLast((r) => r.from === "candidate");
  const working = i.requests.some((r) => !r.done);
  const open = ["shortlisted", "in_interview"].includes(i.application_status) && !["cancelled", "completed"].includes(i.status);

  if (!open)
    return (
      <div className={s.page}>
        <h1>This interview is no longer open</h1>
        <p className={s.intro}>If you did not expect this, please contact the recruiting team.</p>
      </div>
    );

  if (i.status === "confirmed" && booked)
    return (
      <div className={s.page}>
        {(!isPlaced(i.calendar_event_id) || working) && !i.attention?.startsWith(RETRYING) && <AutoRefresh />}
        <h1>Your interview is booked</h1>
        <p className={s.intro}>{intro}</p>
        <div className={s.booked}>
          <strong><When start={booked.starts_at.toISOString()} end={booked.ends_at.toISOString()} fallback={zone} /></strong>
          {i.meet_link && <p>Join here: <a href={i.meet_link}>{i.meet_link}</a></p>}
          <p>
            {i.candidate_rsvp === "accepted"
              ? "You accepted the calendar invite."
              : isPlaced(i.calendar_event_id)
                ? "We emailed you a calendar invite. Please answer Yes so we know you are coming."
                : "Your calendar invite is on its way."}
          </p>
        </div>
        <div className={s.divided}>
          {last?.needs_person ? (
            <p role="status">{PERSON_WILL_ANSWER}</p>
          ) : working ? (
            <p role="status">We are reading your message.</p>
          ) : (
            <MessageForm action={requestTime.bind(null, i.candidate_token)} label="Send to the recruiter" title="Something changed?"
              hint="A recruiter will read this. Your interview stays booked until they reply."
              placeholder="For example: I have a clash and need to move this to next week." required
              fallbackZone={zone} maxLength={MAX_MESSAGE} />
          )}
        </div>
      </div>
    );

  const held = slots.filter((slot) => slot.status === "held" && slot.starts_at > new Date());
  const waiting = i.status === "awaiting_interviewer" && !working;
  return (
    <div className={s.page}>
      {working && <AutoRefresh />}
      <h1>{held.length ? "Choose your interview time" : "Your interview"}</h1>
      <p className={s.intro}>{intro}</p>
      {working ? (
        <p role="status" className={s.notice}>We are looking for a time that matches your message. This takes a few seconds.</p>
      ) : waiting ? (
        <p role="status" className={s.notice}>
          We asked {i.interviewer_name} about the time you requested. You will get a calendar invite when they approve it.
          {held.length > 0 && " You can still choose one of the times below instead."}
        </p>
      ) : (
        last?.outcome && <p role="status" className={s.notice}>{last.outcome}</p>
      )}
      <div className={s.section}>
        {held.length > 0 ? (
          <PickForm action={chooseTime.bind(null, i.candidate_token)} label="Confirm this time" fallbackZone={zone}
            options={held.map((slot) => ({ id: slot.id, start: slot.starts_at.toISOString(), end: slot.ends_at.toISOString() }))} />
        ) : (
          !waiting && !working && <p>We are finding times for you. We will email you when they are ready.</p>
        )}
      </div>
      {!working && !waiting && (i.offered_at || held.length > 0) && (
        <div className={s.divided}>
          <MessageForm action={requestTime.bind(null, i.candidate_token)} label="Ask for another time" title="None of these work?"
            hint="Tell us which days and hours suit you, and your city if you are travelling."
            placeholder="For example: Thursday after 3 PM, or any morning next week. I'm in London." required
            fallbackZone={zone} maxLength={MAX_MESSAGE} />
        </div>
      )}
    </div>
  );
}
