import type { TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { allowed, awake, clocksDiffer, formatTime, HOURS, hoursFromNow, outsideHours, overlaps, timeAt } from "./availability";
import { findTimes, holdTimes } from "./holds";
import { makeOffer } from "./offered";
import { readMessage, type Kind, type Reading } from "./reading";
import {
  findInterview, lockInterview, mayAskOutside, needPerson, nightOf, offerOf, questionOf, refusedTimes, releaseSlots, saveRequests, slotsOf, SUPERSEDED, type Interview, type TimeRequest,
} from "./store";
import { zonePlace } from "./zones";

/** Handles messages about times, from candidates and from interviewers who cannot make them. */

const FOR_A_PERSON: Record<Exclude<Kind, "times" | "busy" | "place">, string> = {
  withdraw: "wants to withdraw. Suggested: confirm with them, then press “Withdrew” with a note",
  question: "asked a question. Suggested: answer by email",
  accommodation: "needs an adjustment for the interview. Suggested: agree with them what to arrange before the interview",
  unclear: "sent a message the app could not turn into times. Suggested: reply and ask for days and hours",
};
const AFTER_BOOKING = "wrote after the interview was booked. Suggested: reply, and cancel the interview if they need another time";
const NOTE = "added a note when choosing a time. Suggested: read it, and reply if they need something";
const UNSURE_LIMIT = "cannot make the times, and the app was not sure when they can. Suggested: ask which times suit them. They can still pick times on the page from their email";
const AFTER_OFFER = "wrote about the times the interviewer offered. Suggested: read it, then call them to agree a time";
export const PERSON_WILL_ANSWER = "Thanks. A recruiter will read your message and get back to you.";

type Changes = Partial<Omit<TimeRequest, "id">>;

/** Works through every unanswered message. A message stays unanswered if this stops half way. */
export async function answerRequests(db: Db, interviewId: string): Promise<void> {
  for (let guard = 0; guard < 10; guard++) {
    const i = await findInterview(db, "id", interviewId);
    const request = i?.requests.find((r) => !r.done);
    if (!i || !request || ["cancelled", "completed"].includes(i.status)) return;
    await answer(db, i, request);
  }
}

async function answer(db: Db, i: Interview, request: TimeRequest): Promise<void> {
  const who = request.from === "candidate" ? i.candidate_name : i.interviewer_name;
  const toPerson = (reason: string, changes: Changes = {}, stop = false) =>
    finish(db, i.id, request.id, {
      stop,
      attention: `${who} ${reason}.`,
      changes: { outcome: request.from === "candidate" ? PERSON_WILL_ANSWER : "Passed to the recruiter.", ...changes },
      open: request.from === "candidate",
    });
  const booked = i.status === "confirmed";
  if (booked && !request.before_booking && !request.with_booking) return toPerson(AFTER_BOOKING);
  // Both have named their times and nothing fits. A call settles that faster than more emails.
  if (!booked && request.from === "candidate" && !request.with_booking && offerOf(i)) return toPerson(AFTER_OFFER, {}, true);

  let reading: Reading | null = request.reading;
  let found: Changes = {};
  if (request.text && !reading) {
    try {
      const timezone = request.from === "candidate" ? (i.candidate_timezone ?? i.interviewer_timezone) : i.interviewer_timezone;
      const declined = request.from === "interviewer" ? questionOf(i).question?.proposed.map((iso) => new Date(iso)) : [];
      const result = await readMessage({ text: request.text, from: request.from === "interviewer" ? "interviewer" : "candidate", timezone, now: new Date(request.at), declined, withBooking: request.with_booking });
      reading = result.reading;
      found = { reading, model: result.model, is_mock: result.isMock };
    } catch (error) {
      console.error(`Could not read a message for interview ${i.id}:`, error instanceof Error ? error.message : error);
      return toPerson("sent a message that Claude could not read. Suggested: read it and reply");
    }
  }
  if (request.with_booking) {
    const kind = reading && !reading.problem ? reading.kind : "unclear";
    return toPerson(kind === "accommodation" || kind === "question" || kind === "withdraw" ? FOR_A_PERSON[kind] : NOTE, found);
  }
  if (reading?.kind === "place" && !reading.problem && request.from === "candidate" && !booked) return askForHours(db, i, request, reading, found);
  if (reading) {
    const kind = reading.problem || reading.kind === "busy" || reading.kind === "place" ? "unclear" : reading.kind;
    // They only said where they were, and then found a time after all.
    const settled = booked && reading.kind === "place" && !reading.problem;
    if (kind !== "times" && !settled)
      return toPerson(request.from === "interviewer" && kind === "unclear" ? UNSURE_LIMIT : FOR_A_PERSON[kind], found);
  }
  // They asked for another time, then booked one. Nothing is left to answer.
  if (booked) return finish(db, i.id, request.id, { attention: undefined, changes: found });

  const current: TimeRequest = { ...request, ...found };
  const own = reading?.limits;
  // An interviewer's times also have to suit what the candidate wrote.
  const theirs = request.from === "candidate" ? own : questionOf(i).question?.reading?.limits;
  const night = request.from === "interviewer" ? nightOf(i) : null;
  const limits = [...(own ? [own] : []), ...(theirs && theirs !== own ? [theirs] : []), ...(theirs ? [awake(theirs)] : []), ...(night ? [night] : [])];
  const refused = refusedTimes(i.requests).map(timeAt);
  // "I'm away on Thursday" is no yes to the other days, and these times are booked without asking them again.
  if (request.from === "interviewer" && !own?.ok.length) return toPerson(UNSURE_LIMIT, found);
  const { noticeHours, offerNoticeHours } = config.scheduling;
  const search = async (hours?: typeof HOURS.wide, within = limits) =>
    (await findTimes(i, HOURS.requestDays, within, HOURS.requestStep, hours, request.from === "candidate" ? noticeHours : offerNoticeHours))
      .filter((time) => !refused.some((r) => overlaps(r, time)));
  let times = await search();
  if (request.from === "interviewer") {
    // Only when they named such hours themselves: "after 6 PM" is outside working hours.
    if (!times.length) times = await search(HOURS.wide);
    // The candidate named evenings and the interviewer can do others. The candidate has not seen those: the calendar only shows working hours.
    if (!times.length && theirs && questionOf(i).question!.proposed.some((at) => outsideHours(new Date(at), i.interviewer_timezone)))
      times = (await search(HOURS.wide, [own!, { ...theirs, ok: [] }, awake(theirs)])).filter((time) => outsideHours(time.start, i.interviewer_timezone));
    return offerMatching(db, i, current, times);
  }
  // Suggested times that fit are asked about first. They are held, so the search above left them out.
  const fitting = (await slotsOf(db, i.id)).filter(
    (s) => s.status === "held" && s.starts_at >= hoursFromNow(noticeHours) && limits.every((l) => allowed({ start: s.starts_at, end: s.ends_at }, l)));
  // "After 6 PM", or 8 AM in Nepal, which is the evening in New York. The interviewer sees that and can say no.
  // Someone in the same time zone has to name hours: "any day next week" is no wish for an evening.
  const namedHours = theirs?.ok.some((w) => w.start || w.end);
  if (!times.length && !fitting.length && theirs && mayAskOutside(i) && (namedHours || clocksDiffer(theirs.timezone, i.interviewer_timezone))) times = await search(HOURS.wide);
  await propose(db, i, current, times, fitting.slice(0, config.scheduling.maxChoices).map((s) => s.id));
}

/** The page keeps their message in the box, so they only add the hours. A recruiter sees it in case they do not. */
async function askForHours(db: Db, i: Interview, request: TimeRequest, { place }: Reading, found: Changes) {
  const where = place ? ` in ${zonePlace(place)}` : "";
  await finish(db, i.id, request.id, {
    attention: `${i.candidate_name} found no time that suits their time zone${place ? ` (${zonePlace(place)})` : ""} and named no hours. The page asks them for hours. Suggested: email them if they do not answer.`,
    timezone: place,
    changes: { ...found, outcome: `Thanks. Which days and hours${where} work for you? Add them to your message under “Something else?” and send it again.` },
  });
}

/** Holds the best matching times and asks the interviewer about them. `fitting` = suggested times that match. */
async function propose(db: Db, i: Interview, request: TimeRequest, times: TimeRange[], fitting: string[]) {
  await db.tx(async (t) => {
    const now = await lockInterview(t, i.id);
    if (now.requests.find((r) => r.id === request.id)?.done) return;
    if (!["awaiting_candidate", "awaiting_interviewer"].includes(now.status)) {
      await record(t, now, request.id, { ...request, done: true });
      return;
    }
    await t.query("update interview_slots set status = 'awaiting_interviewer' where id = any($1::uuid[]) and status = 'held'", [fitting]);
    await holdTimes(t, now, times, config.scheduling.maxChoices - fitting.length, "awaiting_interviewer");
    const asked = (await slotsOf(t, i.id)).filter((s) => s.status === "awaiting_interviewer").map((s) => s.starts_at);
    const timezone = request.reading?.limits?.timezone;
    if (asked.length) {
      // The other suggestions do not suit them, so they are free for other candidates.
      await releaseSlots(t, i.id, ["held"]);
      await record(t, now, request.id, {
        ...request, done: true, proposed: asked.map((at) => at.toISOString()),
        outcome: `Asked ${i.interviewer_name} about ${asked.map((at) => formatTime(at, timezone ?? now.candidate_timezone ?? i.interviewer_timezone)).join("; ")}.`,
      });
      await needPerson(t, i.id, null);
    } else {
      await record(t, now, request.id, {
        ...request, done: true,
        outcome: "We could not find a free time that matches. A recruiter will get back to you.",
      });
      await needPerson(t, i.id, NOTHING_FREE(i));
    }
    await t.query(
      "update interviews set status = $2, candidate_timezone = coalesce($3, candidate_timezone), offered_at = coalesce(offered_at, now()), nudge_sent_at = null, flagged_at = null where id = $1",
      [i.id, asked.length ? "awaiting_interviewer" : "awaiting_candidate", timezone ?? null],
    );
  });
}

const NOTHING_FREE = (i: Interview) =>
  `No free time in the next ${HOURS.requestDays} business days matches what was asked for. Suggested: agree a time with ${i.candidate_name} and ${i.interviewer_name}.`;

/** The interviewer wrote when they can. Free times that match go to the candidate, like times they picked on the calendar. */
async function offerMatching(db: Db, i: Interview, request: TimeRequest, times: TimeRange[]) {
  await db.tx(async (t) => {
    const now = await lockInterview(t, i.id);
    if (now.requests.find((r) => r.id === request.id)?.done) return;
    // A recruiter started over meanwhile. It has to end here, or it would be read again and again.
    if (now.status !== "awaiting_interviewer") return record(t, now, request.id, { ...request, done: true, outcome: SUPERSEDED });
    await releaseSlots(t, i.id, ["held", "awaiting_interviewer"]);
    const held = await holdTimes(t, now, times, config.scheduling.maxChoices, "held");
    if (held.length) return makeOffer(t, now, held, request);
    await record(t, now, request.id, { ...request, done: true, outcome: "No free time matches. Passed to the recruiter." });
    await needPerson(t, i.id, NOTHING_FREE(i));
  });
}

async function finish(
  db: Db,
  interviewId: string,
  requestId: string,
  /** `attention` undefined = leave the current notice. `open` = a recruiter has to answer the message. `stop` = no more automatic emails. */
  result: { attention: string | null | undefined; changes: Changes; timezone?: string; open?: boolean; stop?: boolean },
) {
  await db.tx(async (t) => {
    const now = await lockInterview(t, interviewId);
    const request = now.requests.find((r) => r.id === requestId);
    if (!request || request.done) return;
    await record(t, now, requestId, { ...result.changes, done: true, needs_person: (result.open && result.attention) || null });
    if (result.attention !== undefined) await needPerson(t, interviewId, result.attention);
    // A note does not touch the times that were sent with it. After an interviewer's message, it is
    // still their turn: the page keeps asking them for times, and the candidate is not asked again.
    if (now.status === "awaiting_interviewer" && !request.with_booking && request.from === "candidate") {
      await releaseSlots(t, interviewId, ["awaiting_interviewer"]);
      await t.query("update interviews set status = 'awaiting_candidate' where id = $1", [interviewId]);
    }
    if (result.stop) await t.query("update interviews set flagged_at = coalesce(flagged_at, now()) where id = $1", [interviewId]);
    if (result.timezone) await t.query("update interviews set candidate_timezone = $2 where id = $1", [interviewId, result.timezone]);
  });
}

async function record(t: Db, now: Interview, requestId: string, changes: Changes) {
  await saveRequests(t, now.id, now.requests.map((r) => (r.id === requestId ? { ...r, ...changes, id: r.id } : r)));
}
