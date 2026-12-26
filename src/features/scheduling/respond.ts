import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { transition } from "@/lib/status";
import { isTimezone } from "./availability";
import { MAX_MESSAGE } from "./reading";
import { findInterview, lockInterview, releaseSlots, saveRequests, type Interview, type Slot, type TimeRequest } from "./store";

/**
 * What a candidate or interviewer can do from their link. These only change the database, so the
 * answer is instant. The caller then runs `settle` for Google and email.
 */

/** Its message is safe to show to the person using the page. */
export class ScheduleError extends Error {}

/** Limits what one link can cost us in Claude calls. */
const MAX_MESSAGES = 6;
const CLOSED = "This interview is no longer open. Please contact the recruiting team.";
const inPipeline = (i: Interview) => ["shortlisted", "in_interview"].includes(i.application_status);

export async function pickTime(db: Db, token: string, slotId: string, timezone: string | null): Promise<string> {
  return confirmSlot(db, "candidate_token", token, slotId, "held", timezone);
}

export async function approveTime(db: Db, token: string, slotId: string): Promise<string> {
  return confirmSlot(db, "interviewer_token", token, slotId, "awaiting_interviewer", null);
}

async function confirmSlot(
  db: Db,
  key: "candidate_token" | "interviewer_token",
  token: string,
  slotId: string,
  from: Slot["status"],
  timezone: string | null,
): Promise<string> {
  const found = await findInterview(db, key, token);
  if (!found) throw new ScheduleError(CLOSED);
  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    const [slot] = await t.query<{ status: Slot["status"]; upcoming: boolean }>(
      "select status, starts_at > now() as upcoming from interview_slots where id::text = $1 and interview_id = $2",
      [slotId, i.id],
    );
    // A second click on the same button.
    if (i.status === "confirmed" && slot?.status === "confirmed") return i.id;
    if (i.status === "confirmed") throw new ScheduleError("Another time was already confirmed. Reload the page to see it.");
    if (!["awaiting_candidate", "awaiting_interviewer"].includes(i.status) || !inPipeline(i)) throw new ScheduleError(CLOSED);
    if (!slot || slot.status !== from || !slot.upcoming) throw new ScheduleError("That time is no longer available. Please choose another one.");

    await releaseSlots(t, i.id, ["held", "awaiting_interviewer"], slotId);
    await t.query("update interview_slots set status = 'confirmed' where id = $1", [slotId]);
    // A booked time settles notices about times. It does not settle a question, a withdrawal or
    // an adjustment, and a message that nobody has read yet could be any of those.
    const open = i.requests.some((r) => r.needs_person);
    await t.query(
      `update interviews set status = 'confirmed', candidate_rsvp = 'needs_action',
         attention = case when $3 then attention end, attention_at = case when $3 then attention_at end,
         candidate_timezone = coalesce($2, candidate_timezone) where id = $1`,
      [i.id, timezone && isTimezone(timezone) ? timezone : null, open],
    );
    if (i.requests.some((r) => !r.done))
      await saveRequests(t, i.id, i.requests.map((r) => (r.done ? r : { ...r, before_booking: true })));
    // Later rounds are already in this status, and nothing changes.
    await transition(t, {
      applicationId: i.application_id, to: "in_interview",
      actor: { type: "system", name: "Scheduler" }, reason: "Interview time confirmed",
    });
    return i.id;
  });
}

export async function askForTime(db: Db, token: string, text: string, timezone: string | null): Promise<string> {
  const message = clean(text);
  if (!message) throw new ScheduleError("Write which days and times work for you.");
  return addMessage(db, "candidate_token", token, message, async (t, i) => {
    if (i.requests.some((r) => !r.done)) throw new ScheduleError("We are still working on your last message.");
    if (i.status === "awaiting_interviewer")
      throw new ScheduleError(`We are waiting for ${i.interviewer_name} to answer your last request.`);
    if (timezone && isTimezone(timezone)) await t.query("update interviews set candidate_timezone = $2 where id = $1", [i.id, timezone]);
    await t.query("update interviews set candidate_request = $2 where id = $1", [i.id, message]);
  });
}

/** `seen` = the times on the page they answered from. An old tab must not decline newer times. */
export async function declineTimes(db: Db, token: string, reason: string, seen: string[]): Promise<string> {
  return addMessage(db, "interviewer_token", token, clean(reason), async (t, i) => {
    const asked = await t.query<{ id: string }>(
      "select id from interview_slots where interview_id = $1 and status = 'awaiting_interviewer'", [i.id],
    );
    if (i.status !== "awaiting_interviewer" || !asked.length) throw new ScheduleError("There is nothing waiting for your answer.");
    if (!asked.every(({ id }) => seen.includes(id)))
      throw new ScheduleError("These times have changed since you opened the page. Please look at the new ones.");
    await releaseSlots(t, i.id, ["awaiting_interviewer"]);
  });
}

function clean(text: string) {
  const message = text.replaceAll("\0", "").replaceAll("\r\n", "\n").trim();
  if (message.length > MAX_MESSAGE) throw new ScheduleError(`Please keep it under ${MAX_MESSAGE.toLocaleString("en-US")} characters.`);
  return message;
}

/** Saves the message first. `settle` reads it afterwards, and the timed job does so if that never ran. */
async function addMessage(
  db: Db,
  key: "candidate_token" | "interviewer_token",
  token: string,
  text: string,
  before: (t: Db, i: Interview) => Promise<void>,
): Promise<string> {
  const found = await findInterview(db, key, token);
  if (!found) throw new ScheduleError(CLOSED);
  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    if (["cancelled", "completed"].includes(i.status) || !inPipeline(i)) throw new ScheduleError(CLOSED);
    const from = key === "candidate_token" ? "candidate" : "interviewer";
    if (i.requests.filter((r) => r.from === from).length >= MAX_MESSAGES)
      throw new ScheduleError("Please contact the recruiting team by email to arrange a time.");
    await before(t, i);
    const request: TimeRequest = {
      id: randomUUID(), from, text, at: new Date().toISOString(),
      done: false, reading: null, model: null, is_mock: false, outcome: null, proposed: [],
    };
    await saveRequests(t, i.id, [...i.requests, request]);
    return i.id;
  });
}
