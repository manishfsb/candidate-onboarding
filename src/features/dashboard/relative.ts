/** Times in words, counted from now. Plain functions, so the page, the daily email and the tests agree. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** How long something has been waiting: "less than an hour", "5 hours", "3 days" */
export function ageOf(since: Date, now: Date): string {
  const hours = Math.max(0, Math.floor((now.getTime() - since.getTime()) / HOUR));
  if (!hours) return "less than an hour";
  return hours < 24 ? count(hours, "hour") : count(Math.floor(hours / 24), "day");
}

/** "just now", "20 minutes ago", "5 hours ago", "3 days ago" */
export function agoText(at: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - at.getTime()) / MINUTE);
  if (minutes < 1) return "just now";
  return `${minutes < 60 ? count(minutes, "minute") : ageOf(at, now)} ago`;
}

/** "in 2 days, 4 hours", "in 3 hours, 10 minutes", "in 20 minutes", "now", and "ended" after `end` */
export function untilText(at: Date, now: Date, end?: Date): string {
  if (end && end <= now) return "ended";
  const left = Math.ceil((at.getTime() - now.getTime()) / MINUTE) * MINUTE;
  if (left <= 0) return "now";
  const [big, bigUnit, small, smallUnit] = left >= DAY
    ? [Math.floor(left / DAY), "day", Math.floor((left % DAY) / HOUR), "hour"] as const
    : [Math.floor(left / HOUR), "hour", (left % HOUR) / MINUTE, "minute"] as const;
  return `in ${[big && count(big, bigUnit), small && count(small, smallUnit)].filter(Boolean).join(", ")}`;
}
