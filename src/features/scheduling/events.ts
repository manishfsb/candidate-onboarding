import { sha256 } from "@/lib/crypto";

/**
 * Google can create an event and still answer with an error. So the id is saved before the call,
 * marked as pending, and a cancelled interview can remove an event we never heard back about.
 */
const PENDING = "pending:";

/** The id that the calendar adapter gives an event with this key. A test checks that they match. */
export const pendingId = (key: string) => PENDING + sha256(key).slice(0, 40);
/** True when Google confirmed the event. */
export const isPlaced = (id: string | null): id is string => Boolean(id) && !id!.startsWith(PENDING);
export const googleId = (id: string) => id.replace(PENDING, "");
