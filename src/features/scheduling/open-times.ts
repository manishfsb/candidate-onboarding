import { calendar, type TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { addDays, businessDays, clock, freeBlocks, HOURS, rangeOf, startsIn, subtract } from "./availability";
import { takenTimes } from "./holds";
import type { Interview } from "./store";

/** Stretches of free time. The candidate can start anywhere in one, if the whole interview fits. */
export interface OpenTimes {
  /** The first two weeks after the email. Booked at once. */
  soon: TimeRange[];
  /** The two weeks after that. The interviewer confirms these from the calendar invite. */
  later: TimeRange[];
}

/** True when an interview that starts now fits one of these blocks. */
export const canStart = (blocks: TimeRange[], at: Date) =>
  blocks.some((block) => startsIn(block, config.scheduling.slotMinutes).some((start) => start.getTime() === at.getTime()));

/**
 * Reads the interviewer's calendar now. These times are not held, so they are read again when
 * someone picks one. Only free times leave this function, never what the interviewer is doing.
 *
 * In the first two weeks, the times held or booked for this candidate count as free: without that,
 * their own suggestions would cut a free afternoon into pieces, and a booked interview could not
 * move by half an hour. Times of other candidates never count as free.
 */
export async function openTimes(db: Db, i: Interview): Promise<OpenTimes> {
  const timezone = i.interviewer_timezone;
  const now = new Date();
  const sent = i.offered_at ?? now;
  const day = clock(sent, timezone).day;
  const lastSoon = addDays(day, HOURS.openDays);
  const lastLater = addDays(day, HOURS.openDays * 2);
  const today = clock(now, timezone).day;
  // More working days than two periods can contain.
  const days = businessDays(sent, HOURS.openDays * 2, timezone).filter((d) => d > today && d <= lastLater);
  if (!days.length) return { soon: [], later: [] };
  const [meetings, ours] = await Promise.all([calendar().busy(i.calendar_id, rangeOf(days, timezone)), takenTimes(db, i)]);
  // A time the interviewer said no to is still free on their calendar. Never show it again.
  const refused = i.requests
    .filter((r, n) => r.refused_at || i.requests[n + 1]?.from === "interviewer")
    .flatMap((r) => r.proposed)
    .map((iso) => ({ start: new Date(iso), end: new Date(Date.parse(iso) + config.scheduling.slotMinutes * 60_000) }));
  const mine = ours.filter((time) => time.mine);
  const others = ours.filter((time) => !time.mine);
  return {
    soon: freeBlocks({ days: days.filter((d) => d <= lastSoon), timezone, busy: [...subtract(meetings, mine), ...others, ...refused] }),
    later: freeBlocks({ days: days.filter((d) => d > lastSoon), timezone, busy: [...meetings, ...ours, ...refused] }),
  };
}
