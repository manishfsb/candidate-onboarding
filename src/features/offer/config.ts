export const offerConfig = {
  linkDays: 14,
  /** The hiring manager gets one reminder by itself after this. */
  remindAfterHours: 24,
  /** An email still marked "sending" after this was interrupted. Nobody knows if it arrived. */
  stuckMinutes: 10,
  maxSalary: 999_999_999_999,
  maxTermLength: 2000,
  maxNameLength: 200,
};

export const today = () => new Date().toISOString().slice(0, 10);
export const utc = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ") + " UTC";

/** "December 27, 2026" from "2026-12-27". */
export const longDate = (date: string) => date && new Date(date).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
/** "December 27, 2026 at 2:24 PM UTC" */
export const signedOn = (date: Date) => date.toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).replace(/\u202f/g, " ") + " UTC";

/** Next to the checkbox, and in the signed letter. A change also shows in letters that are already signed. */
export const ACCEPTANCE = "By checking this box, you confirm that you have received and read this letter, and you accept its terms. Your typed name and this checked box are equivalent to your handwritten signature.";

export function deadlines(sent: Date, start: string) {
  const expires = sent.getTime() + offerConfig.linkDays * 86_400_000;
  const afterStart = Date.parse(start + "T00:00:00Z") + 86_400_000;
  return { expires, signBy: Math.min(expires, afterStart) };
}
