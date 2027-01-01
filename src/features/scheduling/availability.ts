import type { TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import { zoneShort } from "./zones";
import { addDays, clock, START_STEP, startsIn, weekdayOf, type Weekday } from "./clock";
import type { Part } from "./preferences";

export { addDays, clock, roomFor, startsIn, weekdayOf, WEEKDAYS, type Weekday } from "./clock";
export { isTimezone } from "./zones";

/** Finding free times. Rules only: no Claude, no database, no Google. */

export const HOURS = {
  /** Working hours in the interviewer's time zone, in minutes after midnight. */
  start: 9 * 60,
  end: 17 * 60,
  /** Suggested times start on the half hour. A time someone picks or asks for may start on the quarter hour. */
  step: 30,
  requestStep: START_STEP,
  /**
   * The whole day that the calendar shows. A candidate can ask for a time outside working hours. An empty
   * calendar says little about an evening, so the interviewer always has to approve these.
   */
  wide: { start: 7 * 60, end: 22 * 60 },
  /** A candidate may ask for a later date than the first options cover. */
  requestDays: 15,
  /** Days in each part of the candidate's page: free times first, then later ones the interviewer confirms. */
  openDays: 14,
};

/** Part of a calendar, as a person would describe it. Null means "no limit". */
export interface Window {
  from: string | null; // YYYY-MM-DD
  to: string | null;
  weekdays: Weekday[];
  start: string | null; // HH:MM
  end: string | null; // Same as `start` when they named one exact time
}
export interface Limits {
  timezone: string;
  /** Times must fit one of these. Empty = anything. */
  ok: Window[];
  /** Times must not touch any of these. */
  avoid: Window[];
}

/** The moment a clock in this time zone shows this time. Null when clocks skip it. */
export function atClock(day: string, minutes: number, timezone: string): Date | null {
  const wanted = Date.parse(`${day}T00:00:00Z`) + minutes * 60_000;
  let guess = wanted;
  // Twice, because the first correction can cross a clock change.
  for (let i = 0; i < 2; i++) {
    const shown = clock(new Date(guess), timezone);
    guess += wanted - (Date.parse(`${shown.day}T00:00:00Z`) + shown.minutes * 60_000);
  }
  const shown = clock(new Date(guess), timezone);
  return shown.day === day && shown.minutes === minutes ? new Date(guess) : null;
}

const FIXED = ["01-01", "06-19", "07-04", "11-11", "12-25"];
/** US federal holidays, including the Friday or Monday when one falls on a weekend. */
export function isHoliday(day: string): boolean {
  if (FIXED.includes(day.slice(5))) return true;
  const weekday = weekdayOf(day);
  if (weekday === "fri" && FIXED.includes(addDays(day, 1).slice(5))) return true;
  if (weekday === "mon" && FIXED.includes(addDays(day, -1).slice(5))) return true;
  const month = Number(day.slice(5, 7));
  const nth = Math.ceil(Number(day.slice(8)) / 7);
  if (weekday === "thu") return month === 11 && nth === 4;
  if (weekday !== "mon") return false;
  const lastInMonth = addDays(day, 7).slice(5, 7) !== day.slice(5, 7);
  return ([1, 2].includes(month) && nth === 3) || (month === 5 && lastInMonth) || (month === 9 && nth === 1) || (month === 10 && nth === 2);
}

/** The next `count` working days in this time zone. Today is left out, so nobody gets a same-day interview. */
export function businessDays(now: Date, count: number, timezone: string): string[] {
  const days: string[] = [];
  for (let day = addDays(clock(now, timezone).day, 1); days.length < count; day = addDays(day, 1))
    if (!["sat", "sun"].includes(weekdayOf(day)) && !isHoliday(day)) days.push(day);
  return days;
}

/** From the first working day's midnight to the last one's end. */
export function rangeOf(days: string[], timezone: string, hours: { start: number; end: number } = HOURS): TimeRange {
  const start = atClock(days[0], hours.start, timezone)!;
  const end = atClock(days[days.length - 1], hours.end, timezone)!;
  return { start, end };
}

/** The parts of the whole day before and after working hours. */
const OUTSIDE = [{ start: HOURS.wide.start, end: HOURS.start }, { start: HOURS.end, end: HOURS.wide.end }];
/** The same parts, with room for an interview that is only partly outside working hours, such as 4:30 to 5:15 PM. */
const PARTLY = config.scheduling.slotMinutes - HOURS.requestStep;
export const TO_ASK = [{ start: HOURS.wide.start, end: HOURS.start + PARTLY }, { start: HOURS.end - PARTLY, end: HOURS.wide.end }];

export const hoursFromNow = (hours: number) => new Date(Date.now() + hours * 3_600_000);

/** The interview that starts at this moment. */
export const timeAt = (start: Date | string): TimeRange => {
  const from = new Date(start);
  return { start: from, end: new Date(from.getTime() + config.scheduling.slotMinutes * 60_000) };
};

export const overlaps = (a: TimeRange, b: TimeRange) => a.start < b.end && a.end > b.start;

export function freeTimes(input: {
  days: string[];
  timezone: string;
  busy: TimeRange[];
  limits?: Limits[];
  step?: number;
  hours?: { start: number; end: number };
}): TimeRange[] {
  const { days, timezone, busy, limits = [], step = HOURS.step, hours = HOURS } = input;
  const length = config.scheduling.slotMinutes;
  const free: TimeRange[] = [];
  for (const day of days)
    for (let minutes = hours.start; minutes + length <= hours.end; minutes += step) {
      const start = atClock(day, minutes, timezone);
      if (!start) continue;
      const time = { start, end: new Date(start.getTime() + length * 60_000) };
      if (!busy.some((b) => overlaps(time, b)) && limits.every((l) => allowed(time, l))) free.push(time);
    }
  return free;
}

/** What is left of these periods when the cuts are taken out. */
export function subtract(periods: TimeRange[], cuts: TimeRange[]): TimeRange[] {
  let left = periods;
  for (const cut of cuts)
    left = left.flatMap((p) =>
      overlaps(p, cut) ? [{ start: p.start, end: cut.start }, { start: cut.end, end: p.end }].filter((part) => part.start < part.end) : [p]);
  return left;
}

/**
 * Whole stretches of free time inside working hours, from quarter hour to quarter hour. One that
 * is too short for the interview is left out.
 */
export function freeBlocks({ days, timezone, busy, hours = [HOURS] }: {
  days: string[]; timezone: string; busy: TimeRange[];
  /** The parts of each day to look at. */
  hours?: { start: number; end: number }[];
}): TimeRange[] {
  const step = START_STEP * 60_000;
  return days.flatMap((day) => hours.flatMap((part) => {
    const [start, end] = [atClock(day, part.start, timezone), atClock(day, part.end, timezone)];
    if (!start || !end) return [];
    return subtract([{ start, end }], busy)
      .map((part) => ({
        start: new Date(Math.ceil(part.start.getTime() / step) * step),
        end: new Date(Math.floor(part.end.getTime() / step) * step),
      }))
      .filter((block) => startsIn(block, config.scheduling.slotMinutes).length > 0);
  }));
}

export function allowed(time: TimeRange, { timezone, ok, avoid }: Limits): boolean {
  return (!ok.length || ok.some((w) => fits(time, w, timezone))) && !avoid.some((w) => touches(time, w, timezone));
}

/** True when clocks in the two places show different times. */
export const clocksDiffer = (a: string, b: string, at = new Date()) => clock(at, a).minutes !== clock(at, b).minutes || clock(at, a).day !== clock(at, b).day;

/** True when part of this time is outside the interviewer's working hours. */
export function outsideHours(start: Date, timezone: string): boolean {
  const { minutes } = clock(start, timezone);
  return minutes < HOURS.start || minutes + config.scheduling.slotMinutes > HOURS.end;
}

/**
 * The parts of the day outside working hours that these times are in. Empty when one of them is inside:
 * then working hours suit the candidate too.
 */
export function outsideParts(starts: string[], timezone: string): { start: number; end: number }[] {
  const minutes = starts.map((at) => clock(new Date(at), timezone).minutes);
  const [early, late] = OUTSIDE;
  if (starts.some((at) => !outsideHours(new Date(at), timezone))) return [];
  return [
    ...(minutes.some((at) => at < HOURS.start) ? [early] : []),
    ...(minutes.some((at) => at + config.scheduling.slotMinutes > HOURS.end) ? [late] : []),
  ];
}

/** When someone cannot do it on these days, or is asleep. For a calendar that must not show those times. */
export const cannot = (limits: Limits, days: string[]) => periodsOf([...limits.avoid, ...awake(limits).avoid], limits.timezone, days);

/** These hours on someone's clock, around these days. */
export function periodsOf(windows: Window[], timezone: string, days: string[]): TimeRange[] {
  // Their day can start before and end after the interviewer's: a Friday evening in New York is a Saturday in Nepal.
  const theirs = [...new Set(days.flatMap((day) => [addDays(day, -1), day, addDays(day, 1)]))];
  return windows.flatMap((w) => theirs.filter((day) => onDay(day, w)).flatMap((day) => {
    const start = atClock(day, w.start ? toMinutes(w.start) : 0, timezone);
    const end = w.end ? atClock(day, toMinutes(w.end) + (w.end === w.start ? 1 : 0), timezone) : atClock(addDays(day, 1), 0, timezone);
    return start && end ? [{ start, end }] : [];
  }));
}

/**
 * "Any morning" from Nepal must not match 1 AM there. Nights, 10 PM to 7 AM on the writer's clock,
 * are left out unless they named such an hour themselves.
 */
export function awake({ timezone, ok }: Limits): Limits {
  const night = (start: string | null, end: string | null): Window => ({ from: null, to: null, weekdays: [], start, end });
  const early = ok.some((w) => w.start !== null && w.start < "07:00");
  const late = ok.some((w) => (w.end !== null && w.end > "22:00") || (w.start !== null && w.start > "21:15"));
  return { timezone, ok: [], avoid: [...(early ? [] : [night(null, "07:00")]), ...(late ? [] : [night("22:00", null)])] };
}

/**
 * The night of someone who clicked these times: 10 PM to 7 AM on their clock. A time they chose in it makes it
 * shorter from the closer end, so 5 AM is no yes to 4 AM, and 11 PM is no yes to midnight.
 */
export function nightAround(starts: string[], timezone: string): Window[] {
  const day = 24 * 60;
  const [evening, length] = [22 * 60, 9 * 60];
  let [from, to] = [0, length];
  for (const at of starts) {
    // In minutes after 10 PM.
    const start = (clock(new Date(at), timezone).minutes - evening + day) % day;
    const end = (start + config.scheduling.slotMinutes) % day;
    if (start < length && start >= length / 2) to = Math.min(to, start);
    else if (end > 0 && end < length) from = Math.max(from, end);
  }
  if (from >= to) return [];
  const text = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const midnight = day - evening;
  const window = (start: string | null, end: string | null): Window => ({ from: null, to: null, weekdays: [], start, end });
  return [
    ...(from < midnight ? [window(text(evening + from), null)] : []),
    window(from > midnight ? text(from - midnight) : null, text(to - midnight)),
  ];
}

const toMinutes = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));

