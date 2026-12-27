"use client";

import { Icon } from "@/features/dashboard/icons";
import { useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "./actions";
import { addDays, clock, startsIn, weekdayOf } from "./clock";
import { formatDay, formatHour, setZone, useDeviceZone, useZone } from "./local-times";
import s from "./scheduling.module.css";
import { OTHER_US_ZONES, ROLE_ZONES, zoneLabel } from "./zones";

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
interface Free extends Range {
  /** 1 to 4, counted from the email. */
  week: number;
}
interface Person {
  name: string;
  picture: React.ReactNode;
}
interface Box {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  title: string;
  hint: string;
  placeholder: string;
  maxLength: number;
  /** The text to start from. */
  draft: string;
  /** The last message that was sent. A new one empties the box. */
  after: string;
}
interface Block extends Free {
  kind: "soon" | "later";
}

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

/** For someone who does not want to choose now. Nothing is sent or cancelled, and a page opened from an email cannot close its own tab. */
export function Closed({ status, unsent, onReturn }: { status: React.ReactNode; unsent: boolean; onReturn: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <div className={s.page}>
      <h1 ref={title} tabIndex={-1}>No time booked yet</h1>
      {status}
      <p className={s.intro}>You can close this tab. To choose a time later, use the link in your email again. Free times can change, so sooner is better.</p>
      {unsent && <p className={s.notice}>The message you wrote has not been sent. It is kept until you close this tab.</p>}
      <button type="button" className={s.primary} onClick={onReturn}>Choose a time</button>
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
export function ChooseForm({ suggested, soon, later, firstDay, action, candidate, interviewer, title, minutes, fallbackZone, status, box, booked = null, children }: {
  suggested: { id: string; start: string; week: number }[];
  soon: Free[];
  later: Free[];
  /** The first day of week 1. */
  firstDay: string;
  action: (state: FormState, form: FormData) => Promise<FormState>;
  candidate: Person;
  interviewer: Person;
  title: string;
  minutes: number;
  fallbackZone: string;
  status: React.ReactNode;
  /** Null while an earlier message is being answered. */
  box: Box | null;
  /** Set when they are moving an interview that is already booked. */
  booked?: { start: string; week: number } | null;
  children: React.ReactNode;
}) {
  const [state, submit, pending] = useActionState(action, {});
  const [open, setOpen] = useState<string | null>(null);
  const [start, setStart] = useState<string | null>(null);
  /** True after a click on a suggested time. Only that slot is then selected, not the block around it. */
  const [slotOnly, setSlotOnly] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const [closed, setClosed] = useState(false);
  const [week, setWeek] = useState<number | null>(booked?.week ?? null);
  const zone = useZone(fallbackZone);
  const device = useDeviceZone(fallbackZone);
  const starts = useRef<HTMLFieldSetElement>(null);
  /** Kept here so that it survives an error or another week, and goes along with a chosen time. */
  const [typed, setTyped] = useState<{ after: string; text: string } | null>(null);
  const message = !box ? "" : typed?.after === box.after ? typed.text : box.draft;
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [sent, send, sending] = useActionState(box?.action ?? (async (): Promise<FormState> => ({})), {});

  const interview = (at: string): Range => ({ start: at, end: new Date(Date.parse(at) + minutes * 60_000).toISOString() });
  const startsOf = (block: Range) => startsIn({ start: new Date(block.start), end: new Date(block.end) }, minutes).map((at) => at.toISOString())
    // Moving to the time they already have is not a choice.
    .filter((at) => at !== booked?.start);
  const holder = (at: string, blocks: Block[]) => blocks.find((block) => startsOf(block).includes(at));

  const near = soon.map((block): Block => ({ ...block, kind: "soon" })).filter((block) => startsOf(block).length > 0);
  // A suggested time is held, so it stays available when the rest of the calendar could not be read.
  const alone = suggested.filter((time) => !holder(time.start, near)).map((time): Block => ({ ...interview(time.start), week: time.week, kind: "soon" }));
  const first = [...near, ...alone].sort((a, b) => a.start.localeCompare(b.start));
  const extra = later.map((block): Block => ({ ...block, kind: "later" })).filter((block) => startsOf(block).length > 0);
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
    setSlotOnly(at !== undefined);
    setStart(at ?? (only.length === 1 ? only[0] : null));
  };
  // The start times appear below the calendar, so take keyboard and screen reader users there.
  useEffect(() => {
    if (open && !slotOnly) starts.current?.focus({ preventScroll: true });
  }, [open, slotOnly]);

  // Everything they chose or typed stays in this component, so it is there when they come back.
  if (closed)
    return <Closed status={status} unsent={Boolean(box && typed?.after === box.after && typed.text.trim())} onReturn={() => setClosed(false)} />;

  const hasMore = first.length > 0 && extra.length > 0;
  /** They have seen every week there is. */
  const noneFits = box !== null && (showLater || !hasMore);

  /** Names like EST and EDT depend on the date, so they follow the first time shown. */
  const now = new Date(all[0].start);
  const place = (range: Range) => piecesOf(range, zone);
  const allPieces = all.flatMap(place);
  const weeks = [...new Set(visible.map((block) => block.week))].sort((a, b) => a - b);
  const index = Math.max(0, weeks.indexOf(week ?? 0));
  // Someone far away can have a Friday afternoon on their Saturday, or a week that ends a day later.
  const withTimes = new Set(visible.filter((block) => block.week === weeks[index]).flatMap(place).map((piece) => piece.day));
  const working = Array.from({ length: 7 }, (_, n) => addDays(firstDay, (weeks[index] - 1) * 7 + n)).filter((day) => !["sat", "sun"].includes(weekdayOf(day)));
  const days = [...new Set([...working, ...withTimes])].sort();
  const shown = (range: Range) => place(range).some((piece) => days.includes(piece.day));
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
  /** A suggested time is drawn over the top of this block, so the block's own label would repeat it. */
  const covered = (day: string, top: number) =>
    [...suggested, ...(booked ? [booked] : [])].some((time) => on(day, interview(time.start)).some(({ style }) => style.top < top + LABEL && style.top + style.height > top));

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
      <header className={s.schedulerHead}>
        <h1>{booked ? "Change your interview time" : "Choose your interview time"}</h1>
        {booked
          ? <a href="?" className={s.close} aria-label="Close and keep your current time"><Icon name="x" size={20} /></a>
          : <button type="button" className={s.close} aria-label="Close" disabled={pending || sending} onClick={() => setClosed(true)}><Icon name="x" size={20} /></button>}
        {status}
      </header>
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
        {(box || children) && (
          <div className={s.detail}>
            <Icon name="chat" size={20} />
            {box ? (
              <form action={send} className={s.message}>
                <input type="hidden" name="timezone" value={zone} />
                <label htmlFor="message">{box.title}</label>
                <p id="message-hint">{box.hint}</p>
                <textarea ref={textarea} id="message" name="message" aria-describedby="message-hint" rows={4} maxLength={box.maxLength} required
                  placeholder={box.placeholder} value={message} onChange={(event) => setTyped({ after: box.after, text: event.target.value })} />
                {sent.error && !sending && <p role="alert" className={s.error}>{sent.error}</p>}
                {chosen
                  ? message.trim() && <p role="status">This is sent to the recruiting team together with the time you chose.</p>
                  : <button type="submit" disabled={sending} className={s.secondary}>{sending ? "Sending..." : "Send"}</button>}
              </form>
            ) : children}
          </div>
        )}
      </div>

      <div className={s.calendar}>
        <div className={s.weekBar}>
          <h2 aria-live="polite" suppressHydrationWarning>
            <small>Week {weeks[index]}</small>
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
              {visible.flatMap((block) => on(day, block).map(({ n, style }) => (
                <button key={`${block.start}-${n}`} type="button" className={`${s.block} ${s[block.kind]}`} style={style}
                  aria-pressed={open === block.start && !slotOnly} onClick={() => choose(block)} suppressHydrationWarning
                  // The part after midnight belongs to the same block, so it is announced once.
                  {...(n > 0 ? { "aria-hidden": true, tabIndex: -1 } : { "aria-label": `${formatDay(block.start, zone)}, free ${text(block, true)}` })}>
                  {style.height >= 30 && !covered(day, style.top) && <span aria-hidden="true" suppressHydrationWarning>{shortLabel(block)}</span>}
                </button>
              )))}
              {suggested.flatMap((time) => on(day, interview(time.start)).map(({ n, style }) => (
                <button key={`${time.id}-${n}`} type="button" className={s.suggested} style={style} suppressHydrationWarning
                  aria-pressed={slotOnly && chosen?.start === time.start}
                  onClick={() => choose(holder(time.start, first)!, time.start)}
                  {...(n > 0 ? { "aria-hidden": true, tabIndex: -1 } : { "aria-label": `Suggested time, ${formatDay(time.start, zone)}, ${text(interview(time.start), true)}` })}>
                  {style.height >= 30 && <span aria-hidden="true" suppressHydrationWarning>{shortLabel(interview(time.start))}</span>}
                </button>
              )))}
              {booked && on(day, interview(booked.start)).map(({ n, style }) => (
                <div key={n} className={s.current} style={style} suppressHydrationWarning>
                  {n === 0 && <span><span className="sr-only">Your current time, </span>{shortLabel(interview(booked.start))}</span>}
                </div>
              ))}
              {chosen && on(day, chosen).map(({ n, style }) => (
                <div key={n} className={s.chosen} style={style} aria-hidden="true" suppressHydrationWarning>
                  {n === 0 && <span>{shortLabel(chosen)}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>
        <ul className={s.key}>
          {booked && shown(interview(booked.start)) && <li className={s.keyCurrent}>Your current time</li>}
          {suggested.some((time) => shown(interview(time.start))) && <li className={s.keySuggested}>Suggested times</li>}
          {first.some(shown) && <li className={s.keyFree}>{booked ? "Available times" : "Other available times"}</li>}
          {visible.some((block) => block.kind === "later" && shown(block)) && <li className={s.keyLater}>{interviewer.name} has to confirm</li>}
        </ul>
        {(hasMore || noneFits) && (
          <div className={s.later}>
            {hasMore && <label>
              <input type="checkbox" checked={showLater} onChange={(event) => {
                setShowLater(event.target.checked);
                if (event.target.checked) setWeek(extra[0].week);
                else if (asks) setOpen(null);
              }} />
              Couldn’t find a time that works for you?
            </label>}
            {showLater && <p>Pick a time from the additional 2 weeks. {interviewer.name} has to confirm a time there before it is booked.</p>}
            {noneFits && (
              <div className={s.caution}>
                <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3 2 20h20ZM12 10v4m0 3v.01" />
                </svg>
                <span>
                  <strong>None of these times work?</strong> Write the days and hours you can do, and why, under{" "}
                  <button type="button" onClick={() => textarea.current?.focus()}>{box!.title}</button>
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <form action={submit} className={s.foot}>
        <input type="hidden" name="timezone" value={zone} />
        <input type="hidden" name="message" value={message} />
        {booked && <input type="hidden" name="move" value="1" />}
        {/* A suggested time has an id because it is held. The others are sent as their start. */}
        <input type="hidden" name="slot" value={chosen ? (suggested.find((time) => time.start === chosen.start)?.id ?? chosen.start) : ""} />
        {!slotOnly && possible.length > 1 && chosenBlock && (
          <fieldset ref={starts} tabIndex={-1} className={s.starts} suppressHydrationWarning>
            <legend>
              <strong>{formatDay(chosenBlock.start, zone)}</strong>. Choose when your {minutes}-minute interview starts:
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
            : chosen ? (
              <span className={s.summary} suppressHydrationWarning>
                <Icon name="calendar" size={22} />
                <span>{formatDay(chosen.start, zone)} <strong>{text(chosen, true)}</strong></span>
              </span>
            )
            : chosenBlock ? "No start time chosen yet" : "Choose a free block in the calendar, then a start time."}
        </p>
        <button type="button" className={s.secondary} disabled={!chosenBlock || pending} onClick={() => setOpen(null)}>Clear</button>
        <button type="submit" className={s.primary} disabled={!chosen || pending}>
          {pending ? "Saving..." : asks ? `Ask ${interviewer.name.split(" ")[0]} to confirm` : booked ? "Move to this time" : "Confirm this time"}
        </button>
      </form>
    </div>
  );
}
