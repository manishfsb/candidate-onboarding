import { addDays, clock, gridHours, isWeekend, piecesOf, weekdayOf, WEEKDAYS, type Piece } from "@/features/scheduling/clock";
import { zoneLabel } from "@/features/scheduling/zones";
import type { CalendarEvent } from "./activity";

/** How far back the calendar goes. */
export const HISTORY_DAYS = 365;
/** How many interviewer colors there are, in event-calendar.module.css. After that they repeat. */
export const COLORS = 6;
/** The hours that are always drawn, on the recruiters' clock. An interview outside them adds its own. */
const WORKDAY = { zone: "America/New_York", from: 9, to: 17 };

export interface Placed extends Piece {
  event: CalendarEvent;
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
  for (const piece of pieces.toSorted((a, b) => a.from - b.from || b.to - a.to || a.event.interviewer_no - b.event.interviewer_no)) {
    if (ends.every((end) => end <= piece.from)) close();
    const free = ends.findIndex((end) => end <= piece.from);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = piece.to;
    group.push({ ...piece, lane, lanes: 1 });
  }
  close();
  return placed;
}

/** Everyone who interviews in these pieces, once each. */
function peopleOf(pieces: Placed[]) {
  const people = new Map(pieces.map(({ event }) => [event.interviewer_id, { id: event.interviewer_id, name: event.interviewer, no: event.interviewer_no }]));
  return [...people.values()].sort((a, b) => a.no - b.no);
}

/** The Monday of the week that this day is in. */
const mondayOf = (day: string) => addDays(day, -((WEEKDAYS.indexOf(weekdayOf(day)) + 6) % 7));
const isDay = (text: string) => /^20\d{2}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && addDays(text, 0) === text;

/** One week as this viewer's clock shows it, from Monday. `asked` is any day of that week. Without it, this is the current week. */
export function eventCalendar(all: CalendarEvent[], now: Date, zone: string, asked: string | null = null) {
  const today = clock(now, zone).day;
  // A blocked time that has passed blocks nothing.
  const events = all.filter((event) => ["booked", "ended"].includes(event.state) || event.ends_at > now);
  const piecesIn = (from: string, count: number) => {
    const range = Array.from({ length: count }, (_, n) => addDays(from, n));
    return events.flatMap((event) => piecesOf(event.starts_at, event.ends_at, zone).filter((piece) => range.includes(piece.day))
      .map((piece, n) => ({ ...piece, event, first: n === 0 })));
  };
  // On a weekend with nothing left on it, the week that matters is the next one.
  const over = isWeekend(today) && !piecesIn(today, 2).some((piece) => mondayOf(piece.day) === mondayOf(today) && piece.event.state !== "ended" && piece.event.ends_at > now);
  const current = addDays(mondayOf(today), over ? 7 : 0);
  const earliest = mondayOf(addDays(today, -HISTORY_DAYS));
  const wanted = asked && isDay(asked) ? mondayOf(asked) : current;
  const week = wanted < earliest ? earliest : wanted;
  const range = Array.from({ length: 7 }, (_, n) => addDays(week, n));
  const pieces = piecesIn(week, 7);
  const days = range.map((day) => ({ day, pieces: inLanes(pieces.filter((piece) => piece.day === day)) }))
    // Weekends take up space only when something happens on them.
    .filter(({ day, pieces }) => pieces.length > 0 || !isWeekend(day));
  return {
    today, days, week, people: peopleOf(days.flatMap(({ pieces }) => pieces)), isCurrent: week === current, previous: week > earliest ? addDays(week, -7) : null, next: addDays(week, 7),
    hours: gridHours([...pieces, ...range.flatMap((day) => workday(day, zone))]),
    upcoming: events.filter((event) => event.state === "booked" && event.ends_at > now).length,
    blocked: events.filter((event) => ["held", "asked", "stuck"].includes(event.state)).length,
  };
}

/** The names of the time zone on these days. There are two when the clocks change between them. */
export function zoneNames(days: string[], zone: string) {
  return [...new Set(days.map((day) => {
    // Noon on the viewer's own clock, so that it is never the day before or after.
    const noon = new Date(`${day}T12:00:00Z`);
    const shown = clock(noon, zone);
    const ahead = Date.parse(`${shown.day}T00:00:00Z`) + shown.minutes * 60_000 - noon.getTime();
    return zoneLabel(zone, new Date(noon.getTime() - ahead));
  }))];
}

/** The recruiters' working day on this viewer's clock. Clocks can change during a week, so every date counts. */
function workday(day: string, zone: string) {
  // Noon in UTC is the morning of the same day for the recruiters, after any clock change.
  const noon = new Date(`${day}T12:00:00Z`);
  const at = (hour: number) => new Date(noon.getTime() + (hour * 60 - clock(noon, WORKDAY.zone).minutes) * 60_000);
  return piecesOf(at(WORKDAY.from), at(WORKDAY.to), zone);
}
