import { compose } from "@/features/scheduling/emails";
import { config } from "@/lib/config";

export const termsLink = (token: string) => `${config.appUrl()}/offer/terms/${token}`;

export function termsEmail(input: { manager: string; candidate: string; job: string; token: string; until: string }) {
  const { manager, candidate, job, token, until } = input;
  return compose({
    subject: `${candidate} is ready for an offer: confirm the terms`,
    name: manager,
    before: [
      `${candidate} has finished the interviews for the ${job} role. Please confirm the terms of the offer.`,
      "We filled in what the job post says, such as the pay. You add the start date and change anything else in the letter itself. It takes a few minutes.",
    ],
    button: { label: "Open the offer letter", url: termsLink(token) },
    after: ["You will see the finished PDF before anything goes to the candidate.", `This link is private and works until ${until}.`],
  });
}

export function offerEmail(input: { candidate: string; job: string; token: string; signBy: string }) {
  const { candidate, job, token, signBy } = input;
  return compose({
    subject: "Your offer from Niural",
    name: candidate,
    before: [`We are pleased to offer you the role of ${job} at Niural. Please read the letter and sign it before ${signBy}.`],
    button: { label: "Read and sign your offer", url: `${config.appUrl()}/offer/${token}` },
    after: ["This link is private, so please do not share it."],
  });
}
