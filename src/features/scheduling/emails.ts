import { joinLink } from "@/features/interview/join";
import { config, isLive } from "@/lib/config";
import { clocksDiffer, formatTime, formatToday, outsideHours } from "./availability";
import { adjustmentsOf, interviewType, mayAskOutside, offerOf, type Interview, type TimeRequest } from "./store";
import { zonePlace } from "./zones";

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Marks words that are bold in the HTML version. Nobody can type these characters into a form. */
const strong = (text: string | number) => `\u0001${text}\u0002`;
/** The same text without bold, for plain emails and calendar events. */
export const plain = (text: string) => text.replace(/[\u0001\u0002]/g, "");
const bold = (html: string) => html.replaceAll("\u0001", "<strong>").replaceAll("\u0002", "</strong>");

/** One plain and one HTML version from the same parts, so they always say the same thing. */
export function compose(input: {
  subject: string;
  name: string;
  before: string[];
  times?: string[];
  quote?: string;
  button: { label: string; url: string };
  after?: string[];
  /** A smaller button below the text, for a page that matters less than the main one. */
  second?: { label: string; url: string };
}) {
  const { subject, name, before, times = [], quote, button, after = [], second } = input;
  const greeting = `Hi ${name.trim().split(/\s+/, 1)[0]},`;
  const signature = "The Niural Recruiting Team";
  const p = (text: string) => `<p style="margin:0 0 16px">${bold(escape(text))}</p>`;
  return {
    subject,
    text: [
      greeting, ...before,
      ...(quote ? [`"${quote}"`] : []),
      ...(times.length ? [times.map((t) => `- ${t}`).join("\n")] : []),
      `${button.label}: ${button.url}`, ...after, ...(second ? [`${second.label}: ${second.url}`] : []), `--\n${signature}`,
    ].map(plain).join("\n\n"),
    html: `<div style="max-width:560px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#171631">
${p(greeting)}${before.map(p).join("")}${
      quote ? `<blockquote style="margin:0 0 16px;padding:8px 14px;border-left:3px solid #c9c2f5;color:#48455f;white-space:pre-wrap">${escape(quote)}</blockquote>` : ""
    }${times.length ? `<ul style="margin:0 0 20px;padding-left:20px">${times.map((t) => `<li style="margin:4px 0">${escape(t)}</li>`).join("")}</ul>` : ""}
<p style="margin:0 0 20px"><a href="${escape(button.url)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#4b3bd1;color:#ffffff;text-decoration:none;font-weight:bold">${escape(button.label)}</a></p>
${after.map(p).join("")}${
      second ? `<p style="margin:0 0 16px"><a href="${escape(second.url)}" style="display:inline-block;padding:6px 12px;border:1px solid #c9c2f5;border-radius:6px;color:#4b3bd1;font-size:13px;text-decoration:none;font-weight:bold">${escape(second.label)}</a></p>` : ""
    }<p style="margin:24px 0 0;padding-top:14px;border-top:1px solid #e1deec;color:#4b3bd1;font-size:13px;font-weight:bold;letter-spacing:.02em">${signature}</p></div>`,
  };
}

const candidateLink = (i: Interview) => `${config.appUrl()}/interview/${i.candidate_token}`;
const interviewerLink = (i: Interview) => `${config.appUrl()}/interview/review/${i.interviewer_token}`;
const roundName = (i: Interview) => interviewType(i.round).toLowerCase();
const { slotMinutes: minutes, minChoices, maxChoices } = config.scheduling;
const forCandidate = (i: Interview, times: Date[]) => times.map((t) => formatTime(t, i.candidate_timezone ?? i.interviewer_timezone));

/** Told before the call, in the first email and in the invite. `refused` = they already said no to it. */
export const notetakerNotice = (howToRefuse: string, refused = false) =>
  isLive.notetaker() && !refused
    ? [`An AI notetaker, ${strong("Fireflies")}, joins the call to write a transcript, unless you say no. ${howToRefuse} Saying no does not affect your application.`]
    : [];

