import { approve, decline } from "./actions";
import { isInvited } from "./events";
import { MessageForm, PickForm } from "./forms";
import { When } from "./local-times";
import { MAX_MESSAGE } from "./reading";
import { outsideHours } from "./availability";
import { askedWith, type Interview, type Slot } from "./store";
import s from "./scheduling.module.css";

export function InterviewerView({ interview: i, slots }: { interview: Interview; slots: Slot[] }) {
  const zone = i.interviewer_timezone;
  const booked = slots.find((slot) => slot.status === "confirmed");
  const asked = slots.filter((slot) => slot.status === "awaiting_interviewer" && slot.starts_at > new Date());
  const message = askedWith(i);
  const outside = asked.some((slot) => outsideHours(slot.starts_at, zone));
  const open = ["shortlisted", "in_interview"].includes(i.application_status);

  if (open && i.status === "confirmed" && booked)
    return (
      <div className={s.page}>
        <h1>Interview booked</h1>
        <p className={s.intro}>{i.candidate_name}, {i.job_title}</p>
        <div className={s.booked}>
          <strong><When start={booked.starts_at.toISOString()} end={booked.ends_at.toISOString()} fallback={zone} /></strong>
          <p>The invite is on your calendar and was sent to {i.candidate_name}.</p>
        </div>
      </div>
    );

  if (open && asked.some((slot) => isInvited(i, slot.id)))
    return (
      <div className={s.page}>
        <h1>Please answer the calendar invite</h1>
        <p className={s.intro}>{i.candidate_name} chose a time and it is in your Google Calendar. Answer Yes to book it, or No and they will choose again.</p>
      </div>
    );

  if (!open || i.status !== "awaiting_interviewer" || !asked.length)
    return (
      <div className={s.page}>
        <h1>Nothing is waiting for your answer</h1>
        <p className={s.intro}>If you just declined, we are looking for another time. We will email you if we need you again.</p>
      </div>
    );

  return (
    <div className={s.page}>
      <h1>{i.candidate_name} asked for a different time</h1>
      <p className={s.intro}>{i.job_title} interview. These times are free on your calendar and match the request.{outside && " Some are outside 9 AM to 5 PM, because of the time difference."}</p>
      {message && <blockquote className={s.quote}>{message}</blockquote>}
      <div className={s.section}>
        <PickForm action={approve.bind(null, i.interviewer_token)} label="Approve and send the invite" fallbackZone={zone}
          options={asked.map((slot) => ({ id: slot.id, start: slot.starts_at.toISOString(), end: slot.ends_at.toISOString() }))} />
      </div>
      <div className={s.divided}>
        <MessageForm action={decline.bind(null, i.interviewer_token)} label="Decline these times" title="None of these work?"
          hint="We will look for the next best time. Any limits you add here are used in the search."
          placeholder="For example: I'm at an offsite on Thursday. Mornings are better." required={false} seen={asked.map((slot) => slot.id)}
          fallbackZone={zone} maxLength={MAX_MESSAGE} />
      </div>
    </div>
  );
}
