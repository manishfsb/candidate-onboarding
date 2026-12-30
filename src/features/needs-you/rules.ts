import { actionLabel, withoutIds } from "@/features/interview/summary";
import { deadlines, longDate, offerConfig } from "@/features/offer/config";
import { interviewType, NO_ANSWER, openMessages, openNotices, RETRYING } from "@/features/scheduling/store";
import { ONBOARDING_CHECKS } from "@/lib/status";
import { limits } from "./config";
import type { Facts, InterviewFacts } from "./facts";

/**
 * Who needs a person, and why. Plain rules: dates and states decide, not Claude, so the same facts
 * always give the same list and nobody is left out because a model overlooked them.
 */

/** The most important first: the closer someone is to being hired, the more a delay costs. */
const KINDS = [
  "check_failed", "onboarding_problem", "offer_expired", "not_held", "invite", "offer_unsigned", "decide", "offer_draft", "offer_terms",
  "notice", "message_failed", "feedback", "wording", "round_on_hold", "confirm_time", "step_failed", "checks_open", "join_slack",
  "resume_held", "screening_failed", "choose_time", "not_invited", "stuck", "below_threshold",
] as const;
export type Kind = (typeof KINDS)[number];

export interface Need {
  kind: Kind;
  /** "you": only the recruiter can move this on. "others": someone else has not answered yet. */
  group: "you" | "others";
  /** A date is close or has passed, or something went wrong that cannot wait. */
  urgent: boolean;
  /** Since when it has been waiting. */
  since: Date;
  /** What is going on, in one sentence. */
  text: string;
  /** When the reminder email about it went out. */
  reminded?: Date;
  /** What to do about it. */
  suggestion: string;
  /** The next step is to call the candidate. */
  call?: boolean;
  /** The part of the profile where it is done. */
  section?: "scheduling" | "offer" | "onboarding";
}

const HOUR = 3_600_000;
/** The usual reasons for silence. New times would go out in one more email that may not be seen. */
const CALL = { call: true, suggestion: "Call them to check that the email arrived and the link opens." };
const VOTES = { hire: "Yes", unsure: "Not sure", no_hire: "No" } as const;
const voteOf = (i: InterviewFacts) => (i.recommendation ? (i.strong && i.recommendation !== "unsure" ? `Strong ${VOTES[i.recommendation].toLowerCase()}` : VOTES[i.recommendation]) : "no feedback");
const sentence = (text: string) => { const t = text.trim(); return t && t[0].toUpperCase() + t.slice(1) + (/[.?!]”?$/.test(t) ? "" : "."); };
const last = (dates: (Date | string | null | undefined)[]) => new Date(Math.max(...dates.filter((d) => d != null).map((d) => new Date(d).getTime())));

