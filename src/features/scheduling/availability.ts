import type { TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";

/** Finding free times. Rules only: no Claude, no database, no Google. */

export const HOURS = {
  /** Working hours in the interviewer's time zone, in minutes after midnight. */
  start: 9 * 60,
  end: 17 * 60,
  /** Options start on the half hour. A time someone asks for may start on the quarter hour. */
  step: 30,
  requestStep: 15,
  /** A candidate may ask for a later date than the first options cover. */
  requestDays: 15,
};

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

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

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timezone: string) {
  let found = formatters.get(timezone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    formatters.set(timezone, found);
  }
  return found;
}

/** The date and the minutes after midnight that a clock in this time zone shows. */
export function clock(at: Date, timezone: string): { day: string; minutes: number } {
  const p = Object.fromEntries(formatter(timezone).formatToParts(at).map((part) => [part.type, part.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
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

export const isTimezone = (name: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
};

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (day: string): Weekday => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];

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
export function rangeOf(days: string[], timezone: string): TimeRange {
  const start = atClock(days[0], HOURS.start, timezone)!;
  const end = atClock(days[days.length - 1], HOURS.end, timezone)!;
  return { start, end };
}

export const overlaps = (a: TimeRange, b: TimeRange) => a.start < b.end && a.end > b.start;

export function freeTimes(input: {
  days: string[];
  timezone: string;
  busy: TimeRange[];
  limits?: Limits[];
  step?: number;
}): TimeRange[] {
  const { days, timezone, busy, limits = [], step = HOURS.step } = input;
  const length = config.scheduling.slotMinutes;
  const free: TimeRange[] = [];
  for (const day of days)
    for (let minutes = HOURS.start; minutes + length <= HOURS.end; minutes += step) {
      const start = atClock(day, minutes, timezone);
      if (!start) continue;
      const time = { start, end: new Date(start.getTime() + length * 60_000) };
      if (!busy.some((b) => overlaps(time, b)) && limits.every((l) => allowed(time, l))) free.push(time);
    }
  return free;
}

export function allowed(time: TimeRange, { timezone, ok, avoid }: Limits): boolean {
  return (!ok.length || ok.some((w) => fits(time, w, timezone))) && !avoid.some((w) => touches(time, w, timezone));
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
 */
export function spread(free: TimeRange[], count: number, timezone: string): TimeRange[] {
  const picks = pickVaried(free, count, timezone);
  if (picks.length === count) return picks;
  // Taking whatever ends first always gives the most times that do not overlap.
  const most: TimeRange[] = [];
  for (const time of [...free].sort((a, b) => a.end.getTime() - b.end.getTime()))
    if (!most.length || time.start >= most[most.length - 1].end) most.push(time);
  return most.length > picks.length ? pickVaried(most, count, timezone) : picks;
}

function pickVaried(free: TimeRange[], count: number, timezone: string): TimeRange[] {
  const aims = [10 * 60, 14 * 60, 11 * 60 + 30, 15 * 60 + 30];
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
  return at.toLocaleString("en-US", {
    timeZone: timezone, weekday: "long", month: "long", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
}
