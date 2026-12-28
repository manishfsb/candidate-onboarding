"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import grid from "@/features/scheduling/scheduling.module.css";
import type { CalendarEvent } from "./activity";
import { eventKey, eventName } from "./event-row";
import s from "./event-calendar.module.css";
import { COLORS, eventCalendar, zoneNames } from "./events";
import { Icon } from "./icons";
import { useViewer } from "./local-time";
import { useNow } from "./relative-time";
import w from "./workspace.module.css";

/** Height of an hour, the same as in the calendar where candidates choose a time. */
const HOUR = 60;

const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

/** The week is part of the address, so it is still there after opening a candidate and going back. */
function showWeek(week: string | null) {
  const url = new URL(window.location.href);
  if (week) url.searchParams.set("week", week);
  else url.searchParams.delete("week");
  window.history.replaceState(null, "", url);
}

const initials = (name: string) => name.trim().split(/\s+/).filter((_, n, all) => n === 0 || n === all.length - 1).map((word) => word[0]).join("").toUpperCase();

const STATE = {
  held: { short: "Held", long: "held until the candidate chooses" },
  asked: { short: "To confirm", long: "waiting for the interviewer to confirm" },
  stuck: { short: "Still blocked", long: "no interview is expected, but this time is still blocked" },
};

/** One week at a time, in the look of the candidate's scheduling page. */
export function EventCalendar({ events, now: loaded }: { events: CalendarEvent[]; now: Date }) {
  const { zone, clock24 } = useViewer();
  const now = useNow(loaded);
  const { today, days, people, isCurrent, previous, next, hours, upcoming, blocked } = eventCalendar(events, now, zone, useSearchParams().get("week"));
  const y = (at: number) => hours.indexOf(Math.floor(at / 60)) * HOUR + (at % 60);
  const height = hours.length * HOUR;
  const jumps = hours.filter((hour, n) => n > 0 && hours[n - 1] !== hour - 1);
  const time = (at: Date, named = false) => at.toLocaleTimeString("en-US", {
    timeZone: zone, hour: "numeric", minute: "2-digit", hour12: !clock24, ...(named && { timeZoneName: "short" }),
  }).replace(/\s/g, " ");

  return <>
    <header className={w.greeting}>
      <div><h1>Events</h1><p>{upcoming || "No"} upcoming {upcoming === 1 ? "interview" : "interviews"}{blocked > 0 && ` · ${blocked} held ${blocked === 1 ? "time" : "times"}`}</p></div>
      <div className={w.today}><Icon name="globe" size={17}/>{zoneNames(days.map(({ day }) => day), zone).join(" / ")}</div>
    </header>
    <section className={s.board} aria-label="Calendar">
      <div className={`${grid.weekBar} ${s.bar}`}>
        <h2 aria-live="polite">{dayLabel(days[0].day, { month: "short", day: "numeric" })} - {dayLabel(days[days.length - 1].day, { month: "short", day: "numeric", year: "numeric" })}</h2>
        <button type="button" className={s.now} disabled={isCurrent} onClick={() => showWeek(null)}>Today</button>
        <button type="button" disabled={!previous} title={previous ? undefined : "The calendar goes back one year"} onClick={() => showWeek(previous)} aria-label="Previous week">←</button>
        <button type="button" onClick={() => showWeek(next)} aria-label="Next week">→</button>
      </div>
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
            const past = event.state === "ended" || event.ends_at <= now;
            const blocked = event.state in STATE ? STATE[event.state as keyof typeof STATE] : null;
            const label = `${eventName(event)}, ${event.full_name}, ${event.title}, ${dayLabel(day, { weekday: "long", month: "long", day: "numeric" })}, ${time(event.starts_at)} to ${time(event.ends_at, true)}${past ? ", ended" : ""}, with ${event.interviewer}${blocked ? `, ${blocked.long}` : ""}`;
            return <Link key={eventKey(event)} href={`/admin/candidates/${event.id}`} className={s.event} title={label} data-short={to - from < 36 || undefined} data-past={past || undefined} data-state={event.state} data-color={event.interviewer_no % COLORS}
              style={{ top: y(from), height: to - from, left: `calc(${100 * lane / lanes}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}
              // The part after midnight belongs to the same interview, so it is announced once.
              {...(first ? { "aria-label": label } : { "aria-hidden": true, tabIndex: -1 })}>
              <b className={s.mark} aria-hidden="true">{initials(event.interviewer)}</b>
              <strong>{event.full_name}</strong>
              <span>{time(event.starts_at)}<i> · {blocked ? blocked.short : eventName(event)}</i></span>
            </Link>;
          })}
        </div>)}
      </div>
      {people.length > 0 && <ul className={`${grid.key} ${s.people}`} aria-label="Interviewers">
        {people.map(({ id, name, no }) => <li key={id} data-color={no % COLORS}><b className={s.mark} aria-hidden="true">{initials(name)}</b>{name}</li>)}
      </ul>}
      <ul className={`${grid.key} ${s.key}`} aria-label="What the blocks mean">
        <li data-state="booked">Booked</li>
        <li data-state="held">Held until the candidate chooses</li>
        <li data-state="asked">Interviewer has to confirm</li>
        {days.some(({ pieces }) => pieces.some(({ event }) => event.state === "stuck")) && <li data-state="stuck">Still blocked, no interview expected</li>}
        <li data-past>Ended</li>
      </ul>
    </section>
  </>;
}
