"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "./actions";
import { addDays, clock, startsIn, weekdayOf, WEEKDAYS } from "./clock";
import { formatDay, formatHour, useZone } from "./local-times";
import s from "./scheduling.module.css";

/** Height of one minute in the calendar, in pixels. The shortest block, 45 minutes, stays easy to tap. */
const PX = 1;
/** Hours. A longer stretch without any free time is not drawn. */
const MAX_GAP = 4;

interface Range {
  start: string;
  end: string;
}
interface Block extends Range {
  kind: "soon" | "later";
}

const monday = (day: string) => addDays(day, -((WEEKDAYS.indexOf(weekdayOf(day)) + 6) % 7));
const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

/** Where a period goes in the calendar. One that runs past midnight for this visitor is drawn on both days. */
function piecesOf({ start, end }: Range, zone: string) {
  const [from, to] = [clock(new Date(start), zone), clock(new Date(end), zone)];
  if (from.day === to.day) return [{ day: from.day, from: from.minutes, to: to.minutes }];
  return [{ day: from.day, from: from.minutes, to: 24 * 60 }, { day: to.day, from: 0, to: to.minutes }].filter((p) => p.to > p.from);
}

/**
 * Interview details on the left, a week of free time on the right. Someone picks a free block and
 * then a start inside it. It shows when the interviewer is free and nothing about their meetings.
 * Later weeks open only when someone asks for them.
 */
