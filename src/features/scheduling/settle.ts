import { calendar } from "@/lib/adapters/calendar";
import { sendEmail } from "@/lib/adapters/messages";
import { getDb, type Db } from "@/lib/db";
import { approvalEmail, offerEmail } from "./emails";
import { holdOptions } from "./holds";
import { answerRequests } from "./requests";
import { findInterview, slotsOf, type Interview } from "./store";

const RETRYING = "The app could not finish a step and will try again";

/**
 * Brings Google Calendar and email in line with the database. Every step checks whether it was
 * already done, so this can stop anywhere and run again. Never throws: a failure is shown to the
 * recruiter and the timed job retries it.
 */
export async function settle(interviewId: string): Promise<boolean> {
  const db = await getDb();
  try {
    // First, or times that were just freed would still look busy to the search.
    const before = await findInterview(db, "id", interviewId);
    if (before && before.status !== "confirmed") await removeHolds(db, before);
    await answerRequests(db, interviewId);
    await advance(db, interviewId);
    await db.query(
      "update interviews set attention = null, attention_at = null where id = $1 and starts_with(attention, $2)",
      [interviewId, RETRYING],
    );
    return true;
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 200);
    console.error(`Scheduling step failed for interview ${interviewId}: ${reason}`);
    await db.query("update interviews set attention = $2, attention_at = now() where id = $1 and attention is null", [
      interviewId, `${RETRYING}: ${reason}`,
    ]);
    return false;
  }
}

async function advance(db: Db, id: string): Promise<void> {
  let i = await findInterview(db, "id", id);
  if (!i) return;
  if (i.status === "awaiting_candidate" && !i.offered_at) await holdOptions(db, i);

  await addHolds(db, i);
  i = (await findInterview(db, "id", id))!;
  const slots = await slotsOf(db, id);

  if (i.status === "awaiting_candidate" && !i.offered_at) {
    const held = slots.filter((s) => s.status === "held");
    if (held.length) {
      await sendEmail({
        ...offerEmail(i, held.map((s) => s.starts_at)),
        to: i.candidate_email, dedupeKey: `offer:${held[0].id}`, applicationId: i.application_id,
      });
      await db.query("update interviews set offered_at = now(), attention = null, attention_at = null where id = $1", [id]);
    }
  }
  if (i.status === "awaiting_interviewer") {
    const asked = slots.filter((s) => s.status === "awaiting_interviewer");
    const quote = i.requests.findLast((r) => r.from === "candidate")?.text ?? null;
    if (asked.length)
      await sendEmail({
        ...approvalEmail(i, asked.map((s) => s.starts_at), quote),
        to: i.interviewer_email, dedupeKey: `approve:${asked[0].id}`, applicationId: i.application_id,
      });
  }
  if (i.status === "confirmed" && !i.calendar_event_id) await sendInvite(db, i);
  if (i.status === "cancelled" && i.calendar_event_id) await removeEvent(db, i);
  // Last, so a time is never free on the calendar before the invite is on it.
  await removeHolds(db, i);
}

async function addHolds(db: Db, i: Interview) {
  for (const slot of await slotsOf(db, i.id)) {
    if (!["held", "awaiting_interviewer"].includes(slot.status) || slot.hold_event_id) continue;
    const eventId = await calendar().createHold(i.calendar_id, {
      key: `hold:${slot.id}`,
      title: `Hold: interview with ${i.candidate_name} (${i.job_title})`,
      start: slot.starts_at,
      end: slot.ends_at,
    });
    // Saved even if the slot was released meanwhile, so `removeHolds` can find it.
    await db.query("update interview_slots set hold_event_id = $2 where id = $1", [slot.id, eventId]);
  }
}

async function removeHolds(db: Db, i: Interview) {
  for (const slot of await slotsOf(db, i.id)) {
    if (!slot.hold_event_id || !["released", "confirmed"].includes(slot.status)) continue;
    await calendar().deleteEvent(i.calendar_id, slot.hold_event_id);
    await db.query("update interview_slots set hold_event_id = null where id = $1", [slot.id]);
  }
}

async function sendInvite(db: Db, i: Interview) {
  const slot = (await slotsOf(db, i.id)).find((s) => s.status === "confirmed");
  if (!slot) return;
  const { eventId, meetLink } = await calendar().createInterview(i.calendar_id, {
    key: `interview:${slot.id}`,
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
  await calendar().deleteEvent(i.calendar_id, i.calendar_event_id!, upcoming);
  await db.query("update interviews set calendar_event_id = null, meet_link = null where id = $1", [i.id]);
}
