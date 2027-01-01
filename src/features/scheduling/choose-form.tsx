"use client";

import { Icon } from "@/features/dashboard/icons";
import { useActionState, useEffect, useRef, useState } from "react";
import { FreshTimes } from "./fresh-times";
import type { FormState } from "./actions";
import { addDays, clock, gridHours, isWeekend, piecesOf, startNear, startsIn } from "./clock";
import { formatDay, formatHour, setZone, useDeviceZone, useZone } from "./local-times";
import s from "./scheduling.module.css";
import { OTHER_US_ZONES, ROLE_ZONES, zoneLabel } from "./zones";

/** Height of one minute in the calendar, in pixels. The shortest block, 45 minutes, stays easy to tap. */
const PX = 1;
/** How far from a click the other start times are listed, in milliseconds. */
const AROUND = 45 * 60_000;
/** Room for a block's label, in pixels. It can take two lines. */
const LABEL = 42;

interface Range {
  start: string;
  end: string;
}
interface Free extends Range {
  /** 1 to 4, counted from the email. */
  week: number;
  /** Outside working hours. The interviewer has to confirm a time in here. */
  ask?: boolean;
  /** The part of it to draw, when it overlaps a block of working hours. */
  drawn?: Range;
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
      <h1 ref={title} tabIndex={-1}>No times chosen yet</h1>
      {status}
      <p className={s.intro}>You can close this tab. To choose later, use the link in your email again. Free times can change, so sooner is better.</p>
      {unsent && <p className={s.notice}>The message you wrote has not been sent. It is kept until you close this tab.</p>}
      <button type="button" className={s.primary} onClick={onReturn}>Choose times</button>
    </div>
  );
}

const HEADINGS = {
  /** A candidate sends several times, and one of them is booked. See `atOnce`. */
  choose: "Choose your interview times",
  /** A candidate asks for one new time for a booked interview. */
  move: "Change your interview time",
  /** An interviewer who cannot make the candidate's times gives their own. */
  offer: "Choose times that suit you",
  /** An interviewer sees the candidate's times on their own calendar and confirms one. */
  confirm: "Which time suits you?",
};

/**
 * Interview details on the left, a week of free time on the right. Someone clicks the moment they want in a
 * free block and can then adjust the start. A time that the interviewer still has to confirm has diagonal
 * stripes, for both of them. A candidate sees when the interviewer is free and nothing about their meetings.
 * Later weeks open only when someone asks for them.
 */
