import { stepsOf } from "@/features/interview/steps";
import { calendar } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import { getDb, type Db } from "@/lib/db";
import { deliver, unsure } from "./deliver";
import { formatTime, hoursFromNow } from "./availability";
import { approvalEmail, notetakerNotice, offeredEmail, offerEmail, refusedEmail } from "./emails";
import { canForget, googleId, homeOf, idOf, interviewKey, inviteKey, isInterview, isInvited, isPlaced, pendingId } from "./events";
import { holdOptions } from "./holds";
import { answerRequests } from "./requests";
import { askedWith, findInterview, flagQuestion, lockInterview, needPerson, offerOf, questionOf, releaseSlots, RETRYING, saveRequests, slotsOf, type Interview } from "./store";

/**
 * Brings Google Calendar and email in line with the database. Every step checks whether it was
 * already done, so this can stop anywhere and run again. Never throws: a failure is shown to the
 * recruiter and the timed job retries it.
 */
export async function settle(interviewId: string): Promise<boolean> {
  const db = await getDb();
  try {
    // Again when a time passed while Google was answering.
    for (let round = 0, finished = false; !finished && round < 3; round++) {
      await dropUnsentPastTimes(db, interviewId);
      // Before the search, or times that were just freed would still look busy to it.
      const before = await findInterview(db, "id", interviewId);
      if (before && before.status !== "confirmed") await removeHolds(db, before);
      await answerRequests(db, interviewId);
      finished = await advance(db, interviewId);
    }
    const after = await findInterview(db, "id", interviewId);
    if (after?.attention?.startsWith(RETRYING)) await needPerson(db, interviewId, null);
    return true;
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 200);
    console.error(`Scheduling step failed for interview ${interviewId}: ${reason}`);
    // It may cover the notice of an open message, because the profile shows those as well.
    await db.query(
      `update interviews set attention = $2, attention_at = now() where id = $1 and (attention is null
         or exists (select 1 from jsonb_array_elements(requests) r where r->>'needs_person' = attention))`,
      [interviewId, `${RETRYING}: ${reason}`],
    );
    return false;
  }
}

/** Google can be down for days. Times that came too close before the first email are replaced, never sent. */
async function dropUnsentPastTimes(db: Db, id: string) {
  await db.tx(async (t) => {
    const i = await lockInterview(t, id);
    if (i.status !== "awaiting_candidate" || i.offered_at || i.flagged_at) return;
    const held = (await slotsOf(t, id)).filter((s) => s.status === "held");
    const soonest = hoursFromNow(config.scheduling.noticeHours);
    const upcoming = held.filter((s) => s.starts_at > soonest);
    if (upcoming.length === held.length) return;
    // Too few left to be a choice: free them all, and `advance` holds a full set.
    if (upcoming.length < config.scheduling.minOptions) await releaseSlots(t, id, ["held"]);
    else
      await t.query(
        "update interview_slots set status = 'released' where interview_id = $1 and status = 'held' and starts_at <= $2", [id, soonest],
      );
  });
}

/** False when the first options have to be checked again before they are sent. */
async function advance(db: Db, id: string): Promise<boolean> {
  let i = await findInterview(db, "id", id);
  if (!i) return true;
  // `flagged_at` without `offered_at`: a recruiter was told that the first email is uncertain.
  if (i.status === "awaiting_candidate" && !i.offered_at && !i.flagged_at) await holdOptions(db, i);

  await addHolds(db, i);
  i = (await findInterview(db, "id", id))!;
  const slots = await slotsOf(db, id);

  if (i.status === "awaiting_candidate" && !i.offered_at && !i.flagged_at) {
    const held = slots.filter((s) => s.status === "held");
    if (held.some((s) => s.starts_at <= hoursFromNow(config.scheduling.noticeHours))) return false;
    if (held.length) {
      const result = await deliver(db, {
        ...offerEmail(i),
        to: i.candidate_email, dedupeKey: `offer:${held[0].id}`, applicationId: i.application_id,
      });
      if (result === "sent") {
        await db.query("update interviews set offered_at = now() where id = $1 and offered_at is null", [id]);
        await needPerson(db, id, null);
      }
      if (result === "stuck") {
        await db.query("update interviews set flagged_at = now() where id = $1", [id]);
        await needPerson(db, id, unsure(i.candidate_name));
      }
    }
  }
  if (i.status === "awaiting_interviewer") {
    const asked = slots.filter((s) => s.status === "awaiting_interviewer");
    const quote = askedWith(i);
    // One email per question, however many of its times are left.
    const { question } = questionOf(i);
    // An invite is answered in Google Calendar. `addHolds` sends it.
    if (asked.length && question && !question.invite) {
      const result = await deliver(db, {
        ...approvalEmail(i, asked.map((s) => s.starts_at), quote),
        to: i.interviewer_email, dedupeKey: `approve:${question.id}`, applicationId: i.application_id,
      });
      if (result === "stuck") await flagQuestion(db, id, question.id, unsure(i.interviewer_name));
    }
  }
  await tellAboutRefusal(db, i);
  await tellAboutOffer(db, i);
  if (i.status === "confirmed" && !isPlaced(i.calendar_event_id)) await sendInvite(db, i);
  if (i.status === "cancelled" && i.calendar_event_id) await removeEvent(db, i);
  // Last, so a time is never free on the calendar before the invite is on it.
  await removeHolds(db, i);
  return true;
}