function onDay(day: string, w: Window) {
  return (!w.from || day >= w.from) && (!w.to || day <= w.to) && (!w.weekdays.length || w.weekdays.includes(weekdayOf(day)));
}

function fits(time: TimeRange, w: Window, timezone: string): boolean {
  const start = clock(time.start, timezone);
  if (!onDay(start.day, w)) return false;
  if (w.start && w.start === w.end) return start.minutes === toMinutes(w.start);
  // Counted from the start, so a time that runs past midnight is still later than `end`.
  const end = start.minutes + (time.end.getTime() - time.start.getTime()) / 60_000;
  return (!w.start || start.minutes >= toMinutes(w.start)) && (!w.end || end <= toMinutes(w.end));
}

function touches(time: TimeRange, w: Window, timezone: string): boolean {
  const start = clock(time.start, timezone);
  if (!onDay(start.day, w)) return false;
  const end = start.minutes + (time.end.getTime() - time.start.getTime()) / 60_000;
  const from = w.start ? toMinutes(w.start) : 0;
  const to = w.end ? toMinutes(w.end) : 24 * 60;
  return from === to ? start.minutes <= from && end > from : start.minutes < to && end > from;
}

/**
 * Picks times on different days and at different hours, so the options are a real choice. A good
 * hour can block two others. If that leaves too few, it picks from the fullest possible set.
 * `lean` = the part of the day most of them should be in.
 */