export function ChooseForm({ suggested, soon, later, action, candidate, interviewer, job, minutes, fallbackZone, status, children }: {
  suggested: { id: string; start: string }[];
  soon: Range[];
  later: Range[];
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
  const [open, setOpen] = useState<string | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const [showLater, setShowLater] = useState(false);
  const [week, setWeek] = useState<string | null>(null);
  const zone = useZone(fallbackZone);
  const starts = useRef<HTMLFieldSetElement>(null);

  const interview = (at: string): Range => ({ start: at, end: new Date(Date.parse(at) + minutes * 60_000).toISOString() });
  const startsOf = (block: Range) => startsIn({ start: new Date(block.start), end: new Date(block.end) }, minutes).map((at) => at.toISOString());
  const holder = (at: string, blocks: Block[]) => blocks.find((block) => startsOf(block).includes(at));

  const near: Block[] = soon.map((block) => ({ ...block, kind: "soon" }));
  // A suggested time is held, so it stays available when the rest of the calendar could not be read.
  const alone = suggested.filter((time) => !holder(time.start, near)).map((time): Block => ({ ...interview(time.start), kind: "soon" }));
  const first = [...near, ...alone].sort((a, b) => a.start.localeCompare(b.start));
  const extra = later.map((block): Block => ({ ...block, kind: "later" }));
  const all = [...first, ...extra];
  const visible = showLater || !first.length ? all : first;

  const chosenBlock = visible.find((block) => block.start === open);
  const possible = chosenBlock ? startsOf(chosenBlock) : [];
  const chosen = start && possible.includes(start) ? interview(start) : null;
  const asks = chosenBlock?.kind === "later";
  const isSuggested = (at: string) => suggested.some((time) => time.start === at);
  const text = (range: Range, named = false) => `${formatHour(range.start, zone)} to ${formatHour(range.end, zone, named)}`;

  const choose = (block: Block, at?: string) => {
    const only = startsOf(block);
    setOpen(block.start);
    setStart(at ?? (only.length === 1 ? only[0] : null));
  };
  // The start times appear below the calendar, so take keyboard and screen reader users there.
  useEffect(() => {
    if (open) starts.current?.focus({ preventScroll: true });
  }, [open]);

  const place = (range: Range) => piecesOf(range, zone);
  const allPieces = all.flatMap(place);
  const weeks = [...new Set(visible.flatMap(place).map((piece) => monday(piece.day)))].sort();
  const index = Math.max(0, weeks.indexOf(week ?? ""));
  const days = Array.from({ length: 7 }, (_, n) => addDays(weeks[index], n))
    // Someone far away can have a Friday afternoon on their Saturday.
    .filter((day, n) => n < 5 || allPieces.some((piece) => WEEKDAYS.indexOf(weekdayOf(piece.day)) === (n + 1) % 7));
  // A working day in New York is split over midnight in Tokyo, so long empty stretches are left out.
  const used = new Set(allPieces.flatMap(({ from, to }) =>
    Array.from({ length: Math.floor((to - 1) / 60) - Math.floor(from / 60) + 1 }, (_, n) => Math.floor(from / 60) + n)));
  const hours = Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => {
    const before = Math.max(-1, ...[...used].filter((h) => h <= hour));
    const after = Math.min(24, ...[...used].filter((h) => h >= hour));
    return used.has(hour) || (before >= 0 && after < 24 && after - before <= MAX_GAP);
  });
  const y = (at: number) => (hours.indexOf(Math.floor(at / 60)) * 60 + (at % 60)) * PX;
  const height = hours.length * 60 * PX;
  const jumps = hours.filter((hour, n) => n > 0 && hours[n - 1] !== hour - 1);
  /** The parts of a period that fall on this day, with their place in the column. */
  const on = (day: string, range: Range) =>
    place(range).flatMap((piece, n) => (piece.day === day ? [{ n, style: { top: y(piece.from), height: (piece.to - piece.from) * PX } }] : []));
  /** A suggested time near the top of a block is drawn next to its label. */
  const besideMark = (block: Block) =>
    suggested.some((time) => holder(time.start, first) === block && Date.parse(time.start) - Date.parse(block.start) < 45 * 60_000);
  /** "12:30 - 3:00 PM", with AM or PM on both only when they differ. Narrow columns leave it out. */
  const shortLabel = (range: Range) => {
    const [from, to] = [range.start, range.end].map((iso) => formatHour(iso, zone).split(" "));
    return <><b>{from[0]}{from[1] !== to[1] && <small> {from[1]}</small>} -</b> <b>{to[0]}<small> {to[1]}</small></b></>;
  };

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
        <div className={s.week} role="group" aria-label={`Free times, ${zone.replaceAll("_", " ")} time`}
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
              {visible.flatMap((block) => on(day, block).map(({ n, style }) => (
                <button key={`${block.start}-${n}`} type="button" className={`${s.block} ${s[block.kind]} ${besideMark(block) ? s.beside : ""}`} style={style}
                  aria-pressed={open === block.start} onClick={() => choose(block)} suppressHydrationWarning
                  // The part after midnight belongs to the same block, so it is announced once.
                  {...(n > 0 ? { "aria-hidden": true, tabIndex: -1 } : { "aria-label": `${formatDay(block.start, zone)}, free ${text(block, true)}` })}>
                  {style.height >= 30 && <span aria-hidden="true" suppressHydrationWarning>{shortLabel(block)}</span>}
                </button>
              )))}
              {suggested.flatMap((time) => on(day, interview(time.start)).map(({ n, style }) => (
                <button key={`${time.id}-${n}`} type="button" className={s.suggested} style={style} suppressHydrationWarning
                  onClick={() => choose(holder(time.start, first)!, time.start)}
                  {...(n > 0 ? { "aria-hidden": true, tabIndex: -1 } : { "aria-label": `Suggested time, ${formatDay(time.start, zone)}, ${text(interview(time.start), true)}` })}>
                  <span aria-hidden="true" suppressHydrationWarning>{n === 0 && formatHour(time.start, zone).split(" ")[0]}</span>
                </button>
              )))}
              {chosen && on(day, chosen).map(({ n, style }) => (
                <div key={n} className={s.chosen} style={style} aria-hidden="true" suppressHydrationWarning>
                  {n === 0 && <span>{shortLabel(chosen)}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>
        <ul className={s.key}>
          {suggested.length > 0 && <li className={s.keySuggested}>Suggested, held for you</li>}
          <li className={s.keyFree}>Free for {minutes} minutes or more</li>
          <li className={s.keyBusy}>Not available</li>
          {showLater && <li className={s.keyLater}>{interviewer} has to confirm</li>}
        </ul>
        {first.length > 0 && extra.length > 0 && (
          <div className={s.later}>
            <label>
              <input type="checkbox" checked={showLater} onChange={(event) => {
                setShowLater(event.target.checked);
                if (event.target.checked) setWeek(monday(place(extra[0])[0].day));
                else if (asks) setOpen(null);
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
        {/* A suggested time has an id because it is held. The others are sent as their start. */}
        <input type="hidden" name="slot" value={chosen ? (suggested.find((time) => time.start === chosen.start)?.id ?? chosen.start) : ""} />
        {chosenBlock && (
          <fieldset ref={starts} tabIndex={-1} className={s.starts} suppressHydrationWarning>
            <legend>
              <strong>{formatDay(chosenBlock.start, zone)}</strong>, free {text(chosenBlock)}. {possible.length === 1
                ? `Just enough for one ${minutes}-minute interview.`
                : `Choose when your ${minutes}-minute interview starts:`}
            </legend>
            <div>
              {possible.map((at) => (
                <label key={at} className={isSuggested(at) ? s.startSuggested : undefined}>
                  <input type="radio" name="start" checked={start === at} onChange={() => setStart(at)}
                    aria-label={`${text(interview(at))}${isSuggested(at) ? ", suggested" : ""}`} />
                  <span aria-hidden="true">{formatHour(at, zone)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <p aria-live="polite">
          {state.error && !pending ? <span role="alert" className={s.footError}>{state.error}</span>
            : chosen ? <strong>{formatDay(chosen.start, zone)}, {text(chosen, true)}</strong>
            : chosenBlock ? "No start time chosen yet" : "Choose a free block in the calendar, then a start time."}
        </p>
        <button type="button" className={s.secondary} disabled={!chosenBlock || pending} onClick={() => setOpen(null)}>Clear</button>
        <button type="submit" className={s.primary} disabled={!chosen || pending}>
          {pending ? "Saving..." : asks ? `Ask ${interviewer.split(" ")[0]} to confirm` : "Confirm this time"}
        </button>
      </form>
    </div>
  );
}
