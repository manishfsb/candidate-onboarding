import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { clock } from "./clock";
import type { TimeRequest } from "./store";

/** The part of the day an interviewer usually chooses. Learned from what they did, with a plain count. */
export type Part = "morning" | "afternoon";
export interface Habit { part: Part; times: number; of: number }

const partOf = (at: Date | string, timezone: string): Part => (clock(new Date(at), timezone).minutes < 12 * 60 ? "morning" : "afternoon");

/**
 * One vote for each real choice, the latest first. "mixed" = they offered both parts of the day.
 * Confirming the only kind of time a candidate sent says nothing about the interviewer, so it has no vote.
 */
export function votesOf(requests: TimeRequest[], timezone: string): (Part | "mixed")[] {
  return requests.flatMap((r) => {
    const parts = new Set(r.proposed.map((at) => partOf(at, timezone)));
    if (r.from === "interviewer" && parts.size) return [{ at: r.at, vote: parts.size > 1 ? "mixed" as const : [...parts][0] }];
    return r.approved && parts.size > 1 ? [{ at: r.approved.at, vote: partOf(r.approved.start, timezone) }] : [];
  }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map(({ vote }) => vote);
}

/** Null until there are enough choices, and when they do not clearly point one way. */
export function habitOf(votes: (Part | "mixed")[]): Habit | null {
  const { habitFrom, habitShare, habitLast } = config.scheduling;
  const recent = votes.slice(0, habitLast);
  if (recent.length < habitFrom) return null;
  for (const part of ["morning", "afternoon"] as const) {
    const times = recent.filter((vote) => vote === part).length;
    if (times / recent.length >= habitShare) return { part, times, of: recent.length };
  }
  return null;
}

export async function interviewerHabit(db: Db, interviewerId: string, timezone: string): Promise<Habit | null> {
  const rows = await db.query<{ requests: TimeRequest[] }>("select requests from interviews where interviewer_id = $1 and requests <> '[]'::jsonb", [interviewerId]);
  return habitOf(votesOf(rows.flatMap((row) => row.requests), timezone));
}
