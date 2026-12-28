import { calendar, type TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { addDays, businessDays, clock, freeBlocks, HOURS, hoursFromNow, rangeOf, startsIn, subtract, timeAt } from "./availability";
import { takenTimes } from "./holds";
import { googleId } from "./events";
import { refusedTimes, type Interview, type Slot } from "./store";

/** Stretches of free time. The candidate can start anywhere in one, if the whole interview fits. */
export interface OpenTimes {
  /** The first two weeks after the email. */
  soon: TimeRange[];
  /** The two weeks after that, shown when nothing earlier suits them. */
  later: TimeRange[];
}

/** Whether something else came up at these times since they were held. Our own holds do not count. */
export async function clashingSlots(i: Interview, slots: Slot[]): Promise<Set<string>> {
  const clashes = await Promise.all(slots.map((s) =>
    calendar().clashes(i.calendar_id, { start: s.starts_at, end: s.ends_at }, s.hold_event_id ? [googleId(s.hold_event_id)] : [])));
  return new Set(slots.filter((_, n) => clashes[n]).map((s) => s.id));
}

/** True when an interview that starts now fits one of these blocks. */
export const canStart = (blocks: TimeRange[], at: Date) =>
  blocks.some((block) => startsIn(block, config.scheduling.slotMinutes).some((start) => start.getTime() === at.getTime()));

/**
 * Reads the interviewer's calendar now. These times are not held, so they are read again when
 * someone picks one. Only free times leave this function, never what the interviewer is doing.
 *
 * In the first two weeks, the times held for this candidate count as free: without that, their own
 * suggestions would cut a free afternoon into pieces. Times of other candidates never count as
 * free, and neither does their own booking, because it stays until a new time is confirmed.
 *
 * `by` = who chooses. An interviewer who offers times gets the four weeks from today, without the
 * times they were just asked about, and starts later so that the candidate has time to choose.
 */
export async function openTimes(db: Db, i: Interview, by: "candidate" | "interviewer" = "candidate"): Promise<OpenTimes> {
  const timezone = i.interviewer_timezone;
  const now = new Date();
  const sent = by === "interviewer" ? now : (i.offered_at ?? now);
  const { noticeHours, offerNoticeHours } = config.scheduling;
  const tooSoon = { start: new Date(0), end: hoursFromNow(by === "interviewer" ? offerNoticeHours : noticeHours) };
  const day = clock(sent, timezone).day;
  const lastSoon = addDays(day, HOURS.openDays);
  const lastLater = addDays(day, HOURS.openDays * 2);
  const today = clock(now, timezone).day;
  // More working days than two periods can contain.
  const days = businessDays(sent, HOURS.openDays * 2, timezone).filter((d) => d > today && d <= lastLater);
  if (!days.length) return { soon: [], later: [] };
  const [meetings, ours] = await Promise.all([calendar().busy(i.calendar_id, rangeOf(days, timezone)), takenTimes(db, i)]);
  // A time the interviewer said no to is still free on their calendar. Never show it again.
  const refused = refusedTimes(i.requests).map(timeAt);
  const mine = ours.filter((time) => time.mine);
  const others = ours.filter((time) => !time.mine);
  return {
    soon: freeBlocks({ days: days.filter((d) => d <= lastSoon), timezone, busy: [...subtract(meetings, mine), ...others, ...refused, tooSoon] }),
    later: freeBlocks({ days: days.filter((d) => d > lastSoon), timezone, busy: [...meetings, ...ours, ...refused, tooSoon] }),
  };
}