/** The interviewer said no in the calendar invite. */
async function tellAboutRefusal(db: Db, i: Interview) {
  const request = i.requests.findLast((r) => r.refused_at);
  if (!request || request.told || !["awaiting_candidate", "confirmed"].includes(i.status)) return;
  const booked = (await slotsOf(db, i.id)).find((s) => s.status === "confirmed");
  const time = formatTime(new Date(request.proposed[0]), i.candidate_timezone ?? i.interviewer_timezone);
  const result = await deliver(db, {
    ...refusedEmail(i, time, booked && formatTime(booked.starts_at, i.candidate_timezone ?? i.interviewer_timezone)), to: i.candidate_email, dedupeKey: `refused:${request.id}`, applicationId: i.application_id,
  });
  if (result === "sending") return;
  await db.tx(async (t) => {
    const now = await lockInterview(t, i.id);
    await saveRequests(t, i.id, now.requests.map((r) => (r.id === request.id ? { ...r, told: true } : r)));
    if (result === "stuck") await needPerson(t, i.id, unsure(i.candidate_name));
  });
}

/** The interviewer gave times of their own, so the candidate chooses one of those. */
async function tellAboutOffer(db: Db, i: Interview) {
  const offer = offerOf(i);
  if (!offer || offer.told || i.status !== "awaiting_candidate") return;
  const held = (await slotsOf(db, i.id)).filter((s) => s.status === "held");
  if (!held.length) return;
  const result = await deliver(db, {
    ...offeredEmail(i, held.map((s) => s.starts_at)), to: i.candidate_email, dedupeKey: `offered:${offer.id}`, applicationId: i.application_id,
  });
  if (result === "sending") return;
  await db.tx(async (t) => {
    const now = await lockInterview(t, i.id);
    await saveRequests(t, i.id, now.requests.map((r) => (r.id === offer.id ? { ...r, told: true } : r)));
    if (result === "stuck") await needPerson(t, i.id, unsure(i.candidate_name));
  });
}

async function addHolds(db: Db, i: Interview) {
  const slots = await slotsOf(db, i.id);
  const booked = slots.find((s) => s.status === "confirmed");
  for (const slot of slots) {
    if (!["held", "awaiting_interviewer"].includes(slot.status) || isPlaced(slot.hold_event_id)) continue;
    const invited = isInvited(i, slot.id);
    const key = invited ? inviteKey(slot.id) : `hold:${slot.id}`;
    if (!(await claimHold(db, slot.id, pendingId(key)))) continue;
    const time = { key, start: slot.starts_at, end: slot.ends_at };
    const eventId = invited
      ? (await calendar().createInterview(null, {
          ...time,
          title: `Please confirm: interview with ${i.candidate_name}, ${i.job_title}`,
          description:
            booked
              ? `${i.candidate_name} would like to move the interview here from ${formatTime(booked.starts_at, i.interviewer_timezone)}.\n\n` +
                "Answer Yes to move it. The candidate is then added to this event and the earlier one is cancelled. Answer No and nothing changes."
              : `${i.candidate_name} chose this time.\n\n` +
                "Answer Yes to book it. The candidate is then added to this event. Answer No and they will be asked to choose again.",
          attendees: [{ email: i.interviewer_email }],
        })).eventId
      : await calendar().createHold(i.calendar_id, { ...time, title: `Hold: interview with ${i.candidate_name} (${i.job_title})` });
    // Saved even if the slot was released meanwhile, so `removeHolds` can find it.
    await db.query("update interview_slots set hold_event_id = $2 where id = $1", [slot.id, eventId]);
  }
}

/** False when the slot was released a moment ago, so no event is made for it. */
async function claimHold(db: Db, slotId: string, id: string) {
  const claimed = await db.query(
    "update interview_slots set hold_event_id = $2 where id = $1 and status in ('held', 'awaiting_interviewer') and (hold_event_id is null or starts_with(hold_event_id, 'pending:')) returning id",
    [slotId, id],
  );
  return claimed.length > 0;
}

