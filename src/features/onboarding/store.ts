import type { LetterTerms, Review } from "@/features/offer/letter";
import type { Db } from "@/lib/db";
import { ONBOARDING_CHECKS, type OnboardingCheck, type Status } from "@/lib/status";
import type { Hire } from "./content";

export type Result = "open" | "cleared" | "failed";
export interface CheckState { result: Result; note: string | null; by: string | null; at: Date | null }

export interface NewHire {
  id: string;
  status: Status;
  name: string;
  email: string;
  hire: Hire;
  responsibilities: string[];
  signedAt: Date;
  checks: Record<OnboardingCheck, CheckState>;
  cleared: number;
  /** Null until the first step after signing has run. */
  row: Row | null;
}
/** `source` is the line of the job post that a task is based on. A task that a person wrote has none. */
export interface FirstTasks {
  tasks: { task: string; source: string | null }[];
  edited_by?: string;
  edited_at?: string;
  /** What Claude suggested before a person changed it. */
  suggested?: { task: string; source: string | null }[];
}
/** The first version saved only a list of texts. */
export const asTasks = (saved: FirstTasks | string[] | null): FirstTasks | null =>
  Array.isArray(saved) ? { tasks: saved.map((task) => ({ task, source: null })) } : saved;
export interface Row {
  page_token: string;
  invited_email: string | null;
  invite_sent_at: Date | null;
  slack_user_id: string | null;
  joined_at: Date | null;
  manager_note: string | null;
  welcome_message: string | null;
  welcome_sent_at: Date | null;
  hr_notified_at: Date | null;
  first_tasks: FirstTasks | null;
  team_channel_id: string | null;
  team_added_at: Date | null;
  problem: string | null;
  /** Right after the signature, so before any invite. */
  created_at: Date;
}

/** Null when there is no signed offer. Everything comes from the signed terms, not from later edits. */
export async function findHire(db: Db, id: string): Promise<NewHire | null> {
  const [found] = await db.query<{
    status: Status; full_name: string; email: string; title: string; team: string; responsibilities: string[];
    terms: LetterTerms & { review?: Review }; letter_text: string; signed_at: Date;
  }>(
    `select a.status, c.full_name, c.email, j.title, j.team, j.responsibilities, o.terms, o.letter_text, o.signed_at
     from applications a join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     join offers o on o.application_id = a.id and o.status = 'signed'
     where a.id = $1`, [id]);
  if (!found) return null;
  const [row] = await db.query<Row>("select * from onboarding where application_id = $1", [id]);
  const latest = await db.query<{ check_id: OnboardingCheck; result: Result; note: string | null; recorded_by: string; recorded_at: Date }>(
    `select distinct on (check_id) check_id, result, note, recorded_by, recorded_at from onboarding_check_results
     where application_id = $1 order by check_id, id desc`, [id]);
  const checks = Object.fromEntries(ONBOARDING_CHECKS.map((check) => {
    const now = latest.find((r) => r.check_id === check);
    return [check, { result: now?.result ?? "open", note: now?.note ?? null, by: now?.recorded_by ?? null, at: now?.recorded_at ?? null }];
  })) as NewHire["checks"];
  const { terms } = found;
  return {
    id, status: found.status, signedAt: found.signed_at, responsibilities: found.responsibilities,
    name: terms.review?.candidate ?? found.full_name,
    email: terms.review?.recipient ?? found.email,
    hire: {
      title: terms.job_title, jobTitle: found.title, team: found.team, workLocation: terms.work_location ?? "",
      startDate: terms.start_date, managerName: terms.manager_name, managerEmail: terms.manager_email, letter: found.letter_text,
    },
    checks, cleared: Object.values(checks).filter((c) => c.result === "cleared").length,
    row: row ? { ...row, first_tasks: asTasks(row.first_tasks) } : null,
  };
}

/** What the new hire's private link opens. Null for a wrong link or a withdrawn offer. */
export async function hireByToken(db: Db, token: string): Promise<NewHire | null> {
  if (!/^[a-zA-Z0-9_-]{32}$/.test(token)) return null;
  const [row] = await db.query<{ application_id: string }>("select application_id from onboarding where page_token = $1", [token]);
  const h = row ? await findHire(db, row.application_id) : null;
  return h && ["offer_signed", "onboarded"].includes(h.status) ? h : null;
}

/** People who joined Slack in the last month and belong to no hire. Colleagues are in this list too. */
export async function unmatchedJoins(db: Db): Promise<{ email: string; name: string }[]> {
  return db.query(
    `select distinct on (w.payload->>'email') w.payload->>'email' as email, w.payload->>'name' as name
     from webhook_events w
     where w.provider = 'slack' and w.payload->>'email' <> '' and w.received_at > now() - interval '30 days'
       and not exists (select 1 from onboarding o where o.slack_user_id = w.payload->>'user')
     order by w.payload->>'email'`);
}
