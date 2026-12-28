import Link from "next/link";
import type { UpcomingEvent } from "./activity";
import { Icon } from "./icons";
import { LocalTime } from "./local-time";
import { RelativeTime } from "./relative-time";
import { boardStage, stages } from "./stages";
import s from "./workspace.module.css";

export const eventName = (event: UpcomingEvent) => stages[boardStage("in_interview", event.round)];
export const eventKey = (event: UpcomingEvent) => event.id + event.starts_at.toISOString();

/** One upcoming interview in a list. */
export function EventRow({ event, now }: { event: UpcomingEvent; now: Date }) {
  return <Link className={s.event} href={`/admin/candidates/${event.id}`}>
    <span className={s.video}><Icon name="video" /></span>
    <div><strong>{eventName(event)} · {event.full_name}</strong>
      <small>{event.title}</small><small><LocalTime at={event.starts_at}/> · <RelativeTime at={event.starts_at} end={event.ends_at} now={now} as="until"/></small>
    </div><Icon name="right" size={16}/>
  </Link>;
}
