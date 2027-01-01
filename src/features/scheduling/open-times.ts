import { calendar, type TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { addDays, atClock, businessDays, cannot, clock, freeBlocks, HOURS, hoursFromNow, outsideParts, rangeOf, startsIn, subtract, timeAt, TO_ASK, type Limits } from "./availability";
import { isWeekend, weekAfter } from "./clock";
import { takenTimes } from "./holds";
import { googleId, idOf } from "./events";
import { sentAt } from "./deliver";
import { giveUpProblem } from "./move";
import { mayReadAdjustments } from "./recruiter";
import { mayAskOutside, offerOf, questionOf, refusedTimes, slotsOf, type Interview, type Slot } from "./store";

/** Stretches of free time. The candidate can start anywhere in one, if the whole interview fits. */
export interface OpenTimes {
  /** The first two weeks after the email. */
  soon: TimeRange[];
  /** The two weeks after that, shown when nothing earlier suits them. */
  later: TimeRange[];
  /** Free stretches outside working hours, in the same two periods. The interviewer has to confirm a time in one of these. */
  ask: { soon: TimeRange[]; later: TimeRange[] };
  /** Times held for this candidate that something else took on the calendar meanwhile. */
  taken: Set<string>;
}

/** Which of `asked` something else took since they were held. `all` = every slot of this interview: our own holds do not count, even one that is still being removed. */
export async function clashingSlots(i: Interview, asked: Slot[], all: Slot[]): Promise<Set<string>> {
  const ours = all.flatMap((s) => [idOf(`hold:${s.id}`), ...(s.hold_event_id ? [googleId(s.hold_event_id)] : [])]);
  const clashes = await Promise.all(asked.map((s) => calendar().clashes(i.calendar_id, { start: s.starts_at, end: s.ends_at }, ours)));
  return new Set(asked.filter((_, n) => clashes[n]).map((s) => s.id));
}

/** What the interviewer's page shows. `other` = they want to choose times of their own. */
export async function reviewOf(db: Db, i: Interview, other: boolean) {
  const slots = await slotsOf(db, i.id);
  const asking = i.status === "awaiting_interviewer";
  const asked = slots.filter((s) => asking && s.status === "awaiting_interviewer" && s.starts_at > hoursFromNow(config.scheduling.confirmHours));
  // Without Google the page still opens. The calendar is read again before anything is booked.
  const failed = (error: unknown) => {
    console.error(`Could not check the calendar for interview ${i.id}:`, error instanceof Error ? error.message : error);
    return null;
  };
  const clashes = asked.length ? await clashingSlots(i, asked, slots).catch(failed) : new Set<string>();
  const taken = clashes ?? new Set<string>();
  const options = asked.filter((s) => !taken.has(s.id));
  const booked = slots.find((s) => s.status === "confirmed");
  // They can also give up a booked time and send others.
  const moving = other && i.status === "confirmed" && Boolean(booked) && !giveUpProblem(i, booked!);
  const choosing = moving || (asking && (other || !options.length));
  const offer = offerOf(i);
  const confirming = options.length > 0 && !choosing;
  return {
    interview: i, slots, options, taken: taken.size, choosing, moving, toRecruiter: await mayReadAdjustments(i),
    offerSent: Boolean(offer && (await sentAt(db, `offered:${offer.id}`))),
    // Without the check above, a meeting under one of their times would not show. The page then says that it could not read the calendar.
    busy: confirming && clashes ? await meetingsAround(db, i, options).catch(failed) : null,
    open: choosing ? await openTimes(db, i, "interviewer").catch(failed) : null,
  };
}

/**
 * When the interviewer is busy, from 7 AM to 10 PM on the days that their page shows: the weeks of these times.
 * Only for their own page, and without the names of their meetings, because a link in an email can be forwarded.
 */
async function meetingsAround(db: Db, i: Interview, options: Slot[]): Promise<TimeRange[]> {
  const timezone = i.interviewer_timezone;
  const now = new Date();
  const today = clock(now, timezone).day;
  const weeks = [...new Set(options.map((s) => weekAfter(now, s.starts_at, timezone)))];
  const days = weeks.flatMap((week) => Array.from({ length: 7 }, (_, n) => addDays(today, (week - 1) * 7 + n + 1)))
    .filter((day) => !isWeekend(day))
    .flatMap((day) => {
      const [start, end] = [atClock(day, HOURS.wide.start, timezone), atClock(day, HOURS.wide.end, timezone)];
      return start && end ? [{ start, end }] : [];
    });
  const [meetings, ours] = await Promise.all([
    calendar().busy(i.calendar_id, { start: days[0].start, end: days.at(-1)!.end }), takenTimes(db, i),
  ]);
  // Google merges a meeting with our hold next to it, so the times they are asked about are cut out.
  const taken = subtract([...meetings, ...ours], options.map((s) => ({ start: s.starts_at, end: s.ends_at })));
  // Twice, so that what is left is inside these hours and nothing overlaps.
  return subtract(days, subtract(days, taken));
}

/** The candidate's own clock, when they clicked times and wrote nothing. The night is left out, unless they chose such an hour. */
function clockOf(i: Interview, chosen: string[]): Limits | null {
  const timezone = i.candidate_timezone;
  if (!timezone) return null;
  const hour = (at: Date) => at.toLocaleTimeString("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit" });
  return { timezone, avoid: [], ok: chosen.map(timeAt).map(({ start, end }) => ({ from: null, to: null, weekdays: [], start: hour(start), end: hour(end) })) };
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
 * Outside working hours, `ask` has the free stretches that a candidate can only ask for.
 *
 * `by` = who chooses. An interviewer who offers times gets the four weeks from today, without the
 * times they were just asked about, and starts later so that the candidate has time to choose. When the
 * candidate asked for evenings, the interviewer sees evenings: nothing in working hours suits the candidate.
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
  if (!days.length) return { soon: [], later: [], ask: { soon: [], later: [] }, taken: new Set() };
  const slots = await slotsOf(db, i.id);
  const held = slots.filter((s) => s.status === "held" && s.ends_at > now);
  const { question } = questionOf(i);
  const outside = by === "interviewer" && question ? outsideParts(question.proposed, timezone) : [];
  const hours = outside.length ? outside : undefined;
  const limits = outside.length ? question!.reading?.limits ?? clockOf(i, question!.proposed) : null;
  // Google merges a meeting with our hold under it, so the held times are looked at one by one.
  const [meetings, ours, taken] = await Promise.all([calendar().busy(i.calendar_id, rangeOf(days, timezone, HOURS.wide)), takenTimes(db, i), clashingSlots(i, held, slots)]);
  const lost = new Set(held.filter((s) => taken.has(s.id)).map((s) => s.starts_at.getTime()));
  // A time the interviewer said no to is still free on their calendar. Never show it again.
  const refused = refusedTimes(i.requests).map(timeAt);
  const mine = ours.filter((time) => time.mine && !lost.has(time.start.getTime()));
  const others = [...ours.filter((time) => !time.mine), ...(limits ? cannot(limits, days) : [])];
  const periods = (within?: { start: number; end: number }[]) => ({
    soon: freeBlocks({ days: days.filter((d) => d <= lastSoon), timezone, hours: within, busy: [...subtract(meetings, mine), ...others, ...refused, tooSoon] }),
    later: freeBlocks({ days: days.filter((d) => d > lastSoon), timezone, hours: within, busy: [...meetings, ...ours, ...others, ...refused, tooSoon] }),
  });
  return { taken, ...periods(hours), ask: by === "candidate" && mayAskOutside(i) ? periods(TO_ASK) : { soon: [], later: [] } };
}
