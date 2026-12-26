import type { Db } from "@/lib/db";

/** Work that is done once per interview. The table remembers what ran, so a repeated job is harmless. */

export type StepName = "guide" | "guide_email" | "notetaker" | "notes" | "analysis" | "ask" | "check" | "compare" | "remind" | "summary";

export interface Step {
  step: StepName;
  tries: number;
  tried_at: Date;
  done_at: Date | null;
  error: string | null;
}
export type Steps = Partial<Record<StepName, Step>>;

export async function stepsOf(db: Db, interviewId: string): Promise<Steps> {
  const rows = await db.query<Step>("select step, tries, tried_at, done_at, error from interview_steps where interview_id = $1", [interviewId]);
  return Object.fromEntries(rows.map((row) => [row.step, row]));
}

/** Makes a step run again, for example because its input changed or a person pressed "Try again". */
export async function resetSteps(db: Db, interviewId: string, names: StepName[]) {
  await db.query("delete from interview_steps where interview_id = $1 and step = any($2::text[])", [interviewId, names]);
}

/** The evidence changed, so the old summary must not be read as current while a new one is written. */
export async function dropSummary(db: Db, interviewId: string) {
  await db.query("update interviews set decision_summary = null where id = $1", [interviewId]);
  await resetSteps(db, interviewId, ["summary"]);
}

/**
 * Runs `work` unless it is done, running elsewhere, or out of tries. A failure is saved and tried
 * again after a pause. Returns true only when this call finished the step.
 */
export async function runStep(
  db: Db, interviewId: string, step: StepName, work: () => Promise<void>, { tries = 3, waitMinutes = 10 } = {},
): Promise<boolean> {
  const [claim] = await db.query<{ tries: number }>(
    `insert into interview_steps (interview_id, step, tries, tried_at) values ($1, $2, 1, now())
     on conflict (interview_id, step) do update set tries = interview_steps.tries + 1, tried_at = now(), error = null
       where interview_steps.done_at is null and interview_steps.tries < $3
         and interview_steps.tried_at < now() - make_interval(mins => $4)
     returning tries`,
    [interviewId, step, tries, waitMinutes],
  );
  if (!claim) return false;
  const mine = [interviewId, step, claim.tries];
  try {
    await work();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Interview step ${step} failed for ${interviewId}:`, reason);
    await db.query("update interview_steps set error = $4 where interview_id = $1 and step = $2 and tries = $3", [...mine, reason]);
    return false;
  }
  await db.query("update interview_steps set done_at = now() where interview_id = $1 and step = $2 and tries = $3", mine);
  return true;
}