export function spread(free: TimeRange[], count: number, timezone: string, lean?: Part): TimeRange[] {
  const picks = pickVaried(free, count, timezone, lean);
  if (picks.length === count) return lean ? keepOther(picks, free, timezone, lean) : picks;
  // Taking whatever ends first always gives the most times that do not overlap.
  const most: TimeRange[] = [];
  for (const time of [...free].sort((a, b) => a.end.getTime() - b.end.getTime()))
    if (!most.length || time.start >= most[most.length - 1].end) most.push(time);
  const best = most.length > picks.length ? pickVaried(most, count, timezone, lean) : picks;
  return lean ? keepOther(best, free, timezone, lean) : best;
}

/** From 4 times on, one is in the other part of the day when the calendar has one. Swaps the last time that can make room for it. */
function keepOther(picks: TimeRange[], free: TimeRange[], timezone: string, lean: Part): TimeRange[] {
  const other = (time: TimeRange) => (clock(time.start, timezone).minutes < 12 * 60 ? "morning" : "afternoon") !== lean;
  if (picks.length < 4 || picks.some(other)) return picks;
  const day = (time: TimeRange) => clock(time.start, timezone).day;
  const aim = AIMS[lean][3];
  const distance = (time: TimeRange) => Math.abs(clock(time.start, timezone).minutes - aim);
  const others = free.filter(other).sort((a, b) => distance(a) - distance(b));
  const swaps = picks.toReversed().flatMap((pick) => {
    const rest = picks.filter((p) => p !== pick);
    return others.filter((time) => !rest.some((p) => overlaps(p, time))).map((time) => ({ rest, time, sameDay: day(time) === day(pick) }));
  });
  // On the same day, so the days stay as varied as they were.
  const swap = swaps.find((s) => s.sameDay) ?? swaps[0];
  return swap ? [...swap.rest, swap.time].sort((a, b) => a.start.getTime() - b.start.getTime()) : picks;
}

