import { MockLabel } from "@/components/panel";
import { Icon } from "@/features/dashboard/icons";
import { RelativeTime } from "@/features/dashboard/relative-time";
import s from "./offer.module.css";

/**
 * Who has the letter now, in one line of icons: whether the email went out and when, the reminder, and how long the
 * link still works. The tooltips say it in words. Never show an email address here or anywhere else in the app.
 */
export function WaitingLine({ name, delivery, mocked, sentAt, remindedAt, until, what }: {
  name: string; delivery: string | null; mocked?: boolean | null; sentAt: Date; remindedAt?: Date | null; until: Date;
  /** What they have to do, for the tooltip. */
  what: string;
}) {
  const now = new Date();
  const sent = delivery === "sent", over = until <= now;
  const state = !sent ? `The email to ${name} ${["sending", "stuck"].includes(delivery ?? "") ? "may not have arrived" : "did not go out"}`
    : over ? `${name} did not ${what} in time` : `Emailed to ${name}, who has to ${what}`;
  return <div className={s.status}>
    <span className={s.asked} data-problem={!sent || over || undefined} title={state}>
      <Icon name="mail" size={16}/><Icon name={sent && !over ? "hourglass" : "x"} size={14}/><span className="sr-only">{state}. </span>{name}
    </span>
    {mocked && <MockLabel/>}
    {sent && <span title="Email sent"><Icon name="clock" size={14}/><span className="sr-only">Sent </span><RelativeTime at={sentAt} now={now} as="ago"/></span>}
    {remindedAt && <span title="Reminder sent by the app"><Icon name="bell" size={14}/><span className="sr-only">Reminded </span><RelativeTime at={remindedAt} now={now} as="ago"/></span>}
    <span title={over ? "The link has stopped working" : "Time left until the link stops working"}><Icon name="link" size={14}/>
      <span className="sr-only">Link: </span><RelativeTime at={until} now={now} as="left"/></span>
  </div>;
}

/** Somebody who got an email that needs no answer. */
export function ToldLine({ name, delivery, mocked, what, at }: { name: string; delivery: string | null; mocked?: boolean | null; what: string; at: Date }) {
  const sent = delivery === "sent", state = sent ? what : `The email to ${name} may not have gone out`;
  return <span className={s.told} data-problem={!sent || undefined} title={state}>
    <Icon name="mail" size={15}/><Icon name={sent ? "check" : "x"} size={14}/><span className="sr-only">{state}. </span>{name}
    {sent && <small><RelativeTime at={at} now={new Date()} as="ago"/></small>}{mocked && <MockLabel/>}
  </span>;
}
