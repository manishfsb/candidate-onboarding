import { calendar } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import { getDb, type Db } from "@/lib/db";
import { closeInterview, resetOptions } from "./cancel";
import { deliver, unsure } from "./deliver";
import { nudgeEmail } from "./emails";
import { homeOf, isInvited, isPlaced } from "./events";
import { confirmFromInvite } from "./respond";
import { settle } from "./settle";
import { ACTIVE, findInterview, flagQuestion, lockInterview, needPerson, releaseSlots, saveRequests, slotsOf } from "./store";

const HOUR = 3_600_000;
const olderThan = (at: Date | string | null, hours: number) => at !== null && Date.now() - new Date(at).getTime() >= hours * HOUR;

/**
 * Everything that depends on time passing. Supabase Cron calls it every few minutes. Running it
 * twice, or twice at once, sends nothing twice: each step checks the database first.
 */
export async function runSchedulingJobs(): Promise<{ checked: number; failed: number }> {
  const db = await getDb();
  const rows = await db.query<{ id: string }>(
    `select i.id from interviews i
     where i.status = any($1::text[])
        or (i.status = 'cancelled' and (i.calendar_event_id is not null or exists (
              select 1 from interview_slots s where s.interview_id = i.id and s.hold_event_id is not null)))
     order by i.created_at`,
    [ACTIVE],
  );
  let failed = 0;
  // One failure must not stop the rest.
  for (const { id } of rows) if (!(await checkInterview(db, id))) failed++;
  return { checked: rows.length, failed };
}

/** Also behind the "Check now" button on the profile. */
export async function checkInterview(db: Db, id: string): Promise<boolean> {
  try {
    // The person was rejected, but the cleanup did not run.
    await closeInterview(db, id, { onlyIfLeft: true });
    await dropPastOptions(db, id);
    await dropPastMove(db, id);
    let settled = await settle(id);
    if (await readConfirmation(db, id)) settled = await settle(id);
    await remind(db, id);
    await checkInvite(db, id);
    return settled;
  } catch (error) {
    console.error(`Scheduling check failed for interview ${id}:`, error instanceof Error ? error.message : error);
    return false;
  }
}

const MAX_REFUSED = 3;

/** Reads the interviewer's answer to the invite for a later time. True when it changed something. */
async function readConfirmation(db: Db, id: string): Promise<boolean> {
  const i = await findInterview(db, "id", id);
  if (!i || !["awaiting_interviewer", "confirmed"].includes(i.status)) return false;
  const slot = (await slotsOf(db, id)).find((s) => s.status === "awaiting_interviewer" && isInvited(i, s.id));
  if (!slot || !isPlaced(slot.hold_event_id) || slot.starts_at <= new Date()) return false;
  const answer = await calendar().rsvp(homeOf(i, slot.hold_event_id), slot.hold_event_id, i.interviewer_email);
  if (answer === "accepted") {
    await confirmFromInvite(db, id, slot.id);
    return true;
  }
  // Deleting the invite is also a no.
  if (answer !== "declined" && answer !== "cancelled") return false;
  return db.tx(async (t) => {
    const now = await lockInterview(t, id);
    const [open] = await t.query("select 1 from interview_slots where id = $1 and status = 'awaiting_interviewer'", [slot.id]);
    if (!["awaiting_interviewer", "confirmed"].includes(now.status) || !open) return false;
    const booked = now.status === "confirmed";
    await releaseSlots(t, id, ["awaiting_interviewer"]);
    const requests = now.requests.map((r) =>
      r.invite === slot.id ? { ...r, refused_at: new Date().toISOString(), outcome: `${i.interviewer_name} cannot make that time. ${booked ? "Your interview stays at the time below." : "Please choose another one."}` } : r);
    await saveRequests(t, id, requests);
    if (!booked) await t.query("update interviews set status = 'awaiting_candidate' where id = $1", [id]);
    if (requests.filter((r) => r.refused_at).length >= MAX_REFUSED)
      await needPerson(t, id, `${i.interviewer_name} said no to ${MAX_REFUSED} times that ${i.candidate_name} chose. Suggested: agree a time with both.`);
    return true;
  });
}

/** Drops a wish to move that nobody answered before one of the two times came. The booking stays. */
async function dropPastMove(db: Db, id: string) {
  await db.tx(async (t) => {
    const i = await lockInterview(t, id);
    if (i.status !== "confirmed") return;
    const slots = await slotsOf(t, id);
    const [asked, booked] = ["awaiting_interviewer", "confirmed"].map((status) => slots.find((s) => s.status === status));
    if (!asked || !booked || (asked.starts_at > new Date() && booked.starts_at > new Date())) return;
    await releaseSlots(t, id, ["awaiting_interviewer"]);
    await saveRequests(t, id, i.requests.map((r) => (r.invite === asked.id
      ? { ...r, refused_at: new Date().toISOString(), told: true, outcome: `${i.interviewer_name} did not answer in time. Your interview stays at the time below.` } : r)));
  });
}

