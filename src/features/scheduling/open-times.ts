import { calendar, type TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { addDays, businessDays, clock, freeTimes, HOURS, rangeOf } from "./availability";
import { takenTimes } from "./holds";
import type { Interview } from "./store";

/** What the candidate can pick besides the suggested times. */
export interface OpenTimes {
  /** The first two weeks after the email. Booked at once. */
  soon: TimeRange[];
  /** The two weeks after that. The interviewer confirms these from the calendar invite. */
  later: TimeRange[];
}

/**
 * Reads the interviewer's calendar now. These times are not held, so they are read again when
 * someone picks one. Only free times leave this function, never what the interviewer is doing.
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
  const busy = [...meetings, ...ours, ...refused];
  return {
    soon: freeTimes({ days: days.filter((d) => d <= lastSoon), timezone, busy }),
    later: freeTimes({ days: days.filter((d) => d > lastSoon), timezone, busy }),
  };
}
