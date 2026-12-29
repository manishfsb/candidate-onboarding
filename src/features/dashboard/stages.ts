import type { Status } from "@/lib/status";

export const stages = {
  applied: "Applied",
  screened: "Screened",
  shortlisted: "Shortlisted",
  first: "First Interview",
  second: "Second Interview",
  third: "Third Interview",
  offer: "Offer",
  offer_signed: "Signed",
  onboarded: "Onboarded",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
} as const;

export type Stage = keyof typeof stages;
/** The profile shows Onboarding between Signed and Onboarded. The board keeps those people under Signed. */
export const profileStages = { ...stages, onboarding: "Onboarding" } as const;
export type ProfileStage = keyof typeof profileStages;
const EXTRA_ROUNDS = ["Fourth", "Fifth", "Sixth"];
/** The board keeps rounds after the third under Third Interview. On the profile each has its own name. */
export const visitName = ({ stage, round = 1 }: { stage: ProfileStage; round?: number }) =>
  round > 3 ? `${EXTRA_ROUNDS[round - 4] ?? `${round}th`} Interview` : profileStages[stage];
export const stageKeys = Object.keys(stages) as Stage[];
export const scoreStatuses: readonly Status[] = ["applied", "screened", "shortlisted"];

/**
 * `cleared`: every round is done and every interviewer said "strong yes". The board shows that as Offer at once.
 * The saved status changes only when a person approves the letter, because "offer" means that it was sent.
 */
export function boardStage(status: Status, round: number | null, cleared = false): Stage {
  if (status === "in_interview" && cleared) return "offer";
  if (status === "in_interview") return !round || round < 2 ? "first" : round === 2 ? "second" : "third";
  return status;
}
