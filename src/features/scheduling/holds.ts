import { calendar, type TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { businessDays, freeTimes, HOURS, hoursFromNow, overlaps, rangeOf, spread, type Limits } from "./availability";
import { interviewerHabit, type Part } from "./preferences";
import { lockInterview, needPerson, type Interview } from "./store";

/** Finding and reserving times. Google knows about other meetings; Postgres stops double bookings. */

/** Free times by the interviewer's Google Calendar, from `notice` hours from now. Our own bookings are checked in `holdTimes`. */
export async function findTimes(
  i: Interview, dayCount: number, limits: Limits[] = [], step = HOURS.step, hours: { start: number; end: number } = HOURS, notice = config.scheduling.noticeHours,
) {
  const timezone = i.interviewer_timezone;
  const days = businessDays(new Date(), dayCount, timezone);
  const busy = await calendar().busy(i.calendar_id, rangeOf(days, timezone, hours));
  const from = hoursFromNow(notice);
  return freeTimes({ days, timezone, busy, limits, step, hours }).filter((time) => time.start >= from);
}

/** The calendar Google will use. An empty setting means the default one, so the two must match. */
const CALENDAR = "lower(coalesce(nullif(v.calendar_id, ''), $1))";
const calendarOf = (i: Interview) => {
  const standard = (process.env.GOOGLE_CALENDAR_ID || "primary").toLowerCase();
  return [standard, (i.calendar_id || standard).toLowerCase()];
};

/** Times that are held or booked on this calendar, for any candidate. `mine` = held for this interview. */
export async function takenTimes(db: Db, i: Interview): Promise<(TimeRange & { mine: boolean })[]> {
  const rows = await db.query<{ starts_at: Date; ends_at: Date; mine: boolean }>(
    `select s.starts_at, s.ends_at, s.interview_id = $3 and s.status = 'held' as mine from interview_slots s join interviewers v on v.id = s.interviewer_id
     where ${CALENDAR} = $2 and s.status <> 'released' and s.ends_at > now()`,
    [...calendarOf(i), i.id],
  );
  return rows.map((s) => ({ start: s.starts_at, end: s.ends_at, mine: s.mine }));
}

/**
 * Reserves up to `count` of these times. Postgres refuses a time that overlaps another active
 * booking for the interviewer; the next best time is then tried.
 */
export async function holdTimes(
  t: Db,
  i: Interview,
  times: TimeRange[],
  count: number,
  status: "held" | "awaiting_interviewer",
  lean?: Part,
): Promise<TimeRange[]> {
  // Interviewers who share one calendar wait for each other here.
  await t.query(
    `select 1 from interviewers v where ${CALENDAR} = $2 order by v.id for no key update`,
    calendarOf(i),
  );
  const taken = await takenTimes(t, i);
  let free = times.filter((time) => !taken.some((s) => overlaps(time, s)));
  const held: TimeRange[] = [];
  while (held.length < count) {
    const picks = spread(free, count - held.length, i.interviewer_timezone, lean);
    if (!picks.length) break;
    for (const pick of picks) {
      const [saved] = await t.query(
        `insert into interview_slots (interview_id, interviewer_id, starts_at, ends_at, status)
         values ($1, $2, $3, $4, $5) on conflict do nothing returning id`,
        [i.id, i.interviewer_id, pick.start, pick.end, status],
      );
      if (saved) held.push(pick);
      free = free.filter((time) => !overlaps(time, pick));
    }
  }
  return held;
}

/** Reserves the first options, `most` at the most. Holds none when there are too few to be a real choice. */
export async function holdOptions(db: Db, i: Interview, most = config.scheduling.maxOptions): Promise<void> {
  const { minOptions, businessDaysAhead } = config.scheduling;
  const times = await findTimes(i, businessDaysAhead);
  const habit = await interviewerHabit(db, i.interviewer_id, i.interviewer_timezone);
  await db.tx(async (t) => {
    const now = await lockInterview(t, i.id);
    const [held] = await t.query("select 1 from interview_slots where interview_id = $1 and status <> 'released' limit 1", [i.id]);
    if (now.status !== "awaiting_candidate" || now.offered_at || held) return;
    const found = await holdTimes(t, now, times, most, "held", habit?.part);
    if (found.length >= minOptions) return;
    await t.query("delete from interview_slots where interview_id = $1 and status = 'held' and hold_event_id is null", [i.id]);
    await needPerson(
      t, i.id,
      `${i.interviewer_name} has ${found.length === 1 ? "only 1 free time" : found.length ? `only ${found.length} free times` : "no free times"} in the next ${businessDaysAhead} business days. ` +
        "Nothing was sent. The app keeps checking, or you can ask them to free up time.",
    );
  });
}