export function findNeeds(p: Facts, now: Date): Need[] {
  const needs: Need[] = [];
  const add = (need: Omit<Need, "urgent"> & { urgent?: boolean }) => needs.push({ urgent: false, ...need });
  const hours = (since: Date | string) => (now.getTime() - new Date(since).getTime()) / HOUR;
  const waited = (since: Date | string) => hours(since) >= limits.waitHours;
  /** The app had its time to do this by itself. */
  const overdue = (since: Date | string) => hours(since) * 60 >= limits.appMinutes;

  if (p.status === "applied") screening();
  if (p.status === "screened" && p.held) add({
    kind: "resume_held", group: "you", since: p.stage_since,
    text: `${p.score !== null && p.threshold !== null ? `Scored ${p.score}, ${p.score < p.threshold ? "below" : "enough for"} the ${p.threshold} needed. ` : ""}Not decided by the app, because ${p.held}.`,
    suggestion: "Read the resume yourself, then shortlist or reject.",
  });
  // Listed at once, so the list has the same people as the board. The app has done its part, and only a person can decide.
  else if (p.status === "screened") add({
    kind: "below_threshold", group: "you", since: p.stage_since,
    text: p.score === null ? "Nobody has decided about this application." : `Scored ${p.score}${p.threshold !== null && p.score < p.threshold ? `, below the ${p.threshold} needed` : ""}. Nobody has decided yet.`,
    suggestion: "Read the evidence, then shortlist or reject.",
  });
  if (p.status === "shortlisted" || p.status === "in_interview") interviews();
  // Closing the interview cleared its old notices, so this one is about the withdrawal itself.
  if (p.status === "withdrawn") for (const i of p.interviews) if (i.attention) notice(i, i.attention, i.attention_at ?? i.created_at);
  if (p.offer && ["in_interview", "offer"].includes(p.status)) offer(p.offer);
  if (p.status === "offer_signed" || p.onboarding?.problem) onboarding();
  messages();
  if (!needs.length) quiet();
  return needs.sort(byImportance);

  function screening() {
    const since = p.screening_started_at ?? p.stage_since;
    if (p.screening_state === "failed") add({
      kind: "screening_failed", group: "you", since, text: sentence(`Screening failed. ${p.screening_error ?? ""}`), suggestion: "Try again on the profile. If the resume cannot be read, ask for a new file.",
    });
    else if (p.screening_state !== "done" && overdue(since)) add({
      kind: "screening_failed", group: "you", since, text: "Screening started but never finished.", suggestion: "Start it again on the profile.",
    });
  }

  function notice(i: InterviewFacts, text: string, at: Date) {
    if (text.startsWith(RETRYING) && !overdue(at)) return;
    if (i.nudge_sent_at && text.includes(NO_ANSWER)) return add({
      kind: "notice", group: "you", since: at, section: "scheduling", reminded: i.nudge_sent_at, ...CALL,
      text: `${p.name} has not chosen a time for the ${interviewType(i.round).toLowerCase()}. Their times are still held.` });
    const [what, todo] = text.split(/\s*Suggested:\s*/);
    add({ kind: i.not_held_at ? "not_held" : "notice", urgent: Boolean(i.not_held_at), group: "you", since: at, section: "scheduling",
      text: sentence(what), suggestion: sentence(todo ?? "It is tried again by itself. If this stays, contact them directly") });
  }

  function interviews() {
    for (const i of p.interviews) {
      const type = interviewType(i.round).toLowerCase();
      const open = i.status !== "completed";
      const over = i.status === "confirmed" && i.ends_at !== null && i.ends_at <= now;
      const notices = open ? noticesOf(i) : [];
      for (const { text, at } of notices) notice(i, text, at);

      if (i.status === "awaiting_candidate" && !notices.length) {
        const since = last([i.offered_at ?? i.created_at, ...i.requests.flatMap((r) => [r.at, r.refused_at])]);
        if (!i.offered_at) { if (overdue(since)) add({
          kind: "not_invited", group: "you", since, section: "scheduling", text: `No times for the ${type} have been sent yet.`, suggestion: "Open the profile and press “Send new times”." }); }
        else if (waited(since)) add({
          kind: "choose_time", group: "others", since, section: "scheduling", text: `${p.name} has not chosen a time for the ${type}.`,
          ...(i.nudge_sent_at ? { reminded: i.nudge_sent_at, ...CALL } : { suggestion: "Nothing yet. A reminder goes out by itself." }),
        });
      }
      const asked = i.requests.findLast((r) => r.proposed?.length)?.at ?? i.offered_at ?? i.created_at;
      if ((i.status === "awaiting_interviewer" || (i.status === "confirmed" && !over && i.move_open)) && !notices.length && waited(asked)) add({
        kind: "confirm_time", group: "others", since: new Date(asked), section: "scheduling", text: `${i.interviewer} has not confirmed a time for ${p.name}.`, suggestion: `Ask ${i.interviewer} directly.`,
      });
      if (i.status === "confirmed" && !over && !notices.length && i.starts_at && -hours(i.starts_at) <= limits.inviteHours && i.starts_at > now && i.candidate_rsvp !== "accepted") add({
        kind: "invite", group: "others", urgent: true, since: i.offered_at ?? i.created_at, section: "scheduling",
        text: `The ${type} starts within ${limits.inviteHours} hours, and ${p.name} has ${i.candidate_rsvp === "declined" ? "declined" : i.candidate_rsvp === "tentative" ? "only said maybe to" : "not answered"} the calendar invite.`,
        suggestion: "Call them to make sure they are coming.", call: true,
      });

      if (i.not_held_at && !notices.length && open) add({
        kind: "not_held", group: "you", urgent: true, since: i.not_held_at, section: "scheduling", text: `The ${type} did not take place, and no new time is set.`, suggestion: "Cancel it, then send new times.",
      });
      if (over && !i.not_held_at && !i.feedback_at && waited(i.ends_at!)) {
        const ignored = i.reminded_at && waited(i.reminded_at);
        add({ kind: "feedback", group: ignored ? "you" : "others", since: i.ends_at!, reminded: i.reminded_at ?? undefined,
          text: `${i.interviewer} has not sent feedback for the ${type}.`,
          suggestion: ignored ? `Message ${i.interviewer} directly. The reminder did not help.` : i.reminded_at ? "Give them today to answer the reminder." : "Nothing yet. A reminder goes out by itself." });
      }
      if (i.feedback_at && !i.settled_at) {
        const ignored = i.reminded_at && waited(i.reminded_at);
        if (i.checked && waited(i.feedback_at)) add({
          kind: "wording", group: ignored ? "you" : "others", since: i.feedback_at, reminded: i.reminded_at ?? undefined, text: `${i.interviewer} has not answered the wording check on their feedback.`,
          suggestion: `Ask ${i.interviewer} to edit the flagged words or say why they stay.` });
      }
      // The emails among them are reported by `messages`.
      const broken = i.broken.filter((step) => !["ask", "ready", "remind", "guide_email", "notetaker", "notes", "offer_terms"].includes(step));
      if (broken.length) add({
        kind: "step_failed", group: "you", since: i.feedback_at ?? i.ends_at ?? i.created_at, text: `Claude could not finish the ${broken.includes("check") ? "wording check" : broken.includes("guide") ? "interview guide" : broken.includes("summary") ? "decision summary" : "interview notes"} for the ${type}.`,
        suggestion: "Press “Try again” on the profile, or go on without it.",
      });
    }
    nextStep();
  }

  /** Nothing is being arranged, so someone has to say what happens next. */
  function nextStep() {
    const latest = p.interviews.at(-1);
    if (latest && latest.status !== "completed") return;
    // Wording that was flagged has to be answered first. That is its own item.
    if (latest?.feedback_at && !latest.settled_at) return;
    if (p.offer) return;
    const done = new Set(p.interviews.filter((i) => i.status === "completed").map((i) => i.round)).size;
    if (done >= p.rounds_needed) {
      if (p.cleared) return add({ kind: "decide", group: "you", urgent: true, since: p.stage_since, section: "offer", text: "Strong yes in every round. The offer has not been started.", suggestion: "Ask the hiring manager for the terms." });
      const since = last([p.stage_since, latest?.settled_at, latest?.ends_at]);
      if (overdue(since)) add({
        kind: "decide", group: "you", since, section: "offer", text: `Every round is finished. Answers: ${p.interviews.map(voteOf).join(", ")}.`,
        suggestion: adviceOf(latest) ?? "Read the feedback, then start the offer or reject with a note.",
      });
      return;
    }
    if (!latest || !done) {
      if (overdue(p.stage_since)) add({
        kind: "not_invited", group: "you", since: p.stage_since, section: "scheduling", text: p.status === "shortlisted" ? "Shortlisted, but no interview is being arranged." : "In the interview stage, but no interview is being arranged.",
        suggestion: "Press “Send interview times” on the profile." });
      return;
    }
    const since = last([latest.settled_at, latest.ends_at, latest.created_at]);
    if (overdue(since)) add({
      kind: "round_on_hold", group: "you", since, section: "scheduling",
      text: `The next round is on hold. ${latest.interviewer} answered ${latest.recommendation ? `“${voteOf(latest)}”` : "nothing"} after the ${interviewType(latest.round).toLowerCase()}.`,
      suggestion: adviceOf(latest) ?? "Send times for the next round, or reject with a note.",
    });
  }

  function offer({ status, terms, has_letter, created_at, sent_at, reminded_at }: NonNullable<Facts["offer"]>) {
    if (status === "draft") {
      const request = terms.request;
      if (request) {
        // Someone who changed the letter just now is working on it.
        const since = has_letter ? last([request.sent_at, created_at]) : new Date(request.sent_at);
        const closed = hours(request.sent_at) >= offerConfig.linkDays * 24;
        const ignored = reminded_at && waited(reminded_at);
        const missing = has_letter ? "has not approved the offer letter" : "has not filled in the offer terms";
        if (closed || waited(since)) add({
          kind: "offer_terms", group: closed || ignored ? "you" : "others", since, section: "offer", reminded: reminded_at ?? undefined,
          text: `${request.name} ${missing}${closed ? ", and their link has stopped working" : ""}.`,
          suggestion: closed || ignored ? "Ask someone else on the profile, or put in your own name." : reminded_at ? "Give them today to answer the reminder." : "Nothing yet. A reminder goes out by itself." });
      } else if (has_letter && waited(created_at)) add({
        kind: "offer_draft", group: "you", since: created_at, section: "offer", text: "The offer letter is written, but nobody has approved it.", suggestion: "Email it to the hiring manager from the profile." });
    }
    if (status === "sent" && sent_at) {
      const { signBy } = deadlines(sent_at, terms.start_date!);
      const left = (signBy - now.getTime()) / HOUR;
      if (left <= 0) add({ kind: "offer_expired", group: "you", urgent: true, since: new Date(signBy), section: "offer", text: "The offer was not signed in time, so the link has stopped working.", suggestion: "Talk to them, then withdraw it or prepare a new one." });
      else if (hours(sent_at) >= limits.offerDays * 24 || left <= limits.signingHours) add({
        kind: "offer_unsigned", group: "others", urgent: left <= limits.signingHours, since: sent_at, section: "offer",
        text: `${p.name} has not signed the offer. It closes on ${longDate(new Date(signBy).toISOString().slice(0, 10))}.`, suggestion: "Call them and ask if they have questions.", call: true });
    }
  }

  function onboarding() {
    const row = p.onboarding;
    const since = p.offer?.signed_at ?? p.stage_since;
    if (row?.problem) add({ kind: "onboarding_problem", group: "you", urgent: true, since: row.created_at, section: "onboarding", text: sentence(row.problem.split("\n")[0]), suggestion: "Open the profile and fix it, then try again." });
    if (p.status !== "offer_signed") return;
    const failed = ONBOARDING_CHECKS.filter((check) => p.checks[check] === "failed");
    const left = ONBOARDING_CHECKS.length - ONBOARDING_CHECKS.filter((check) => p.checks[check] === "cleared").length;
    const start = p.offer?.terms.start_date;
    const soon = Boolean(start) && -hours(`${start}T00:00:00Z`) <= limits.startDays * 24;
    const first = start ? ` The first day is ${longDate(start)}.` : "";
    if (failed.length) add({ kind: "check_failed", group: "you", urgent: true, since, section: "onboarding", text: `An onboarding check failed.${first}`, suggestion: "Decide with HR if the offer still stands." });
    else if (left && (soon || waited(since))) add({
      kind: "checks_open", group: "you", urgent: soon, since, section: "onboarding", text: `${left} of ${ONBOARDING_CHECKS.length} onboarding checks are open.${first}`, suggestion: "Record the results that have come in." });
    if (row?.invite_sent_at && !row.joined_at && !row.problem && waited(row.invite_sent_at)) add({
      kind: "join_slack", group: "others", urgent: soon, since: row.invite_sent_at, section: "onboarding", text: `${p.name} has not joined Slack.${first}`, suggestion: "Ask if the invite arrived." });
  }

  function messages() {
    // Scheduling and onboarding already explain their own failed messages.
    const explained = needs.some((n) => n.kind === "onboarding_problem" || /may not have arrived/.test(n.text));
    const [message] = p.unsent;
    if (!message || explained) return;
    const which = message.subject ? `The email “${message.subject}”` : "A Slack message";
    add({ kind: "message_failed", group: "you", since: message.attempted_at,
      text: `${which} ${message.status === "failed" ? "was not sent" : "may not have arrived"}.${p.unsent.length > 1 ? ` ${p.unsent.length - 1} more did not go out.` : ""}`,
      suggestion: "Check the outbox, then send it again or contact them yourself." });
  }

  /** The last safety net: nobody can sit in a stage unseen, whatever the rules above missed. */
  function quiet() {
    if (["onboarded", "rejected", "withdrawn"].includes(p.status)) return;
    // The candidate has time to think. `offer` speaks up when it is over.
    if (p.status === "offer" && p.offer?.status === "sent") return;
    if (p.interviews.some((i) => i.status === "confirmed" && i.ends_at && i.ends_at > now && !i.not_held_at)) return;
    const since = last([p.stage_since, p.screening_started_at, p.offer?.created_at, p.offer?.sent_at, p.offer?.terms.request?.sent_at, p.onboarding?.joined_at,
      ...p.interviews.flatMap((i) => [i.created_at, i.offered_at, i.ends_at, i.feedback_at, i.settled_at, ...i.requests.map((r) => r.at)])]);
    if (waited(since)) add({ kind: "stuck", group: "you", since, text: "Nothing has happened for more than a day, and nothing is planned.", suggestion: "Open the profile and decide the next step." });
  }
}

/** The current notice and every message that nobody has answered, each with its time. */
function noticesOf(i: InterviewFacts): { text: string; at: Date }[] {
  const open = openMessages(i);
  return openNotices(i).map((text) => {
    const message = open.findLast((r) => r.needs_person === text);
    return { text, at: message ? new Date(message.at) : i.attention_at ?? i.created_at };
  });
}

/** What Claude's decision summary suggested. A sample summary counts for nothing. */
function adviceOf(i: InterviewFacts | undefined): string | null {
  const s = i?.decision_summary;
  return s && !s.is_mock ? `Claude suggests: ${actionLabel(s).toLowerCase()}. ${sentence(withoutIds(s.action_reason))}`.trim() : null;
}

/** Urgent first, then what only the recruiter can do, then the kind, then the longest wait. */
export function byImportance(a: Need, b: Need): number {
  return Number(b.urgent) - Number(a.urgent) || Number(b.group === "you") - Number(a.group === "you")
    || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.since.getTime() - b.since.getTime();
}
