import type { Analysis } from "./analysis";
import type { Topic } from "./guide";

/** Used in the browser too, so it stays apart from code that needs the server. */
export const TOPIC_LABELS: Record<Topic, string> = {
  open: "Left open earlier", difference: "Resume and online profile differ", gap: "Gap in the resume", requirement: "Job requirement", role: "Interest in the role", focus: "Focus of this round", own: "Added by the interviewer",
};

export const shorten = (text: string, most = 60) =>
  (text.length <= most ? text.replace(/\.$/, "") : `${text.slice(0, most).replace(/\s+\S*$/, "")}...`);

/** How far a planned topic was discussed, without saying how well it went. An analysis from before Claude judged this only knows that it came up. */
export function coverageOf(topic: Pick<Analysis["topics"][number], "evidence" | "unproven" | "covered">): { state: "enough" | "briefly" | "asked" | "not_asked" | "unproven"; label: string } {
  if (topic.unproven) return { state: "unproven", label: "Unclear" };
  if (topic.evidence === "not_asked") return { state: "not_asked", label: "Not covered" };
  if (topic.covered === "briefly") return { state: "briefly", label: "Only touched on" };
  return topic.covered ? { state: "enough", label: "Covered well enough" } : { state: "asked", label: "Came up" };
}
