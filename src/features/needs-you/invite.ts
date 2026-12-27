import { overlaps, spread } from "@/features/scheduling/availability";
import { findTimes, holdOptions, takenTimes } from "@/features/scheduling/holds";
import { openInterview } from "@/features/scheduling/offer";
import { settle } from "@/features/scheduling/settle";
import { findInterview, type Interview } from "@/features/scheduling/store";
import type { TimeRange } from "@/lib/adapters/calendar";
import { config } from "@/lib/config";
import type { Db } from "@/lib/db";
import { limits } from "./config";

/**
 * Sends interview times to everyone who was shortlisted and never invited. A person looks at the
 * preview and confirms the names. Each candidate still gets their own email, because it holds a private link.
 */

/**
 * Fewer times than for a single invitation, or the first few people would fill the interviewer's week.
 * Nobody loses a choice: the candidate's page also shows every other free time of the next two weeks.
 */
const timesEach = () => config.scheduling.minOptions;

export interface Invitee {
  id: string;
  name: string;
  job: string;
  interviewer: string;
  /** "fits": there is enough free time now. "full": the calendar runs out before their turn. "unknown": the calendar could not be read. */
  times: "fits" | "full" | "unknown";
}
export interface InvitePreview {
  people: Invitee[];
  /** An earlier interview of theirs was cancelled, so a person decides about each of them on the profile. */
  cancelled: { id: string; name: string }[];
  /** More people wait than fit into one go. */
  later: number;
}

type Row = { id: string; name: string; job: string; interviewer: string; interviewer_id: string; interviewer_timezone: string; calendar_id: string | null; cancelled: boolean };

/** The longest wait comes first, so they get the first pick of the times. */
async function waitingForInvite(db: Db): Promise<Row[]> {
  return db.query<Row>(
    `select a.id, c.full_name as name, j.title as job, v.id as interviewer_id, v.name as interviewer, v.timezone as interviewer_timezone, v.calendar_id,
            exists (select 1 from interviews i where i.application_id = a.id) as cancelled
     from applications a join candidates c on c.id = a.candidate_id join jobs j on j.id = a.job_id
     join interviewers v on v.id = coalesce(
       (select p.interviewer_id from job_interviewers p where p.job_id = j.id and p.round = 1 order by p.position limit 1), j.interviewer_id)
     where a.status = 'shortlisted' and not exists (select 1 from interviews i where i.application_id = a.id and i.status <> 'cancelled')
     order by coalesce((select max(h.created_at) from status_history h where h.application_id = a.id and h.to_status = 'shortlisted'), a.submitted_at), a.id`);
}

/** What would happen, without holding a time or sending anything. */
export async function previewInvites(db: Db): Promise<InvitePreview> {
  const rows = await waitingForInvite(db);
  const ready = rows.filter((row) => !row.cancelled);
  const now = ready.slice(0, limits.inviteAtOnce);
  const times = await whoFits(db, now);
  return {
    people: now.map(({ id, name, job, interviewer }) => ({ id, name, job, interviewer, times: times.get(id)! })),
    cancelled: rows.filter((row) => row.cancelled).map(({ id, name }) => ({ id, name })),
    later: ready.length - now.length,
  };
}

/** Plays through the same choice that `holdTimes` makes, person by person, on a copy of the calendars. */
async function whoFits(db: Db, rows: Row[]): Promise<Map<string, Invitee["times"]>> {
  const { minOptions, businessDaysAhead } = config.scheduling;
  const most = timesEach();
  const standard = process.env.GOOGLE_CALENDAR_ID || "primary";
  const calendarOf = (row: Row) => (row.calendar_id || standard).toLowerCase();
  const free = new Map<string, Promise<TimeRange[]>>();
  const used = new Map<string, TimeRange[]>();
  const result = new Map<string, Invitee["times"]>();
  for (const row of rows) {
    const calendar = calendarOf(row);
    // Two interviewers can share a calendar and still work in different time zones.
    const key = `${calendar} ${row.interviewer_timezone}`;
    const asInterview = row as unknown as Interview; // only the interviewer's fields are read
    if (!free.has(key)) free.set(key, Promise.all([findTimes(asInterview, businessDaysAhead), takenTimes(db, asInterview)])
      .then(([times, taken]) => times.filter((time) => !taken.some((t) => overlaps(time, t)))));
    try {
      const taken = used.get(calendar) ?? [];
      let left = (await free.get(key)!).filter((time) => !taken.some((t) => overlaps(time, t)));
      const mine: TimeRange[] = [];
      while (mine.length < most) {
        const picks = spread(left, most - mine.length, row.interviewer_timezone);
        if (!picks.length) break;
        mine.push(...picks);
        left = left.filter((time) => !picks.some((pick) => overlaps(time, pick)));
      }
      const fits = mine.length >= minOptions;
      if (fits) used.set(calendar, [...taken, ...mine]);
      result.set(row.id, fits ? "fits" : "full");
    } catch (error) {
      console.error(`Could not read the calendar of ${row.interviewer}:`, error instanceof Error ? error.message : error);
      result.set(row.id, "unknown");
    }
  }
  return result;
}

export interface InviteStart {
  /** The interviews to work on now. */
  interviews: string[];
  /** No longer waiting: rejected, moved back, or already invited by someone else. */
  skipped: number;
}

/**
 * Opens an interview for exactly the people who were confirmed. This only writes to the database, so it
 * is quick. From here on, the timed scheduling job also finds them, so nobody is lost if the app stops.
 */
export async function startInvites(db: Db, applicationIds: string[]): Promise<InviteStart> {
  const ids = [...new Set(applicationIds)].slice(0, limits.inviteAtOnce);
  const interviews: string[] = [];
  for (const id of ids) {
    const opened = await db.tx(async (t) => {
      // The lock makes a second click wait, and then find the interview of the first.
      const [row] = await t.query<{ status: string }>("select status from applications where id = $1 for update", [id]);
      const [known] = await t.query("select 1 from interviews where application_id = $1 limit 1", [id]);
      return row?.status === "shortlisted" && !known ? openInterview(t, id) : null;
    });
    if (opened) interviews.push(opened);
  }
  return { interviews, skipped: ids.length - interviews.length };
}

/** Holds the times and sends the emails, one person after another, because they share calendars. Never throws. */
export async function sendInvites(db: Db, { interviews }: InviteStart): Promise<void> {
  // Everyone's times first, which takes seconds. The timed job runs every minute, and would hold more for each person.
  for (const id of interviews) {
    try {
      const interview = await findInterview(db, "id", id);
      if (interview) await holdOptions(db, interview, timesEach());
    } catch (error) {
      console.error(`No times were held for invitation ${id}:`, error instanceof Error ? error.message : error);
    }
  }
  // Sends the email. A failure is saved as a notice for the recruiter, and the timed job tries again.
  for (const id of interviews) await settle(id);
}
