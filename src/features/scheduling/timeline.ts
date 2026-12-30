import type { ComponentProps } from "react";
import type { Icon } from "@/features/dashboard/icons";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { offerOf, openNotices, questionOf, type Interview, type Slot, type TimeRequest } from "./store";

/** What happened while arranging one interview, and what the app does next. */

export interface Step {
  icon: ComponentProps<typeof Icon>["name"];
  label: string;
  /** Null when the next step has no set time. */
  at: Date | null;
  end?: Date;
  next?: boolean;
}

export interface Sent {
  /** Emails that really went out: new times, reminders and questions to the interviewer. */
  emails: { key: string; sent_at: Date }[];
  /** Only the first interview has this, because booking it moves the candidate to another stage. */
  booked_at: Date | null;
}

export async function sentFor(db: Db, i: Interview): Promise<Sent> {
  const requests = i.requests.flatMap((r) => [`approve:${r.id}`, `remind:${r.id}`, `offered:${r.id}`, `fits:${r.id}`]);
  const [emails, [booked]] = await Promise.all([
    db.query<Sent["emails"][number]>(
      `select dedupe_key as key, sent_at from messages
       where application_id = $1 and status = 'sent' and sent_at is not null
         and (dedupe_key = any($3::text[]) or starts_with(dedupe_key, 'nudge:' || $2 || ':')
              or dedupe_key in (select 'offer:' || id from interview_slots where interview_id::text = $2)
              or starts_with(dedupe_key, 'soon:') and split_part(dedupe_key, ':', 2) in (select id::text from interview_slots where interview_id::text = $2))`,
      [i.application_id, i.id, requests],
    ),
    db.query<{ at: Date }>(
      `select h.created_at as at from status_history h join interviews i on i.application_id = h.application_id
       where i.id = $1 and i.round = 1 and h.to_status = 'in_interview' and h.reason = 'Interview time confirmed' and h.created_at >= i.created_at
       order by h.id desc limit 1`,
      [i.id],
    ),
  ]);
  return { emails, booked_at: booked?.at ?? null };
}

const HOUR = 3_600_000;
const plus = (at: Date, hours: number) => new Date(at.getTime() + hours * HOUR);
const latest = (dates: Date[]) => (dates.length ? new Date(Math.max(...dates.map(Number))) : null);

export function stepsOf(i: Interview, slots: Slot[], sent: Sent, now: Date): Step[] {
  const next = nextStep(i, slots, sent, now);
  return [...pastSteps(i, slots, sent, now), ...(next ? [{ ...next, next: true }] : [])];
}

function pastSteps(i: Interview, slots: Slot[], { emails, booked_at }: Sent, now: Date): Step[] {
  const interviewer = i.interviewer_name.split(" ")[0];
  const mailed = (kind: string) => emails.filter(({ key }) => key.startsWith(`${kind}:`)).map((email) => email.sent_at);
  const or = (found: Date[], saved: Date | null) => (found.length || !saved ? found : [saved]);
  const steps = [
    ...or(mailed("offer"), i.offered_at).toSorted((a, b) => Number(a) - Number(b))
      .map((at, n): Step => ({ icon: "mail", label: n ? "New times sent" : "Times sent", at })),
    ...or(mailed("nudge"), i.nudge_sent_at).map((at): Step => ({ icon: "bell", label: "Reminder sent", at })),
    ...mailed("approve").map((at): Step => ({ icon: "calendarAsk", label: `Asked ${interviewer}`, at })),
    ...mailed("remind").map((at): Step => ({ icon: "bell", label: `Reminded ${interviewer}`, at })),
    // Before the call itself. `soon` keys end with who got it.
    ...emails.filter(({ key }) => key.startsWith("soon:"))
      .map(({ key, sent_at }): Step => ({ icon: "bell", label: key.endsWith(":candidate") ? "Reminder sent" : `Reminded ${interviewer}`, at: sent_at })),
    ...mailed("fits").map((at): Step => ({ icon: "mail", label: "Matching time sent", at })),
    // Without a reminder, `flagged_at` means that an email may not have arrived. The notice says so.
    ...(i.nudge_sent_at && i.flagged_at && !i.requests.some((r) => r.from === "candidate" && new Date(r.at) > i.nudge_sent_at!) ? [{ icon: "hourglass", label: "No answer", at: i.flagged_at } satisfies Step] : []),
    ...i.requests.flatMap((r) => requestSteps(r, interviewer)),
  ].toSorted((a, b) => Number(a.at) - Number(b.at));

  const booked = slots.find((s) => s.status === "confirmed");
  if (!booked) return steps;
  // Without a saved time, nobody knows whether a reply came before or after it. The interview then says that it is booked.
  if (booked_at) steps.splice(steps.findLastIndex((s) => s.at! <= booked_at) + 1, 0, { icon: "calendar", label: "Booked", at: booked_at });
  if (booked.ends_at <= now) steps.push({ icon: "video", label: "Interview", at: booked.starts_at });
  return steps;
}