/** The hours to aim for, one after the other. One in four stays in the other part of the day, so it is still a choice. */
const AIMS = {
  both: [10 * 60, 14 * 60, 11 * 60 + 30, 15 * 60 + 30],
  morning: [10 * 60, 11 * 60 + 15, 9 * 60, 14 * 60],
  afternoon: [14 * 60, 15 * 60 + 30, 13 * 60, 10 * 60],
};

function pickVaried(free: TimeRange[], count: number, timezone: string, lean?: Part): TimeRange[] {
  const aims = AIMS[lean ?? "both"];
  const byDay = new Map<string, TimeRange[]>();
  for (const time of free) {
    const { day } = clock(time.start, timezone);
    byDay.set(day, [...(byDay.get(day) ?? []), time]);
  }
  const days = [...byDay.values()];
  const chosen: TimeRange[] = [];
  for (let round = 0, found = true; found && chosen.length < count; round++) {
    found = false;
    for (const [i, times] of days.entries()) {
      if (chosen.length === count) break;
      const aim = aims[(i + round) % aims.length];
      const distance = (time: TimeRange) => Math.abs(clock(time.start, timezone).minutes - aim);
      const best = times
        .filter((time) => !chosen.some((c) => overlaps(c, time)))
        .reduce<TimeRange | null>((a, b) => (a && distance(a) <= distance(b) ? a : b), null);
      if (!best) continue;
      chosen.push(best);
      found = true;
    }
  }
  return chosen.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** For emails and server-made text, e.g. "Tuesday, December 29, 9:30 AM EST". */
export function formatTime(at: Date, timezone: string): string {
  const time = at.toLocaleString("en-US", {
    timeZone: timezone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit",
  });
  return `${time} ${zoneShort(timezone, at)}`;
}

/** "today at 9:30 AM EST" for an email that goes out on the same day, in that time zone. Null on any other day. */
export function formatToday(at: Date, timezone: string, now = new Date()): string | null {
  const day = (date: Date) => date.toLocaleDateString("en-CA", { timeZone: timezone });
  if (day(at) !== day(now)) return null;
  return `today at ${at.toLocaleTimeString("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" })} ${zoneShort(timezone, at)}`;
}
