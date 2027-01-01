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
export const isWeekend = (day: string) => ["sat", "sun"].includes(weekdayOf(day));

/** Part of a period on one day, in minutes after midnight. */
export interface Piece { day: string; from: number; to: number }
/** Where a period goes in a calendar. One that runs past midnight in this time zone is drawn on both days. */
export function piecesOf(start: Date, end: Date, timezone: string): Piece[] {
  const [from, to] = [clock(start, timezone), clock(end, timezone)];
  if (from.day === to.day) return [{ day: from.day, from: from.minutes, to: to.minutes }];
  return [{ day: from.day, from: from.minutes, to: 24 * 60 }, { day: to.day, from: 0, to: to.minutes }].filter((p) => p.to > p.from);
}

/** Hours. A longer stretch with nothing in it is not drawn. */
const MAX_GAP = 4;
/** The hours of the day that a calendar has to draw for these periods. */
export function gridHours(pieces: Pick<Piece, "from" | "to">[]): number[] {
  const used = new Set(pieces.flatMap(({ from, to }) =>
    Array.from({ length: Math.floor((to - 1) / 60) - Math.floor(from / 60) + 1 }, (_, n) => Math.floor(from / 60) + n)));
  return Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => {
    const before = Math.max(-1, ...[...used].filter((h) => h <= hour));
    const after = Math.min(24, ...[...used].filter((h) => h >= hour));
    return used.has(hour) || (before >= 0 && after < 24 && after - before <= MAX_GAP);
  });
}

/**
 * Week 1 starts on the day after the email, whatever weekday that is. Counting calendar weeks
 * instead would give a fifth week when the email goes out midweek.
 */
export function weekAfter(sent: Date, at: Date, timezone: string): number {
  const days = (Date.parse(clock(at, timezone).day) - Date.parse(clock(sent, timezone).day)) / 86_400_000;
  return Math.max(1, Math.ceil(days / 7));
}

/**
 * The start for a click at this moment in a calendar: the half hour it is in, or the closest start to
 * that. A start next to the times they already chose comes before one that would replace them.
 */
export function startNear(starts: string[], clicked: number, chosen: string[], minutes: number, timezone: string): string | undefined {
  const length = minutes * 60_000;
  const minute = Math.floor(clicked / 60_000) * 60_000;
  const half = minute - (clock(new Date(minute), timezone).minutes % 30) * 60_000;
  const beside = starts.filter((at) => Date.parse(at) <= clicked && clicked < Date.parse(at) + length &&
    !chosen.some((other) => Math.abs(Date.parse(other) - Date.parse(at)) < length));
  const away = (at: string) => Math.abs(Date.parse(at) - half);
  return (beside.length ? beside : starts).toSorted((a, b) => away(a) - away(b))[0];
}

/** How many interviews fit into these free blocks without overlapping. Blocks that overlap count as one. */
export function roomFor(blocks: { start: Date | string; end: Date | string }[], minutes: number): number {
  const joined: [number, number][] = [];
  for (const [start, end] of blocks.map((b): [number, number] => [new Date(b.start).getTime(), new Date(b.end).getTime()]).sort((a, b) => a[0] - b[0])) {
    const last = joined.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else joined.push([start, end]);
  }
  return joined.reduce((sum, [start, end]) => sum + Math.floor((end - start) / (minutes * 60_000)), 0);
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
