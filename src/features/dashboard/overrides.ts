import { humanChoices, type Status } from "@/lib/status";
import { boardStage, type Stage } from "./stages";

const rejectable: Status[] = ["applied", "screened", "shortlisted", "in_interview"];

export const MAX_NOTE = 2000;

// Only label actions owned by this dashboard. Offer and interview controls belong to later phases.
function labelFor(from: Status, to: Status) {
  if (to === "rejected" && rejectable.includes(from)) return "Reject";
  if (to === "withdrawn" && rejectable.includes(from)) return "Withdrew";
  if (from === "screened" && to === "shortlisted") return "Shortlist";
  if (from === "shortlisted" && to === "screened") return "Undo shortlist";
  if ((from === "rejected" || from === "withdrawn") && to === "screened") return "Reopen";
}

export function dashboardChoices(from: Status) {
  return humanChoices(from).flatMap((to) => {
    const label = labelFor(from, to);
    return label ? [{ to, label }] : [];
  });
}

export function boardMoves(status: Status, stage: Stage) {
  return dashboardChoices(status)
    .map(choice => ({ ...choice, stage: boardStage(choice.to, null) }))
    .filter(choice => choice.stage !== stage);
}
