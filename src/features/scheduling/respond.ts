import { randomUUID } from "node:crypto";
import type { TimeRange } from "@/lib/adapters/calendar";
import type { Db } from "@/lib/db";
import { transition } from "@/lib/status";
import { config } from "@/lib/config";
import { atClock, formatTime, hoursFromNow, isTimezone, outsideHours, outsideParts, overlaps, roomFor, timeAt } from "./availability";
import { isInvited } from "./events";
import { holdTimes } from "./holds";
import { canStart, clashingSlots, openTimes, type OpenTimes } from "./open-times";
import { giveUpProblem, leaveBooked, moveProblem } from "./move";
import { makeOffer } from "./offered";
import { MAX_MESSAGE } from "./reading";
import { ACTIVE, findInterview, lockInterview, needPerson, offerOf, questionOf, recordAction, releaseSlots, saveRequests, slotsOf, type Interview, type Slot, type TimeRequest } from "./store";

/**
 * What a candidate or interviewer can do from their link. These only change the database, so the
 * answer is instant. The caller then runs `settle` for Google and email.
 */

/** Its message is safe to show to the person using the page. */
export class ScheduleError extends Error {}

/** Limits what one link can cost us in Claude calls. */
const MAX_MESSAGES = 6;
/** Limits how many calendar invites one link can send to the interviewer. */
const MAX_INVITES = 6;
const CLOSED = "This interview is no longer open. Please contact the recruiting team.";
const GONE = "That time is no longer available. Please choose another one.";
const NOTHING_ASKED = "There is nothing waiting for your answer.";
const CHANGED = "These times have changed since you opened the page. Please look at the new ones.";
const ANSWER_INVITE = "Please answer the calendar invite for this time.";
/** One question at a time: a second choice would withdraw what the interviewer is answering right now. */
function requireNothingAsked(i: Interview, slots: Slot[]) {
  if (i.status === "awaiting_interviewer" || slots.some((s) => s.status === "awaiting_interviewer"))
    throw new ScheduleError(`We are waiting for ${i.interviewer_name} to answer about the times you asked for.`);
}
const inPipeline = (i: Interview) => ["shortlisted", "in_interview"].includes(i.application_status);

/** Books one of the times that the interviewer offered. */
export async function pickTime(db: Db, token: string, slotId: string, timezone: string | null, note = ""): Promise<string> {
  if (await isTaken(db, "candidate_token", token, slotId, "held")) {
    await dropOffered(db, token, slotId);
    throw new ScheduleError(GONE);
  }
  return confirmSlot(db, "candidate_token", token, slotId, "held", timezone, clean(note));
}

export async function approveTime(db: Db, token: string, slotId: string): Promise<string> {
  if (await isTaken(db, "interviewer_token", token, slotId, "awaiting_interviewer"))
    throw new ScheduleError("Something else is on your calendar at that time now. Please choose another one.");
  return confirmSlot(db, "interviewer_token", token, slotId, "awaiting_interviewer", null);
}

/** The interviewer answered Yes to the invite for a new time. */
export async function confirmFromInvite(db: Db, interviewId: string, slotId: string): Promise<string> {
  return confirmSlot(db, "id", interviewId, slotId, "awaiting_interviewer", null);
}

/** Nothing is booked while Google cannot say whether the time is free. */
const unread = (i: Interview) => (error: unknown) => {
  console.error(`Could not check the calendar for interview ${i.id}:`, error instanceof Error ? error.message : error);
  throw new ScheduleError("We could not check the calendar just now. Please try again in a minute.");
};
const readOpenTimes = (db: Db, i: Interview, by?: "interviewer"): Promise<OpenTimes> => openTimes(db, i, by).catch(unread(i));

/** True when a meeting was put on top of this held time. Postgres cannot see those, so this runs right before booking. */
async function isTaken(db: Db, key: "candidate_token" | "interviewer_token", token: string, slotId: string, status: Slot["status"]) {
  const i = await findInterview(db, key, token);
  const slots = i ? await slotsOf(db, i.id) : [];
  const slot = slots.find((s) => s.id === slotId && s.status === status);
  // Anything else is refused by `confirmSlot`, with its own reason.
  if (!i || !slot || isInvited(i, slotId) || (key === "candidate_token" && !offerOf(i))) return false;
  return (await clashingSlots(i, [slot], slots).catch(unread(i))).size > 0;
}

