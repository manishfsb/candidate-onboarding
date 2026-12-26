import { sha256 } from "@/lib/crypto";
import type { Interview } from "./store";

/**
 * Google can create an event and still answer with an error, or answer after we stopped waiting.
 * So the id is saved before the call, as `pending:<time>:<id>`. A cancelled interview can then
 * remove an event we never heard back about, and keeps trying until no call can still be running.
 */
const PENDING = /^pending:(\d+):/;
/** Longer than any request to Google can take, including one from another process. */
const SETTLED_AFTER_MS = 10 * 60_000;

/** The id that the calendar adapter gives an event with this key. A test checks that they match. */
export const idOf = (key: string) => sha256(key).slice(0, 40);
export const pendingId = (key: string, now = Date.now()) => `pending:${now}:${idOf(key)}`;
/** True when Google confirmed the event. */
export const isPlaced = (id: string | null): id is string => id !== null && !PENDING.test(id);
export const googleId = (id: string) => id.replace(PENDING, "");
/** False while a call that creates this event may still be running. */
export function canForget(id: string): boolean {
  const pending = id.match(PENDING);
  return !pending || Date.now() - Number(pending[1]) > SETTLED_AFTER_MS;
}

/** The key of an invite that asks the interviewer to confirm a later time. */
export const inviteKey = (slotId: string) => `confirm:${slotId}`;
/** The key of the interview itself, when it was booked at once. */
export const interviewKey = (slotId: string) => `interview:${slotId}`;
/** True when this event is the interview, not a hold for it. */
export const isInterview = (slotId: string, eventId: string) => eventId.endsWith(idOf(interviewKey(slotId)));
export const isInvited = (i: Interview, slotId: string) => i.requests.some((r) => r.invite === slotId);

/**
 * Which calendar an event is on. Google never emails an invite to the owner of the calendar, so
 * the ones that ask the interviewer are on the recruiting calendar (null). The rest are on theirs.
 */
export const homeOf = (i: Interview, eventId: string): string | null =>
  i.requests.some((r) => r.invite && eventId.endsWith(idOf(inviteKey(r.invite)))) ? null : i.calendar_id;
