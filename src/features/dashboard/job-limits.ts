/** The text fields of a job and their longest values. The form, Claude's reading and publishing all use this list. */
export const JOB_LIMITS = {
  title: 150, team: 80, location: 250, experience_level: 120, pay: 150, summary: 5000, responsibilities: 12000, requirements: 12000, nice_to_have: 6000,
} as const;
export type JobTextField = keyof typeof JOB_LIMITS;
export type JobText = Record<JobTextField, string>;

export const JOB_LABELS: Record<JobTextField, string> = {
  title: "Job title", team: "Team", location: "Location", experience_level: "Experience", pay: "Pay",
  summary: "Summary", responsibilities: "Responsibilities", requirements: "Requirements", nice_to_have: "Nice-to-haves",
};
/** Not every job has these. They are still marked when a pasted text does not have them. */
export const OPTIONAL_FIELDS: readonly JobTextField[] = ["pay", "nice_to_have"];
