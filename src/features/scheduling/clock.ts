/** Dates and clock times. No settings in here, because the browser uses it too. */

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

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

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (day: string): Weekday => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];

/**
 * Week 1 starts on the day after the email, whatever weekday that is. Counting calendar weeks
 * instead would give a fifth week when the email goes out midweek.
 */
export function weekAfter(sent: Date, at: Date, timezone: string): number {
  const days = (Date.parse(clock(at, timezone).day) - Date.parse(clock(sent, timezone).day)) / 86_400_000;
  return Math.max(1, Math.ceil(days / 7));
}

/** Interviews start on the quarter hour. */
export const START_STEP = 15;
/**
 * Every start in a free block that leaves enough time for the whole interview. The page and the
 * booking check both use this, so nobody is shown a start that cannot be booked.
 */
export function startsIn(block: { start: Date; end: Date }, minutes: number): Date[] {
  const starts: Date[] = [];
  for (let at = block.start.getTime(); at + minutes * 60_000 <= block.end.getTime(); at += START_STEP * 60_000) starts.push(new Date(at));
  return starts;
}