/** The interviewer's calendar filled up after they offered this time. A recruiter is told when it was the last one. */
async function dropOffered(db: Db, token: string, slotId: string) {
  const found = await findInterview(db, "candidate_token", token);
  if (!found) return;
  await db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    if (i.status !== "awaiting_candidate") return;
    const gone = await t.query("update interview_slots set status = 'released' where id = $1 and interview_id = $2 and status = 'held' returning id", [slotId, i.id]);
    if (!gone.length || (await slotsOf(t, i.id)).some((s) => s.status === "held")) return;
    await t.query("update interviews set flagged_at = coalesce(flagged_at, now()) where id = $1", [i.id]);
    await needPerson(t, i.id, `The times ${i.interviewer_name} offered are no longer free on their calendar. Suggested: call ${i.candidate_name} to agree a time.`);
  });
}

/** The chosen starts in order, each once. Two that overlap could not both be held. */
function readChoice(starts: string[]): TimeRange[] {
  const { maxChoices } = config.scheduling;
  const at = [...new Set(starts.map((start) => Date.parse(start)))].sort((a, b) => a - b);
  if (at.some(Number.isNaN)) throw new ScheduleError(GONE);
  if (at.length > maxChoices) throw new ScheduleError(`Choose at most ${maxChoices} times.`);
  const times = at.map((start) => timeAt(new Date(start)));
  if (times.some((time, n) => n > 0 && overlaps(time, times[n - 1]))) throw new ScheduleError("Two of these times overlap. Please choose others.");
  return times;
}

/** Fewer than the usual number is fine only when the calendar has no room for more. */
function requireEnough(times: TimeRange[], open: OpenTimes) {
  const least = Math.max(1, Math.min(config.scheduling.minChoices, roomFor(allOf(open), config.scheduling.slotMinutes)));
  if (times.length < least) throw new ScheduleError(`Choose at least ${least} ${least === 1 ? "time" : "times"}.`);
}

/** Everything that can be chosen, also what the interviewer has to confirm first. */
const allOf = ({ soon, later, ask }: OpenTimes) => [...soon, ...later, ...ask.soon, ...ask.later];
const isOpen = (time: TimeRange, open: OpenTimes) => canStart(allOf(open), time.start);
/** In working hours, where a free calendar is enough to book. */
const isBookable = (time: TimeRange, { soon, later }: OpenTimes) => canStart([...soon, ...later], time.start);
function requireFree(times: TimeRange[], open: OpenTimes, zone: string) {
  refuseGone(times.filter((time) => !isOpen(time, open)), zone);
}
function refuseGone(times: TimeRange[], zone: string) {
  const gone = times.map((time) => formatTime(time.start, zone));
  if (gone.length === 1) throw new ScheduleError(`${gone[0]} is no longer available. Please choose another time.`);
  // All of them, because all of them leave the choice on the page.
  if (gone.length) throw new ScheduleError(`${gone.slice(0, -1).join("; ")} and ${gone.at(-1)} are no longer available. Please choose other times.`);
}

async function reserve(t: Db, i: Interview, times: TimeRange[], status: "held" | "awaiting_interviewer", zone: string) {
  for (const time of times)
    if (!(await holdTimes(t, i, [time], 1, status)).length)
      throw new ScheduleError(`${formatTime(time.start, zone)} is no longer available. Please choose another time.`);
}

const sameTimes = (times: TimeRange[], proposed: string[] = []) =>
  times.length === proposed.length && times.every((time, n) => time.start.toISOString() === proposed[n]);

/**
 * The candidate sends several times. The earliest one in working hours that is still free is booked at
 * once. When all of them are outside those hours, or without `bookAtOnce`, they are held until the
 * interviewer confirms one. Either way, the suggested times they did not choose are free again.
 */
