import { calendar } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import { getDb, type Db } from "@/lib/db";
import { deliver, unsure } from "./deliver";
import { approvalEmail, offerEmail } from "./emails";
import { canForget, googleId, isPlaced, pendingId } from "./events";
import { holdOptions } from "./holds";
import { answerRequests } from "./requests";
import { findInterview, flagQuestion, lockInterview, needPerson, releaseSlots, RETRYING, slotsOf, type Interview } from "./store";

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

/** Google can be down for days. Times that passed before the first email are replaced, never sent. */
async function dropUnsentPastTimes(db: Db, id: string) {
  await db.tx(async (t) => {
    const i = await lockInterview(t, id);
    if (i.status !== "awaiting_candidate" || i.offered_at || i.flagged_at) return;
    const held = (await slotsOf(t, id)).filter((s) => s.status === "held");
    const upcoming = held.filter((s) => s.starts_at > new Date());
    if (upcoming.length === held.length) return;
    // Too few left to be a choice: free them all, and `advance` holds a full set.
    if (upcoming.length < config.scheduling.minOptions) await releaseSlots(t, id, ["held"]);
    else
      await t.query(
        "update interview_slots set status = 'released' where interview_id = $1 and status = 'held' and starts_at <= now()", [id],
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
    if (held.some((s) => s.starts_at <= new Date())) return false;
    if (held.length) {
      const result = await deliver(db, {
        ...offerEmail(i, held.map((s) => s.starts_at)),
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
    const quote = i.requests.findLast((r) => r.from === "candidate")?.text ?? null;
    // One email per question, however many of its times are left.
    const question = i.requests.findLast((r) => r.proposed.length);
    if (asked.length && question) {
      const result = await deliver(db, {
        ...approvalEmail(i, asked.map((s) => s.starts_at), quote),
        to: i.interviewer_email, dedupeKey: `approve:${question.id}`, applicationId: i.application_id,
      });
      if (result === "stuck") await flagQuestion(db, id, question.id, unsure(i.interviewer_name));
    }
  }
  if (i.status === "confirmed" && !isPlaced(i.calendar_event_id)) await sendInvite(db, i);
  if (i.status === "cancelled" && i.calendar_event_id) await removeEvent(db, i);
  // Last, so a time is never free on the calendar before the invite is on it.
  await removeHolds(db, i);
  return true;
}

async function addHolds(db: Db, i: Interview) {
  for (const slot of await slotsOf(db, i.id)) {
    if (!["held", "awaiting_interviewer"].includes(slot.status) || isPlaced(slot.hold_event_id)) continue;
    const key = `hold:${slot.id}`;
    if (!(await claimHold(db, slot.id, pendingId(key)))) continue;
    const eventId = await calendar().createHold(i.calendar_id, {
      key,
      title: `Hold: interview with ${i.candidate_name} (${i.job_title})`,
      start: slot.starts_at,
      end: slot.ends_at,
    });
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
    await calendar().deleteEvent(i.calendar_id, googleId(slot.hold_event_id));
    // Only if nothing new was saved meanwhile. Otherwise the timed job deletes once more.
    if (canForget(slot.hold_event_id))
      await db.query("update interview_slots set hold_event_id = null where id = $1 and hold_event_id = $2", [slot.id, slot.hold_event_id]);
  }
}

async function sendInvite(db: Db, i: Interview) {
  const slot = (await slotsOf(db, i.id)).find((s) => s.status === "confirmed");
  if (!slot) return;
  const key = `interview:${slot.id}`;
  const [claimed] = await db.query(
    "update interviews set calendar_event_id = $2 where id = $1 and status = 'confirmed' and (calendar_event_id is null or starts_with(calendar_event_id, 'pending:')) returning id", [i.id, pendingId(key)],
  );
  if (!claimed) return;
  const { eventId, meetLink } = await calendar().createInterview(i.calendar_id, {
    key,
    title: `Niural interview: ${i.candidate_name}, ${i.job_title}`,
    description:
      `Video interview for the ${i.job_title} role with ${i.interviewer_name}.\n\n` +
      "Please answer Yes to this invite. To change the time, use the link in the email where you chose it.",
    start: slot.starts_at,
    end: slot.ends_at,
    // The owner of the calendar is already on the event.
    attendees: i.calendar_id === i.interviewer_email ? [i.candidate_email] : [i.candidate_email, i.interviewer_email],
  });
  const [saved] = await db.query<{ status: string }>(
    "update interviews set calendar_event_id = $2, meet_link = $3 where id = $1 returning status",
    [i.id, eventId, meetLink],
  );
  // Cancelled while Google was answering.
  if (saved?.status === "cancelled") await removeEvent(db, { ...i, calendar_event_id: eventId });
}

async function removeEvent(db: Db, i: Interview) {
  const upcoming = (await slotsOf(db, i.id)).some((s) => s.ends_at > new Date());
  await calendar().deleteEvent(i.calendar_id, googleId(i.calendar_event_id!), upcoming);
  if (canForget(i.calendar_event_id!))
    await db.query("update interviews set calendar_event_id = null, meet_link = null where id = $1 and calendar_event_id = $2", [i.id, i.calendar_event_id]);
}
