import { measureExperience } from "@/features/screening/experience";

export interface TimelineItem {
  kind: "job" | "education";
  title: string;
  place: string | null;
  /** "Mar 2022 – Now", the resume's own words when they are unclear, or null. */
  dates: string | null;
  /** "2 yr 1 mo". Only when both ends are clear. */
  length: string | null;
  /** Research or teaching at a school while studying there. It counts as work, so it is labelled. */
  student?: boolean;
}

interface Role {
  employer: string;
  title: string;
  dates: string | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const YEAR = String.raw`(?:19|20)\d{2}(?!\d)`;
const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;
const DATE = String.raw`(?<![\w/])(?:${MONTH},?\s+${YEAR}|(?:0?[1-9]|1[0-2])\s*[/.]\s*${YEAR}|${YEAR}-(?:0[1-9]|1[0-2])(?!\d)|${YEAR})`;
const NOW = String.raw`(?:present|current|now|today|ongoing)\b`;
const DASH = String.raw`\s*(?:[-–—－]|\bto\b|\buntil\b)\s*`;
const RANGE = String.raw`${DATE}(?:${DASH}(?:${DATE}|${NOW}))?`;

interface Point {
  year: number;
  month: number | null;
}
type End = Point | "present";
interface Period {
  start: Point | null;
  end: End;
}

function readPoint(text: string): End {
  if (new RegExp(`^${NOW}`, "i").test(text)) return "present";
  const year = Number(/(?:19|20)\d{2}/.exec(text)![0]);
  const rest = text.replace(String(year), "");
  const name = /[a-z]{3}/i.exec(rest)?.[0].toLowerCase();
  const month = name ? MONTHS.findIndex(m => m.toLowerCase() === name) + 1 : Number(/\d+/.exec(rest)?.[0] ?? 0);
  return { year, month: month || null };
}

/** Reads one date or one range. Null when the text says anything else, so nothing is guessed. */
function readPeriod(text: string): Period | null {
  // Some resumes put the place on the same line, as in "07/2023 - 08/2024 | Redmond, WA". A second date stays unclear.
  const parts = text.split(/\s*[|•·]\s*/);
  const dated = parts.filter(part => /\d/.test(part));
  const trimmed = (parts.length > 1 && dated.length === 1 ? dated[0] : text).trim();
  // "2010-11" could be November 2010 or 2010 to 2011.
  if (/^\d{4}-\d{2}$/.test(trimmed) || !new RegExp(`^${RANGE}$`, "i").test(trimmed)) return null;
  const points = [...trimmed.matchAll(new RegExp(`${DATE}|${NOW}`, "gi"))].map(match => readPoint(match[0]));
  const end = points.at(-1)!;
  const start = points.length > 1 ? points[0] as Point : null;
  return start && end !== "present" && monthOf(start, 1) > monthOf(end, 12) ? null : { start, end };
}

const monthOf = (point: Point, missing: number) => point.year * 12 + (point.month ?? missing);
const written = (point: End) =>
  point === "present" ? "Now" : point.month ? `${MONTHS[point.month - 1]} ${point.year}` : String(point.year);
const fixed = (point: End) =>
  point === "present" ? point : point.month ? `${point.year}-${String(point.month).padStart(2, "0")}` : String(point.year);

function describe({ start, end }: Period, source: string, now: Date) {
  if (!start) return { dates: written(end), length: null };
  const single = end !== "present" && written(start) === written(end);
  const dates = single ? written(end) : `${written(start)} – ${written(end)}`;
  // A degree that is still in progress has no length yet.
  const future = end !== "present" && monthOf(end, 1) > now.getUTCFullYear() * 12 + now.getUTCMonth() + 1;
  // The same calculation that screening uses, so both parts of the page agree.
  const { months } = measureExperience([dated({ start, end }, source)], null, now);
  return { dates, length: future || months.each[0] === null ? null : lengthText(months.each[0], isRough({ start, end })) };
}

const dated = ({ start, end }: { start: Point; end: End }, source: string) =>
  ({ employer: "", title: "", dates: source, start: fixed(start), end: fixed(end) });

/** A year without a month, such as "2019 - 2021", can be off by some months. */
const isRough = ({ start, end }: Period) => [start, end].some(point => point && point !== "present" && !point.month);

/** "1 yr 10 mo", or "~2 yr" when a month is missing. Whole months, so that the jobs can be added up by hand. */
function lengthText(length: number, rough: boolean): string {
  const months = Math.max(1, Math.round(length));
  return (rough ? "~" : "") + [[Math.floor(months / 12), "yr"], [months % 12, "mo"]].filter(([n]) => n).map(([n, unit]) => `${n} ${unit}`).join(" ");
}

/**
 * All jobs together, with overlaps counted once. Null when a job has no clear dates, or when the result is not
 * the total that the score used. The page then shows that total.
 */
export function totalLength(roles: Role[], scored: number | null | undefined, now: Date): { text: string; overlap: boolean } | null {
  const periods = roles.map(({ dates }) => (dates ? readPeriod(dates) : null));
  const jobs = periods.flatMap((period, i) => (period?.start ? [dated({ start: period.start, end: period.end }, roles[i].dates!)] : []));
  if (!jobs.length || jobs.length !== roles.length || typeof scored !== "number") return null;
  const { experience, months } = measureExperience(jobs, null, now);
  if (experience.undated.length || experience.calculated === null || Math.abs(experience.calculated - scored) > 0.15) return null;
  const sum = months.each.reduce<number>((all, each) => all + each!, 0);
  return { text: lengthText(months.total, periods.some(period => isRough(period!))), overlap: sum - months.total >= 1 };
}

const NOWHERE = -Infinity;
const position = (period: Period | null) => {
  if (!period) return null;
  const end = period.end === "present" ? Infinity : monthOf(period.end, 12);
  return { end, start: period.start ? monthOf(period.start, 1) : end };
};

function readEducation(text: string, now: Date) {
  const found = [...text.matchAll(new RegExp(`(?:class of\\s+)?(${RANGE})`, "gi"))];
  const period = found.length === 1 ? readPeriod(found[0][1]) : null;
  if (!period) return { title: text, period, dates: null, length: null };
  const title = text.replace(found[0][0], "")
    .replace(/\(\s*\)/g, "").replace(/\s+/g, " ").replace(/(?:\s*,)+/g, ",").replace(/^[\s,–—-]+|[\s,–—-]+$/g, "");
  return { title: title || text, period, ...describe(period, found[0][1], now) };
}

const ACADEMIC_JOB = /\b(?:research(?:er)?|(?:teaching|graduate|student|laboratory|lab) (?:assistant|fellow|intern)|(?:under)?graduate student|(?:doctoral|phd) (?:student|candidate)|student worker|thesis)\b/i;
const SCHOOL = /\b(?:university|college|institute|school|academy)\b/i;

/** Someone can stay on for a summer after the degree. */
const MONTHS_AFTER = 3;

/** Academic work at a school, all of it inside a degree. A degree with only an end date must be from the same school. */
function isStudentWork(role: Role, job: Period | null, studies: { title: string; period: Period | null }[]): boolean {
  // Someone can study in the evening next to a normal job, so the employer has to be a school.
  if (!ACADEMIC_JOB.test(role.title) || !job?.start) return false;
  const employer = role.employer.trim().toLowerCase();
  const [start, last] = [monthOf(job.start, 1), job.end === "present" ? Infinity : monthOf(job.end, 12)];
  return studies.some(({ title, period }) => {
    const same = employer.length > 2 && title.toLowerCase().includes(employer);
    if (!period || !(same || SCHOOL.test(role.employer))) return false;
    const end = period.end === "present" ? Infinity : monthOf(period.end, 12);
    if (start >= end || last > end + MONTHS_AFTER) return false;
    return period.start && end - monthOf(period.start, 1) >= 12 ? start >= monthOf(period.start, 1) : same;
  });
}

/**
 * Jobs and education in one list, newest first. Reads the dates that screening copied from the resume.
 * A job without clear dates stays below the job it follows on the resume. Undated education comes last.
 */
export function buildTimeline(roles: Role[], education: string[], now = new Date()): TimelineItem[] {
  const degrees = education.map(text => readEducation(text, now));
  let last = { end: Infinity, start: Infinity };
  const jobs = roles.map(role => {
    const period = role.dates ? readPeriod(role.dates) : null;
    last = position(period) ?? last;
    const item: TimelineItem = {
      kind: "job",
      title: role.title.trim() || role.employer,
      place: role.title.trim() ? role.employer : null,
      ...(period ? describe(period, role.dates!, now) : { dates: role.dates?.trim() || null, length: null }),
      ...(isStudentWork(role, period, degrees) && { student: true }),
    };
    return { item, ...last };
  });
  const studies = degrees.map(({ title, period, dates, length }) => {
    const item: TimelineItem = { kind: "education", title, place: null, dates, length };
    return { item, ...(position(period) ?? { end: NOWHERE, start: NOWHERE }) };
  });
  const newestFirst = (a: number, b: number) => (a === b ? 0 : b > a ? 1 : -1);
  return [...jobs, ...studies]
    .sort((a, b) => newestFirst(a.end, b.end) || newestFirst(a.start, b.start))
    .map(({ item }) => item);
}