export async function sendTimes(db: Db, token: string, starts: string[], timezone: string | null, text = ""): Promise<string> {
  const note = clean(text);
  const found = await findInterview(db, "candidate_token", token);
  if (!found) throw new ScheduleError(CLOSED);
  const times = readChoice(starts);
  const slots = await slotsOf(db, found.id);
  // A second click on the same button.
  const last = questionOf(found).question;
  if ((found.status === "awaiting_interviewer" || (found.status === "confirmed" && last?.booked)) && sameTimes(times, last?.proposed)) return found.id;
  requireChoosing(found, slots);

  const zone = timezone && isTimezone(timezone) ? timezone : (found.candidate_timezone ?? found.interviewer_timezone);
  if (config.scheduling.bookAtOnce) return bookEarliest(db, found, times, zone, note);
  const soonest = hoursFromNow(config.scheduling.noticeHours);
  const held = (all: Slot[]) => heldOf(all, times).filter((s) => s.starts_at >= soonest);
  // Suggested times are held already, so a full choice of them works without Google.
  // One that a meeting was put on top of is no longer free. The interviewer's page checks again, so this may fail.
  const lost = await clashingSlots(found, held(slots), slots).catch(() => new Set<string>());
  const safe = held(slots).filter((s) => !lost.has(s.id));
  const others = times.filter((time) => !heldOf(safe, [time]).length);
  if (others.length || times.length < config.scheduling.minChoices) {
    const open = await readOpenTimes(db, found);
    requireFree(others, open, zone);
    requireEnough(times, open);
  }

  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    const now = await slotsOf(t, i.id);
    requireChoosing(i, now);
    if (i.requests.some((r) => !r.done && !r.with_booking)) throw new ScheduleError("We are still working on your last message.");
    await t.query("update interview_slots set status = 'awaiting_interviewer' where id = any($1::uuid[])", [held(now).map((s) => s.id)]);
    // First, because a time they chose can overlap a suggestion they did not choose.
    await releaseSlots(t, i.id, ["held"]);
    await reserve(t, i, times.filter((time) => !heldOf(held(now), [time]).length), "awaiting_interviewer", zone);
    await askInterviewer(t, i, times, zone, note);
    return i.id;
  });
}

/** The suggested times among these. */
const heldOf = (slots: Slot[], times: TimeRange[]) =>
  slots.filter((s) => s.status === "held" && times.some((time) => time.start.getTime() === s.starts_at.getTime()));

/** These times are held now, until the interviewer confirms one. `settle` sends the email. `chosen` = all the candidate sent, also the ones that were taken. */
async function askInterviewer(t: Db, i: Interview, times: TimeRange[], zone: string, note: string, chosen = times): Promise<void> {
  await saveRequests(t, i.id, [...i.requests, ...noteFor(i, note), {
    ...newMessage("candidate", ""), done: true, picked: true, proposed: times.map((time) => time.start.toISOString()),
    in_hours: chosen.some((time) => !outsideHours(time.start, i.interviewer_timezone)),
    outcome: `We sent ${times.length === 1 ? "this time" : `these ${times.length} times`} to ${i.interviewer_name}. You will get a calendar invite when they confirm one.`,
  }]);
  await t.query(
    "update interviews set status = 'awaiting_interviewer', candidate_timezone = $2, offered_at = coalesce(offered_at, now()), nudge_sent_at = null, flagged_at = null where id = $1", [i.id, zone]);
  await needPerson(t, i.id, null);
}

/**
 * Books the earliest of these times that is free now. They all suit the candidate, so one that someone
 * else took meanwhile is skipped, and the interviewer is only asked about an evening or early morning when
 * there is nothing else. The candidate chooses again only when every one of them is gone.
 */
