import { config } from "./config";
import type { Db } from "./db";

export const STATUSES = [
  "applied", "screened", "shortlisted", "in_interview",
  "offer", "offer_signed", "onboarded", "rejected", "withdrawn",
] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<Status, string> = {
  applied: "Applied",
  screened: "Screened",
  shortlisted: "Shortlisted",
  in_interview: "In Interview",
  offer: "Offer",
  offer_signed: "Offer Signed",
  onboarded: "Onboarded",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

/** The conditions in the signed offer letter. All of them must clear before someone is onboarded. */
export const ONBOARDING_CHECKS = ["agreement", "background", "references", "right_to_work"] as const;
export type OnboardingCheck = (typeof ONBOARDING_CHECKS)[number];

export type ActorType = "human" | "ai" | "system" | "candidate";
export interface Actor {
  type: ActorType;
  name: string;
}

interface Rule {
  by: ActorType[];
  /** A person making this change must say why. */
  noteRequired?: boolean;
}

const reject: Rule = { by: ["human"], noteRequired: true };
/** The candidate stops, from their own link or by telling a recruiter. Not a rejection: nobody turned them down. */
const withdraw: Rule = { by: ["candidate", "human"], noteRequired: true };

/** Statuses of someone who is no longer a candidate for the job. */
export const OUT: readonly Status[] = ["rejected", "withdrawn"];

/** Every allowed status change. Anything missing here is refused. */
export const RULES: Record<Status, Partial<Record<Status, Rule>>> = {
  applied: { screened: { by: ["ai", "system"] }, rejected: reject, withdrawn: withdraw },
  screened: { shortlisted: { by: ["ai", "human"], noteRequired: true }, rejected: reject, withdrawn: withdraw },
  shortlisted: {
    in_interview: { by: ["system"] },
    screened: { by: ["human"], noteRequired: true }, // undo an AI shortlist
    rejected: reject,
    withdrawn: withdraw,
  },
  in_interview: {
    offer: { by: ["human"], noteRequired: true },
    shortlisted: { by: ["human"], noteRequired: true }, // interview fell through
    rejected: reject,
    withdrawn: withdraw,
  },
  offer: {
    offer_signed: { by: ["candidate"] },
    in_interview: { by: ["human"], noteRequired: true }, // offer withdrawn
    rejected: reject,
  },
  offer_signed: {
    onboarded: { by: ["system"] },
    rejected: reject, // withdrawn after signing, for example because a check failed
  },
  onboarded: {},
  rejected: { screened: { by: ["human"], noteRequired: true } }, // reopen
  withdrawn: { screened: { by: ["human"], noteRequired: true } }, // they changed their mind
};

/** Statuses a person can choose for a candidate right now. */
export function humanChoices(from: Status): Status[] {
  return STATUSES.filter((to) => RULES[from][to]?.by.includes("human"));
}

export class TransitionError extends Error {}

/**
 * Pauses the job when an offer is signed and closes it when that person is onboarded. If they withdraw
 * before that, and nobody else has signed, the job opens again. Only open jobs take applications.
 * Jobs in `config.keepOpenJobs` are left alone.
 */
async function updateJob(t: Db, jobId: string, from: Status, to: Status) {
  if (from !== "offer_signed" && to !== "offer_signed") return;
  // One change at a time, so two people signing or withdrawing at once cannot leave the wrong status.
  await t.query("select 1 from jobs where id = $1 for update", [jobId]);
  const keepOpen = config.keepOpenJobs;
  if (to === "offer_signed")
    await t.query("update jobs set status = 'paused' where id = $1 and status = 'open' and slug <> all($2::text[])", [jobId, keepOpen]);
  else if (to === "onboarded") await t.query("update jobs set status = 'closed' where id = $1 and slug <> all($2::text[])", [jobId, keepOpen]);
  else await t.query(
    `update jobs set status = 'open' where id = $1 and status = 'paused' and slug <> all($2::text[])
       and not exists (select 1 from applications where job_id = $1 and status = 'offer_signed')`, [jobId, keepOpen]);
}

export interface TransitionResult {
  /** False when the candidate already had this status, e.g. a webhook arrived twice. */
  changed: boolean;
  from: Status;
}

/**
 * The only way to change a candidate's status. Locks the application, checks the rules and
 * writes the history in one transaction. It also keeps the job's status up to date. Pass a transaction to combine it with other writes.
 */
export async function transition(
  db: Db,
  input: { applicationId: string; to: Status; actor: Actor; reason?: string },
): Promise<TransitionResult> {
  const { applicationId, to, actor } = input;
  const reason = input.reason?.trim() || null;

  return db.tx(async (t) => {
    const [application] = await t.query<{ status: Status; job_id: string }>(
      "select status, job_id from applications where id = $1 for update",
      [applicationId],
    );
    if (!application) throw new TransitionError("Application not found");
    const from = application.status;
    if (from === to) return { changed: false, from };

    const rule = RULES[from][to];
    if (!rule)
      throw new TransitionError(`Cannot move from ${STATUS_LABELS[from]} to ${STATUS_LABELS[to]}`);
    if (!rule.by.includes(actor.type))
      throw new TransitionError(
        `${STATUS_LABELS[from]} to ${STATUS_LABELS[to]} cannot be done by: ${actor.type}`,
      );
    if (rule.noteRequired && actor.type === "human" && !reason)
      throw new TransitionError("A note is required for this change");

    if (from === "in_interview" && to === "offer") {
      const [rounds] = await t.query<{ done: number; needed: number }>(
        `select j.interview_rounds as needed,
                (select count(distinct round)::int from interviews
                 where application_id = $1 and status = 'completed') as done
         from jobs j where j.id = $2`,
        [applicationId, application.job_id],
      );
      if (rounds.done < rounds.needed)
        throw new TransitionError(`${rounds.done} of ${rounds.needed} interview rounds completed`);
    }

    // Internal access opens at this point, so joining Slack is not enough. Code that records a result
    // must lock the application first, so a result cannot change while this runs.
    if (to === "onboarded") {
      const [ready] = await t.query<{ joined: boolean; cleared: number }>(
        `select exists (select 1 from onboarding where application_id = $1 and joined_at is not null) as joined,
                (select count(*)::int from (
                   select distinct on (check_id) result from onboarding_check_results
                   where application_id = $1 and check_id = any($2::text[])
                   order by check_id, id desc) latest
                 where result = 'cleared') as cleared`,
        [applicationId, [...ONBOARDING_CHECKS]],
      );
      if (ready.cleared < ONBOARDING_CHECKS.length)
        throw new TransitionError(`${ready.cleared} of ${ONBOARDING_CHECKS.length} onboarding checks cleared`);
      if (!ready.joined) throw new TransitionError("Has not joined Slack yet");
    }

    await t.query("update applications set status = $2, updated_at = now() where id = $1", [applicationId, to]);
    await t.query(
      `insert into status_history (application_id, from_status, to_status, actor_type, actor_name, reason)
       values ($1, $2, $3, $4, $5, $6)`,
      [applicationId, from, to, actor.type, actor.name, reason],
    );
    await updateJob(t, application.job_id, from, to);
    return { changed: true, from };
  });
}
