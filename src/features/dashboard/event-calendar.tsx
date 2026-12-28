"use client";

import Link from "next/link";
import grid from "@/features/scheduling/scheduling.module.css";
import { zoneLabel } from "@/features/scheduling/zones";
import type { UpcomingEvent } from "./activity";
import { EventRow, eventKey, eventName } from "./event-row";
import s from "./event-calendar.module.css";
import { eventCalendar, WEEKS } from "./events";
import { Icon } from "./icons";
import { useViewer } from "./local-time";
import { useNow } from "./relative-time";
import w from "./workspace.module.css";

/** Height of an hour, the same as in the calendar where candidates choose a time. */
const HOUR = 60;

const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

/** The next two weeks in the look of the candidate's scheduling page. It moves on by itself while the page stays open. */
export function EventCalendar({ events, now: loaded }: { events: UpcomingEvent[]; now: Date }) {
  const { zone, clock24 } = useViewer();
  const now = useNow(loaded);
  const { today, weeks, later, hours, count } = eventCalendar(events, now, zone);
  const y = (at: number) => hours.indexOf(Math.floor(at / 60)) * HOUR + (at % 60);
  const height = hours.length * HOUR;
  const jumps = hours.filter((hour, n) => n > 0 && hours[n - 1] !== hour - 1);
  const time = (at: Date, named = false) => at.toLocaleTimeString("en-US", {
    timeZone: zone, hour: "numeric", minute: "2-digit", hour12: !clock24, ...(named && { timeZoneName: "short" }),
  }).replace(/\s/g, " ");

  return <>
    <header className={w.greeting}>
      <div><h1>Events</h1><p>{count || "No"} {count === 1 ? "interview" : "interviews"} in the next {WEEKS} weeks</p></div>
      <div className={w.today}><Icon name="globe" size={17}/>{zoneLabel(zone, now)}</div>
    </header>
    {weeks.map((days, n) => <section key={days[0].day} className={s.board}>
      <h2><small>Week {n + 1}</small> {dayLabel(days[0].day, { month: "short", day: "numeric" })} - {dayLabel(days[days.length - 1].day, { month: "short", day: "numeric", year: "numeric" })}</h2>
      <div className={grid.week} style={{ gridTemplateColumns: `var(--gutter) repeat(${days.length}, minmax(0, 1fr))` }}>
        <div/>
        {days.map(({ day }) => <div key={day} className={`${grid.dayName} ${day === today ? s.today : ""}`} aria-current={day === today ? "date" : undefined}>
          {dayLabel(day, { weekday: "short" })} <span>{dayLabel(day, { month: "numeric", day: "numeric" })}</span>
        </div>)}
        <div className={grid.hours} aria-hidden="true" style={{ height }}>
          {hours.map(hour => <span key={hour} style={{ top: y(hour * 60) }}>{clock24 ? `${String(hour).padStart(2, "0")}:00` : `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`}</span>)}
        </div>
        {days.map(({ day, pieces }) => <div key={day} className={`${grid.day} ${s.day}`} style={{ height, backgroundSize: `100% ${HOUR}px` }}>
          {jumps.map(hour => <i key={hour} className={grid.jump} style={{ top: y(hour * 60) }}/>)}
          {pieces.map(({ event, first, from, to, lane, lanes }) => {
            const label = `${eventName(event)}, ${event.full_name}, ${event.title}, ${dayLabel(day, { weekday: "long", month: "long", day: "numeric" })}, ${time(event.starts_at)} to ${time(event.ends_at, true)}`;
            return <Link key={eventKey(event)} href={`/admin/candidates/${event.id}`} className={s.event} title={label} data-short={to - from < 36 || undefined}
              style={{ top: y(from), height: to - from, left: `calc(${100 * lane / lanes}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}
              // The part after midnight belongs to the same interview, so it is announced once.
              {...(first ? { "aria-label": label } : { "aria-hidden": true, tabIndex: -1 })}>
              <strong>{event.full_name}</strong>
              <span>{time(event.starts_at)}<i> · {eventName(event)}</i></span>
            </Link>;
          })}
        </div>)}
      </div>
    </section>)}
    {later.length > 0 && <section className={s.later}>
      <h2>Later</h2>
      <div className={w.paper}>{later.map(event => <EventRow key={eventKey(event)} event={event} now={now}/>)}</div>
    </section>}
  </>;
}
