import type { Topic } from "./guide";

/** Used in the browser too, so it stays apart from code that needs the server. */
export const TOPIC_LABELS: Record<Topic, string> = {
  open: "Left open earlier", difference: "Resume and online profile differ", gap: "Gap in the resume", requirement: "Job requirement", role: "Interest in the role", focus: "Focus of this round", own: "Added by the interviewer",
};

export const shorten = (text: string, most = 60) =>
  (text.length <= most ? text.replace(/\.$/, "") : `${text.slice(0, most).replace(/\s+\S*$/, "")}...`);
