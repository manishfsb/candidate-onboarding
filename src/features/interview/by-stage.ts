import { interviewType } from "@/features/scheduling/store";
import type { Summary } from "./summary";

/** The decision summary's points, sorted by the stage that showed them. */

export type SourceKind = "resume" | "online" | "transcript" | "person";
export interface PointSource { kind: SourceKind; label: string }
export interface StagePoint { text: string; for: boolean; sources: PointSource[] }
/** Round 0 is the resume. */
export interface StagePoints { round: number; points: StagePoint[] }

const ORDINALS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth"];
/** The names that the hiring stages use. */
export const stageName = (round: number) => (round === 0 ? "Resume" : ORDINALS[round - 1] ? `${ORDINALS[round - 1]} interview` : `Interview ${round}`);

/** Labels are written by `sourcesFor`, such as "Resume gap" or "Technical Interview, transcript". */
export function readLabel(label: string): PointSource & { round: number } {
  const at = label.indexOf(", ");
  const name = label.slice(0, Math.max(at, 0));
  const round = [1, 2, 3].find((n) => interviewType(n) === name) ?? Number(name.match(/^Interview Round (\d+)$/)?.[1] ?? 0);
  if (round) return { round, label, kind: label.slice(at + 2) === "transcript" ? "transcript" : "person" };
  return { round: 0, label, kind: label.startsWith("Research") ? "online" : "resume" };
}

/** A point that several stages show belongs to the latest one. `rounds` = stages that are listed even without a point. */
export function pointsByStage(summary: Pick<Summary, "for" | "against"> | null, rounds: number[]): StagePoints[] {
  const found = new Map<number, StagePoint[]>(rounds.map((round) => [round, []]));
  for (const side of ["for", "against"] as const)
    for (const { text, sources } of summary?.[side] ?? []) {
      const read = sources.map(readLabel);
      const round = Math.max(0, ...read.map((source) => source.round));
      found.set(round, [...(found.get(round) ?? []), { text, for: side === "for", sources: read.map(({ kind, label }) => ({ kind, label })) }]);
    }
  return [...found].sort(([a], [b]) => a - b).map(([round, points]) => ({ round, points }));
}