async function bookEarliest(db: Db, found: Interview, times: TimeRange[], zone: string, note: string): Promise<string> {
  // Always read again, also for suggested times: nobody looks at the calendar after this.
  const open = await readOpenTimes(db, found);
  requireEnough(times, open);
  const free = times.filter((time) => isBookable(time, open));
  const toAsk = times.filter((time) => !isBookable(time, open) && isOpen(time, open));
  if (!free.length && !toAsk.length) refuseGone(times, zone);

  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    const now = await slotsOf(t, i.id);
    requireChoosing(i, now);
    if (i.requests.some((r) => !r.done && !r.with_booking)) throw new ScheduleError("We are still working on your last message.");
    const mine = (time: TimeRange) => now.find((s) => s.status === "held" && s.starts_at.getTime() === time.start.getTime());
    await t.query("update interview_slots set status = 'awaiting_interviewer' where id = any($1::uuid[])", [free.flatMap((time) => mine(time)?.id ?? [])]);
    // First, because a time they chose can overlap a suggestion they did not choose.
    await releaseSlots(t, i.id, ["held"]);
    let slot: Slot | undefined;
    for (const time of free) {
      // Someone else can book it between the look at the calendar and this moment.
      if (!mine(time) && !(await holdTimes(t, i, [time], 1, "awaiting_interviewer")).length) continue;
      slot = (await slotsOf(t, i.id)).find((s) => s.status === "awaiting_interviewer" && s.starts_at.getTime() === time.start.getTime());
      break;
    }
    if (!slot) {
      const asked: TimeRange[] = [];
      for (const time of toAsk) asked.push(...(await holdTimes(t, i, [time], 1, "awaiting_interviewer")));
      // Undone as a whole, so the suggested times are still held for them.
      if (!asked.length) refuseGone(times, zone);
      await askInterviewer(t, i, asked, zone, note, times);
      return i.id;
    }
    i.requests = [...i.requests, {
      ...newMessage("candidate", ""), done: true, picked: true, booked: slot.starts_at.toISOString(), proposed: times.map((time) => time.start.toISOString()),
      outcome: "Booked the earliest one that was free.",
    }];
    await saveRequests(t, i.id, i.requests);
    await t.query("update interviews set offered_at = coalesce(offered_at, now()), nudge_sent_at = null, flagged_at = null where id = $1", [i.id]);
    await book(t, i, slot.id, zone, note);
    return i.id;
  });
}

/**
 * None of the candidate's times work, so the interviewer picks some that do. `question` = the
 * request on their page, so an old tab cannot answer a newer one.
 */
export async function offerTimes(db: Db, token: string, starts: string[], question: string): Promise<string> {
  const found = await findInterview(db, "interviewer_token", token);
  if (!found) throw new ScheduleError(CLOSED);
  const times = readChoice(starts);
  if (found.status === "awaiting_candidate" && sameTimes(times, offerOf(found)?.proposed)) return found.id;
  requireQuestion(found, question);
  const open = await readOpenTimes(db, found, "interviewer");
  requireFree(times, open, found.interviewer_timezone);
  requireEnough(times, open);
  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    requireQuestion(i, question);
    await releaseSlots(t, i.id, ["held", "awaiting_interviewer"]);
    await reserve(t, i, times, "held", i.interviewer_timezone);
    await makeOffer(t, i, times, newMessage("interviewer", ""));
    return i.id;
  });
}

/**
 * The interviewer only works from 9 AM to 5 PM, so other evenings are no help. The candidate chooses again from
 * four new weeks of working hours, and a recruiter hears about it. When those have no free time, the recruiter calls.
 */
export async function refuseHours(db: Db, token: string, question: string): Promise<string> {
  const found = await findInterview(db, "interviewer_token", token);
  if (!found) throw new ScheduleError(CLOSED);
  // Without Google this stays unknown, and the candidate's page reads the calendar again.
  const open = await openTimes(db, { ...found, offered_at: new Date() }).catch(() => null);
  const none = open !== null && !open.soon.length && !open.later.length;
  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    // A second click on the same button.
    if (i.requests.some((r) => r.id === question && r.no_outside)) return i.id;
    requireQuestion(i, question);
    if (!outsideParts(questionOf(i).question!.proposed, i.interviewer_timezone).length) throw new ScheduleError(CHANGED);
    await releaseSlots(t, i.id, ["held", "awaiting_interviewer"]);
    await saveRequests(t, i.id, i.requests.map((r) => (r.id === question
      ? { ...r, no_outside: true, no_times: none, refused_at: new Date().toISOString(),
        outcome: `${i.interviewer_name} cannot do the hours you asked for. ${none ? "A recruiter will contact you to agree a time." : "Please choose again, or write to us."}` } : r)));
    // The four weeks start again. The last ones can be over by now.
    await t.query("update interviews set status = 'awaiting_candidate', offered_at = now(), nudge_sent_at = null, flagged_at = null where id = $1", [i.id]);
    await needPerson(t, i.id, `${i.interviewer_name} cannot do the hours ${i.candidate_name} asked for. ${none
      ? `No time in working hours is free in the next four weeks. Suggested: call ${i.candidate_name} and ${i.interviewer_name} to agree a time.`
      : `We asked ${i.candidate_name} to choose a time in working hours. Suggested: call them if they do not.`}`);
    return i.id;
  });
}

