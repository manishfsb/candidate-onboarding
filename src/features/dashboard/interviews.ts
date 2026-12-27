import type { Db } from "@/lib/db";

/** What the board shows about each candidate's interviews. */

export type Vote = "strong_yes" | "yes" | "unsure" | "no" | "strong_no";
/** The small sign on a picture. Null = nothing is known, so the picture stays plain. */
export type Mark = "yes" | "no" | "waiting" | null;
export interface Attendee {
  mark: Mark;
  /** Says the mark in words, for the tooltip and screen readers. */
  note: string;
}

export interface BoardInterview {
  id: string;
  round: number;
  /** "unbooked" has no agreed time yet. "held" is over, as far as we know. */
  state: "unbooked" | "booked" | "held" | "not_held";
  starts_at: Date | null;
  /** The database's clock when this was read, so the server and the browser agree on "2 days ago". */
  read_at: Date;
  interviewer_id: string;
  interviewer_name: string;
  candidate: Attendee;
  interviewer: Attendee;
  vote: Vote | null;
}

interface Found {
  id: string;
  application_id: string;
  round: number;
  status: "awaiting_candidate" | "awaiting_interviewer" | "confirmed" | "completed";
  offered_at: Date | null;
  candidate_rsvp: "needs_action" | "accepted" | "declined" | "tentative";
  not_held: boolean;
  candidate_name: string;
  interviewer_id: string;
  interviewer_name: string;
  starts_at: Date | null;
  over: boolean;
  recommendation: "hire" | "no_hire" | "unsure" | null;
  strong: boolean;
  speakers: string[];
  read_at: Date;
}

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").trim().split(/\s+/);

/** "Riley" and "Riley D." are Riley Demo. "Riley Stone" is not. */
function isNamed(speaker: string, name: string): boolean {
  const [said, full] = [plain(speaker), plain(name)];
  if (!said[0] || said[0] !== full[0]) return false;
  const [last, surname] = [said.at(-1)!, full.at(-1)!];
  return said.length === 1 || full.length === 1 || last === surname || last === surname[0];
}

function attendance(i: Found, role: "candidate" | "interviewer"): Attendee {
  const [name, other] = role === "candidate" ? [i.candidate_name, i.interviewer_name] : [i.interviewer_name, i.candidate_name];
  // Feedback, or a recruiter who marked the interview as finished, means that both were there.
  const spoke = i.speakers.some((speaker) => plain(speaker)[0] === role || (isNamed(speaker, name) && !isNamed(speaker, other)));
  return i.status === "completed" || i.recommendation || spoke ? { mark: "yes", note: "attended" } : { mark: null, note: "attendance not known" };
}

function describe(i: Found): Pick<BoardInterview, "state" | "candidate" | "interviewer"> {
  const plainly = (note: string): Attendee => ({ mark: null, note });
  if (i.status === "awaiting_candidate") return {
    state: "unbooked", interviewer: plainly("interviewer"),
    candidate: i.offered_at ? { mark: "waiting", note: "has to choose a time" } : plainly("not invited yet"),
  };
  if (i.status === "awaiting_interviewer") return {
    state: "unbooked", candidate: plainly("asked for another time"), interviewer: { mark: "waiting", note: "has to confirm a time" },
  };
  // Nobody records who was missing, so neither picture gets a cross.
  if (i.status === "confirmed" && i.not_held) return {
    state: "not_held", candidate: plainly("attendance not known"), interviewer: plainly("said it did not take place"),
  };
  if (i.status === "completed" || i.over) return {
    state: "held", candidate: attendance(i, "candidate"), interviewer: attendance(i, "interviewer"),
  };
  return {
    state: "booked", interviewer: { mark: "yes", note: "accepted" },
    candidate: i.candidate_rsvp === "accepted" ? { mark: "yes", note: "accepted" }
      : i.candidate_rsvp === "declined" ? { mark: "no", note: "declined the invite" }
      : { mark: "waiting", note: "has not accepted the invite yet" },
  };
}

const VOTES = { hire: "yes", unsure: "unsure", no_hire: "no" } as const;
function voteOf({ recommendation, strong }: Found): Vote | null {
  if (!recommendation) return null;
  const vote = VOTES[recommendation];
  return strong && vote !== "unsure" ? `strong_${vote}` : vote;
}

/** Interviews that were not cancelled, newest round first, by application. */
export async function boardInterviews(db: Db, applicationIds: string[]): Promise<Map<string, BoardInterview[]>> {
  const found = applicationIds.length ? await db.query<Found>(
    // to_jsonb reads a column that a database may not have yet, so the board opens before and after the Phase 4 changes.
    `select i.id, i.application_id, i.round, i.status, i.offered_at, i.candidate_rsvp,
            to_jsonb(i)->>'not_held_at' is not null as not_held,
            c.full_name as candidate_name, v.id as interviewer_id, v.name as interviewer_name,
            s.starts_at, coalesce(s.ends_at <= now(), false) as over, now() as read_at,
            f.recommendation, coalesce((to_jsonb(f)->>'strong')::boolean, false) as strong,
            array(select distinct speaker from transcripts t,
                    regexp_split_to_table(t.content, '\\n') line,
                    substring(line from '^(?:\\[[^]]*\\]\\s*)?([^:]{1,60}):') speaker
                  where t.interview_id = i.id and not t.is_mock and speaker is not null) as speakers
     from interviews i
     join applications a on a.id = i.application_id join candidates c on c.id = a.candidate_id
     join interviewers v on v.id = i.interviewer_id
     left join interview_slots s on s.interview_id = i.id and s.status = 'confirmed'
     left join lateral (select * from feedback where interview_id = i.id order by created_at desc limit 1) f on true
     where i.application_id = any($1::uuid[]) and i.status <> 'cancelled'
     order by i.round desc, i.created_at desc`,
    [applicationIds],
  ) : [];
  const byApplication = new Map<string, BoardInterview[]>();
  for (const i of found) {
    const { id, round, starts_at, read_at, interviewer_id, interviewer_name } = i;
    const list = byApplication.get(i.application_id) ?? [];
    list.push({ id, round, starts_at, read_at, interviewer_id, interviewer_name, ...describe(i), vote: voteOf(i) });
    byApplication.set(i.application_id, list);
  }
  return byApplication;
}
