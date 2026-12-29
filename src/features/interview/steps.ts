import type { Db } from "@/lib/db";
import { limits } from "./config";

/** Work that is done once per interview. The table remembers what ran, so a repeated job is harmless. */

export type StepName = "guide" | "guide_email" | "notetaker" | "notes" | "analysis" | "ask" | "ready" | "check" | "compare" | "remind" | "summary" | "analysis_again"
  /** The email that asks the hiring manager to confirm the offer. */
  | "offer_terms"
  /** Not work: the candidate does not want to be recorded. */
  | "no_recording";

export interface Step {
  step: StepName;
  tries: number;
  tried_at: Date;
  done_at: Date | null;
  error: string | null;
}
/** How often a step is tried by itself. Fireflies needs patience: the bot can only join an open call, and transcripts take a while. */
const TRIES: Partial<Record<StepName, number>> = { notetaker: 4, notes: limits.notesTries };
export const maxTries = (step: StepName) => TRIES[step] ?? 3;
const STOPPED_AFTER_MS = 10 * 60_000;
/** Every try has failed, so only a person can start it again. A last try that is still running does not count. */
export function givenUp(steps: Steps, name: StepName): boolean {
  const step = steps[name];
  if (!step || step.done_at || step.tries < maxTries(name)) return false;
  return Boolean(step.error) || Date.now() - step.tried_at.getTime() > STOPPED_AFTER_MS;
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

/**
 * The evidence changed, so the old summary must not be read as current while a new one is written.
 * Later rounds are summed up from the earlier ones, so theirs go too.
 */
export async function dropSummary(db: Db, interviewId: string) {
  const rows = await db.query<{ id: string }>(
    `update interviews i set decision_summary = null from interviews changed
     where changed.id = $1 and i.application_id = changed.application_id and i.round >= changed.round returning i.id`, [interviewId]);
  await db.query("delete from interview_steps where step = 'summary' and interview_id = any($1::uuid[])", [rows.map((row) => row.id)]);
}

/**
 * The transcript or what Claude read in it changed. Later plans build on it, so they are drafted again. Feedback
 * alone does not get here, because no plan may depend on it.
 */
export async function transcriptChanged(db: Db, interviewId: string) {
  await dropSummary(db, interviewId);
  // One that the interviewer changed or was already emailed stays as it is.
  const later = await db.query<{ id: string }>(
    `update interviews i set guide = i.guide || '{"outdated": true}' from interviews changed
     where changed.id = $1 and i.application_id = changed.application_id and i.round > changed.round and i.status in ('confirmed', 'awaiting_candidate', 'awaiting_interviewer')
       and i.guide->>'edited_at' is null
       and not exists (select 1 from interview_steps e where e.interview_id = i.id and e.step = 'guide_email') returning i.id`, [interviewId]);
  await db.query("delete from interview_steps where step = 'guide' and interview_id = any($1::uuid[])", [later.map((row) => row.id)]);
}

/** Saves a result. It runs in the transaction that also marks the step as done. */
export type Save = (t: Db) => Promise<void>;

/**
 * Runs `work` unless it is done, running elsewhere, or out of tries. A failure is saved and tried
 * again after a pause. When the step was reset in the meantime, its input has changed: the result
 * is thrown away. Returns true only when this call finished the step.
 */
export async function runStep(
  db: Db, interviewId: string, step: StepName, work: () => Promise<Save | void>, { waitMinutes = 10 } = {},
): Promise<boolean> {
  const [claim] = await db.query<{ attempt: string }>(
    `insert into interview_steps (interview_id, step, tries, tried_at) values ($1, $2, 1, clock_timestamp())
     on conflict (interview_id, step) do update set tries = interview_steps.tries + 1, tried_at = clock_timestamp(), error = null
       where interview_steps.done_at is null and interview_steps.tries < $3
         and interview_steps.tried_at < now() - make_interval(mins => $4)
     returning tried_at::text as attempt`,
    [interviewId, step, maxTries(step), waitMinutes],
  );
  if (!claim) return false;
  const mine = [interviewId, step, claim.attempt];
  try {
    const save = await work();
    return await db.tx(async (t) => {
      await t.query("select 1 from interviews where id = $1 for update", [interviewId]);
      const [current] = await t.query(
        "update interview_steps set done_at = now() where interview_id = $1 and step = $2 and tried_at::text = $3 returning step", mine);
      if (current) await save?.(t);
      return Boolean(current);
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Interview step ${step} failed for ${interviewId}:`, reason);
    await db.query("update interview_steps set error = $4 where interview_id = $1 and step = $2 and tried_at::text = $3", [...mine, reason]);
    return false;
  }
}
