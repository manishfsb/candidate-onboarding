import type { TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { allowed, awake, clocksDiffer, formatTime, HOURS, overlaps, type Limits } from "./availability";
import { deliver, unsure } from "./deliver";
import { fitsEmail } from "./emails";
import { findTimes, holdTimes } from "./holds";
import { readMessage, type Kind, type Reading } from "./reading";
import {
  findInterview, lockInterview, needPerson, releaseSlots, saveRequests, slotsOf, type Interview, type TimeRequest,
} from "./store";
import { zonePlace } from "./zones";

/** Handles messages about times, from candidates and from interviewers who declined. */

const MAX_DECLINES = 3;
const MAX_PROPOSED = 3;

const FOR_A_PERSON: Record<Exclude<Kind, "times" | "busy" | "place">, string> = {
  withdraw: "wants to withdraw. Suggested: confirm with them, then reject the application with a note",
  question: "asked a question. Suggested: answer by email",
  accommodation: "needs an adjustment for the interview. Suggested: agree with them what to arrange before the interview",
  unclear: "sent a message the app could not turn into times. Suggested: reply and ask for days and hours",
};
const AFTER_BOOKING = "wrote after the interview was booked. Suggested: reply, and cancel the interview if they need another time";
const NOTE = "added a note when choosing a time. Suggested: read it, and reply if they need something";
const UNSURE_LIMIT = "declined with a reason the app was not sure about. Suggested: ask which times suit them";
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
  const toPerson = (reason: string, changes: Changes = {}) =>
    finish(db, i.id, request.id, {
      attention: `${who} ${reason}.`,
      changes: { outcome: request.from === "candidate" ? PERSON_WILL_ANSWER : "Passed to the recruiter.", ...changes },
      open: request.from === "candidate",
    });
  const booked = i.status === "confirmed";
  if (booked && !request.before_booking && !request.with_booking) return toPerson(AFTER_BOOKING);

  let reading: Reading | null = request.reading;
  let found: Changes = {};
  if (request.text && !reading) {
    try {
      const timezone = request.from === "candidate" ? (i.candidate_timezone ?? i.interviewer_timezone) : i.interviewer_timezone;
      const declined = request.from === "interviewer" ? i.requests.findLast((r) => r.proposed.length)?.proposed.map((iso) => new Date(iso)) : [];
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
    // "Busy" from an interviewer is a clear no without limits, so the next best time is tried.
    // Anything less clear is not: it may be a limit, and the next time could break it.
    const plainNo = request.from === "interviewer" && reading.kind === "busy" && !reading.problem;
    const kind = reading.problem || reading.kind === "busy" || reading.kind === "place" ? "unclear" : reading.kind;
    // They only said where they were, and then found a time after all.
    const settled = booked && reading.kind === "place" && !reading.problem;
    if (kind !== "times" && !plainNo && !settled)
      return toPerson(request.from === "interviewer" && kind === "unclear" ? UNSURE_LIMIT : FOR_A_PERSON[kind], found);
  }
  // They asked for another time, then booked one. Nothing is left to answer.
  if (booked) return finish(db, i.id, request.id, { attention: undefined, changes: found });

  const current: TimeRequest = { ...request, ...found };
  const requests = i.requests.map((r) => (r.id === request.id ? current : r));
  const start = requests.findLastIndex((r) => r.from === "candidate" && r.reading?.limits);
  const asked = requests.slice(Math.max(start, 0));
  const theirs = asked[0]?.from === "candidate" ? asked[0].reading?.limits : null;
  const limits = [...asked.flatMap((r) => (r.reading?.limits ? [r.reading.limits] : [])), ...(theirs ? [awake(theirs)] : [])];

  if (request.from === "candidate" && (await offerFittingTime(db, i, current, limits))) return;
  if (asked.filter((r) => r.from === "interviewer").length >= MAX_DECLINES)
    return toPerson(`declined ${MAX_DECLINES} times. Suggested: agree a time with them directly`, found);

  const refused = asked.flatMap((r) => r.proposed).map(slotAt);
  const search = async (hours?: typeof HOURS.wide) =>
    (await findTimes(i, HOURS.requestDays, limits, HOURS.requestStep, hours)).filter((time) => !refused.some((r) => overlaps(r, time)));
  let times = await search();
  // 8 AM in Nepal is the evening in New York. The interviewer sees that and can say no.
  if (!times.length && theirs && clocksDiffer(theirs.timezone, i.interviewer_timezone)) times = await search(HOURS.wide);
  await propose(db, i, current, times);
}

const slotAt = (iso: string): TimeRange => {
  const start = new Date(iso);
  return { start, end: new Date(start.getTime() + config.scheduling.slotMinutes * 60_000) };
};

/** The page keeps their message in the box, so they only add the hours. A recruiter sees it in case they do not. */
async function askForHours(db: Db, i: Interview, request: TimeRequest, { place }: Reading, found: Changes) {
  const where = place ? ` in ${zonePlace(place)}` : "";
  await finish(db, i.id, request.id, {
    attention: `${i.candidate_name} found no time that suits their time zone${place ? ` (${zonePlace(place)})` : ""} and named no hours. The page asks them for hours. Suggested: email them if they do not answer.`,
    timezone: place,
    changes: { ...found, outcome: `Thanks. Which days and hours${where} work for you? Add them to your message under “Something else?” and send it again.` },
  });
}

/** When one of the held options already fits, nobody has to approve anything. */
async function offerFittingTime(db: Db, i: Interview, request: TimeRequest, limits: Limits[]): Promise<boolean> {
  const fitting = (await slotsOf(db, i.id)).filter(
    (s) => s.status === "held" && s.starts_at > new Date() && limits.every((l) => allowed({ start: s.starts_at, end: s.ends_at }, l)),
  );
  if (!fitting.length) return false;
  const timezone = limits[0]?.timezone ?? i.interviewer_timezone;
  // Sent before the message is marked as answered. The key stops a second copy.
  const result = await deliver(db, {
    ...fitsEmail({ ...i, candidate_timezone: timezone }, fitting.map((s) => s.starts_at)),
    to: i.candidate_email, dedupeKey: `fits:${request.id}`, applicationId: i.application_id,
  });
  // Another process is on it. The answer also appears on the candidate's page.
  if (result === "sending") throw new Error("An email is still being sent");
  await finish(db, i.id, request.id, {
    attention: result === "stuck" ? unsure(i.candidate_name) : null,
    timezone,
    changes: { ...request, outcome: `We already hold a time that fits: ${fitting.map((s) => formatTime(s.starts_at, timezone)).join("; ")}. Choose it on this page.` },
  });
  return true;
}

/** Holds the best matching times and asks the interviewer about them. The first options stay held. */
async function propose(db: Db, i: Interview, request: TimeRequest, times: TimeRange[]) {
  await db.tx(async (t) => {
    const now = await lockInterview(t, i.id);
    if (now.requests.find((r) => r.id === request.id)?.done) return;
    if (!["awaiting_candidate", "awaiting_interviewer"].includes(now.status)) {
      await record(t, now, request.id, { ...request, done: true });
      return;
    }
    const held = await holdTimes(t, now, times, MAX_PROPOSED, "awaiting_interviewer");
    const timezone = request.from === "candidate" ? request.reading?.limits?.timezone : undefined;
    if (held.length) {
      await record(t, now, request.id, {
        ...request, done: true, proposed: held.map((h) => h.start.toISOString()),
        outcome: `Asked ${i.interviewer_name} about ${held.map((h) => formatTime(h.start, timezone ?? now.candidate_timezone ?? i.interviewer_timezone)).join("; ")}.`,
      });
      await needPerson(t, i.id, null);
    } else {
      await record(t, now, request.id, {
        ...request, done: true,
        outcome: "We could not find a free time that matches. A recruiter will get back to you.",
      });
      await needPerson(t, i.id, `No free time in the next ${HOURS.requestDays} business days matches what was asked for. Suggested: agree a time with ${i.candidate_name} and ${i.interviewer_name}.`);
    }
    await t.query(
      "update interviews set status = $2, candidate_timezone = coalesce($3, candidate_timezone) where id = $1",
      [i.id, held.length ? "awaiting_interviewer" : "awaiting_candidate", timezone ?? null],
    );
  });
}

async function finish(
  db: Db,
  interviewId: string,
  requestId: string,
  /** `attention` undefined = leave the current notice. `open` = a recruiter has to answer the message. */
  result: { attention: string | null | undefined; changes: Changes; timezone?: string; open?: boolean },
) {
  await db.tx(async (t) => {
    const now = await lockInterview(t, interviewId);
    const request = now.requests.find((r) => r.id === requestId);
    if (!request || request.done) return;
    await record(t, now, requestId, { ...result.changes, done: true, needs_person: (result.open && result.attention) || null });
    if (result.attention !== undefined) await needPerson(t, interviewId, result.attention);
    // A note does not touch the time that was sent with it.
    if (now.status === "awaiting_interviewer" && !request.with_booking) {
      await releaseSlots(t, interviewId, ["awaiting_interviewer"]);
      await t.query("update interviews set status = 'awaiting_candidate' where id = $1", [interviewId]);
    }
    if (result.timezone) await t.query("update interviews set candidate_timezone = $2 where id = $1", [interviewId, result.timezone]);
  });
}

async function record(t: Db, now: Interview, requestId: string, changes: Changes) {
  await saveRequests(t, now.id, now.requests.map((r) => (r.id === requestId ? { ...r, ...changes, id: r.id } : r)));
}
