import { z } from "zod";
import { JOB_LABELS, JOB_LIMITS, type JobText, type JobTextField } from "./job-limits";
import type { ReadJob } from "./job-text";
import type { Why } from "./why-niural";

/** What became of each field that Claude filled in. Saved with the job when it is published. */
const LONGEST = Math.max(...Object.values(JOB_LIMITS));
const FIELDS = Object.keys(JOB_LIMITS) as [JobTextField, ...JobTextField[]];
export const AiRecord = z.partialRecord(z.enum(FIELDS), z.object({
  result: z.enum(["kept", "changed", "removed"]),
  /** Claude's version, if a person replaced it. Left out only when it is longer than any field. */
  suggested: z.string().max(LONGEST).optional(),
}));
export type AiRecord = z.infer<typeof AiRecord>;

export function aiRecord(text: JobText, read: ReadJob | null, why: Why | null): AiRecord {
  // Without a Claude key, a rule filled in the form.
  const suggested: Partial<JobText> = read && !read.isMock ? { ...read.fields } : {};
  // A pasted "Why Niural" is found by a rule.
  delete suggested.why_niural;
  if (why?.source === "claude") suggested.why_niural = why.text;
  // Line by line, because each line of a list is an item of its own.
  const flat = (value: string) => value.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  const record: AiRecord = {};
  for (const name of FIELDS) {
    const before = suggested[name];
    if (!before) continue;
    record[name] = flat(before) === flat(text[name]) ? { result: "kept" }
      : { result: text[name].trim() ? "changed" : "removed", ...(before.length <= LONGEST && { suggested: before }) };
  }
  return record;
}

/** One line for the job post in the dashboard. Empty when Claude filled in nothing. */
export function describeRecord(record: unknown): string {
  const { data } = AiRecord.safeParse(record);
  const names = FIELDS.filter((name) => data?.[name]);
  if (!names.length) return "";
  const list = (result: string) => names.filter((name) => data?.[name]?.result === result).map((name) => JOB_LABELS[name]).join(", ");
  return [
    `Claude filled in ${names.length} ${names.length === 1 ? "field" : "fields"}.`,
    list("changed") && `Changed by a person: ${list("changed")}.`,
    list("removed") && `Removed by a person: ${list("removed")}.`,
    !list("changed") && !list("removed") && "A person published them unchanged.",
  ].filter(Boolean).join(" ");
}
