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

/** Brackets in the middle describe one example, as in "tools like Figma (preferred) or Framer". */
export const isOptional = (text: string) =>
  /\b(is|are|would be) a (\w+ )?plus\b|nice to have|\bpreferred\b|\bbonus\b/i.test(text.replace(/\([^)]*\)(?=.*\w)/g, ""));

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
