import { calendar } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import { getDb, type Db } from "@/lib/db";
import { closeInterview, resetOptions } from "./cancel";
import { deliver, sentAt, unsure } from "./deliver";
import { hoursFromNow } from "./availability";
import { approvalEmail, nudgeEmail, saidNoEmail } from "./emails";
import { homeOf, isInvited, isPlaced } from "./events";
import { clashingSlots } from "./open-times";
import { mayReadAdjustments } from "./recruiter";
import { remindBefore } from "./reminders";
import { confirmFromInvite } from "./respond";
import { dropTaken, settle } from "./settle";
import {
  ACTIVE, askedWith, findInterview, flagQuestion, lockInterview, needPerson, NO_ANSWER, offerOf, questionOf, releaseSlots, saveRequests, slotsOf, type Interview,
} from "./store";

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
              select 1 from interview_slots s where s.interview_id = i.id and s.hold_event_id is not null)
              -- They withdrew, and an email about it has not gone out yet.
              or exists (select 1 from jsonb_array_elements(i.requests) r where r->'withdrew' = 'true' and r->'told' is distinct from 'true')))
     order by i.created_at`,
    [ACTIVE],
  );
  let failed = 0;
  // One failure must not stop the rest.
  for (const { id } of rows) if (!(await checkInterview(db, id))) failed++;
  return { checked: rows.length, failed };
}

async function checkInterview(db: Db, id: string): Promise<boolean> {
  try {
    // The person was rejected, but the cleanup did not run.
    await closeInterview(db, id, { onlyIfLeft: true });
    await dropPastOptions(db, id);
    await dropPastMove(db, id);
    let settled = await settle(id);
    if (await readConfirmation(db, id)) settled = await settle(id);
    await remind(db, id);
    // Nobody is reminded of a call that one of them just said No to.
    if (await checkInvite(db, id)) await remindBefore(db, id);
    return settled;
  } catch (error) {
    console.error(`Scheduling check failed for interview ${id}:`, error instanceof Error ? error.message : error);
    return false;
  }
}

const MAX_REFUSED = 3;

/** Reads the interviewer's answer to a calendar invite for a new time. True when it changed something. */
async function readConfirmation(db: Db, id: string): Promise<boolean> {
  const i = await findInterview(db, "id", id);
  if (!i || !["awaiting_interviewer", "confirmed"].includes(i.status)) return false;
  const slots = await slotsOf(db, id);
  const slot = slots.find((s) => s.status === "awaiting_interviewer" && isInvited(i, s.id));
  if (!slot || !isPlaced(slot.hold_event_id) || slot.starts_at <= new Date()) return false;
  const answer = await calendar().rsvp(homeOf(i, slot.hold_event_id), slot.hold_event_id, i.interviewer_email);
  // Something else can be on their calendar by now. Then the booked time stays, as after a No.
  const busy = answer === "accepted" && (await clashingSlots(i, [slot], slots)).size > 0;
  if (answer === "accepted" && !busy) {
    await confirmFromInvite(db, id, slot.id);
    return true;
  }
  // Deleting the invite is also a no.
  if (!busy && answer !== "declined" && answer !== "cancelled") return false;
  return db.tx(async (t) => {
    const now = await lockInterview(t, id);
    const [open] = await t.query("select 1 from interview_slots where id = $1 and status = 'awaiting_interviewer'", [slot.id]);
    if (!["awaiting_interviewer", "confirmed"].includes(now.status) || !open) return false;
    const booked = now.status === "confirmed";
    await releaseSlots(t, id, ["awaiting_interviewer"]);
    const requests = now.requests.map((r) =>
      r.invite === slot.id ? { ...r, refused_at: new Date().toISOString(), outcome: `${i.interviewer_name} ${busy ? "is no longer free at" : "cannot make"} that time. ${booked ? "Your interview stays at the time below." : "Please choose another one."}` } : r);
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

/** Frees times that are too close to be chosen or confirmed. When none are left, someone has to give new ones. */
async function dropPastOptions(db: Db, id: string) {
  const { noticeHours, confirmHours } = config.scheduling;
  const sendNew = await db.tx(async (t) => {
    const i = await lockInterview(t, id);
    if (!["awaiting_candidate", "awaiting_interviewer"].includes(i.status)) return false;
    // Options that were never sent are replaced by `settle`. A question to the interviewer is always checked.
    if (i.status === "awaiting_candidate" && !i.offered_at && !i.flagged_at) return false;
    const passed = await t.query(
      `update interview_slots set status = 'released'
       where interview_id = $1 and (status = 'held' and starts_at <= $2 or status = 'awaiting_interviewer' and starts_at <= $3) returning id`,
      [id, hoursFromNow(noticeHours), hoursFromNow(confirmHours)],
    );
    const slots = await slotsOf(t, id);
    if (i.requests.some((r) => !r.done)) return false;
    if (i.status === "awaiting_interviewer") {
      if (!slots.some((s) => s.status === "awaiting_interviewer")) await missedByInterviewer(t, i);
      return false;
    }
    if (slots.some((s) => s.status === "held")) return false;
    if (offerOf(i)) {
      // Both have given their times. A call settles it faster than a third round of emails.
      if (!passed.length) return false;
      await t.query("update interviews set flagged_at = coalesce(flagged_at, now()) where id = $1", [id]);
      await needPerson(t, id, `${i.candidate_name} did not choose one of the times ${i.interviewer_name} can make, and it is now too late for them. Suggested: call ${i.candidate_name} to agree a time.`);
      return false;
    }
    if (!i.flagged_at && !i.attention) return true;
    // Told once, when the last time passes. Otherwise a handled notice would come back every few minutes.
    if (i.flagged_at && passed.length) await needPerson(t, id, `Every suggested time for ${i.candidate_name} has passed. Suggested: send new times.`);
    return false;
  });
  if (sendNew) await resetOptions(db, id);
}

/** It is too late for every time they were asked about. They can still choose others on their page, and a recruiter is told once. */
async function missedByInterviewer(t: Db, i: Interview) {
  const { question, answered } = questionOf(i);
  if (!question || question.expired || answered) return;
  const save = (changes: Partial<typeof question>) =>
    saveRequests(t, i.id, i.requests.map((r) => (r.id === question.id ? { ...r, ...changes } : r)));
  if (question.invite) {
    // An invite has no page where the interviewer could choose others, so the candidate does.
    await save({ refused_at: new Date().toISOString(), outcome: `${i.interviewer_name} did not answer in time. Please choose again.` });
    await t.query("update interviews set status = 'awaiting_candidate' where id = $1", [i.id]);
  } else await save({ expired: true, outcome: `${i.interviewer_name} did not answer in time. We are asking them for other times.` });
  await needPerson(t, i.id, `${i.interviewer_name} did not answer before it was too late for the times ${i.candidate_name} chose. Suggested: ask ${i.interviewer_name} to choose other times on the page from their email.`);
}

/** One reminder to whoever has to answer. If that is ignored too, a recruiter is told. */
async function remind(db: Db, id: string) {
  const i = await findInterview(db, "id", id);
  if (!i) return;
  const { nudgeAfterHours, flagAfterNudgeHours } = config.scheduling;

  if (["awaiting_interviewer", "confirmed"].includes(i.status)) return remindInterviewer(db, i);
  // Someone who has written to us does not need a reminder: a recruiter is already looking at it.
  if (i.status !== "awaiting_candidate" || i.attention || i.requests.some((r) => !r.done)) return;

  if (!i.nudge_sent_at) {
    // Counted from the last thing that happened, so it never follows right after another email.
    const last = i.requests.at(-1);
    const quiet = [i.offered_at, last?.at ?? null, last?.refused_at ?? null].every((at) => at === null || olderThan(at, nudgeAfterHours));
    if (i.flagged_at || !i.offered_at || !quiet) return;
    const offer = offerOf(i);
    if (offer && !olderThan(await sentAt(db, `offered:${offer.id}`), nudgeAfterHours)) return;
    const held = (await slotsOf(db, id)).filter((s) => s.status === "held");
    if (!held.length) return;
    const result = await deliver(db, {
      ...nudgeEmail(i),
      to: i.candidate_email, dedupeKey: `nudge:${id}:${offer?.id ?? i.offered_at.toISOString()}`, applicationId: i.application_id,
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
      await needPerson(t, id, `${i.candidate_name} ${NO_ANSWER}. Their times are still held. Suggested: call them to check that the email arrived and the link opens.`);
    });
  }
}

async function remindInterviewer(db: Db, i: Interview) {
  const asked = (await slotsOf(db, i.id)).filter((s) => s.status === "awaiting_interviewer");
  const { question } = questionOf(i);
  if (!asked.length || !question) return;
  const { nudgeAfterHours, interviewerReminderHours, flagAfterInterviewerReminderHours } = config.scheduling;
  // Google sent the invite and it is on their calendar, so there is no second email from us.
  if (question.invite) {
    if (olderThan(question.at, nudgeAfterHours))
      await flagQuestion(db, i.id, question.id, `${i.interviewer_name} has not answered the calendar invite for ${nudgeAfterHours} hours. Suggested: ask them directly.`);
    return;
  }
  if (question.reminded_at) {
    if (olderThan(question.reminded_at, flagAfterInterviewerReminderHours))
      await flagQuestion(db, i.id, question.id, `${i.interviewer_name} has not answered the time request or the reminder. Suggested: ask them directly.`);
    return;
  }
  // Counted from the first email. It can be late when Google was down, and the two must not arrive together.
  if (question.flagged || !olderThan(await sentAt(db, `approve:${question.id}`), interviewerReminderHours)) return;
  // No reminder about times that something else took meanwhile. When none are left, `settle` tells the candidate.
  const left = await dropTaken(db, i, await slotsOf(db, i.id));
  if (!left.length) return void (await settle(i.id));
  const result = await deliver(db, {
    ...approvalEmail(i, left.map((s) => s.starts_at), askedWith(i), await mayReadAdjustments(i), true),
    to: i.interviewer_email, dedupeKey: `remind:${question.id}`, applicationId: i.application_id,
  });
  if (result === "stuck") await flagQuestion(db, i.id, question.id, unsure(i.interviewer_name));
  if (result === "sent") await db.tx(async (t) => {
    const now = await lockInterview(t, i.id);
    await saveRequests(t, i.id, now.requests.map((r) => (r.id === question.id ? { ...r, reminded_at: new Date().toISOString() } : r)));
  });
}

const DECLINED = "declined the calendar invite";

/** Someone who says No in the invite gets a link to choose another time, once per booking. */
async function helpAfterNo(db: Db, i: Interview, slot: { id: string; starts_at: Date }, who: "candidate" | "interviewer", stillBooked: () => Promise<boolean>): Promise<boolean> {
  const dedupeKey = `said-no:${slot.id}:${who}`;
  if (slot.starts_at <= new Date() || (await sentAt(db, dedupeKey))) return false;
  const to = who === "candidate" ? i.candidate_email : i.interviewer_email;
  // Right before sending: they may have withdrawn or moved the interview a moment ago.
  if (!(await stillBooked())) return false;
  return (await deliver(db, { ...saidNoEmail(i, slot.starts_at, who), to, dedupeKey, applicationId: i.application_id })) === "sent";
}

/** Reads the Yes, No or Maybe of both people from Google Calendar. True when the booking stands and neither said No. */
async function checkInvite(db: Db, id: string): Promise<boolean> {
  const i = await findInterview(db, "id", id);
  if (!i || i.status !== "confirmed" || !isPlaced(i.calendar_event_id)) return false;
  const slot = (await slotsOf(db, id)).find((s) => s.status === "confirmed");
  if (!slot || slot.ends_at < new Date()) return false;
  const event = i.calendar_event_id;
  // The booking can change while Google answers. An answer about an earlier one is worth nothing then.
  const ifSame = (change: (t: Db, now: Interview) => Promise<void>) => db.tx(async (t) => {
    const now = await lockInterview(t, id);
    const booked = (await slotsOf(t, id)).find((s) => s.status === "confirmed");
    if (now.status !== "confirmed" || now.calendar_event_id !== event || booked?.id !== slot.id) return false;
    await change(t, now);
    return true;
  });

  const answer = await calendar().rsvp(homeOf(i, event), event, i.candidate_email);
  if (answer === "cancelled") {
    await ifSame((t) => needPerson(t, id, "The interview was deleted in Google Calendar. Suggested: cancel it here, then send new times."));
    return false;
  }
  const same = await ifSame(async (t, now) => {
    await t.query("update interviews set candidate_rsvp = $2, rsvp_checked_at = now() where id = $1", [id, answer]);
    if (answer === "declined" && now.candidate_rsvp !== "declined")
      await needPerson(t, id, `${i.candidate_name} ${DECLINED}. We sent them a link to choose another time. Suggested: call them if they do not.`);
    if (answer !== "declined" && now.attention?.includes(`${i.candidate_name} ${DECLINED}`)) await needPerson(t, id, null);
  });
  if (!same) return false;
  if (answer === "declined") await helpAfterNo(db, i, slot, "candidate", () => ifSame(async () => {}));

  // The interviewer can say No after they confirmed. They choose other times on their page.
  const theirs = await calendar().rsvp(homeOf(i, event), event, i.interviewer_email);
  const still = await ifSame(async (t, now) => {
    if (theirs !== "declined" && now.attention?.includes(`${i.interviewer_name} ${DECLINED}`)) await needPerson(t, id, null);
  });
  if (still && theirs === "declined" && (await helpAfterNo(db, i, slot, "interviewer", () => ifSame(async () => {}))))
    await ifSame((t) => needPerson(t, id, `${i.interviewer_name} ${DECLINED}. We asked them for other times. Suggested: ask them directly if they do not answer.`));
  return still && answer !== "declined" && theirs !== "declined";
}
