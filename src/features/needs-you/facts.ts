import { linkKey } from "@/features/offer/remind";
import { stageJoins } from "@/features/dashboard/candidates";
import type { Summary } from "@/features/interview/summary";
import { reasonToHold } from "@/features/screening/hidden";
import type { StepName } from "@/features/interview/steps";
import { maxTries } from "@/features/interview/steps";
import type { LetterTerms } from "@/features/offer/letter";
import type { TermsRequest } from "@/features/offer/service";
import { TOLD, type TimeRequest } from "@/features/scheduling/store";
import type { Db } from "@/lib/db";
import type { OnboardingCheck, Status } from "@/lib/status";
import { limits } from "./config";

/** Everything the rules look at for one application. Only read here, never changed. */
export interface Facts {
  id: string;
  name: string;
  phone: string | null;
  job: string;
  status: Status;
  /** The same clock as the job board: a new status, a later round or the last "strong yes" starts it again. */
  stage_since: Date;
  /** Every round is finished, and every interviewer said "strong yes". */
  cleared: boolean;
  rounds_needed: number;
  screening_state: "pending" | "running" | "done" | "failed";
  screening_error: string | null;
  screening_started_at: Date | null;
  score: number | null;
  threshold: number | null;
  /** Why the app left the decision to a person, whatever the score. Null once a person has decided something. */
  held: string | null;
  /** First round first. A cancelled one is only here when something about a withdrawal still needs a person. */
  interviews: InterviewFacts[];
  offer: OfferFacts | null;
  onboarding: OnboardingFacts | null;
  checks: Partial<Record<OnboardingCheck, "open" | "cleared" | "failed">>;
  /** Emails and Slack messages that failed, or stopped halfway. */
  unsent: { kind: string; channel: "email" | "slack"; status: "failed" | "sending"; subject: string | null; attempted_at: Date }[];
}

export interface InterviewFacts {
  id: string;
  application_id: string;
  round: number;
  /** Requests for an adjustment that the interviewer has read about by email. */
  told: string[];
  status: "awaiting_candidate" | "awaiting_interviewer" | "confirmed" | "completed" | "cancelled";
  interviewer: string;
  created_at: Date;
  offered_at: Date | null;
  nudge_sent_at: Date | null;
  candidate_rsvp: "needs_action" | "accepted" | "declined" | "tentative";
  attention: string | null;
  attention_at: Date | null;
  requests: TimeRequest[];
  not_held_at: Date | null;
  decision_summary: Summary | null;
  starts_at: Date | null;
  ends_at: Date | null;
  /** A booked candidate asked for another time, and the interviewer has to answer. */
  move_open: boolean;
  recommendation: "hire" | "no_hire" | "unsure" | null;
  strong: boolean | null;
  feedback_at: Date | null;
  checked: boolean;
  settled_at: Date | null;
  reminded_at: Date | null;
  /** Steps that used up every try. */
  broken: StepName[];
}

export interface OfferFacts {
  application_id: string;
  status: "draft" | "sent" | "signed";
  terms: Partial<LetterTerms> & { request?: TermsRequest };
  /** When the app reminded the hiring manager. */
  reminded_at: Date | null;
  has_letter: boolean;
  created_at: Date;
  sent_at: Date | null;
  signed_at: Date | null;
}

export interface OnboardingFacts {
  application_id: string;
  problem: string | null;
  created_at: Date;
  invite_sent_at: Date | null;
  joined_at: Date | null;
}

const byApplication = <T extends { application_id: string }>(rows: T[]) => {
  const map = new Map<string, T[]>();
  for (const row of rows) map.set(row.application_id, [...(map.get(row.application_id) ?? []), row]);
  return map;
};

