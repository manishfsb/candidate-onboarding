import { sha256 } from "@/lib/crypto";

/**
 * Google can create an event and still answer with an error, or answer after we stopped waiting.
 * So the id is saved before the call, as `pending:<time>:<id>`. A cancelled interview can then
 * remove an event we never heard back about, and keeps trying until no call can still be running.
 */
const PENDING = /^pending:(\d+):/;
/** Longer than any request to Google can take, including one from another process. */
const SETTLED_AFTER_MS = 10 * 60_000;

/** The id that the calendar adapter gives an event with this key. A test checks that they match. */
export const pendingId = (key: string, now = Date.now()) => `pending:${now}:${sha256(key).slice(0, 40)}`;
/** True when Google confirmed the event. */
export const isPlaced = (id: string | null): id is string => id !== null && !PENDING.test(id);
export const googleId = (id: string) => id.replace(PENDING, "");
/** False while a call that creates this event may still be running. */
export function canForget(id: string): boolean {
  const pending = id.match(PENDING);
  return !pending || Date.now() - Number(pending[1]) > SETTLED_AFTER_MS;
}
