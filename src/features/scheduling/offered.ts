import type { TimeRange } from "@/lib/adapters/calendar";
import type { Db } from "@/lib/db";
import { formatTime } from "./availability";
import { releaseSlots, saveRequests, needPerson, type Interview, type TimeRequest } from "./store";

/**
 * The interviewer could not make the candidate's times and gave others, on the calendar or in
 * words. Those are held already. The candidate chooses one and it is booked without asking again,
 * so nobody has to answer a third time. `settle` sends the email.
 */
export async function makeOffer(t: Db, i: Interview, held: TimeRange[], answer: TimeRequest): Promise<void> {
  const proposed = held.map((time) => time.start.toISOString()).sort();
  const times = proposed.map((at) => formatTime(new Date(at), i.interviewer_timezone)).join("; ");
  const offer: TimeRequest = { ...answer, done: true, offered: true, proposed, outcome: `Can make ${times}. ${i.candidate_name} chooses one.` };
  const known = i.requests.some((r) => r.id === offer.id);
  await saveRequests(t, i.id, known ? i.requests.map((r) => (r.id === offer.id ? offer : r)) : [...i.requests, offer]);
  await releaseSlots(t, i.id, ["awaiting_interviewer"]);
  // The candidate has a new question to answer, so the reminder starts again.
  await t.query("update interviews set status = 'awaiting_candidate', offered_at = coalesce(offered_at, now()), nudge_sent_at = null, flagged_at = null where id = $1", [i.id]);
  await needPerson(t, i.id, null);
}