export async function loadFacts(db: Db, now: Date): Promise<Facts[]> {
  type Person = Omit<Facts, "held" | "interviews" | "offer" | "onboarding" | "checks" | "unsent"> & { flags: Parameters<typeof reasonToHold>[0] };
  const people = await db.query<Person>(
    `select a.id, c.full_name as name, a.phone, j.title as job, a.status, a.screening_state, a.screening_error, a.screening_started_at,
            greatest(coalesce(h.created_at, a.submitted_at), case when i.round >= 2 then i.created_at end, won.at) as stage_since,
            won.at is not null as cleared, j.interview_rounds as rounds_needed, s.score, s.threshold,
            case when (select actor_type from status_history where application_id = a.id order by id desc limit 1) = 'ai' then s.flags end as flags
     from applications a join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     left join lateral (select score, threshold,
                               jsonb_build_object('addressed_to_ai', result->'addressed_to_ai', 'hidden_text', result->'hidden_text') as flags
                        from screenings where application_id = a.id order by id desc limit 1) s on true
     ${stageJoins}
     -- Someone who is onboarded, rejected or withdrew is done, unless a last step for them has failed.
     where a.status not in ('onboarded', 'rejected', 'withdrawn')
        or exists (select 1 from onboarding o where o.application_id = a.id and o.problem is not null)
        or a.status = 'withdrawn' and exists (select 1 from interviews x where x.application_id = a.id and x.status = 'cancelled' and x.attention is not null)
     order by a.submitted_at`);
  const ids = [people.map((p) => p.id)];
  if (!people.length) return [];

  const [interviews, steps, offers, onboarding, checks, unsent] = await Promise.all([
    db.query<Omit<InterviewFacts, "broken">>(
      `select i.id, i.application_id, i.round, i.status, v.name as interviewer, i.created_at, i.offered_at, i.nudge_sent_at, i.candidate_rsvp,
              i.attention, i.attention_at, i.requests, ${TOLD}, i.not_held_at, i.decision_summary, s.starts_at, s.ends_at,
              exists (select 1 from interview_slots m where m.interview_id = i.id and m.status = 'awaiting_interviewer') as move_open,
              f.recommendation, f.strong, f.created_at as feedback_at, f.bias_check is not null as checked, f.settled_at,
              (select done_at from interview_steps where interview_id = i.id and step = 'remind') as reminded_at
       from interviews i join interviewers v on v.id = i.interviewer_id
       left join interview_slots s on s.interview_id = i.id and s.status = 'confirmed'
       left join feedback f on f.interview_id = i.id
       where i.application_id = any($1::uuid[]) and (i.status <> 'cancelled' or i.attention is not null and exists (select 1 from applications a where a.id = i.application_id and a.status = 'withdrawn')) order by i.round`, ids),
    db.query<{ interview_id: string; step: StepName; tries: number }>(
      `select interview_id, step, tries from interview_steps where done_at is null and error is not null
       and interview_id in (select id from interviews where application_id = any($1::uuid[]))`, ids),
    db.query<OfferFacts>(
      `select application_id, status, terms, letter_text is not null as has_letter, created_at, sent_at, signed_at,
              (select m.sent_at from messages m where m.dedupe_key = ${linkKey("offer-remind")} and m.status = 'sent') as reminded_at
       from offers o where application_id = any($1::uuid[]) and status <> 'withdrawn'`, ids),
    db.query<OnboardingFacts>(
      "select application_id, problem, created_at, invite_sent_at, joined_at from onboarding where application_id = any($1::uuid[])", ids),
    db.query<{ application_id: string; check_id: OnboardingCheck; result: "open" | "cleared" | "failed" }>(
      `select distinct on (application_id, check_id) application_id, check_id, result from onboarding_check_results
       where application_id = any($1::uuid[]) order by application_id, check_id, id desc`, ids),
    db.query<Facts["unsent"][number] & { application_id: string }>(
      `select m.application_id, split_part(m.dedupe_key, ':', 1) as kind, m.channel, m.status, m.subject, m.attempted_at
       from messages m where m.application_id = any($1::uuid[]) and m.status in ('failed', 'sending')
         and m.attempted_at < $2::timestamptz - make_interval(mins => $3)
         and not exists ( -- a newer one of the same kind arrived
           select 1 from messages n where n.application_id = m.application_id and n.status = 'sent' and n.created_at > m.created_at
             and split_part(n.dedupe_key, ':', 1) = split_part(m.dedupe_key, ':', 1))
       order by m.attempted_at`, [...ids, now, limits.appMinutes]),
  ]);

  const [rounds, letters, joins, results, messages] = [byApplication(interviews), byApplication(offers), byApplication(onboarding), byApplication(checks), byApplication(unsent)];
  return people.map(({ flags, ...person }) => ({
    ...person,
    held: reasonToHold(flags),
    interviews: (rounds.get(person.id) ?? []).map((i) => ({
      ...i, broken: steps.filter((s) => s.interview_id === i.id && s.tries >= maxTries(s.step)).map((s) => s.step),
    })),
    offer: letters.get(person.id)?.[0] ?? null,
    onboarding: joins.get(person.id)?.[0] ?? null,
    checks: Object.fromEntries((results.get(person.id) ?? []).map((c) => [c.check_id, c.result])),
    unsent: messages.get(person.id) ?? [],
  }));
}