export function offerEmail(i: Interview) {
  return compose({
    subject: `Choose times for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: [
      `We would like to invite you to a ${strong(`${minutes}-minute`)} video ${roundName(i)} with ${strong(i.interviewer_name)} for the ${strong(i.job_title)} role.`,
      `Please choose ${minChoices} to ${maxChoices} times that suit you. The page shows when ${i.interviewer_name} is free over the ${strong("next two weeks")}.${mayAskOutside(i) ? ` You can also ask for an earlier or later hour there. ${i.interviewer_name} has to confirm that first.` : ""}`,
    ],
    button: { label: "Choose times", url: candidateLink(i) },
    after: [
      `${config.scheduling.bookAtOnce ? "We book the earliest one in working hours that is still free" : `${i.interviewer_name} confirms one of them`}, and you get an invite with the Google Meet link. Please answer Yes there. If something changes, answer No and we will help you find another time.`,
      ...notetakerNotice("You can turn it off on the same page after you choose times."),
    ],
  });
}

/** `times` = what the candidate asked for. `booked` = the time that stays, when they had asked to move a booked interview. `none` = there is nothing to choose from. */
export function refusedEmail(i: Interview, times: string[], booked?: string, none = false) {
  return compose({
    subject: booked ? `Your ${i.job_title} interview stays at its current time` : none ? `Your ${i.job_title} interview` : `Please choose another time for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: [`${i.interviewer_name} cannot make ${times.length > 1 ? "the times you chose" : times[0]}. We are sorry about that.`,
      booked ? `Your interview stays booked for ${booked}. If you still need to change it, the page shows the times that are free now.`
        : none ? "No other time is free in the next four weeks. A recruiter will contact you to agree a time." : "The page shows the times that are free now."],
    button: { label: booked || none ? "See your interview" : "Choose another time", url: candidateLink(i) },
  });
}

/** The interviewer could not make the candidate's times, or the booked one any more, and gave their own. */
export function offeredEmail(i: Interview, times: Date[], gaveUp?: string) {
  const [old] = gaveUp ? forCandidate(i, [new Date(gaveUp)]) : [];
  return compose({
    subject: old ? `Your ${i.job_title} interview has to move` : `${i.interviewer_name} can make these times for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: [`${strong(i.interviewer_name)} cannot make ${old ? `your interview on ${strong(old)} any more, so it is cancelled` : "the times you chose"}. We are sorry about that. They can make these:`],
    times: forCandidate(i, times),
    button: { label: "Choose one", url: candidateLink(i) },
    after: ["Your choice is booked at once, and you get a calendar invite. If none of them work, tell us on the same page and a recruiter will contact you."],
  });
}

export function nudgeEmail(i: Interview) {
  const offered = Boolean(offerOf(i));
  return compose({
    subject: `Reminder: choose ${offered ? "a time" : "times"} for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: [offered
      ? `${i.interviewer_name} sent you times for your ${roundName(i)}, and you have not chosen one yet. It takes less than a minute.`
      : `You have not chosen times for your ${roundName(i)} with ${i.interviewer_name} yet. It takes less than a minute.`],
    button: { label: offered ? "Choose one" : "Choose times", url: candidateLink(i) },
    after: ["If none of the times work, you can tell us on the same page."],
  });
}

/** Before a booked interview. `dayBefore` = there is still time to answer the invite. `refused` = no recording. */
export function soonEmail(i: Interview, at: Date, who: "candidate" | "interviewer", { dayBefore = false, refused = false, toRecruiter = false } = {}) {
  const zone = who === "interviewer" ? i.interviewer_timezone : i.candidate_timezone ?? i.interviewer_timezone;
  // Two hours before is nearly always the same day. Shortly after midnight it is not, and then the date is clearer.
  const today = formatToday(at, zone);
  const [inSubject, inText] = today ? [` ${today}`, strong(today)] : [`, ${formatTime(at, zone)}`, `on ${strong(formatTime(at, zone))}`];
  if (who === "interviewer") return compose({
    subject: `Reminder: interview with ${i.candidate_name}${inSubject}`,
    name: i.interviewer_name,
    before: [`Your ${roundName(i)} with ${strong(i.candidate_name)} for the ${i.job_title} role is ${inText}.`],
    button: { label: "Join on Google Meet", url: joinLink(i.meet_link!, i.interviewer_email) },
    after: [
      ...adjustmentLines(i, toRecruiter),
      ...(refused ? [`${strong(`${i.candidate_name} does not want to be recorded.`)} No notetaker joins. Please do not record the call.`]
        : isLive.notetaker() ? [`The notetaker, ${strong("Fireflies")}, asks to join. Tell ${i.candidate_name.split(" ")[0]} before you let it in.`] : []),
    ],
    second: { label: "Open your plan and review form", url: `${config.appUrl()}/interview/feedback/${i.interviewer_token}` },
  });
  return compose({
    subject: `Reminder: your ${i.job_title} interview${inSubject}`,
    name: i.candidate_name,
    before: [`Your ${strong(`${minutes}-minute`)} video ${roundName(i)} with ${strong(i.interviewer_name)} for the ${i.job_title} role is ${inText}.`],
    button: dayBefore ? { label: "See your interview", url: candidateLink(i) } : { label: "Join on Google Meet", url: i.meet_link! },
    after: [
      ...(dayBefore && i.candidate_rsvp === "needs_action" ? ["You have not answered the calendar invite yet. Please answer Yes there, so we know that you are coming."] : []),
      ...(dayBefore ? notetakerNotice("You can turn it off on your interview page.", refused) : []),
      `If something came up, write to us on ${dayBefore ? "the same" : "your interview"} page.`,
    ],
    second: dayBefore ? undefined : { label: "Open your interview page", url: candidateLink(i) },
  });
}

