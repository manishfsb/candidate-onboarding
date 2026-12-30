import type { Level } from "./rubric";

/**
 * Years of experience come from the job dates, added up here. A total that the candidate claims is
 * kept only for comparison, and never counts as evidence.
 */
export interface DatedRole {
  employer: string;
  title: string;
  /** As written on the resume. */
  dates: string | null;
  /** "YYYY-MM" or "YYYY". */
  start: string | null;
  /** "YYYY-MM", "YYYY" or "present". */
  end: string | null;
}

export interface Experience {
  /** Years covered by the job dates, with overlaps counted once. Null if no job has usable dates. */
  calculated: number | null;
  /** The total the candidate claims, or null. */
  stated: number | null;
  /** Employers whose dates are missing or make no sense. */
  undated: string[];
}

/** A claim is reported when it is at least this many years above the job dates. */
const REPORT_GAP_YEARS = 1;
/** Year-only dates such as "2020 - 2024" can be off by about this much. */
const ROUNDING_YEARS = 0.5;
const LONGEST_JOB_MONTHS = 60 * 12;

type Window = [earliest: number, latest: number];

/** The span in which a date can fall, in months. "2020" is anywhere in that year. */
function windowOf(date: string | null, side: "start" | "end", today: number): Window | null {
  if (side === "end" && date?.trim().toLowerCase() === "present") return [today, today];
  const match = /^((?:19|20)\d{2})(?:-(0[1-9]|1[0-2]))?$/.exec(date?.trim() ?? "");
  if (!match) return null;
  const year = Number(match[1]) * 12;
  // A job that ends in March includes March.
  const month = match[2] ? year + Number(match[2]) - (side === "start" ? 1 : 0) : null;
  const span: Window = month === null ? [year, year + 12] : [month, month];
  if (span[0] > today) return side === "end" ? [today, today] : null;
  return [span[0], Math.min(span[1], today)];
}

/** Start and end in months, or null if the dates cannot be used. */
function spanOf(role: DatedRole, today: number): Window | null {
  // Claude copies the dates into a fixed form. Each year must also be in the text it copied from.
  const written = role.dates ?? "";
  const years = [role.start, role.end].flatMap((date) => /^\d{4}/.exec(date?.trim() ?? "")?.[0] ?? []);
  if (years.some((year) => !new RegExp(`(?<!\\d)(?:${year}|${year.slice(2)})(?!\\d)`).test(written))) return null;

  const start = windowOf(role.start, "start", today);
  const end = windowOf(role.end, "end", today);
  if (!start || !end || start[0] >= end[1]) return null;
  // The job cannot start after it ends.
  const [startLow, startHigh] = [start[0], Math.min(start[1], end[1])];
  const [endLow, endHigh] = [Math.max(end[0], start[0]), end[1]];
  const sameYear = startLow === endLow && startHigh === endHigh;
  const from = startLow + (startHigh - startLow) / (sameYear ? 4 : 2);
  const to = endHigh - (endHigh - endLow) / (sameYear ? 4 : 2);
  return to - from > LONGEST_JOB_MONTHS ? null : [from, to];
}

const toYears = (months: number) => Math.round((months / 12) * 10) / 10;

export function measureExperience(roles: DatedRole[], stated: number | null, now = new Date()) {
  const today = now.getUTCFullYear() * 12 + now.getUTCMonth() + now.getUTCDate() / 31;
  const spans = roles.map((role) => spanOf(role, today));

  let months = 0;
  let coveredUntil = -Infinity;
  for (const [from, to] of spans.filter((span) => span !== null).sort((a, b) => a[0] - b[0])) {
    months += Math.max(0, to - Math.max(from, coveredUntil));
    coveredUntil = Math.max(coveredUntil, to);
  }
  const experience: Experience = {
    calculated: spans.some((span) => span !== null) ? toYears(months) : null,
    stated,
    undated: [...new Set(roles.filter((_, i) => !spans[i]).map((role) => role.employer))],
  };
  return {
    experience,
    lengths: spans.map((span) => (span ? lengthText(span[1] - span[0]) : null)),
    /** The same lengths in months, for a page where people add them up. `total` counts overlaps once. */
    months: { each: spans.map((span) => (span ? span[1] - span[0] : null)), total: months },
  };
}

function lengthText(months: number): string {
  if (months < 11.5) {
    const whole = Math.max(1, Math.round(months));
    return `${whole} month${whole === 1 ? "" : "s"}`;
  }
  const years = toYears(months);
  return `${years} year${years === 1 ? "" : "s"}`;
}

/** The years the resume claims, when they are clearly different from the job dates in either direction. Otherwise null. */
export const claimedYears = (experience: Experience | undefined): number | null =>
  experience && experience.calculated !== null && experience.stated !== null
    && Math.abs(experience.stated - experience.calculated) >= REPORT_GAP_YEARS ? experience.stated : null;

/** What the recruiter should know about the years, or null if the dates support them. */
export function experienceWarning({ calculated, stated, undated }: Experience): string | null {
  const plural = (years: number) => `${years} year${years === 1 ? "" : "s"}`;
  if (calculated === null) {
    if (stated) return `The resume claims ${plural(stated)} of experience, but no job has usable dates to support it.`;
    return undated.length ? "Years of experience could not be calculated, because no job has usable dates." : null;
  }
  const missing = undated.length ? ` No usable dates for: ${undated.join(", ")}.` : "";
  if (stated !== null && stated - calculated >= REPORT_GAP_YEARS)
    return `The resume claims ${plural(stated)} of experience, but the job dates add up to ${plural(calculated)}.${missing}`;
  return missing ? `The total of ${plural(calculated)} may be too low.${missing}` : null;
}

const WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** True for "4+ years in sales". False for "a 4-year degree" and "18 years old". */
export const asksForYears = (requirement: string) =>
  /\b(?:years?|yrs?)\b/i.test(requirement) && !/\b(?:not|don[’']t) count years\b|-years?\s+(?:degree|college)|\byears?\s+(?:old|of age|of college)\b/i.test(requirement);

/** The smallest number of years asked for, or null if there is none. */
function yearsNeeded(requirement: string): number | null {
  const range = new RegExp(`\\b(\\d{1,2}|${WORDS.join("|")})(?:\\s*\\+|\\s+plus\\b)?(?:\\s*(?:-|–|to)\\s*\\d{1,2}\\s*\\+?)?[\\s-]*(?:years?|yrs?)\\b`, "i");
  const found = range.exec(requirement)?.[1].toLowerCase();
  if (!found) return null;
  return WORDS.includes(found) ? WORDS.indexOf(found) + 1 : Number(found);
}

/**
 * The highest rating the job dates allow for a requirement about years. Relevant experience can never
 * be longer than the total, so a short total settles it. Claude judges what is relevant.
 */
export function highestLevelForYears(requirement: string, calculated: number | null): Level {
  // "A degree or 4 years of experience" can be met without the years.
  if (!asksForYears(requirement) || /\b(?:degree|diploma|equivalent)\b/i.test(requirement)) return "strong";
  if (calculated === null) return "weak";
  const needed = yearsNeeded(requirement);
  if (needed === null || calculated + ROUNDING_YEARS >= needed) return "strong";
  return calculated >= needed / 2 ? "partial" : "weak";
}
