import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { transition } from "@/lib/status";
import { config } from "@/lib/config";
import { formatTime, isTimezone } from "./availability";
import { isInvited } from "./events";
import { holdTimes } from "./holds";
import { canStart, openTimes } from "./open-times";
import { leaveBooked, moveProblem } from "./move";
import { MAX_MESSAGE } from "./reading";
import { findInterview, lockInterview, needPerson, releaseSlots, saveRequests, slotsOf, type Interview, type Slot, type TimeRequest } from "./store";

/**
 * What a candidate or interviewer can do from their link. These only change the database, so the
 * answer is instant. The caller then runs `settle` for Google and email.
 */

/** Its message is safe to show to the person using the page. */
export class ScheduleError extends Error {}

/** Limits what one link can cost us in Claude calls. */
const MAX_MESSAGES = 6;
const CLOSED = "This interview is no longer open. Please contact the recruiting team.";
const GONE = "That time is no longer available. Please choose another one.";
const ANSWER_INVITE = "Please answer the calendar invite for this time.";
/** One question at a time: a second choice would withdraw what the interviewer is answering right now. */
function requireNothingAsked(i: Interview, slots: Slot[]) {
  if (slots.some((s) => s.status === "awaiting_interviewer"))
    throw new ScheduleError(`We are waiting for ${i.interviewer_name} to answer about the time you asked for. You can choose again if they cannot make it.`);
}
const inPipeline = (i: Interview) => ["shortlisted", "in_interview"].includes(i.application_status);

export async function pickTime(db: Db, token: string, slotId: string, timezone: string | null, note = ""): Promise<string> {
  return confirmSlot(db, "candidate_token", token, slotId, "held", timezone, clean(note));
}

export async function approveTime(db: Db, token: string, slotId: string): Promise<string> {
  return confirmSlot(db, "interviewer_token", token, slotId, "awaiting_interviewer", null);
}

/** The interviewer answered Yes to the invite for a later time. */
export async function confirmFromInvite(db: Db, interviewId: string, slotId: string): Promise<string> {
  return confirmSlot(db, "id", interviewId, slotId, "awaiting_interviewer", null);
}

/**
 * Picks a free time that was not held. In the first two weeks it is booked at once. A later one
 * waits for the interviewer's Yes. Until then the candidate cannot choose another one, and the
 * suggested times stay held in case the answer is No.
 *
 * `move` = they already have a booking and asked to change it. Without it, an old tab could move
 * an interview by accident. The booked time is kept until the new one is certain.
 */
export async function pickOpenTime(db: Db, token: string, start: string, timezone: string | null, text = "", move = false): Promise<string> {
  const note = clean(text);
  const found = await findInterview(db, "candidate_token", token);
  if (!found) throw new ScheduleError(CLOSED);
  const at = new Date(start);
  const slots = await slotsOf(db, found.id);
  // A second click on the same button.
  if (slots.some((s) => s.starts_at.getTime() === at.getTime() && (s.status === "confirmed" || (s.status === "awaiting_interviewer" && isInvited(found, s.id)))))
    return found.id;
  requireChange(found, slots, move);
  requireNothingAsked(found, slots);

  const { soon, later } = await openTimes(db, found).catch((error) => {
    console.error(`Could not check the calendar for interview ${found.id}:`, error instanceof Error ? error.message : error);
    throw new ScheduleError("We could not check the calendar just now. Please try again in a minute, or choose a suggested time.");
  });
  const now = canStart(soon, at);
  if (!now && !canStart(later, at)) throw new ScheduleError(GONE);
  const time = { start: at, end: new Date(at.getTime() + config.scheduling.slotMinutes * 60_000) };

  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    const current = await slotsOf(t, i.id);
    const booked = requireChange(i, current, move);
    requireNothingAsked(i, current);
    const reserve = async () => {
      if (!(await holdTimes(t, i, [time], 1, "awaiting_interviewer")).length) throw new ScheduleError(GONE);
      const [slot] = await t.query<{ id: string }>(
        "select id from interview_slots where interview_id = $1 and starts_at = $2 and status = 'awaiting_interviewer'", [i.id, time.start],
      );
      return slot.id;
    };
    if (now) {
      // This start can overlap their own suggested or booked time. If it fails, they keep those.
      await releaseSlots(t, i.id, ["held"]);
      if (booked) await leaveBooked(t, i, booked);
      await book(t, i, await reserve(), timezone, note, booked);
      return i.id;
    }

    if (i.requests.some((r) => !r.done && !r.with_booking)) throw new ScheduleError("We are still working on your last message.");
    limitMessages(i, "candidate");
    const slotId = await reserve();
    const zone = timezone && isTimezone(timezone) ? timezone : (i.candidate_timezone ?? i.interviewer_timezone);
    await saveRequests(t, i.id, [...i.requests, ...noteFor(i, note), {
      id: randomUUID(), from: "candidate", text: "", at: new Date().toISOString(),
      done: true, reading: null, model: null, is_mock: false, proposed: [time.start.toISOString()], invite: slotId,
      outcome: `We asked ${i.interviewer_name} to confirm ${formatTime(time.start, zone)}. You will get a calendar invite when they do.${booked ? " Until then, your interview stays at the time below." : ""}`,
    }]);
    await t.query("update interviews set status = $3, candidate_timezone = $2 where id = $1", [i.id, zone, booked ? "confirmed" : "awaiting_interviewer"]);
    await needPerson(t, i.id, null);
    return i.id;
  });
}

