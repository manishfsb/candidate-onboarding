import type { Db } from "@/lib/db";
import { isPlaced } from "./events";
import type { Interview, Slot } from "./store";

/** Moving a booked interview. The old time stays booked until the new one is certain. */

/** Closer to the interview than this, or after this many moves, a recruiter arranges it. */
const CUTOFF_HOURS = 24;
const MAX_MOVES = 3;

/** Why this interview cannot be moved from the page, in words for the candidate. Null when it can. */
export function moveProblem(i: Interview, booked: Slot): string | null {
  if (booked.starts_at.getTime() - Date.now() < CUTOFF_HOURS * 3_600_000)
    return `The time can be changed here until ${CUTOFF_HOURS} hours before the interview. Please write to us below instead.`;
  if (i.requests.filter((r) => r.moved_from).length >= MAX_MOVES) return `This interview was already moved ${MAX_MOVES} times. Please write to us below instead.`;
  // Its calendar event has to exist first, or nobody could remove it later.
  if (!isPlaced(i.calendar_event_id) || booked.hold_event_id) return "Your booking is still being set up. Please try again in a minute.";
  return null;
}

/**
 * Gives up the booked time, inside the transaction that books the new one. If that fails, this is
 * undone as well. The old event goes to the old slot, where `settle` finds and removes it after
 * the new invite is out.
 */
export async function leaveBooked(t: Db, i: Interview, booked: Slot): Promise<void> {
  await t.query("update interview_slots set status = 'released', hold_event_id = $2 where id = $1", [booked.id, i.calendar_event_id]);
  await t.query("update interviews set calendar_event_id = null, meet_link = null where id = $1", [i.id]);
}

/** Why the interviewer cannot give up this booked time from their page. Null when they can, until it starts. */
export function giveUpProblem(i: Interview, booked: Slot): string | null {
  if (booked.starts_at <= new Date()) return "The interview has already started.";
  if (!isPlaced(i.calendar_event_id) || booked.hold_event_id) return "The booking is still being set up. Please try again in a minute.";
  return null;
}
