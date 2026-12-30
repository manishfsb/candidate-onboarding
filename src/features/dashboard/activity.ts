import { getDb } from "@/lib/db";
import { STATUS_LABELS, type Status } from "@/lib/status";
import { HISTORY_DAYS } from "./events";
import { boardStage, visitName } from "./stages";

export interface UpcomingEvent { id: string; title: string; full_name: string; round: number; starts_at: Date; ends_at: Date }

/** Booked interviews that are not over. */
export async function upcomingEvents() {
  const db = await getDb();
  return db.query<UpcomingEvent>(
    `select a.id, j.title, c.full_name, i.round, s.starts_at, s.ends_at
     from interviews i join interview_slots s on i.id = s.interview_id
     join applications a on a.id = i.application_id join candidates c on c.id = a.candidate_id
     join jobs j on j.id = a.job_id
     where i.status = 'confirmed' and s.status = 'confirmed' and s.ends_at > now()
       and a.status in ('in_interview', 'shortlisted')
     order by s.starts_at`,
  );
}

export interface CalendarEvent extends UpcomingEvent {
  interviewer: string;
  interviewer_id: string;
  /** The interviewer's place in the order they were added. It picks their color, so the color never changes. */
  interviewer_no: number;
  /**
   * Held: the candidate can still choose it. Asked: the candidate chose it, maybe with others, and the interviewer has to confirm.
   * Ended: the interview took place. Stuck: no interview is expected, but the time is still blocked.
   */
  state: "booked" | "held" | "asked" | "ended" | "stuck";
}

/**
 * For the calendar: every time that is blocked now, by the scheduler's rule (`takenTimes` in scheduling/holds.ts),
 * and the interviews that took place. Nothing that is blocked may be left out, because this page shows why a time is taken.
 */
export async function calendarEvents() {
  const db = await getDb();
  return db.query<CalendarEvent>(
    `select a.id, j.title, c.full_name, i.round, s.starts_at, s.ends_at, v.name as interviewer, v.id as interviewer_id,
            (select count(*)::int from interviewers o where (o.created_at, o.id) < (v.created_at, v.id)) as interviewer_no,
            case when s.status = 'held' then 'held'
                 when s.status <> 'confirmed' then 'asked'
                 when i.status = 'completed' then 'ended'
                 when i.status = 'confirmed' and i.not_held_at is null
                      and (s.ends_at <= now() or a.status in ('in_interview', 'shortlisted')) then 'booked'
                 else 'stuck' end as state
     from interviews i join interview_slots s on i.id = s.interview_id
     join applications a on a.id = i.application_id join candidates c on c.id = a.candidate_id
     join jobs j on j.id = a.job_id join interviewers v on v.id = s.interviewer_id
     where s.status <> 'released' and (s.ends_at > now()
       or s.status = 'confirmed' and i.status in ('confirmed', 'completed') and i.not_held_at is null
          and s.ends_at > now() - make_interval(days => $1))
     order by s.starts_at`,
    // One more week, because the first week starts on a Monday.
    [HISTORY_DAYS + 7],
  );
}

/** "invited": the first email with interview times went out. It is no status change, so it comes from the sent emails. */
export type NewsKind = Status | "invited";

const CHANGES = `
  select application_id, to_status as kind, null::int as round, created_at, id as seq from status_history
  union all
  select m.application_id, 'invited', i.round, m.sent_at, 0
  from messages m join interview_slots s on m.dedupe_key = 'offer:' || s.id join interviews i on i.id = s.interview_id
  where m.status = 'sent' and i.application_id = m.application_id`;

export const newsLabel = ({ status, round }: { status: NewsKind; round: number | null }) =>
  status === "invited" ? `Invited to ${visitName({ stage: boardStage("in_interview", round), round: round ?? 1 })}` : STATUS_LABELS[status];

/** The latest status changes and interview invitations, the newest first. */
export const HISTORY = 100;

export async function activity() {
  const db = await getDb();
  return db.query<{ id: string; title: string; full_name: string; status: NewsKind; round: number | null; created_at: Date }>(
    `select a.id, j.title, c.full_name, h.kind as status, h.round, h.created_at
     from (${CHANGES}) h join applications a on a.id = h.application_id
     join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     order by h.created_at desc, h.seq desc limit $1`,
    [HISTORY],
  );
}

/** One line of "Recent activity": a person, or several people with the same news about the same job on one day. */
export interface News { jobId: string; title: string; status: NewsKind; round: number | null; at: Date; count: number; person?: { id: string; name: string } }

/** From this many people on, the same news becomes one line. Applications always do. */
const FOLD_FROM = 4;
const LINES = 7;
/** A day is a day on the recruiters' clock. */
const DAY_ZONE = "America/New_York";

/**
 * The homepage's summary. Someone who was screened and shortlisted on the same day shows once, with the latest news.
 * Applications and invitations have their own line, so they never replace a status.
 */
export async function recentActivity(): Promise<News[]> {
  const db = await getDb();
  const groups = await db.query<{ job_id: string; title: string; kind: NewsKind; round: number | null; at: Date; count: number; people: { id: string; name: string; at: string }[] }>(
    `with changes as (select *, (created_at at time zone $1)::date as day,
                             case when kind in ('applied', 'invited') then kind end as own_line from (${CHANGES}) c),
     latest as (
       select distinct on (application_id, day, own_line) * from changes
       order by application_id, day, own_line, created_at desc, seq desc)
     select a.job_id, j.title, l.kind, l.round, max(l.created_at) as at, count(*)::int as count,
            json_agg(json_build_object('id', a.id, 'name', c.full_name, 'at', l.created_at) order by l.created_at desc, a.id) as people
     from latest l join applications a on a.id = l.application_id
     join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     group by a.job_id, j.title, l.kind, l.round, l.day order by at desc, a.job_id, l.kind limit 30`,
    [DAY_ZONE],
  );
  return groups.flatMap(({ job_id: jobId, title, kind: status, round, at, count, people }): News[] =>
    count > 1 && (status === "applied" || count >= FOLD_FROM)
      ? [{ jobId, title, status, round, at, count }]
      : people.map((p) => ({ jobId, title, status, round, at: new Date(p.at), count: 1, person: { id: p.id, name: p.name } })),
  ).sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, LINES);
}