/** Frees options whose time has passed. When none are left, a new set is sent once. */
async function dropPastOptions(db: Db, id: string) {
  const sendNew = await db.tx(async (t) => {
    const i = await lockInterview(t, id);
    if (!["awaiting_candidate", "awaiting_interviewer"].includes(i.status)) return false;
    // Options that were never sent are replaced by `settle`. A question to the interviewer is always checked.
    if (i.status === "awaiting_candidate" && !i.offered_at && !i.flagged_at) return false;
    const passed = await t.query(
      `update interview_slots set status = 'released'
       where interview_id = $1 and status in ('held', 'awaiting_interviewer') and starts_at <= now() returning id`,
      [id],
    );
    const slots = await slotsOf(t, id);
    if (i.requests.some((r) => !r.done)) return false;
    // The interviewer never answered. Give the candidate their page back and say why.
    const missed = i.status === "awaiting_interviewer" && !slots.some((s) => s.status === "awaiting_interviewer");
    if (missed) {
      const last = i.requests.findLast((r) => r.from === "candidate");
      await saveRequests(t, id, i.requests.map((r) =>
        r.id === last?.id ? { ...r, ...(r.invite && { refused_at: new Date().toISOString() }), outcome: `${i.interviewer_name} did not answer in time. Choose one of the times on this page, or ask for another one.` } : r));
      await t.query("update interviews set status = 'awaiting_candidate' where id = $1", [id]);
      await needPerson(t, id, `${i.interviewer_name} did not answer before the times ${i.candidate_name} asked for had passed. Suggested: agree a time with both.`);
      return false;
    }
    if (slots.some((s) => ["held", "awaiting_interviewer"].includes(s.status))) return false;
    if (!i.flagged_at && !i.attention) return true;
    // Told once, when the last time passes. Otherwise a handled notice would come back every few minutes.
    if (i.flagged_at && passed.length) await needPerson(t, id, `Every suggested time for ${i.candidate_name} has passed. Suggested: send new times.`);
    return false;
  });
  if (sendNew) await resetOptions(db, id);
}

/** One reminder after 48 hours without an answer. If that is ignored too, a recruiter is told. */
async function remind(db: Db, id: string) {
  const i = await findInterview(db, "id", id);
  if (!i) return;
  const { nudgeAfterHours, flagAfterNudgeHours } = config.scheduling;

  const wantsMove = i.status === "confirmed" && (await slotsOf(db, id)).some((s) => s.status === "awaiting_interviewer");
  if (i.status === "awaiting_interviewer" || wantsMove) {
    const question = i.requests.findLast((r) => r.proposed.length);
    if (question && olderThan(question.at, nudgeAfterHours))
      await flagQuestion(db, id, question.id, `${i.interviewer_name} has not answered the time request for ${nudgeAfterHours} hours. Suggested: ask them directly.`);
    return;
  }
  // Someone who has written to us does not need a reminder: a recruiter is already looking at it.
  if (i.status !== "awaiting_candidate" || i.attention || i.requests.some((r) => !r.done)) return;

  if (!i.nudge_sent_at) {
    // Counted from the last thing that happened, so it never follows right after another email.
    const last = i.requests.at(-1);
    const quiet = [i.offered_at, last?.at ?? null, last?.refused_at ?? null].every((at) => at === null || olderThan(at, nudgeAfterHours));
    if (i.flagged_at || !i.offered_at || !quiet) return;
    const held = (await slotsOf(db, id)).filter((s) => s.status === "held" && s.starts_at > new Date());
    if (!held.length) return;
    const result = await deliver(db, {
      ...nudgeEmail(i),
      to: i.candidate_email, dedupeKey: `nudge:${id}:${i.offered_at.toISOString()}`, applicationId: i.application_id,
    });
    if (result === "stuck") {
      // Not recorded as sent. The recruiter takes over, as with an ignored reminder.
      await db.query("update interviews set flagged_at = now() where id = $1 and flagged_at is null", [id]);
      await needPerson(db, id, unsure(i.candidate_name));
    }
    if (result === "sent") await db.query("update interviews set nudge_sent_at = now() where id = $1 and nudge_sent_at is null", [id]);
  } else if (!i.flagged_at && olderThan(i.nudge_sent_at, flagAfterNudgeHours)) {
    await db.tx(async (t) => {
      const now = await lockInterview(t, id);
      if (now.status !== "awaiting_candidate" || now.flagged_at) return;
      await t.query("update interviews set flagged_at = now() where id = $1", [id]);
      await needPerson(t, id, `${i.candidate_name} has not answered the invitation or the reminder. Their times are still held. Suggested: call them, send new times, or cancel.`);
    });
  }
}

const DECLINED = "declined the calendar invite";

/** Reads the candidate's Yes, No or Maybe from Google Calendar. */
async function checkInvite(db: Db, id: string) {
  const i = await findInterview(db, "id", id);
  if (!i || i.status !== "confirmed" || !isPlaced(i.calendar_event_id)) return;
  const slot = (await slotsOf(db, id)).find((s) => s.status === "confirmed");
  if (!slot || slot.ends_at < new Date()) return;
  const answer = await calendar().rsvp(homeOf(i, i.calendar_event_id), i.calendar_event_id, i.candidate_email);
  if (answer === "cancelled") {
    await needPerson(db, id, "The interview was deleted in Google Calendar. Suggested: cancel it here, then send new times.");
    return;
  }
  await db.query("update interviews set candidate_rsvp = $2, rsvp_checked_at = now() where id = $1", [id, answer]);
  if (answer === "declined" && i.candidate_rsvp !== "declined")
    await needPerson(db, id, `${i.candidate_name} ${DECLINED}. Suggested: ask why, then cancel or send new times.`);
  if (answer !== "declined" && i.attention?.includes(DECLINED)) await needPerson(db, id, null);
}