function requireQuestion(i: Interview, question: string) {
  if (i.status !== "awaiting_interviewer" || !inPipeline(i)) throw new ScheduleError(NOTHING_ASKED);
  const asked = questionOf(i).question;
  if (asked?.invite && !asked.refused_at) throw new ScheduleError(ANSWER_INVITE);
  if (asked?.id !== question) throw new ScheduleError(CHANGED);
  if (i.requests.some((r) => !r.done && r.from === "interviewer")) throw new ScheduleError("We are still working on your last message.");
}

/**
 * Asks to move a booked interview to another free time. The interviewer answers a calendar invite,
 * and the booked time is kept until they say Yes.
 */
export async function moveTime(db: Db, token: string, start: string, timezone: string | null, text = ""): Promise<string> {
  const note = clean(text);
  const found = await findInterview(db, "candidate_token", token);
  if (!found) throw new ScheduleError(CLOSED);
  const time = timeAt(start);
  const slots = await slotsOf(db, found.id);
  // A second click on the same button.
  if (slots.some((s) => s.starts_at.getTime() === time.start.getTime() && (s.status === "confirmed" || (s.status === "awaiting_interviewer" && isInvited(found, s.id)))))
    return found.id;
  requireMove(found, slots);
  requireNothingAsked(found, slots);
  if (!isOpen(time, await readOpenTimes(db, found))) throw new ScheduleError(GONE);

  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    const current = await slotsOf(t, i.id);
    requireMove(i, current);
    requireNothingAsked(i, current);
    if (i.requests.filter((r) => r.invite).length >= MAX_INVITES) throw new ScheduleError("Please contact the recruiting team by email to arrange a time.");
    if (!(await holdTimes(t, i, [time], 1, "awaiting_interviewer")).length) throw new ScheduleError(GONE);
    const [{ id: slotId }] = await t.query<{ id: string }>(
      "select id from interview_slots where interview_id = $1 and starts_at = $2 and status = 'awaiting_interviewer'", [i.id, time.start]);
    const zone = timezone && isTimezone(timezone) ? timezone : (i.candidate_timezone ?? i.interviewer_timezone);
    await saveRequests(t, i.id, [...i.requests, ...noteFor(i, note), {
      ...newMessage("candidate", ""), done: true, proposed: [time.start.toISOString()], invite: slotId, tell_recruiter: true,
      outcome: `We asked ${i.interviewer_name} to confirm ${formatTime(time.start, zone)}. You will get a calendar invite when they do. Until then, your interview stays at the time below.`,
    }]);
    await t.query("update interviews set candidate_timezone = $2 where id = $1", [i.id, zone]);
    await needPerson(t, i.id, null);
    return i.id;
  });
}

/**
 * The interviewer cannot make a booked interview any more and gives other times. They will not be
 * there, so the booking ends now. The candidate chooses one of the new times and it is booked at once.
 */
export async function giveUpTime(db: Db, token: string, starts: string[], slotId: string): Promise<string> {
  const found = await findInterview(db, "interviewer_token", token);
  if (!found) throw new ScheduleError(CLOSED);
  const times = readChoice(starts);
  // A second click on the same button.
  if (found.status === "awaiting_candidate" && sameTimes(times, offerOf(found)?.proposed)) return found.id;
  requireGiveUp(found, await slotsOf(db, found.id), slotId);
  const open = await readOpenTimes(db, found, "interviewer");
  requireFree(times, open, found.interviewer_timezone);
  requireEnough(times, open);
  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    const booked = requireGiveUp(i, await slotsOf(t, i.id), slotId);
    // A wish of the candidate to move is answered by these times.
    i.requests = i.requests.map((r) => (r.invite && !r.refused_at ? { ...r, outcome: `${i.interviewer_name} sent other times instead.` } : r));
    await leaveBooked(t, i, booked);
    await releaseSlots(t, i.id, ["held", "awaiting_interviewer"]);
    await reserve(t, i, times, "held", i.interviewer_timezone);
    await makeOffer(t, i, times, { ...newMessage("interviewer", ""), gave_up: booked.starts_at.toISOString(), tell_recruiter: true });
    await t.query("update interviews set candidate_rsvp = 'needs_action' where id = $1", [i.id]);
    return i.id;
  });
}