function requestSteps(r: TimeRequest, interviewer: string): Step[] {
  const at = new Date(r.at);
  // A note that came with a chosen time is part of the booking. What a recruiter did is listed below the timeline.
  if (r.from === "recruiter" || r.with_booking) return [];
  if (r.moved_from) return [{ icon: "refresh", label: "Moved", at }];
  if (r.from === "interviewer" && r.proposed.length) return [{ icon: "calendar", label: `${interviewer} sent times`, at }];
  if (r.from === "interviewer") return [{ icon: "x", label: `${interviewer} declined`, at }];
  return [
    r.picked ? { icon: "calendar", label: "Times chosen", at } : r.invite ? { icon: "calendarAsk", label: "New time picked", at } : { icon: "chat", label: "Replied", at },
    ...(r.refused_at ? [{ icon: "x", label: "Not confirmed", at: new Date(r.refused_at) } satisfies Step] : []),
  ];
}

/** A recruiter has to act now, or will have to at this time if nobody answers. */
const needsYou = (at: Date | null = null): Step => ({ icon: "flag", label: "Needs you", at });

/** The same rules as the timed job in jobs.ts. */
function nextStep(i: Interview, slots: Slot[], sent: Sent, now: Date): Step | null {
  const {
    nudgeAfterHours, flagAfterNudgeHours, noticeHours, confirmHours, interviewerReminderHours, flagAfterInterviewerReminderHours,
  } = config.scheduling;
  const startsOf = (status: Slot["status"]) => slots.filter((s) => s.status === status).map((s) => s.starts_at);
  const lastAsked = latest(startsOf("awaiting_interviewer"));
  const { question } = questionOf(i);
  const inviteDue = question?.invite && !question.flagged ? plus(new Date(question.at), nudgeAfterHours) : null;

  if (i.status === "confirmed") {
    const booked = slots.find((s) => s.status === "confirmed");
    if (!booked || booked.ends_at <= now) return null;
    if (lastAsked && inviteDue && !openNotices(i).length && inviteDue < lastAsked && inviteDue < booked.starts_at) return needsYou(inviteDue);
    return { icon: "video", label: sent.booked_at ? "Interview" : "Interview booked", at: booked.starts_at, end: booked.ends_at };
  }
  if (i.attention) return needsYou();
  if (i.requests.some((r) => !r.done)) return { icon: "spark", label: "Reading the reply", at: null };
  if (i.status === "awaiting_interviewer") {
    if (!lastAsked || !question) return null;
    const tooLate = plus(lastAsked, -confirmHours);
    const asked = sent.emails.find(({ key }) => key === `approve:${question.id}`)?.sent_at;
    if (!question.invite && !asked) return { icon: "mail", label: `Asking ${i.interviewer_name.split(" ")[0]}`, at: null };
    const due = question.flagged ? null : question.invite ? needsYou(inviteDue)
      : question.reminded_at ? needsYou(plus(new Date(question.reminded_at), flagAfterInterviewerReminderHours))
      : { icon: "bell", label: "Reminder", at: plus(asked!, interviewerReminderHours) } satisfies Step;
    return due && due.at! < tooLate ? due : needsYou(tooLate);
  }
  if (i.status !== "awaiting_candidate") return null;
  if (!i.offered_at) return i.flagged_at ? null : { icon: "mail", label: "Times", at: null };

  // When it is too late for every held time, new ones are sent, unless a recruiter already took over.
  const held = latest(startsOf("held"));
  const lastHeld = held && plus(held, -noticeHours);
  if (i.flagged_at) return lastHeld && needsYou(lastHeld);
  const last = i.requests.at(-1);
  const offer = offerOf(i);
  const offeredAt = offer && sent.emails.find(({ key }) => key === `offered:${offer.id}`)?.sent_at;
  // `told` without a sent email: it may never have arrived, so no reminder goes out either.
  if (offer && !offeredAt) return offer.told ? lastHeld && needsYou(lastHeld) : { icon: "mail", label: "Times", at: null };
  const quietSince = latest([i.offered_at, ...(offeredAt ? [offeredAt] : []), ...[last?.at, last?.refused_at].filter((at) => at !== undefined).map((at) => new Date(at))])!;
  const step = i.nudge_sent_at ? needsYou(plus(i.nudge_sent_at, flagAfterNudgeHours))
    : { icon: "bell", label: "Reminder", at: plus(quietSince, nudgeAfterHours) } satisfies Step;
  return lastHeld && step.at! < lastHeld ? step : offer ? lastHeld && needsYou(lastHeld) : { icon: "mail", label: "New times", at: lastHeld };
}
