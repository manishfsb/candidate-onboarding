/**
 * The score is arithmetic, not an opinion. Claude rates each requirement; this file turns the
 * ratings into a number. The same ratings always give the same score.
 */
export const LEVELS = ["none", "weak", "partial", "solid", "strong"] as const;
export type Level = (typeof LEVELS)[number];

export const POINTS: Record<Level, number> = { none: 0, weak: 25, partial: 50, solid: 80, strong: 100 };
/** A required item with no evidence at all keeps the score below this, however good the rest is. */
export const MISSING_REQUIREMENT_CAP = 70;
/** The most that one "nice to have" item can add. */
const BONUS_POINTS = 5;

export interface Criterion {
  text: string;
  kind: "required" | "bonus" | "responsibilities";
}

/** How the main-work criterion is saved, because its full text lists every responsibility. */
export const MAIN_WORK = "Direct experience with the main work";

/** "Bonus" and "preferred" make an item optional, unless they name the work itself, as in "bonus payments" or "preferred vendors". */
const OPTIONAL = new RegExp(
  "\\b(is|are|would be) a (\\w+ )?plus\\b|nice to have"
  + "|\\bpreferred\\b(?! (vendor|supplier|partner|provider|customer|client|stock|pricing|price)s?\\b)"
  + "|\\bbonus\\b(?! (payment|payout|plan|program|scheme|structure|calculation|payroll|run|pool|polic(y|ie))s?\\b)", "i");

/** Brackets in the middle describe one example, as in "tools like Figma (preferred) or Framer". */
export const isOptional = (text: string) =>
  OPTIONAL.test(text.replace(/\([^)]*\)(?=.*\w)/g, ""));

const isMandatory = (text: string) => /\b(?:must|(?<!not )required)\b/i.test(text);

/** "A license in one state; more states preferred" is a requirement followed by an optional extra. */
function splitRequirement(text: string): Criterion[] {
  // A full stop counts only at the end of a sentence, so "U.S. payroll" stays whole. A comma often
  // separates a list, so it counts only after a part that says it is required.
  const parts = text
    .split(/(?<=;|[a-z)]{3}\.(?=\s+[A-Z]))\s+/)
    .flatMap((part) => {
      const [first, ...rest] = part.split(/,\s+/);
      return rest.length && isMandatory(first) && isOptional(rest.join(", ")) ? [first, rest.join(", ")] : [part];
    });
  const extra = parts.findIndex(isOptional);
  if (extra < 0) return [{ text, kind: "required" }];
  // What follows an optional part usually explains it, unless it says that it is required.
  const required = parts.filter((part, i) => i < extra || (!isOptional(part) && isMandatory(part)));
  const bonus = parts.filter((part) => !required.includes(part));
  if (!required.length) return [{ text, kind: "bonus" }];
  return [
    { text: required.join(" ").replace(/[;,]$/, ""), kind: "required" },
    { text: bonus.join(" "), kind: "bonus" },
  ];
}

export const mainWork = (responsibilities: string[]) => `${MAIN_WORK}: ${responsibilities.join("; ")}`;

/** The job's own requirements, plus one check of direct experience with the work itself. */
export function criteriaFor(job: { requirements: string[]; responsibilities: string[] }): Criterion[] {
  return [
    ...job.requirements.flatMap(splitRequirement),
    { text: mainWork(job.responsibilities), kind: "responsibilities" },
  ];
}

export function computeScore(criteria: Criterion[], levels: Level[]): number {
  const base = criteria.flatMap((c, i) => (c.kind === "bonus" ? [] : [POINTS[levels[i]]]));
  const average = base.reduce((sum, points) => sum + points, 0) / base.length;
  const bonus = criteria.reduce((sum, c, i) => sum + (c.kind === "bonus" ? (POINTS[levels[i]] / 100) * BONUS_POINTS : 0), 0);
  const missing = criteria.some((c, i) => c.kind === "required" && levels[i] === "none");
  return Math.round(Math.min(average + bonus, missing ? MISSING_REQUIREMENT_CAP : 100));
}

/** The middle rating, so one unusual run cannot move the result. */
export function middleLevel(levels: Level[]): Level {
  const sorted = [...levels].sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b));
  return sorted[Math.floor(sorted.length / 2)];
}

/** A saved rating. Its text shows which kind of criterion it was. */
export interface Rating {
  requirement: string;
  level: Level;
}
const savedCriterion = ({ requirement: text }: Rating): Criterion => ({
  text, kind: text === MAIN_WORK ? "responsibilities" : isOptional(text) ? "bonus" : "required",
});
export const scoreOf = (ratings: Rating[]) => computeScore(ratings.map(savedCriterion), ratings.map((r) => r.level));

/** How many points a rating takes off the score. Nice-to-have items only add points. */
export function pointsLost({ level }: Rating, ratings: Rating[]): number {
  return (100 - POINTS[level]) / ratings.filter((r) => savedCriterion(r).kind !== "bonus").length;
}

/** True if one missing item, and nothing else, keeps the score at the cap. */
export function heldAtCap(ratings: Rating[]): boolean {
  const lifted = ratings.map((r) => (r.level === "none" && savedCriterion(r).kind === "required" ? { ...r, level: "weak" as const } : r));
  return scoreOf(ratings) === MISSING_REQUIREMENT_CAP && scoreOf(lifted) > MISSING_REQUIREMENT_CAP;
}

/**
 * A resume often leaves things out. This says how many of the items that it does not show would have to
 * turn out solid for the candidate to pass. Any `count` of `items` is enough. Null if none would do it.
 */
export function waysToPass<T extends Rating>(ratings: T[], threshold: number): { count: number; items: T[] } | null {
  const items = ratings.filter((r) => savedCriterion(r).kind === "required" && (r.level === "none" || r.level === "weak"));
  // The items that add the least come first, so the count holds for any choice.
  const leastFirst = [...items].sort((a, b) => POINTS[b.level] - POINTS[a.level]);
  for (let count = 1; count <= items.length; count++) {
    const shown = new Set<Rating>(leastFirst.slice(0, count));
    if (scoreOf(ratings.map((r) => (shown.has(r) ? { ...r, level: "solid" as const } : r))) >= threshold) return { count, items };
  }
  return null;
}

/** A short name for a requirement that has no written one. */
export function shortName(requirement: string): string {
  if (requirement === MAIN_WORK) return "Core work of this role";
  const text = requirement.replace(/^nice to have:\s*/i, "").replace(/\s*\([^)]*\)/g, "").replace(/[.;,]$/, "");
  return text.length <= 60 ? text : `${text.slice(0, 60).replace(/\W+\w*$/, "")}…`;
}
