import { config, isLive } from "@/lib/config";
import { formatTime, outsideHours } from "./availability";
import { interviewType, offerOf, type Interview } from "./store";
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
const { slotMinutes: minutes, minChoices, maxChoices } = config.scheduling;
const forCandidate = (i: Interview, times: Date[]) => times.map((t) => formatTime(t, i.candidate_timezone ?? i.interviewer_timezone));

/** Told before the call, in the first email and in the invite. `refused` = they already said no to it. */
export const notetakerNotice = (howToRefuse: string, refused = false) =>
  isLive.notetaker() && !refused
    ? [`An AI notetaker, Fireflies, joins the call to write a transcript, unless you say no. ${howToRefuse} Saying no does not affect your application.`]
    : [];

export function offerEmail(i: Interview) {
  return compose({
    subject: `Choose times for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: [
      `We would like to invite you to a ${minutes}-minute video ${roundName(i)} with ${i.interviewer_name} for the ${i.job_title} role.`,
      `Please choose ${minChoices} to ${maxChoices} times that suit you. The page shows when ${i.interviewer_name} is free over the next two weeks, in your own time zone.`,
    ],
    button: { label: "Choose times", url: candidateLink(i) },
    after: [
      `${i.interviewer_name} confirms one of them, and you then get a calendar invite with the video link.`,
      ...notetakerNotice("You can turn it off on the same page after you choose times."),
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

/** The interviewer could not make the candidate's times and gave their own. */
export function offeredEmail(i: Interview, times: Date[]) {
  return compose({
    subject: `${i.interviewer_name} can make these times for your ${i.job_title} interview`,
    name: i.candidate_name,
    before: [`${i.interviewer_name} cannot make the times you chose. We are sorry about that. They can make these:`],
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

/** `quote` = what the candidate wrote, when the times come from their message. `reminder` = they did not answer the first email. */
export function approvalEmail(i: Interview, times: Date[], quote: string | null, reminder = false) {
  const one = times.length === 1;
  return compose({
    subject: `${reminder ? "Reminder: c" : "C"}hoose a time to interview ${i.candidate_name}`,
    name: i.interviewer_name,
    before: [
      ...(reminder ? [`${i.candidate_name} is still waiting for your answer.`] : []),
      quote ? `${i.candidate_name} (${i.job_title}) asked for a different interview time. They wrote:`
        : `${i.candidate_name} can do ${one ? "this time" : "any of these times"} for the ${i.job_title} ${roundName(i)}, ${minutes} minutes on video.`,
    ],
    quote: quote ?? undefined,
    times: times.map((t) => formatTime(t, i.interviewer_timezone)),
    button: { label: one ? "Confirm or suggest others" : "Confirm one or suggest others", url: interviewerLink(i) },
    after: [
      ...(times.some((t) => outsideHours(t, i.interviewer_timezone))
        ? [`Some of these are outside 9 AM to 5 PM, because of the time difference with ${zonePlace(i.candidate_timezone ?? i.interviewer_timezone)}. Suggest others if that does not suit you.`] : []),
      `${one ? "It is" : "They are"} held on your calendar until you answer. Confirming one sends the invite to both of you${one ? "" : " and frees the rest"}. If none work, choose times that do on the same page.`,
    ],
  });
}
