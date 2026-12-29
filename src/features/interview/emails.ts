import { compose } from "@/features/scheduling/emails";
import type { Interview } from "@/features/scheduling/store";
import { config } from "@/lib/config";
import type { Analysis } from "./analysis";
import { coverageOf } from "./labels";

export const interviewerPage = (i: Interview) => `${config.appUrl()}/interview/feedback/${i.interviewer_token}`;

/** Signing in as this interviewer, with only the password left to type. Their own page lists the feedback under "Waiting for you". */
export const signInPage = (i: Interview) => `${config.appUrl()}/login?as=${i.interviewer_id}`;

export function guideEmail(i: Interview) {
  return compose({
    subject: `Your plan for the interview with ${i.candidate_name}`,
    name: i.interviewer_name,
    before: [`Your ${i.job_title} interview with ${i.candidate_name} is coming up. We drafted topics about the points that are still open. You can change, remove or add topics until the interview starts.`],
    button: { label: "Open your plan", url: interviewerPage(i) },
    after: ["After the interview, use the same page to rate these topics and write your review."],
  });
}

/** Says how far each topic was discussed. How well it went is only shown once they have written their own view. */
export function readyEmail(i: Interview, { topics }: Pick<Analysis, "topics">) {
  return compose({
    subject: `Waiting for your feedback on ${i.candidate_name}`,
    name: i.interviewer_name,
    before: [
      `The transcript of your interview with ${i.candidate_name} for the ${i.job_title} role has arrived, and Claude has done its first assessment. It is waiting for your feedback.`,
      "Your topics in the conversation:",
    ],
    times: topics.map((topic) => `${topic.topic}: ${coverageOf(topic).label.toLowerCase()}`),
    button: { label: "Write your feedback", url: signInPage(i) },
    after: ["It takes a few minutes, and it is easiest now, while the conversation is fresh."],
  });
}

export function askEmail(i: Interview) {
  return compose({
    subject: `How was the interview with ${i.candidate_name}?`,
    name: i.interviewer_name,
    before: [`Please write your feedback on ${i.candidate_name} for the ${i.job_title} role while it is fresh. It takes a few minutes.`],
    button: { label: "Write your feedback", url: signInPage(i) },
    after: ["If the interview did not take place, you can say so there."],
  });
}

export function remindEmail(i: Interview, answerFlags: boolean) {
  return compose({
    subject: `Reminder: your feedback on ${i.candidate_name}`,
    name: i.interviewer_name,
    before: [answerFlags
      ? `Your feedback on ${i.candidate_name} has a few passages to look at again. The decision waits until you have edited or kept them.`
      : `We do not have your feedback on ${i.candidate_name} for the ${i.job_title} role yet. The decision waits for it.`],
    button: { label: answerFlags ? "Look at your feedback" : "Write your feedback", url: interviewerPage(i) },
  });
}