export function ChooseForm({ mode, suggested, soon, later, firstDay, action, me, other, least, most, title, minutes, fallbackZone, status, box, booked = null, back = null, atOnce = false, frame = null, busy = [], below, children }: {
  mode: keyof typeof HEADINGS;
  suggested: { id: string; start: string; week: number }[];
  soon: Free[];
  later: Free[];
  /** The first day of week 1. */
  firstDay: string;
  action: (state: FormState, form: FormData) => Promise<FormState>;
  me: Person;
  other: Person & { role: string };
  /** How many times they have to choose. */
  least: number;
  most: number;
  title: string;
  minutes: number;
  fallbackZone: string;
  status: React.ReactNode;
  /** Null while an earlier message is being answered. */
  box: Box | null;
  /** Set when they are moving an interview that is already booked. */
  booked?: { start: string; week: number } | null;
  /** Names the link back to the page they came from. Without it, a candidate can close the page. */
  back?: string | null;
  /** The earliest time they send in working hours is booked. Otherwise the interviewer confirms one. */
  atOnce?: boolean;
  /** One day from its first to its last hour. The calendar draws all of it, also when nothing is free then. */
  frame?: Range | null;
  /** The interviewer's own meetings. Never passed to a candidate's page. */
  busy?: Range[];
  /** Shown under the calendar. */
  below?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const [state, submit, pending] = useActionState(action, {});
  /** The answer they acted on by changing their choice, so its error is old news. */
  const [handled, setHandled] = useState<FormState | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  /** The start that a click chose. Only the ones around it are then listed, to adjust it. */
  const [near, setNear] = useState<string | null>(null);
  const confirming = mode === "confirm";
  // With one time to confirm, there is nothing to choose between.
  const [picked, setPicked] = useState<string[]>(confirming && suggested.length === 1 ? [suggested[0].start] : []);
  /** They tried to choose more than `most`. */
  const [full, setFull] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const [closed, setClosed] = useState(false);
  const [week, setWeek] = useState<number | null>(booked?.week ?? null);
  const zone = useZone(fallbackZone);
  const device = useDeviceZone(fallbackZone);
  const starts = useRef<HTMLFieldSetElement>(null);
  /** Kept here so that it survives an error or another week, and goes along with the chosen times. */
  const [typed, setTyped] = useState<{ after: string; text: string } | null>(null);
  const message = !box ? "" : typed?.after === box.after ? typed.text : box.draft;
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [sent, send, sending] = useActionState(box?.action ?? (async (): Promise<FormState> => ({})), {});

  const interview = (at: string): Range => ({ start: at, end: new Date(Date.parse(at) + minutes * 60_000).toISOString() });
  const startsOf = (block: Range) => startsIn({ start: new Date(block.start), end: new Date(block.end) }, minutes).map((at) => at.toISOString())
    // Moving to the time they already have is not a choice.
    .filter((at) => at !== booked?.start);
  const drawnOf = (block: Free): Range => block.drawn ?? block;
  const holder = (at: string, blocks: Free[]) => blocks.find((block) => startsOf(block).includes(at));

  const fitting = soon.filter((block) => startsOf(block).length > 0);
  // A suggested time is held, so it stays available when the rest of the calendar could not be read.
  const alone = suggested.filter((time) => !holder(time.start, fitting)).map((time): Free => ({ ...interview(time.start), week: time.week }));
  const first = [...fitting, ...alone].sort((a, b) => a.start.localeCompare(b.start));
  const extra = later.filter((block) => startsOf(block).length > 0);
  const all = [...first, ...extra];
  const visible = showLater || !first.length ? all : first;

  // Someone can take part of the block while they look at it. What is left of it stays open.
  const openBlock = visible.find((block) => block.start === open) ?? visible.find((block) => open !== null && block.start < open && open < block.end);
  // Around a click, that can also be in the block before or after: 4:30 PM next to 5 PM.
  const possible = !openBlock ? [] : !near ? startsOf(openBlock)
    : [...new Set(visible.flatMap(startsOf))].filter((at) => Math.abs(Date.parse(at) - Date.parse(near)) <= AROUND).sort();
  /** A block can run past midnight, so the day is the one of the click. */
  const listed = formatDay(near ?? possible[0] ?? suggested[0]?.start ?? new Date(0).toISOString(), zone);
  // The page is read again after an error and while they choose, and a time that is gone then leaves the choice.
  const chosen = picked.filter((at) => holder(at, all)).sort();
  const lost = picked.filter((at) => !holder(at, all)).sort();
  const single = most === 1;
  const error = !pending && state !== handled ? state.error : undefined;
  const count = chosen.length < least && !single && <><strong>{chosen.length} of {least} chosen.</strong> {chosen.length ? `Choose ${least - chosen.length} more.` : `Choose ${least === most ? least : `${least} to ${most}`} times in the calendar.`}</>;
  const touches = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) < minutes * 60_000;
  const firstName = other.name.split(" ")[0];
  const isSuggested = (at: string) => suggested.some((time) => time.start === at);
  /** Nothing is booked before the interviewer says yes to this time. */
  const isRequest = (at: string) => mode === "move" || (mode === "choose" && (!atOnce || Boolean(holder(at, all)?.ask)));
  const requests = chosen.filter(isRequest);
  const onlyRequests = chosen.length > 0 && requests.length === chosen.length;
  const text = (range: Range, named = false) => `${formatHour(range.start, zone)} to ${formatHour(range.end, zone, named)}`;

  /** Adds a time or takes it out. A time that overlaps an earlier choice replaces it. */
  const toggle = (at: string) => {
    const others = single ? [] : chosen.filter((time) => time !== at && !touches(time, at));
    const next = chosen.includes(at) ? chosen.filter((time) => time !== at) : [...others, at];
    setHandled(state);
    setFull(next.length > most);
    if (next.length <= most) setPicked(next);
  };
  /** `n` = which part of the block was clicked, when it runs past midnight. */
  const choose = (block: Free, n: number, event: React.MouseEvent<HTMLButtonElement>) => {
    const only = startsOf(block);
    setOpen(only.length > 1 ? block.start : null);
    setNear(null);
    if (only.length === 1) return toggle(only[0]);
    // The keyboard has no position, so the start times below the calendar are the way to choose.
    if (!event.detail) return;
    const drawn = drawnOf(block);
    const pieces = piecesOf(new Date(drawn.start), new Date(drawn.end), zone);
    const box = event.currentTarget.getBoundingClientRect();
    const into = (n ? 24 * 60 - pieces[0].from : 0) + ((event.clientY - box.top) / box.height) * (pieces[n].to - pieces[n].from);
    const clicked = Date.parse(drawn.start) + into * 60_000;
    const same = chosen.find((at) => Date.parse(at) <= clicked && clicked < Date.parse(at) + minutes * 60_000);
    const at = same ?? startNear(only, clicked, single ? [] : chosen, minutes, zone);
    if (!at) return;
    setNear(at);
    toggle(at);
  };
  // The start times appear below the calendar, so take keyboard and screen reader users there.
  useEffect(() => {
    if (open) starts.current?.focus({ preventScroll: true });
  }, [open]);

  const calendar = useRef<HTMLDivElement>(null);
  // An evening can be below the edge of a small screen. The interviewer should see the times without searching.
  useEffect(() => {
    if (!confirming) return;
    const boxes = [...(calendar.current?.querySelectorAll(`.${s.striped}`) ?? [])];
    boxes.toSorted((a, b) => a.getBoundingClientRect().bottom - b.getBoundingClientRect().bottom).at(-1)?.scrollIntoView({ block: "nearest" });
  }, [confirming]);

  // Everything they chose or typed stays in this component, so it is there when they come back.
  if (closed)
    return <Closed status={status} unsent={Boolean(box && typed?.after === box.after && typed.text.trim())} onReturn={() => setClosed(false)} />;

  const hasMore = first.length > 0 && extra.length > 0;
  /** They have seen every week there is. */
  const noneFits = box !== null && (showLater || !hasMore);

  /** Names like EST and EDT depend on the date, so they follow the first time shown. */
  const now = new Date(all[0].start);
  const place = ({ start, end }: Range) => piecesOf(new Date(start), new Date(end), zone);
  const allPieces = [...all, ...busy, ...(frame ? [frame] : [])].flatMap(place);
  const weeks = [...new Set(visible.map((block) => block.week))].sort((a, b) => a - b);
  const index = Math.max(0, weeks.indexOf(week ?? 0));
  // Someone far away can have a Friday afternoon on their Saturday, or a week that ends a day later.
  const withTimes = new Set(visible.filter((block) => block.week === weeks[index]).map(drawnOf).flatMap(place).map((piece) => piece.day));
  const working = Array.from({ length: 7 }, (_, n) => addDays(firstDay, (weeks[index] - 1) * 7 + n)).filter((day) => !isWeekend(day));
  const days = [...new Set([...working, ...withTimes])].sort();
  const shown = (range: Range) => place(range).some((piece) => days.includes(piece.day));
  // A working day in New York is split over midnight in Tokyo, so long empty stretches are left out.
  const hours = gridHours(allPieces);
  const y = (at: number) => (hours.indexOf(Math.floor(at / 60)) * 60 + (at % 60)) * PX;
  const height = hours.length * 60 * PX;
  const jumps = hours.filter((hour, n) => n > 0 && hours[n - 1] !== hour - 1);
  /** An interviewer should not miss the times in the other weeks. */
  const elsewhere = suggested.filter((time) => !shown(interview(time.start))).length;
  /** The parts of a period that fall on this day, with their place in the column. */
  const on = (day: string, range: Range) =>
    place(range).flatMap((piece, n) => (piece.day === day ? [{ n, style: { top: y(piece.from), height: (piece.to - piece.from) * PX } }] : []));
  /** Another time is drawn over the top of this block, so the block's own label would repeat it or show through below it. */
  const covered = (day: string, top: number) =>
    [...suggested.map((time) => time.start), ...(booked ? [booked.start] : []), ...chosen].some((at) => on(day, interview(at)).some(({ style }) => style.top < top + LABEL && style.top + style.height > top));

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
        <h1>{HEADINGS[mode]}</h1>
        {back
          ? <a href="?" className={s.close} aria-label={back}><Icon name="x" size={20} /></a>
          : mode === "choose" && <button type="button" className={s.close} aria-label="Close" disabled={pending || sending} onClick={() => setClosed(true)}><Icon name="x" size={20} /></button>}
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
            <p>The link is in the invite.</p>
          </Detail>
          <Detail icon="users" name="People">
            <ul className={s.people}>
              {[{ ...me, role: "You" }, other].map(({ name, picture, role }) => (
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
                {chosen.length > 0
                  ? message.trim() && <p role="status">This is sent to the recruiting team together with your choice.</p>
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
        <div ref={calendar} className={s.week} role="group" aria-label={`${confirming ? "Your calendar" : "Free times"}, ${zoneLabel(zone, now)}`} suppressHydrationWarning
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
            <div key={day} className={confirming ? `${s.day} ${s.own}` : s.day} style={{ height, backgroundSize: `100% ${60 * PX}px` }}>
              {jumps.map((hour) => <i key={hour} className={s.jump} style={{ top: y(hour * 60) }} />)}
              {busy.flatMap((meeting) => on(day, meeting).map(({ n, style }) => (
                <div key={`${meeting.start}-${n}`} className={s.busy} style={style}>
                  {n === 0 && <span className={style.height < 24 ? "sr-only" : undefined}>Busy<span className="sr-only" suppressHydrationWarning>, {formatDay(meeting.start, zone)}, {text(meeting, true)}</span></span>}
                </div>
              )))}
              {!confirming && visible.flatMap((block) => on(day, drawnOf(block)).map(({ n, style }) => (
                <button key={`${block.start}-${n}`} type="button" className={block.ask ? `${s.block} ${s.ask}` : s.block} style={style}
                  aria-pressed={open === block.start || startsOf(block).some((at) => chosen.includes(at) && !isSuggested(at))} onClick={(event) => choose(block, n, event)} suppressHydrationWarning
                  // The part after midnight belongs to the same block, so it is announced once.
                  {...(n > 0 ? { "aria-hidden": true, tabIndex: -1 } : { "aria-label": `${formatDay(drawnOf(block).start, zone)}, ${block.ask ? `ask ${firstName} for a time from` : "free"} ${text(drawnOf(block), true)}` })}>
                  {style.height >= 30 && !covered(day, style.top) && <span aria-hidden="true" suppressHydrationWarning>{shortLabel(drawnOf(block))}</span>}
                </button>
              )))}
              {suggested.flatMap((time) => on(day, interview(time.start)).map(({ n, style }) => (
                <button key={`${time.id}-${n}`} type="button" className={confirming ? `${s.suggested} ${s.striped}` : s.suggested} style={style} suppressHydrationWarning
                  aria-pressed={chosen.includes(time.start)}
                  // To confirm, a click only ever chooses. The × takes it out.
                  onClick={() => { setOpen(null); if (!confirming || !chosen.includes(time.start)) toggle(time.start); }}
                  {...(n > 0 ? { "aria-hidden": true, tabIndex: -1 } : { "aria-label": `${confirming ? `${firstName} can do` : "Suggested time,"} ${formatDay(time.start, zone)}, ${text(interview(time.start), true)}` })}>
                  {style.height >= 30 && <span aria-hidden="true" suppressHydrationWarning>{shortLabel(interview(time.start))}</span>}
                </button>
              )))}
              {booked && on(day, interview(booked.start)).map(({ n, style }) => (
                <div key={n} className={s.current} style={style} suppressHydrationWarning>
                  {n === 0 && <span><span className="sr-only">Your current time, </span>{shortLabel(interview(booked.start))}</span>}
                </div>
              ))}
              {chosen.flatMap((at) => on(day, interview(at)).map(({ n, style }) => (
                <div key={`${at}-${n}`} className={isRequest(at) ? `${s.chosen} ${s.striped}` : s.chosen} style={style} aria-hidden="true" suppressHydrationWarning>
                  {n === 0 && <span>{shortLabel(interview(at))}</span>}
                </div>
              )))}
            </div>
          ))}
        </div>
        <ul className={s.key}>
          {booked && shown(interview(booked.start)) && <li className={s.keyCurrent}>Your current time</li>}
          {suggested.some((time) => shown(interview(time.start))) && <li className={confirming ? s.keyRequest : s.keySuggested}>{confirming ? `${firstName} can do` : "Suggested times"}</li>}
          {busy.some(shown) && <li className={s.keyBusy}>Your meetings</li>}
          {!confirming && visible.some((block) => !block.ask && shown(block)) && <li className={s.keyFree}>{suggested.length ? "Other available times" : mode === "offer" ? "Free on your calendar" : "Available times"}</li>}
          {visible.some((block) => block.ask && shown(block)) && <li className={s.keyAsk}>{`Outside working hours: ask ${firstName}`}</li>}
          {requests.some((at) => shown(interview(at))) && <li className={s.keyRequest}>Your request</li>}
        </ul>
        {below && <div className={s.later}>{below}</div>}
        {(hasMore || noneFits) && (
          <div className={s.later}>
            {hasMore && <label>
              <input type="checkbox" checked={showLater} onChange={(event) => {
                setShowLater(event.target.checked);
                if (event.target.checked) setWeek(extra[0].week);
                else setOpen(null);
              }} />
              {single ? "Couldn’t find a time that works for you?" : "Couldn’t find enough times that work for you?"}
            </label>}
            {showLater && <p>The calendar now also shows the 2 weeks after that.</p>}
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

      {(mode === "choose" || mode === "move") && <FreshTimes paused={pending || sending} />}
      <form action={submit} className={s.foot}>
        <input type="hidden" name="timezone" value={zone} />
        <input type="hidden" name="message" value={message} />
        {mode === "move" && <input type="hidden" name="move" value="1" />}
        {chosen.map((at) => <input key={at} type="hidden" name="slot" value={confirming ? suggested.find((time) => time.start === at)?.id : at} />)}
        {possible.length > 1 && openBlock && (
          <fieldset ref={starts} tabIndex={-1} className={s.starts} suppressHydrationWarning>
            <legend>
              <strong>{listed}</strong>. {single ? `Choose when your ${minutes}-minute interview starts:` : `Choose one or more starts for the ${minutes}-minute interview:`}
            </legend>
            <div>
              {possible.map((at) => (
                <label key={at} className={isSuggested(at) ? s.startSuggested : undefined}>
                  <input type={single ? "radio" : "checkbox"} name="start" checked={chosen.includes(at)} onChange={() => toggle(at)}
                    aria-label={`${formatDay(at, zone)}, ${text(interview(at))}${isSuggested(at) ? ", suggested" : ""}`} />
                  <span aria-hidden="true">{formatHour(at, zone)}{formatDay(at, zone) !== listed && ` ${formatDay(at, zone).slice(0, 3)}`}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {chosen.length > 0 && (
          <ul className={s.picks} aria-label={confirming ? "The time you chose" : single ? "Your new time" : "Times you chose"}>
            {chosen.map((at) => (
              <li key={at} className={isRequest(at) ? s.striped : undefined} suppressHydrationWarning>
                <span>{isRequest(at) && <span className="sr-only">Request: </span>}{formatDay(at, zone)} <strong>{text(interview(at), true)}</strong></span>
                <button type="button" onClick={() => toggle(at)} aria-label={`Remove ${formatDay(at, zone)}, ${text(interview(at))}`}><Icon name="x" size={13} /></button>
              </li>
            ))}
          </ul>
        )}
        <p aria-live="polite">
          {error ? <><span role="alert" className={s.footError}>{error}</span> {count}</>
            : lost.length ? <><span className={s.footError} suppressHydrationWarning>{lost.map((at) => `${formatDay(at, zone)}, ${formatHour(at, zone, true)}`).join("; ")} was just taken.</span> {count}</>
            : full ? <span className={s.footError}>You can choose at most {most} times. Remove one first.</span>
            : !chosen.length && openBlock ? "Now choose when it starts."
            : confirming ? (chosen.length ? `You and ${other.name} both get the invite.` : `Click one of the striped times.${elsewhere ? ` ${elsewhere === 1 ? "1 more is" : `${elsewhere} more are`} in another week.` : ""}`)
            : single ? (chosen.length ? `${other.name} has to confirm it. Your current time stays booked until then.` : "Choose a free block in the calendar, then a start time.")
            : count ? count
            : mode === "offer" ? `${firstName} chooses one of these, and it is booked at once.`
            : atOnce && !onlyRequests ? requests.length ? `We book the earliest one in ${firstName}’s working hours. ${firstName} is only asked about the others if that is taken.` : "We book the earliest one that is still free, and you get the invite." : `${other.name} confirms one of these, and you get the invite.`}
        </p>
        <button type="button" className={s.secondary} disabled={(!chosen.length && !openBlock) || pending} onClick={() => { setOpen(null); setPicked([]); setFull(false); setHandled(state); }}>Clear</button>
        <button type="submit" className={s.primary} disabled={chosen.length < least || pending}>
          {pending ? "Sending..." : confirming ? "Confirm and send the invite" : single ? `Ask ${firstName} to confirm` : `Send ${chosen.length < least ? "times" : chosen.length > 1 ? `${chosen.length} times` : "this time"}${atOnce && !onlyRequests ? "" : ` to ${firstName}`}`}
        </button>
      </form>
    </div>
  );
}