/** The booked slot when this is a move that is allowed now, or nothing when they choose their first time. */
function requireChange(i: Interview, slots: Slot[], move: boolean): Slot | undefined {
  const booked = slots.find((s) => s.status === "confirmed");
  if (!move || i.status !== "confirmed" || !booked || !inPipeline(i)) {
    requireOpen(i);
    return undefined;
  }
  const problem = moveProblem(i, booked);
  if (problem) throw new ScheduleError(problem);
  return booked;
}

/**
 * They asked for a later time and changed their mind before the interviewer answered.
 * `slotId` = the time that was asked for on their page. An old tab must not withdraw a newer one.
 */
export async function keepBooked(db: Db, token: string, slotId: string): Promise<string> {
  const found = await findInterview(db, "candidate_token", token);
  if (!found) throw new ScheduleError(CLOSED);
  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    const asked = (await slotsOf(t, i.id)).find((s) => s.status === "awaiting_interviewer");
    if (i.status !== "confirmed" || asked?.id !== slotId) return i.id;
    await releaseSlots(t, i.id, ["awaiting_interviewer"]);
    await saveRequests(t, i.id, i.requests.map((r) => (r.invite === asked.id ? { ...r, outcome: "You kept your interview at the time below." } : r)));
    return i.id;
  });
}

function requireOpen(i: Interview) {
  if (i.status === "confirmed") throw new ScheduleError("Another time was already confirmed. Reload the page to see it.");
  if (!["awaiting_candidate", "awaiting_interviewer"].includes(i.status) || !inPipeline(i)) throw new ScheduleError(CLOSED);
}

function limitMessages(i: Interview, from: "candidate" | "interviewer") {
  if (i.requests.filter((r) => r.from === from && !r.with_booking && !r.moved_from).length >= MAX_MESSAGES)
    throw new ScheduleError("Please contact the recruiting team by email to arrange a time.");
}

const newMessage = (from: "candidate" | "interviewer", text: string): TimeRequest => ({
  id: randomUUID(), from, text, at: new Date().toISOString(),
  done: false, reading: null, model: null, is_mock: false, outcome: null, proposed: [],
});

/** What they wrote next to the time they chose. The same text is not saved again on a second try. */
function noteFor(i: Interview, text: string): TimeRequest[] {
  const last = i.requests.findLast((r) => r.from === "candidate" && r.text);
  return text && last?.text !== text ? [{ ...newMessage("candidate", text), with_booking: true }] : [];
}

/** Books this slot, frees the others and moves the candidate on. `before` = the time it replaces. */
async function book(t: Db, i: Interview, slotId: string, timezone: string | null, note = "", before?: Slot) {
  await releaseSlots(t, i.id, ["held", "awaiting_interviewer"], slotId);
  await t.query("update interview_slots set status = 'confirmed' where id = $1", [slotId]);
  // A booked time settles notices about times. It does not settle a question, a withdrawal or
  // an adjustment, and a message that nobody has read yet could be any of those.
  await needPerson(t, i.id, null);
  await t.query(
    `update interviews set status = 'confirmed', candidate_rsvp = 'needs_action',
       candidate_timezone = coalesce($2, candidate_timezone) where id = $1`,
    [i.id, timezone && isTimezone(timezone) ? timezone : null],
  );
  const zone = timezone && isTimezone(timezone) ? timezone : (i.candidate_timezone ?? i.interviewer_timezone);
  const at = (await slotsOf(t, i.id)).find((s) => s.id === slotId)!.starts_at;
  const added: TimeRequest[] = [
    ...noteFor(i, note),
    ...(before ? [{
      ...newMessage("candidate", ""), done: true, moved_from: before.starts_at.toISOString(),
      outcome: `Moved from ${formatTime(before.starts_at, zone)} to ${formatTime(at, zone)}.`,
    }] : []),
  ];
  if (added.length || i.requests.some((r) => !r.done))
    await saveRequests(t, i.id, [...i.requests.map((r) => (r.done ? r : { ...r, before_booking: true })), ...added]);
  // Later rounds are already in this status, and nothing changes.
  await transition(t, {
    applicationId: i.application_id, to: "in_interview",
    actor: { type: "system", name: "Scheduler" }, reason: "Interview time confirmed",
  });
}

async function confirmSlot(
  db: Db,
  key: "candidate_token" | "interviewer_token" | "id",
  token: string,
  slotId: string,
  from: Slot["status"],
  timezone: string | null,
  note = "",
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
    // The interviewer said Yes to a later time for someone who already has a booking.
    const booked = key === "id" && i.status === "confirmed" && inPipeline(i) ? (await slotsOf(t, i.id)).find((s) => s.status === "confirmed") : undefined;
    if (!booked) requireOpen(i);
    else if (booked.starts_at <= new Date()) throw new ScheduleError("The interview has already started.");
    if (key === "candidate_token") requireNothingAsked(i, await slotsOf(t, i.id));
    if (!slot || slot.status !== from || !slot.upcoming) throw new ScheduleError(GONE);
    if (key === "interviewer_token" && isInvited(i, slotId)) throw new ScheduleError(ANSWER_INVITE);
    if (booked) await leaveBooked(t, i, booked);
    await book(t, i, slotId, timezone, note, booked);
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
      "select id from interview_slots where interview_id = $1 and status = 'awaiting_interviewer' and starts_at > now()", [i.id],
    );
    if (asked.some(({ id }) => isInvited(i, id))) throw new ScheduleError(ANSWER_INVITE);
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
    limitMessages(i, from);
    await before(t, i);
    await saveRequests(t, i.id, [...i.requests, newMessage(from, text)]);
    return i.id;
  });
}