async function removeHolds(db: Db, i: Interview) {
  for (const slot of await slotsOf(db, i.id)) {
    if (!slot.hold_event_id || !["released", "confirmed"].includes(slot.status)) continue;
    const invited = isInvited(i, slot.id);
    // This one becomes the interview itself. See `sendInvite`.
    if (invited && slot.status === "confirmed") continue;
    await calendar().deleteEvent(homeOf(i, slot.hold_event_id), googleId(slot.hold_event_id),
      // Guests hear about an invite that is cancelled, also when their interview moved to another time.
      (invited || isInterview(slot.id, slot.hold_event_id)) && slot.ends_at > new Date());
    // Only if nothing new was saved meanwhile. Otherwise the timed job deletes once more.
    if (canForget(slot.hold_event_id))
      await db.query("update interview_slots set hold_event_id = null where id = $1 and hold_event_id = $2", [slot.id, slot.hold_event_id]);
  }
}

async function sendInvite(db: Db, i: Interview) {
  const slot = (await slotsOf(db, i.id)).find((s) => s.status === "confirmed");
  if (!slot) return;
  const movedFrom = i.requests.findLast((r) => r.moved_from)?.moved_from;
  // They may have refused before they moved the interview to this time.
  const refused = Boolean((await stepsOf(db, i.id)).no_recording);
  const text = {
    title: `Niural interview: ${i.candidate_name}, ${i.job_title}`,
    description: [
      `Video interview for the ${i.job_title} role with ${i.interviewer_name}.\n\n` +
      (movedFrom ? `This is a new time. It replaces ${formatTime(new Date(movedFrom), i.candidate_timezone ?? i.interviewer_timezone)}.\n\n` : "") +
      "Please answer Yes to this invite. To change the time, use the link in the email where you chose it.",
      ...notetakerNotice("You can turn it off with the same link.", refused),
    ].join("\n\n"),
  };
  // The interviewer already said Yes to this event, so the candidate joins it.
  if (isInvited(i, slot.id) && isPlaced(slot.hold_event_id)) {
    const id = slot.hold_event_id;
    const { meetLink } = await calendar().addGuest(homeOf(i, id), id, { email: i.candidate_email, ...text });
    const status = await db.tx(async (t) => {
      await lockInterview(t, i.id);
      const [still] = await t.query("select 1 from interview_slots where id = $1 and hold_event_id = $2", [slot.id, id]);
      // Another process finished this step, and the interview may have moved on since.
      if (!still) return null;
      const [saved] = await t.query<{ status: string }>(
        "update interviews set calendar_event_id = $2, meet_link = $3 where id = $1 returning status", [i.id, id, meetLink],
      );
      await t.query("update interview_slots set hold_event_id = null where id = $1", [slot.id]);
      return saved.status;
    });
    if (status === "cancelled") await removeEvent(db, { ...i, calendar_event_id: id });
    return;
  }
  const key = interviewKey(slot.id);
  const [claimed] = await db.query(
    "update interviews set calendar_event_id = $2 where id = $1 and status = 'confirmed' and (calendar_event_id is null or starts_with(calendar_event_id, 'pending:')) and exists (select 1 from interview_slots where id = $3 and status = 'confirmed') returning id", [i.id, pendingId(key), slot.id],
  );
  if (!claimed) return;
  const { eventId, meetLink } = await calendar().createInterview(i.calendar_id, {
    key,
    ...text,
    start: slot.starts_at,
    end: slot.ends_at,
    // The interviewer confirmed this time, so they are down as Yes. The candidate's own Yes shows they saw it.
    attendees: [{ email: i.candidate_email }, { email: i.interviewer_email, accepted: true }],
  });
  const [saved] = await db.query<{ status: string }>(
    "update interviews set calendar_event_id = $2, meet_link = $3 where id = $1 and right(calendar_event_id, 40) = $4 returning status",
    [i.id, eventId, meetLink, idOf(key)],
  );
  // Another process saved it first, and the interview was then moved. This event is for the old time.
  if (!saved) await calendar().deleteEvent(i.calendar_id, eventId, true);
  // Cancelled while Google was answering.
  if (saved?.status === "cancelled") await removeEvent(db, { ...i, calendar_event_id: eventId });
}

async function removeEvent(db: Db, i: Interview) {
  const upcoming = (await slotsOf(db, i.id)).some((s) => s.ends_at > new Date());
  await calendar().deleteEvent(homeOf(i, i.calendar_event_id!), googleId(i.calendar_event_id!), upcoming);
  if (canForget(i.calendar_event_id!))
    await db.query("update interviews set calendar_event_id = null, meet_link = null where id = $1 and calendar_event_id = $2", [i.id, i.calendar_event_id]);
}
