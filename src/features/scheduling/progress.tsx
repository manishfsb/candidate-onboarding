"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { zoneNames } from "@/features/dashboard/events";
import { Icon } from "@/features/dashboard/icons";
import { useViewer } from "@/features/dashboard/local-time";
import { RefreshOnReturn, RelativeTime, useNow } from "@/features/dashboard/relative-time";
import { heldDays, type HeldTime } from "./held-days";
import type { Step } from "./timeline";
import { zoneShort } from "./zones";
import s from "./progress.module.css";

function useClock() {
  const { zone, clock24 } = useViewer();
  // Node and browsers put different spaces before AM and PM.
  const time = (at: Date) => at.toLocaleTimeString("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit", hour12: !clock24 }).replace(/\s/g, " ");
  return { zone, clock24, time };
}

/** The timed job runs every few minutes, so what is due does not happen on the second. After this, something is wrong. */
const LATE_MINUTES = 15;
const RETRY_MINUTES = 10;

/** Whether to look again, asked once a minute: every minute at first, then every ten until it has happened. */
export function looksAgain(due: number, now: number) {
  const late = Math.floor((now - due) / 60_000);
  return late >= 0 && (late < LATE_MINUTES || late % RETRY_MINUTES === 0);
}

/** Loads the page's data again from when the next step is due until it has happened. */
function useDueRefresh(due: Date | null, loaded: Date) {
  const router = useRouter();
  const minute = useNow(loaded).getTime();
  const at = due?.getTime();
  useEffect(() => {
    if (at !== undefined && looksAgain(at, minute)) router.refresh();
  }, [router, minute, at]);
}

/** What happened so far, from left to right. The dotted last one is what the app does next. */
export function Timeline({ steps, now }: { steps: Step[]; now: Date }) {
  const { zone, time } = useClock();
  const box = useRef<HTMLDivElement>(null);
  const next = steps.find((step) => step.next);
  useDueRefresh(next?.end ?? next?.at ?? null, now);
  // A long story does not fit on a phone. The newest part matters most.
  useEffect(() => {
    if (box.current) box.current.scrollLeft = box.current.scrollWidth;
  }, [steps.length]);
  if (!steps.length) return null;
  return (
    <div ref={box} className={s.timeline} tabIndex={0} role="group" aria-label="Scheduling so far">
      <RefreshOnReturn />
      <ol>
        {steps.map(({ icon, label, at, end, next }, n) => (
          <li key={n} data-next={next || undefined}>
            <i><Icon name={icon} size={15} /></i>
            <strong>{next && <span className={s.hidden}>Next: </span>}{label}</strong>
            {at && (next ? <span><RelativeTime at={at} end={end} now={now} as="until" /></span>
              : <span><time dateTime={at.toISOString()}>{at.toLocaleDateString("en-US", { timeZone: zone, month: "short", day: "numeric" })}, {time(at)} {zoneShort(zone, at)}</time></span>)}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Height of an hour. */
const HOUR = 26;
const STATES = {
  held: { short: "Held", long: "held for the candidate" },
  awaiting_interviewer: { short: "To confirm", long: "waiting for the interviewer" },
  confirmed: { short: "Booked", long: "booked" },
};
const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

/** The times that are blocked for this interview, on the viewer's clock. */
export function HeldTimes({ slots }: { slots: HeldTime[] }) {
  const { zone, clock24, time } = useClock();
  if (!slots.length) return null;
  const { days, hours } = heldDays(slots, zone);
  const y = (at: number) => hours.indexOf(Math.floor(at / 60)) * HOUR + (at % 60) * HOUR / 60;
  const bottom = (to: number) => y(to - 1) + HOUR / 60;
  const jumps = hours.filter((hour, n) => n > 0 && hours[n - 1] !== hour - 1);
  const states = (Object.keys(STATES) as HeldTime["status"][]).filter((state) => slots.some((slot) => slot.status === state));
  return (
    <section className={s.calendar} aria-label="Times on the calendar" style={{ maxWidth: Math.max(320, 44 + days.length * 92) }}>
      <div className={s.days} style={{ gridTemplateColumns: `44px repeat(${days.length}, minmax(0, 1fr))` }}>
        <div />
        {days.map(({ day, skipped }) => (
          <div key={day} className={s.name} data-skipped={skipped || undefined}>
            {dayLabel(day, { weekday: "short" })} <span>{dayLabel(day, { month: "numeric", day: "numeric" })}</span>
          </div>
        ))}
        <div className={s.hours} aria-hidden="true" style={{ height: hours.length * HOUR }}>
          {hours.map((hour) => <span key={hour} style={{ top: y(hour * 60) }}>{clock24 ? `${String(hour).padStart(2, "0")}:00` : `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`}</span>)}
        </div>
        {days.map(({ day, skipped, pieces }) => (
          <ul key={day} className={s.day} aria-label={dayLabel(day, { weekday: "long", month: "long", day: "numeric" })} data-skipped={skipped || undefined}
            style={{ height: hours.length * HOUR, backgroundSize: `100% ${HOUR}px` }}>
            {pieces.map(({ slot, first, labelled, from, to }) => {
              const text = `${time(slot.starts_at)} to ${time(slot.ends_at)}, ${STATES[slot.status].long}`;
              const [clockTime, half] = time(slot.starts_at).split(" ");
              // The part after midnight belongs to the same time, so it is announced once.
              return <li key={slot.id} data-state={slot.status} title={text} aria-hidden={!first || undefined} style={{ top: y(from), height: bottom(to) - y(from) }}>
                <span aria-hidden="true">{labelled && <>{clockTime}<small>{half && ` ${half}`}</small></>}</span>
                <span className={s.hidden}>{text}</span>
              </li>;
            })}
            {jumps.map((hour) => <li key={hour} aria-hidden="true" className={s.jump} style={{ top: y(hour * 60) }} />)}
          </ul>
        ))}
      </div>
      <p className={s.key}>
        {states.map((state) => <span key={state} data-state={state}>{STATES[state].short}</span>)}
        <span className={s.zone}><Icon name="globe" size={13} />{zoneNames(days.map(({ day }) => day), zone).join(" / ")}</span>
      </p>
    </section>
  );
}
