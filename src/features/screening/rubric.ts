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

export const isOptional = (text: string) =>
  /\b(is|are|would be) a (big )?plus\b|nice to have|\bpreferred\b|\bbonus\b/i.test(text);

/** The job's own requirements, plus one check of direct experience with the work itself. */
export function criteriaFor(job: { requirements: string[]; responsibilities: string[] }): Criterion[] {
  return [
    ...job.requirements.map((text) => ({
      text,
      kind: isOptional(text) ? ("bonus" as const) : ("required" as const),
    })),
    { text: `Direct experience with the main work: ${job.responsibilities.join("; ")}`, kind: "responsibilities" },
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
