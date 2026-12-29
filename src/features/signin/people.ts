import type { Db } from "@/lib/db";
import { THREE_INTERVIEWERS } from "@/lib/db/seed";

export interface Person { id: string; name: string }

const [dana, rachel, marcus] = THREE_INTERVIEWERS;

/** Dana is the admin. She is known without the database, so the dashboard can always be opened. */
export const ADMIN: Person = { id: dana, name: "Dana" };

const JOBS: Record<string, string> = { [dana]: "Admin/recruiter", [rachel]: "Technical interviewer", [marcus]: "Hiring manager" };
/** What someone does, for the line under their name. */
export const jobOf = (id: string) => JOBS[id] ?? "Interviewer";

/** Everyone else who interviews, in the order of the rounds they lead. They only see their own interviews. */
export const listInterviewers = (db: Db): Promise<Person[]> => db.query<Person>(
  `select v.id, v.name from interviewers v left join job_interviewers j on j.interviewer_id = v.id
   where v.id <> $1 group by v.id order by min(j.round) nulls last, v.name`, [ADMIN.id]);
