import { config, isLive } from "@/lib/config";
import { formatTime, outsideHours } from "./availability";
import { interviewType, type Interview } from "./store";
import { zonePlace } from "./zones";

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** One plain and one HTML version from the same parts, so they always say the same thing. */
export function compose(input: {
  subject: string;
  name: string;
  before: string[];
  times?: string[];
  quote?: string;
  button: { label: string; url: string };
  after?: string[];
}) {
  const { subject, name, before, times = [], quote, button, after = [] } = input;
  const greeting = `Hi ${name.trim().split(/\s+/, 1)[0]},`;
  const signature = "The Niural Recruiting Team";
  const p = (text: string) => `<p style="margin:0 0 16px">${escape(text)}</p>`;
  return {
    subject,
    text: [
      greeting, ...before,
      ...(quote ? [`"${quote}"`] : []),
      ...(times.length ? [times.map((t) => `- ${t}`).join("\n")] : []),
      `${button.label}: ${button.url}`, ...after, signature,
    ].join("\n\n"),
    html: `<div style="max-width:560px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#171631">
${p(greeting)}${before.map(p).join("")}${
      quote ? `<blockquote style="margin:0 0 16px;padding:8px 14px;border-left:3px solid #c9c2f5;color:#48455f;white-space:pre-wrap">${escape(quote)}</blockquote>` : ""
    }${times.length ? `<ul style="margin:0 0 20px;padding-left:20px">${times.map((t) => `<li style="margin:4px 0">${escape(t)}</li>`).join("")}</ul>` : ""}
<p style="margin:0 0 20px"><a href="${escape(button.url)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#4b3bd1;color:#ffffff;text-decoration:none;font-weight:bold">${escape(button.label)}</a></p>
${after.map(p).join("")}<p style="margin:0">${signature}</p></div>`,
  };
}

const candidateLink = (i: Interview) => `${config.appUrl()}/interview/${i.candidate_token}`;
const interviewerLink = (i: Interview) => `${config.appUrl()}/interview/review/${i.interviewer_token}`;
const roundName = (i: Interview) => interviewType(i.round).toLowerCase();
const minutes = config.scheduling.slotMinutes;

/** Told before the call, in the first email and in the invite. `refused` = they already said no to it. */
export const notetakerNotice = (howToRefuse: string, refused = false) =>
  isLive.notetaker() && !refused
    ? [`An AI notetaker, Fireflies, joins the call to write a transcript, unless you say no. ${howToRefuse} Saying no does not affect your application.`]
    : [];

export function offerEmail(i: Interview) {
  return compose({
    subject: `Choose a time for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: [
      `We would like to invite you to a ${minutes}-minute video ${roundName(i)} with ${i.interviewer_name} for the ${i.job_title} role.`,
      `Please choose a time that suits you. The page shows when ${i.interviewer_name} is free over the next two weeks, in your own time zone.`,
    ],
    button: { label: "Choose a time", url: candidateLink(i) },
    after: [
      "As soon as you choose, we will send you a calendar invite with the video link.",
      ...notetakerNotice("You can turn it off on the same page after you choose a time."),
    ],
  });
}

/** `booked` = the time that stays, when they had asked to move a booked interview. */
export function refusedEmail(i: Interview, time: string, booked?: string) {
  return compose({
    subject: booked ? `Your ${i.job_title} interview stays at its current time` : `Please choose another time for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: [`${i.interviewer_name} cannot make ${time}. We are sorry about that.`,
      booked ? `Your interview stays booked for ${booked}. If you still need to change it, the page shows the times that are free now.` : "The page shows the times that are free now."],
    button: { label: booked ? "See your interview" : "Choose another time", url: candidateLink(i) },
  });
}

export function nudgeEmail(i: Interview) {
  return compose({
    subject: `Reminder: choose a time for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: [`You have not chosen a time for your ${roundName(i)} with ${i.interviewer_name} yet. It takes less than a minute.`],
    button: { label: "Choose a time", url: candidateLink(i) },
    after: ["If none of the times work, you can ask for another one on the same page."],
  });
}

export function fitsEmail(i: Interview, times: Date[]) {
  return compose({
    subject: `A time that fits for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: ["Thanks for telling us when you are free. We already hold a time that fits:"],
    times: times.map((t) => formatTime(t, i.candidate_timezone ?? i.interviewer_timezone)),
    button: { label: "Confirm this time", url: candidateLink(i) },
  });
}

export function approvalEmail(i: Interview, times: Date[], quote: string | null) {
  return compose({
    subject: `Can you interview ${i.candidate_name} at a different time?`,
    name: i.interviewer_name,
    before: [
      `${i.candidate_name} (${i.job_title}) asked for a different interview time.${quote ? " They wrote:" : ""}`,
    ],
    quote: quote ?? undefined,
    times: times.map((t) => formatTime(t, i.interviewer_timezone)),
    button: { label: "Approve or decline", url: interviewerLink(i) },
    after: [
      ...(times.some((t) => outsideHours(t, i.interviewer_timezone))
        ? [`Some of these are outside 9 AM to 5 PM, because of the time difference with ${zonePlace(i.candidate_timezone ?? i.interviewer_timezone)}. Decline if that does not suit you.`] : []),
      "These times are free on your calendar and held until you answer. Approving one sends the invite.",
    ],
  });
}
