export const offerConfig = {
  linkDays: 14,
  /** An email still marked "sending" after this was interrupted. Nobody knows if it arrived. */
  stuckMinutes: 10,
  maxSalary: 999_999_999_999,
  maxTermLength: 2000,
  maxNameLength: 200,
};

export const today = () => new Date().toISOString().slice(0, 10);
export const utc = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ") + " UTC";

export function deadlines(sent: Date, start: string) {
  const expires = sent.getTime() + offerConfig.linkDays * 86_400_000;
  const afterStart = Date.parse(start + "T00:00:00Z") + 86_400_000;
  return { expires, signBy: Math.min(expires, afterStart) };
}
