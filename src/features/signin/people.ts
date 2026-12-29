import { recruitingInbox } from "@/features/needs-you/digest";
import type { Profile } from "@/lib/auth";
import { isLive } from "@/lib/config";
import type { Db } from "@/lib/db";
import { withoutTag } from "@/lib/demo-inbox";

export interface Person {
  id: string;
  name: string;
  email: string;
  /** The first round they lead in any job. Null when no job lists them. */
  round: number | null;
}

/** Everyone who interviews, in the order of the rounds they lead. */
export const listPeople = (db: Db): Promise<Person[]> => db.query<Person>(
  `select v.id, v.name, v.email, min(j.round)::int as round from interviewers v left join job_interviewers j on j.interviewer_id = v.id
   group by v.id order by min(j.round) nulls last, v.name`);

/** The recruiter in the local demo data. Without Google there is no real recruiting inbox to compare with. */
const DEMO_RECRUITER = "dana.ellis@example.com";

/**
 * The recruiter is the one person whose own address is the recruiting inbox. Anyone else, and everyone
 * when that is not clear, is an interviewer. DEMO_INBOX is left out on purpose: it sends all made-up
 * addresses to one inbox, so it says nothing about who someone is.
 */
export async function roleOf(person: Person, everyone: Person[]): Promise<Profile["role"]> {
  if (!isLive.google()) return person.email === DEMO_RECRUITER ? "recruiter" : "interviewer";
  try {
    const inbox = withoutTag(await recruitingInbox());
    const matches = everyone.filter((p) => withoutTag(p.email) === inbox);
    return matches.length === 1 && matches[0].id === person.id ? "recruiter" : "interviewer";
  } catch (error) {
    console.error("Could not look up the recruiting inbox, so this sign-in only opens their own interviews:", error instanceof Error ? error.message : error);
    return "interviewer";
  }
}