/** Why the interviewer is asked about an evening or an early morning. Their calendar says little about those hours. */
export function outsideNote(i: Interview, times: Date[]): string {
  const theirs = i.candidate_timezone ?? i.interviewer_timezone;
  const which = times.length === 1 ? "This is" : times.every((t) => outsideHours(t, i.interviewer_timezone)) ? "These are" : "Some of these are";
  const why = clocksDiffer(theirs, i.interviewer_timezone) ? `of the time difference with ${zonePlace(theirs)}` : `no free time in those hours suits ${i.candidate_name}`;
  return `${which} outside 9 AM to 5 PM, because ${why}.`;
}

/**
 * The times are not in the email: the page shows them on the interviewer's calendar, next to their meetings,
 * with what the candidate wrote. `toRecruiter` = see `adjustmentLines`. `reminder` = they did not answer the first email.
 */
export function approvalEmail(i: Interview, times: Date[], toRecruiter: boolean, reminder = false) {
  const one = times.length === 1;
  return compose({
    subject: `${reminder ? "Reminder: c" : "C"}hoose a time to interview ${i.candidate_name}`,
    name: i.interviewer_name,
    before: [
      ...(reminder ? [`${i.candidate_name} is still waiting for your answer.`] : []),
      `${i.candidate_name} sent ${one ? "a time" : `${times.length} times`} for the ${i.job_title} ${roundName(i)}, ${minutes} minutes on video.`,
    ],
    button: { label: `See ${one ? "it" : "them"} on your calendar`, url: interviewerLink(i) },
    after: [
      ...adjustmentLines(i, toRecruiter),
      ...(times.some((t) => outsideHours(t, i.interviewer_timezone))
        ? [`${outsideNote(i, times)}`] : []),
      `${one ? "The time is" : `The ${times.length} times are`} marked next to your meetings, and held until you answer. Click one and confirm it, and you both get the invite${one ? "" : ". The rest are freed"}. If none work, click times that do. There is nothing to type.`,
    ],
  });
}

/** The app booked the candidate's earliest time. The interviewer has nothing to do, unless they cannot make it. */
export function bookedEmail(i: Interview, at: Date, toRecruiter: boolean) {
  return compose({
    subject: `Interview booked with ${i.candidate_name}`,
    name: i.interviewer_name,
    before: [`Your ${strong(`${minutes}-minute`)} video ${roundName(i)} with ${strong(i.candidate_name)} for the ${i.job_title} role is on ${strong(formatTime(at, i.interviewer_timezone))}.`,
      "This time was free on your calendar. The event is there now, with the Google Meet link."],
    button: { label: "See the interview", url: interviewerLink(i) },
    after: [...adjustmentLines(i, toRecruiter), `If you cannot make it, choose other times on the same page, and ${i.candidate_name} picks one of them.`],
  });
}

/**
 * What an interviewer is told about a request such as captions. A recruiter who interviews arranges it and reads
 * the candidate's own words. Other interviewers only hear that there is something to prepare, because the message
 * can be about someone's health.
 */