/** `slotId` = the time on their page. An old tab must not give up a newer booking. */
function requireGiveUp(i: Interview, slots: Slot[], slotId: string): Slot {
  const booked = slots.find((s) => s.status === "confirmed");
  if (i.status !== "confirmed" || !booked || !inPipeline(i)) throw new ScheduleError(NOTHING_ASKED);
  if (booked.id !== slotId) throw new ScheduleError(CHANGED);
  const problem = giveUpProblem(i, booked);
  if (problem) throw new ScheduleError(problem);
  return booked;
}

/** The candidate no longer wants the job. Everything is freed at once, and `settle` tells the others. */
export async function withdrawApplication(db: Db, token: string, text: string): Promise<string> {
  const reason = clean(text);
  const found = await findInterview(db, "candidate_token", token);
  if (!found) throw new ScheduleError(CLOSED);
  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    // A second click on the same button.
    if (i.application_status === "withdrawn") return i.id;
    if (!ACTIVE.includes(i.status) || !inPipeline(i)) throw new ScheduleError(CLOSED);
    const booked = (await slotsOf(t, i.id)).find((s) => s.status === "confirmed");
    if (booked && booked.starts_at <= new Date()) throw new ScheduleError("The interview has already started. Please reply to one of our emails instead.");
    await releaseSlots(t, i.id, ["held", "awaiting_interviewer", "confirmed"]);
    await saveRequests(t, i.id, [...i.requests.map((r) => ({ ...r, done: true, needs_person: null })), {
      ...newMessage("candidate", reason), done: true, withdrew: true, outcome: "Withdrew the application.",
      ...(booked && { gave_up: booked.starts_at.toISOString() }),
    }]);
    await t.query("update interviews set status = 'cancelled', attention = null, attention_at = null where id = $1", [i.id]);
    await transition(t, {
      applicationId: i.application_id, to: "withdrawn",
      actor: { type: "candidate", name: i.candidate_name }, reason: reason || "Withdrew from the interview page",
    });
    return i.id;
  });
}

/** The call settled messages about when they can meet. Anything else stays open until a recruiter marks it as handled, also a message that Claude never read. */
const aboutTimes = (r: TimeRequest) =>
  !r.with_booking && ["times", "busy", "place"].includes(r.reading?.kind ?? "");

/** A recruiter called the candidate and they agreed this time. `day` and `time` are on the interviewer's clock. */
export async function bookByPhone(db: Db, interviewId: string, day: string, time: string): Promise<string> {
  const found = await findInterview(db, "id", interviewId);
  if (!found) throw new ScheduleError(CLOSED);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const start = valid && !Number.isNaN(Date.parse(day)) ? atClock(day, Number(time.slice(0, 2)) * 60 + Number(time.slice(3)), found.interviewer_timezone) : null;
  if (!start) throw new ScheduleError("Enter the day and the time you agreed.");
  if (start <= new Date()) throw new ScheduleError("This time has passed.");
  const agreed = timeAt(start);
  const slots = await slotsOf(db, found.id);
  requireOpen(found);
  // Any time that was agreed is fine, also in the evening. It only has to be free.
  const probe: Slot = { id: "", starts_at: agreed.start, ends_at: agreed.end, status: "held", hold_event_id: null };
  if ((await clashingSlots(found, [probe], slots).catch(unread(found))).size)
    throw new ScheduleError(`${found.interviewer_name} has something else on the calendar at that time.`);
  return db.tx(async (t) => {
    const i = await lockInterview(t, found.id);
    requireOpen(i);
    await releaseSlots(t, i.id, ["held", "awaiting_interviewer"]);
    await reserve(t, i, [agreed], "held", i.interviewer_timezone);
    const slot = (await slotsOf(t, i.id)).find((s) => s.status === "held")!;
    await recordAction(t, i, "", `Booked ${formatTime(agreed.start, i.interviewer_timezone)}, as agreed by phone.`, { by_phone: agreed.start.toISOString() }, (r) => !aboutTimes(r));
    await book(t, (await findInterview(t, "id", i.id))!, slot.id, null);
    return i.id;
  });
}

