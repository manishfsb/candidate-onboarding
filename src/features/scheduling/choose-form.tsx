"use client";

import { useActionState, useState } from "react";
import type { FormState } from "./actions";
import { addDays, clock, weekdayOf, WEEKDAYS } from "./clock";
import { formatDay, formatHour, useZone } from "./local-times";
import s from "./scheduling.module.css";

/** Height of one minute in the calendar, in pixels. Half an hour stays easy to tap. */
const PX = 1;
const STEP = 30;
/** Hours. A longer stretch without any free time is not drawn. */
const MAX_GAP = 4;

interface Choice {
  /** A suggested time has an id because it is held. The others are sent as their start. */
  value: string;
  start: string;
  kind: "suggested" | "soon" | "later";
  day: string;
  from: number;
}

const monday = (day: string) => addDays(day, -((WEEKDAYS.indexOf(weekdayOf(day)) + 6) % 7));
const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

/**
 * Interview details on the left, a week of free times on the right. It shows when the interviewer
 * is free and nothing about their meetings. Later weeks open only when someone asks for them.
 */
export function ChooseForm({ suggested, soon, later, action, candidate, interviewer, job, minutes, fallbackZone, status, children }: {
  suggested: { id: string; start: string }[];
  soon: string[];
  later: string[];
  action: (state: FormState, form: FormData) => Promise<FormState>;
  candidate: string;
  interviewer: string;
  job: string;
  minutes: number;
  fallbackZone: string;
  status: React.ReactNode;
  children: React.ReactNode;
}) {
  const [state, submit, pending] = useActionState(action, {});
  const [value, setValue] = useState("");
  const [showLater, setShowLater] = useState(false);
  const [week, setWeek] = useState<string | null>(null);
  const zone = useZone(fallbackZone);

  const place = (kind: Choice["kind"]) => (start: string, id = start): Choice => {
    const at = clock(new Date(start), zone);
    return { value: id, start, kind, day: at.day, from: at.minutes };
  };
  const first = [...suggested.map(({ id, start }) => place("suggested")(start, id)), ...soon.map((start) => place("soon")(start))];
  const extra = later.map((start) => place("later")(start));
  const all = [...first, ...extra];
  const visible = showLater || !first.length ? all : first;
  const chosen = visible.find((choice) => choice.value === value);
  const asks = chosen?.kind === "later";
  const end = (start: string) => new Date(Date.parse(start) + minutes * 60_000).toISOString();

  const weeks = [...new Set(visible.map((choice) => monday(choice.day)))].sort();
  const index = Math.max(0, weeks.indexOf(week ?? ""));
  const days = Array.from({ length: 7 }, (_, n) => addDays(weeks[index], n))
    // Someone far away can have a Friday afternoon on their Saturday.
    .filter((day, n) => n < 5 || all.some((choice) => WEEKDAYS.indexOf(weekdayOf(choice.day)) === (n + 1) % 7));
  // A working day in New York is split over midnight in Tokyo, so long empty stretches are left out.
  const used = new Set(all.flatMap(({ from }) => [Math.floor(from / 60), Math.min(23, Math.floor((from + minutes - 1) / 60))]));
  const hours = Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => {
    const before = Math.max(-1, ...[...used].filter((h) => h <= hour));
    const after = Math.min(24, ...[...used].filter((h) => h >= hour));
    return used.has(hour) || (before >= 0 && after < 24 && after - before <= MAX_GAP);
  });
  const y = (at: number) => (hours.indexOf(Math.floor(at / 60)) * 60 + (at % 60)) * PX;
  const overMidnight = all.some((choice) => choice.from + minutes > 24 * 60);
  const height = hours.length * 60 * PX + (overMidnight ? minutes * PX : 0);
  const jumps = hours.filter((hour, n) => n > 0 && hours[n - 1] !== hour - 1);

  return (
    <div className={s.scheduler}>
      <header className={s.schedulerHead}><h1>Choose your interview time</h1>{status}</header>
      <div className={s.details}>
        <dl>
          <dt>Interview</dt>
          <dd>{job}</dd>
          <dt>Length</dt>
          <dd>{minutes} minutes</dd>
          <dt>Time zone</dt>
          <dd suppressHydrationWarning>{zone.replaceAll("_", " ")}</dd>
          <dt>Where</dt>
          <dd>Google Meet <span>The link is added when you book.</span></dd>
          <dt>People</dt>
          <dd className={s.people}>
            <span>{candidate} <small>You</small></span>
            <span>{interviewer} <small>Interviewer</small></span>
          </dd>
        </dl>
        {children}
      </div>

      <div className={s.calendar}>
        <div className={s.weekBar}>
          <h2 aria-live="polite" suppressHydrationWarning>
            <small>{zone.replaceAll("_", " ")} time</small>
            {dayLabel(days[0], { month: "short", day: "numeric" })} - {dayLabel(days[days.length - 1], { month: "short", day: "numeric", year: "numeric" })}
          </h2>
          <button type="button" onClick={() => setWeek(weeks[index - 1])} disabled={index === 0} aria-label="Previous week">←</button>
          <button type="button" onClick={() => setWeek(weeks[index + 1])} disabled={index === weeks.length - 1} aria-label="Next week">→</button>
        </div>
        <div className={s.week} role="radiogroup" aria-label={`Free times, ${zone.replaceAll("_", " ")} time`}
          style={{ gridTemplateColumns: `var(--gutter) repeat(${days.length}, minmax(0, 1fr))` }}>
          <div />
          {days.map((day) => (
            <div key={day} className={s.dayName} suppressHydrationWarning>
              {dayLabel(day, { weekday: "short" })} <span>{dayLabel(day, { month: "numeric", day: "numeric" })}</span>
            </div>
          ))}
          <div className={s.hours} aria-hidden="true" style={{ height }}>
            {hours.map((hour) => (
              <span key={hour} style={{ top: y(hour * 60) }}>{hour % 12 || 12} {hour < 12 ? "AM" : "PM"}</span>
            ))}
          </div>
          {days.map((day) => (
            <div key={day} className={s.day} style={{ height, backgroundSize: `100% ${60 * PX}px` }}>
              {jumps.map((hour) => <i key={hour} className={s.jump} style={{ top: y(hour * 60) }} />)}
              {visible.filter((choice) => choice.day === day).sort((a, b) => a.from - b.from).map((choice) => (
                <label key={choice.value} className={s[choice.kind]}
                  style={{
                    top: y(choice.from),
                    "--short": `${(choice.kind === "suggested" ? minutes : STEP) * PX}px`, "--full": `${minutes * PX}px`,
                  } as React.CSSProperties}>
                  <input type="radio" name="choice" value={choice.value} checked={value === choice.value} onChange={() => setValue(choice.value)}
                    aria-label={`${formatDay(choice.start, zone)}, ${formatHour(choice.start, zone)} to ${formatHour(end(choice.start), zone, true)}${choice.kind === "suggested" ? ", suggested" : ""}`}
                    suppressHydrationWarning />
                  <span aria-hidden="true" suppressHydrationWarning>
                    {formatHour(choice.start, zone).split(" ")[0]}<small> {formatHour(choice.start, zone).split(" ")[1]}</small>
                  </span>
                </label>
              ))}
            </div>
          ))}
        </div>
        <ul className={s.key}>
          {suggested.length > 0 && <li className={s.keySuggested}>Suggested, held for you</li>}
          <li className={s.keyFree}>Free</li>
          <li className={s.keyBusy}>Not available</li>
          {showLater && <li className={s.keyLater}>{interviewer} has to confirm</li>}
        </ul>
        {first.length > 0 && extra.length > 0 && (
          <div className={s.later}>
            <label>
              <input type="checkbox" checked={showLater} onChange={(event) => {
                setShowLater(event.target.checked);
                if (event.target.checked) setWeek(monday(extra[0].day));
                else if (asks) setValue("");
              }} />
              Couldn’t find a time that works for you?
            </label>
            <p>{showLater
              ? `Two more weeks are now open. ${interviewer} has to confirm a time there before it is booked.`
              : `Tick this to see two more weeks. ${interviewer} has to confirm those times.`}</p>
          </div>
        )}
      </div>

      <form action={submit} className={s.foot}>
        <input type="hidden" name="timezone" value={zone} />
        <input type="hidden" name="slot" value={chosen?.value ?? ""} />
        <p aria-live="polite">
          {state.error && !pending ? <span role="alert" className={s.footError}>{state.error}</span>
            : chosen ? <strong>{formatDay(chosen.start, zone)}, {formatHour(chosen.start, zone)} to {formatHour(end(chosen.start), zone, true)}</strong>
            : "No time chosen yet"}
        </p>
        <button type="button" className={s.secondary} disabled={!chosen || pending} onClick={() => setValue("")}>Clear</button>
        <button type="submit" className={s.primary} disabled={!chosen || pending}>
          {pending ? "Saving..." : asks ? `Ask ${interviewer.split(" ")[0]} to confirm` : "Confirm this time"}
        </button>
      </form>
    </div>
  );
}