export function adjustmentLines(i: Interview, toRecruiter: boolean): string[] {
  const asked = adjustmentsOf(i);
  if (!asked.length) return [];
  return toRecruiter
    ? [`${strong("Please prepare:")} ${i.candidate_name} asked for an adjustment for the interview. They wrote: ${asked.map((text) => `“${text}”`).join(" ")}`]
    : [`${strong("Please prepare:")} ${i.candidate_name} asked for an adjustment for the interview. The recruiting team will tell you what to arrange.`];
}

/** The time on both clocks, for the event that both people see. Empty when their clocks agree. */
export function bothClocks(i: Interview, at: Date): string[] {
  const theirs = i.candidate_timezone;
  if (!theirs || !clocksDiffer(theirs, i.interviewer_timezone, at)) return [];
  return [`For ${i.candidate_name}: ${formatTime(at, theirs)}\nFor ${i.interviewer_name}: ${formatTime(at, i.interviewer_timezone)}`];
}

/** They answered No in the calendar invite of a booked interview. The booking stays until there is a new time. */
export function saidNoEmail(i: Interview, at: Date, who: "candidate" | "interviewer") {
  const candidate = who === "candidate";
  return compose({
    subject: candidate ? `Do you need another time for your ${i.job_title} interview?` : `Choose other times to interview ${i.candidate_name}`,
    name: candidate ? i.candidate_name : i.interviewer_name,
    before: [`You answered No to the invite for ${strong(formatTime(at, candidate ? (i.candidate_timezone ?? i.interviewer_timezone) : i.interviewer_timezone))}.`,
      candidate ? "You can choose another time on your interview page. If you no longer want to continue, you can withdraw there too."
        : `Choose a few times that suit you, and ${i.candidate_name} picks one of them. Until you send them, the interview stays booked.`],
    button: { label: candidate ? "Open your interview page" : "Choose other times", url: candidate ? candidateLink(i) : `${interviewerLink(i)}?other=1` },
  });
}

/** `reader` = who gets it. Only a recruiter sees the reason, because it was not written for the interviewer. */
export function withdrawnEmail(i: Interview, request: TimeRequest, reader: "candidate" | "interviewer" | "recruiter") {
  const self = reader === "candidate";
  const zone = self ? (i.candidate_timezone ?? i.interviewer_timezone) : i.interviewer_timezone;
  const booked = request.gave_up && formatTime(new Date(request.gave_up), zone);
  if (self)
    return compose({
      subject: `You withdrew your application for ${i.job_title}`,
      name: i.candidate_name,
      before: [`We have withdrawn your application for the ${strong(i.job_title)} role, as you asked.${booked ? ` Your interview on ${booked} is cancelled.` : ""}`,
        "Thank you for your time. If this was a mistake, reply to this email. You are welcome to apply for other roles."],
      button: { label: "See open roles", url: `${config.appUrl()}/careers` },
    });
  return compose({
    subject: `${i.candidate_name} withdrew from the ${i.job_title} role`,
    name: reader === "interviewer" ? i.interviewer_name : "team",
    before: [`${strong(i.candidate_name)} no longer wants to continue with the ${strong(i.job_title)} role.`,
      `${booked ? `The interview on ${strong(booked)} is cancelled` : "No interview was booked"}, and every time held for it is free again. You do not have to do anything.`],
    quote: (reader === "recruiter" && request.text) || undefined,
    button: { label: "See the candidate", url: `${config.appUrl()}/admin/candidates/${i.application_id}` },
  });
}

/** Keeps the recruiter in the loop while a booked interview moves. Nothing waits for them. */
export function movingEmail(i: Interview, request: TimeRequest) {
  const at = (iso: string) => formatTime(new Date(iso), i.interviewer_timezone);
  return compose({
    subject: `For your information: the interview with ${i.candidate_name} may move`,
    name: "team",
    before: [request.gave_up
      ? `${i.interviewer_name} cannot make the ${i.job_title} interview with ${strong(i.candidate_name)} on ${at(request.gave_up)} any more and sent other times. ${i.candidate_name} chooses one of these:`
      : `${strong(i.candidate_name)} asked to move the ${i.job_title} interview. It stays booked until ${i.interviewer_name} says Yes to the new time:`],
    times: request.proposed.map(at),
    button: { label: "See the candidate", url: `${config.appUrl()}/admin/candidates/${i.application_id}` },
    after: ["You do not have to do anything. We tell you if nobody answers."],
  });
}
