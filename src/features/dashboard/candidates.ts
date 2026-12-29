import { cache } from "react";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { STATUSES, type Status } from "@/lib/status";
import { boardInterviews } from "./interviews";
import { boardStage, scoreStatuses, stageKeys } from "./stages";

export type SearchParams = Record<string, string | string[] | undefined>;

export interface Role {
  id: string;
  slug: string;
  title: string;
  location: string;
  team: string;
  status: "open" | "closed" | "paused";
  repeated: boolean;
  applications: number;
  /** Who the job is paused or closed for. */
  hire: { id: string; name: string } | null;
}

interface Application {
  id: string;
  full_name: string;
  job_id: string;
  title: string;
  location: string;
  submitted_at: Date;
  status: Status;
  round: number | null;
  /** See `boardStage`. */
  cleared: boolean;
  /** The hiring manager was asked to confirm the offer and has not written the letter yet. */
  asked: { name: string; sent: boolean } | null;
  days: number;
  score: number | null;
  screening_state: "pending" | "running" | "failed" | "done";
}

const PINNED_JOB_SLUG = "ai-product-operator-new-york-city";

export const listRoles = cache(async () => {
  const db = await getDb();
  return db.query<Role>(
    `select j.id, j.slug, j.title, j.location, j.team, j.status, count(a.id)::int as applications,
            count(*) over (partition by title) > 1 as repeated,
            (select json_build_object('id', h.id, 'name', c.full_name)
             from applications h join candidates c on c.id = h.candidate_id
             where h.job_id = j.id and j.status <> 'open'
               and h.status = case j.status when 'closed' then 'onboarded' else 'offer_signed' end
             order by h.updated_at desc limit 1) as hire
     from jobs j left join applications a on a.job_id = j.id
     group by j.id having j.status = 'open' or count(a.id) > 0
     order by (j.slug = $1) desc, max(a.submitted_at) desc nulls last, j.created_at desc, j.title, j.location, j.id`,
    [PINNED_JOB_SLUG],
  );
});

const date = z.iso.date().refine((day) => !day.startsWith("0000"));

function parseZone(value: SearchParams[string]) {
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/.test(value)) return "UTC";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

function parseFilters(params: SearchParams, roles: Role[]) {
  const role = roles.find((job) => job.id === params.role)?.id;
  // Older links filter by status. Show them as the matching stage, so the filter is visible.
  const status = z.enum(STATUSES).safeParse(params.status).data;
  const stage = z.enum(stageKeys).safeParse(params.stage).data ?? (status && boardStage(status, null));
  const from = date.safeParse(params.from).data;
  const to = date.safeParse(params.to).data;
  const reversed = Boolean(from && to && from > to);
  const zone = parseZone(params.tz);
  const zoneLabel = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longGeneric" })
    .formatToParts().find(part => part.type === "timeZoneName")?.value ?? zone;
  return {
    role, stage, zone, zoneLabel, reversed,
    query: z.string().max(150).safeParse(params.q).data ?? "",
    list: params.view === "list",
    from: reversed ? undefined : from,
    to: reversed ? undefined : to,
  };
}

// Reuse the same stage clock for the board and the candidate review.
// Each status change starts a new clock. Later rounds and the last "strong yes" have their own start time.
export const stageFields = `i.round, won.at is not null as cleared, greatest(0, floor(extract(epoch from (now() - greatest(
         coalesce(h.created_at, a.submitted_at),
         case when i.round >= 2 then i.created_at end, won.at))) / 86400))::int as days`;
export const stageJoins = `
     left join lateral (
       select created_at, from_status from status_history
       where application_id = a.id and to_status = a.status
       order by id desc limit 1
     ) h on true
     left join lateral (
       select round, created_at from interviews
       where application_id = a.id and status <> 'cancelled' order by round desc limit 1
     ) i on a.status = 'in_interview'
     left join lateral (
       -- A vote counts once its wording check is settled. to_jsonb also works before the Phase 4 changes to the database.
       select max((to_jsonb(f)->>'settled_at')::timestamptz) as at
       from interviews x left join feedback f on f.interview_id = x.id
       where x.application_id = a.id and x.status <> 'cancelled'
       having count(distinct x.round) >= (select interview_rounds from jobs where id = a.job_id)
         and bool_and(x.status = 'completed' and coalesce(f.recommendation = 'hire'
           and (to_jsonb(f)->>'strong')::boolean and to_jsonb(f)->>'settled_at' is not null, false))
     ) won on a.status = 'in_interview' and h.from_status is distinct from 'offer' -- a person withdrew the offer`;

export async function listCandidates(params: SearchParams = {}) {
  const db = await getDb();
  const roles = await listRoles();
  const filters = parseFilters(params, roles);
  const { role, from, to, zone } = filters;
  const applications = await db.query<Application>(
    `select a.id, c.full_name, a.job_id, j.title, j.location, a.submitted_at, a.status, a.screening_state,
       ${stageFields},
       (select json_build_object('name', o.terms->'request'->>'name', 'sent', exists (
          select 1 from messages m where m.status = 'sent'
            and m.dedupe_key = 'offer-terms:' || encode(sha256((o.terms->'request'->>'token')::bytea), 'hex')))
        from offers o where won.at is not null and o.application_id = a.id and o.status = 'draft'
          and o.letter_text is null and o.terms ? 'request') as asked,
       case when a.status = any($5::text[]) then
         (select score from screenings where application_id = a.id order by id desc limit 1)
       end as score
     from applications a join candidates c on c.id = a.candidate_id
     join jobs j on j.id = a.job_id
     ${stageJoins}
     where ($1::uuid is null or a.job_id = $1)
       and ($2::date is null or a.submitted_at >= $2::date::timestamp at time zone $4::text)
       and ($3::date is null or a.submitted_at < ($3::date + 1)::timestamp at time zone $4::text)
     order by a.submitted_at desc, a.id`,
    [role ?? null, from ?? null, to ?? null, zone, scoreStatuses],
  );
  const interviews = await boardInterviews(db,
    applications.filter((a) => ["shortlisted", "in_interview", "offer"].includes(a.status)).map((a) => a.id));
  const listDate = filters.list && new Intl.DateTimeFormat("en-US", {
    timeZone: zone, month: "short", day: "numeric", year: "numeric",
  });
  const rows = applications.map(row => ({
    ...row, stage: boardStage(row.status, row.round, row.cleared), interviews: interviews.get(row.id) ?? [],
    initialDate: listDate ? listDate.format(row.submitted_at) : undefined,
  }))
    .filter(row => !filters.stage || row.stage === filters.stage);
  const hasCandidates = roles.some(job => job.applications && (!role || job.id === role));
  return { roles, filters, rows, hasCandidates };
}

export type BoardData = Awaited<ReturnType<typeof listCandidates>>;
