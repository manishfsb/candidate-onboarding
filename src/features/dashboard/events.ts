import { addDays, clock, gridHours, isWeekend, piecesOf, type Piece } from "@/features/scheduling/clock";
import type { UpcomingEvent } from "./activity";

/** The calendar shows this many weeks, counted from today. */
export const WEEKS = 2;
/** The hours that are always drawn, on the recruiters' clock. An interview outside them adds its own. */
const WORKDAY = { zone: "America/New_York", from: 9, to: 17 };

export interface Placed extends Piece {
  event: UpcomingEvent;
  /** False for the rest of an interview that already has a part on an earlier day. */
  first: boolean;
  /** Interviews at the same time share the column. */
  lane: number;
  lanes: number;
}

/** Gives every piece of one day a lane, so that nothing is hidden behind something else. */
function inLanes(pieces: Omit<Placed, "lane" | "lanes">[]): Placed[] {
  const placed: Placed[] = [];
  let group: Placed[] = [];
  let ends: number[] = [];
  const close = () => {
    for (const piece of group) piece.lanes = ends.length;
    placed.push(...group);
    [group, ends] = [[], []];
  };
  for (const piece of pieces.toSorted((a, b) => a.from - b.from || b.to - a.to)) {
    if (ends.every((end) => end <= piece.from)) close();
    const free = ends.findIndex((end) => end <= piece.from);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = piece.to;
    group.push({ ...piece, lane, lanes: 1 });
  }
  close();
  return placed;
}

/** The two weeks from today as this viewer's clock shows them, and the interviews that come after. */
export function eventCalendar(events: UpcomingEvent[], now: Date, zone: string) {
  const today = clock(now, zone).day;
  const range = Array.from({ length: WEEKS * 7 }, (_, n) => addDays(today, n));
  const later: UpcomingEvent[] = [];
  const pieces = events.filter((event) => event.ends_at > now).flatMap((event) => {
    const visible = piecesOf(event.starts_at, event.ends_at, zone).filter((piece) => range.includes(piece.day));
    if (!visible.length) later.push(event);
    return visible.map((piece, n) => ({ ...piece, event, first: n === 0 }));
  });
  const weeks = Array.from({ length: WEEKS }, (_, week) => range.slice(week * 7, week * 7 + 7)
    .map((day) => ({ day, pieces: inLanes(pieces.filter((piece) => piece.day === day)) }))
    // Weekends take up space only when something happens on them.
    .filter(({ day, pieces }) => pieces.length > 0 || !isWeekend(day)));
  return { today, weeks, later, hours: gridHours([...pieces, ...range.flatMap((day) => workday(day, zone))]), count: pieces.filter((piece) => piece.first).length };
}

/** The recruiters' working day on this viewer's clock. Clocks can change during the two weeks, so every date counts. */
function workday(day: string, zone: string) {
  // Noon in UTC is the morning of the same day for the recruiters, after any clock change.
  const noon = new Date(`${day}T12:00:00Z`);
  const at = (hour: number) => new Date(noon.getTime() + (hour * 60 - clock(noon, WORKDAY.zone).minutes) * 60_000);
  return piecesOf(at(WORKDAY.from), at(WORKDAY.to), zone);
}