/** They have to be choosing their first time now, from the calendar. */
function requireChoosing(i: Interview, slots: Slot[]) {
  requireOpen(i);
  requireNothingAsked(i, slots);
  if (offerOf(i)) throw new ScheduleError(`${i.interviewer_name} sent other times. Reload the page to choose one.`);
}

/** Only a booked interview can move, and only while that is still allowed. */
function requireMove(i: Interview, slots: Slot[]) {
  const booked = slots.find((s) => s.status === "confirmed");
  if (i.status !== "confirmed" || !booked || !inPipeline(i)) throw new ScheduleError(CLOSED);
  const problem = moveProblem(i, booked);
  if (problem) throw new ScheduleError(problem);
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

/** Written messages only. A choice of times needs an answer or a recruiter before the next one, so it limits itself. */
function limitMessages(i: Interview, from: "candidate" | "interviewer") {
  if (i.requests.filter((r) => r.from === from && r.text && !r.with_booking).length >= MAX_MESSAGES)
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
    // Whoever answers here still has to leave the other one time to notice.
    const notice = { candidate_token: config.scheduling.noticeHours, interviewer_token: config.scheduling.confirmHours, id: 0 }[key];
    const [slot] = await t.query<{ status: Slot["status"]; starts_at: Date; upcoming: boolean }>(
      "select status, starts_at, starts_at > now() + make_interval(hours => $3) as upcoming from interview_slots where id::text = $1 and interview_id = $2",
      [slotId, i.id, notice],
    );
    // A second click on the same button.
    if (i.status === "confirmed" && slot?.status === "confirmed") return i.id;
    // The interviewer said Yes to a later time for someone who already has a booking.
    const booked = key === "id" && i.status === "confirmed" && inPipeline(i) ? (await slotsOf(t, i.id)).find((s) => s.status === "confirmed") : undefined;
    if (!booked) requireOpen(i);
    else if (booked.starts_at <= new Date()) throw new ScheduleError("The interview has already started.");
    if (key === "candidate_token") {
      requireNothingAsked(i, await slotsOf(t, i.id));
      if (!offerOf(i)) throw new ScheduleError(`Choose at least ${config.scheduling.minChoices} times, so ${i.interviewer_name} can confirm one.`);
    }
    if (!slot || slot.status !== from || !slot.upcoming) throw new ScheduleError(GONE);
    if (key === "interviewer_token" && isInvited(i, slotId)) throw new ScheduleError(ANSWER_INVITE);
    if (booked) await leaveBooked(t, i, booked);
    if (key === "interviewer_token") {
      const { question } = questionOf(i);
      const approved = { start: slot.starts_at.toISOString(), at: new Date().toISOString() };
      i.requests = i.requests.map((r) => (r.picked && r.id === question?.id ? { ...r, approved } : r));
      await saveRequests(t, i.id, i.requests);
    }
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

/**
 * The interviewer writes when they can instead of picking times. `seen` = the times on the page
 * they answered from. An old tab must not decline newer times.
 */
export async function declineTimes(db: Db, token: string, reason: string, seen: string[]): Promise<string> {
  const message = clean(reason);
  if (!message) throw new ScheduleError("Write which days and times work for you, or pick times on the calendar.");
  return addMessage(db, "interviewer_token", token, message, async (t, i) => {
    const { question } = questionOf(i);
    if (i.status !== "awaiting_interviewer" || !question) throw new ScheduleError(NOTHING_ASKED);
    requireQuestion(i, question.id);
    const asked = await t.query<{ id: string }>(
      "select id from interview_slots where interview_id = $1 and status = 'awaiting_interviewer' and starts_at > now() + make_interval(hours => $2)",
      [i.id, config.scheduling.confirmHours],
    );
    if (!asked.every(({ id }) => seen.includes(id))) throw new ScheduleError(CHANGED);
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
