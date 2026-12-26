import { compose } from "@/features/scheduling/emails";
import type { Interview } from "@/features/scheduling/store";
import { config } from "@/lib/config";

export const interviewerPage = (i: Interview) => `${config.appUrl()}/interview/feedback/${i.interviewer_token}`;

export function guideEmail(i: Interview) {
  return compose({
    subject: `Your plan for the interview with ${i.candidate_name}`,
    name: i.interviewer_name,
    before: [`Your ${i.job_title} interview with ${i.candidate_name} is coming up. We drafted topics about the points that are still open. You can change, remove or add topics until the interview starts.`],
    button: { label: "Open your plan", url: interviewerPage(i) },
    after: ["After the interview, use the same page to rate these topics and write your review."],
  });
}

export function askEmail(i: Interview) {
  return compose({
    subject: `How was the interview with ${i.candidate_name}?`,
    name: i.interviewer_name,
    before: [`Please write your feedback on ${i.candidate_name} for the ${i.job_title} role while it is fresh. It takes a few minutes.`],
    button: { label: "Write your feedback", url: interviewerPage(i) },
    after: ["If the interview did not take place, you can say so on the same page."],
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
