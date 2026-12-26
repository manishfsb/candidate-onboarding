"use client";

import { Icon } from "@/features/dashboard/icons";
import { useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "./actions";
import { addDays, clock, startsIn, weekdayOf, WEEKDAYS } from "./clock";
import { formatDay, formatHour, setZone, useDeviceZone, useZone } from "./local-times";
import s from "./scheduling.module.css";
import { OTHER_US_ZONES, ROLE_ZONES, zoneLabel, zonePlace, zoneShort } from "./zones";

/** Height of one minute in the calendar, in pixels. The shortest block, 45 minutes, stays easy to tap. */
const PX = 1;
/** Room for a block's label, in pixels. It can take two lines. */
const LABEL = 42;
/** Hours. A longer stretch without any free time is not drawn. */
const MAX_GAP = 4;

interface Range {
  start: string;
  end: string;
}
interface Person {
  name: string;
  picture: React.ReactNode;
}
interface Block extends Range {
  kind: "soon" | "later";
}

const monday = (day: string) => addDays(day, -((WEEKDAYS.indexOf(weekdayOf(day)) + 6) % 7));
const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

/** One detail with an icon in place of its name. The name is still there for screen readers and on hover. */
function Detail({ icon, name, children }: { icon: Parameters<typeof Icon>[0]["name"]; name: string; children: React.ReactNode }) {
  return (
    <div className={s.detail}>
      <dt title={name}><Icon name={icon} size={20} /><span className="sr-only">{name}</span></dt>
      <dd>{children}</dd>
    </div>
  );
}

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
export function ChooseForm({ suggested, soon, later, action, candidate, interviewer, title, minutes, fallbackZone, status, children }: {
  suggested: { id: string; start: string }[];
  soon: Range[];
  later: Range[];
  action: (state: FormState, form: FormData) => Promise<FormState>;
  candidate: Person;
  interviewer: Person;
  title: string;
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
  const device = useDeviceZone(fallbackZone);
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

  /** Names like EST and EDT depend on the date, so they follow the first time shown. */
  const now = new Date(all[0].start);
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
  /** Stretches of the drawn hours, as minutes after midnight. */
  const runs = hours.filter((hour) => !hours.includes(hour - 1)).map((hour) => {
    let last = hour;
    while (hours.includes(last + 1)) last += 1;
    return { from: hour * 60, to: (last + 1) * 60 };
  });
  /** What is left of a day when the free blocks are taken out. */
  const unavailable = (day: string) =>
    visible.flatMap(place).filter((piece) => piece.day === day).reduce((left, cut) =>
      left.flatMap((gap) => (cut.from < gap.to && cut.to > gap.from
        ? [{ from: gap.from, to: cut.from }, { from: cut.to, to: gap.to }].filter((part) => part.from < part.to) : [gap])), runs);
  /** A suggested time is drawn over the top of this block, so the block's own label would repeat it. */
  const covered = (day: string, top: number) =>
    suggested.some((time) => on(day, interview(time.start)).some(({ style }) => style.top < top + LABEL && style.top + style.height > top));

  /** "12:30 - 3:00 PM", with AM or PM on both only when they differ. Narrow columns leave it out. */
  const label = (from: number, to: number) => {
    const [a, b] = [from, to].map((at) => ({
      time: `${Math.floor(at / 60) % 12 || 12}:${String(at % 60).padStart(2, "0")}`, half: at % 1440 < 720 ? "AM" : "PM",
    }));
    return <><b>{a.time}{a.half !== b.half && <small> {a.half}</small>} -</b> <b>{b.time}<small> {b.half}</small></b></>;
  };
  const shortLabel = (range: Range) => label(clock(new Date(range.start), zone).minutes, clock(new Date(range.end), zone).minutes);

  return (
    <div className={s.scheduler}>
      <header className={s.schedulerHead}><h1>Choose your interview time</h1>{status}</header>
      <div className={s.details}>
        <dl>
          <Detail icon="job" name="Interview"><div className={s.field}>{title}</div></Detail>
          <Detail icon="clock" name="Length"><div className={s.field}>{minutes} minutes</div></Detail>
          <Detail icon="globe" name="Time zone">
            <select className={s.field} aria-label="Time zone" value={zone} onChange={(event) => setZone(event.target.value)} suppressHydrationWarning>
              {![device, zone].every((name) => name in ROLE_ZONES || name in OTHER_US_ZONES) && (
                <optgroup label="Your time zone">
                  {[...new Set([device, zone])].filter((name) => !(name in ROLE_ZONES || name in OTHER_US_ZONES))
                    .map((name) => <option key={name} value={name}>{zoneLabel(name, now)}</option>)}
                </optgroup>
              )}
              <optgroup label="Where our roles are">
                {Object.keys(ROLE_ZONES).map((name) => <option key={name} value={name}>{zoneLabel(name, now)}</option>)}
              </optgroup>
              <optgroup label="Other US time zones">
                {Object.keys(OTHER_US_ZONES).map((name) => <option key={name} value={name}>{zoneLabel(name, now)}</option>)}
              </optgroup>
            </select>
          </Detail>
          <Detail icon="video" name="Where">
            <div className={s.field}>Google Meet</div>
            <p>The link is added when you book.</p>
          </Detail>
          <Detail icon="users" name="People">
            <ul className={s.people}>
              {[{ ...candidate, role: "You" }, { ...interviewer, role: "Interviewer" }].map(({ name, picture, role }) => (
                <li key={role}>{picture}<strong>{name}</strong><span>{role}</span></li>
              ))}
            </ul>
          </Detail>
        </dl>
        {children && <div className={s.detail}><Icon name="chat" size={20} />{children}</div>}
      </div>

      <div className={s.calendar}>
        <div className={s.weekBar}>
          <h2 aria-live="polite" suppressHydrationWarning>
            <small>{zonePlace(zone)} time ({zoneShort(zone, now)})</small>
            {dayLabel(days[0], { month: "short", day: "numeric" })} - {dayLabel(days[days.length - 1], { month: "short", day: "numeric", year: "numeric" })}
          </h2>
          <button type="button" onClick={() => setWeek(weeks[index - 1])} disabled={index === 0} aria-label="Previous week">←</button>
          <button type="button" onClick={() => setWeek(weeks[index + 1])} disabled={index === weeks.length - 1} aria-label="Next week">→</button>
        </div>
        <div className={s.week} role="group" aria-label={`Free times, ${zoneLabel(zone, now)}`} suppressHydrationWarning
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
              {/* Only the free blocks are announced, so a screen reader is not read a list of what is taken. */}
              {unavailable(day).filter((gap) => gap.to - gap.from >= 30).map((gap) => (
                <s key={gap.from} className={s.taken} style={{ top: y(gap.from) }} aria-hidden="true" suppressHydrationWarning>{label(gap.from, gap.to)}</s>
              ))}
              {visible.flatMap((block) => on(day, block).map(({ n, style }) => (
                <button key={`${block.start}-${n}`} type="button" className={`${s.block} ${s[block.kind]}`} style={style}
                  aria-pressed={open === block.start} onClick={() => choose(block)} suppressHydrationWarning
                  // The part after midnight belongs to the same block, so it is announced once.
                  {...(n > 0 ? { "aria-hidden": true, tabIndex: -1 } : { "aria-label": `${formatDay(block.start, zone)}, free ${text(block, true)}` })}>
                  {style.height >= 30 && !covered(day, style.top) && <span aria-hidden="true" suppressHydrationWarning>{shortLabel(block)}</span>}
                </button>
              )))}
              {suggested.flatMap((time) => on(day, interview(time.start)).map(({ n, style }) => (
                <button key={`${time.id}-${n}`} type="button" className={s.suggested} style={style} suppressHydrationWarning
                  onClick={() => choose(holder(time.start, first)!, time.start)}
                  {...(n > 0 ? { "aria-hidden": true, tabIndex: -1 } : { "aria-label": `Suggested time, ${formatDay(time.start, zone)}, ${text(interview(time.start), true)}` })}>
                  {style.height >= 30 && <span aria-hidden="true" suppressHydrationWarning>{shortLabel(interview(time.start))}</span>}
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
          {suggested.length > 0 && <li className={s.keySuggested}>Suggested times</li>}
          <li className={s.keyFree}>Other available times</li>
          {showLater && <li className={s.keyLater}>{interviewer.name} has to confirm</li>}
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
              ? `Two more weeks are now open. ${interviewer.name} has to confirm a time there before it is booked.`
              : `Tick this to see two more weeks. ${interviewer.name} has to confirm those times.`}</p>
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
          {pending ? "Saving..." : asks ? `Ask ${interviewer.name.split(" ")[0]} to confirm` : "Confirm this time"}
        </button>
      </form>
    </div>
  );
}
