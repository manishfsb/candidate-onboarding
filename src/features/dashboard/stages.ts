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
} as const;

export type Stage = keyof typeof stages;
export const stageKeys = Object.keys(stages) as Stage[];
export const scoreStatuses: readonly Status[] = ["applied", "screened", "shortlisted"];

export function boardStage(status: Status, round: number | null): Stage {
  if (status === "in_interview") return !round || round < 2 ? "first" : round === 2 ? "second" : "third";
  return status;
}
