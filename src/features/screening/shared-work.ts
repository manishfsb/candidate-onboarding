import { z } from "zod";
import type { Db } from "@/lib/db";
import { lockInterview } from "@/features/scheduling/store";
import type { Status } from "@/lib/status";
import { dbJson } from "./json";
import { webUrl } from "./research";

/**
 * Work that a candidate chose to show us, for people whose work is not public. It is optional, is never scored, and
 * Claude never reads the note. A page without it says nothing.
 */
export const SharedWork = z.object({ links: z.array(z.string()), note: z.string().nullable(), at: z.string(), saves: z.number() });
export type SharedWork = z.infer<typeof SharedWork>;
/** `saves` stops a link from being used to start GitHub readings without end. */
export const SHARE_LIMITS = { links: 3, link: 300, note: 600, saves: 5 };

const OPEN: Status[] = ["shortlisted", "in_interview"];

/** Null if there is nothing to show. */
export function readSharedWork(saved: unknown): SharedWork | null {
  const work = SharedWork.safeParse(saved).data;
  return work && (work.links.length || work.note) ? work : null;
}

interface Row { id: string; interview_id: string; status: Status; interview: string; shared_work: unknown; linkedin_url: string; portfolio_url: string | null }
const load = async (db: Db, token: string) => (await db.query<Row>(
  `select a.id, i.id as interview_id, a.status, i.status as interview, a.shared_work, a.linkedin_url, a.portfolio_url
   from interviews i join applications a on a.id = i.application_id where i.candidate_token = $1`, [token]))[0];
/** The same rule as the interview page: the link of a finished round is closed. */
const isOpen = (row: Row | undefined): row is Row => row !== undefined && OPEN.includes(row.status) && !["cancelled", "completed"].includes(row.interview);

/** What the form on the interview page shows. Null when the application is no longer open. */
export async function sharedWorkFor(db: Db, token: string): Promise<{ saved: SharedWork | null; given: string[] } | null> {
  const row = await load(db, token);
  if (!isOpen(row)) return null;
  return { saved: readSharedWork(row.shared_work), given: [row.linkedin_url, row.portfolio_url].flatMap((url) => webUrl(url) ?? []) };
}

/** The link in their email is the permission. Returns the application, or what to change. */
export async function saveSharedWork(db: Db, token: string, typed: { links: string[]; note: string }): Promise<{ applicationId: string } | { error: string }> {
  const texts = typed.links.map((link) => link.trim()).filter(Boolean);
  const note = typed.note.replaceAll("\0", "").replace(/\r\n/g, "\n").trim();
  if (texts.length > SHARE_LIMITS.links) return { error: `Add up to ${SHARE_LIMITS.links} links.` };
  if (note.length > SHARE_LIMITS.note) return { error: `Keep the note under ${SHARE_LIMITS.note} characters.` };
  const links: string[] = [];
  for (const text of texts) {
    const url = text.length <= SHARE_LIMITS.link ? webUrl(text) : null;
    const { hostname, username, password } = url ? new URL(url) : { hostname: "", username: "", password: "" };
    // An email address would also pass as a link with a username.
    if (!url || !/\.\p{L}{2,}$/u.test(hostname) || username || password) return { error: `This is not a link we can open: ${text.slice(0, 80)}` };
    if (!links.includes(url)) links.push(url);
  }
  return db.tx(async (t) => {
    const found = await load(t, token);
    if (!found) return { error: "This application is no longer open." };
    // Read again once nothing can change, because the round may just have ended.
    await lockInterview(t, found.interview_id);
    const row = await load(t, token);
    if (!isOpen(row)) return { error: "This application is no longer open." };
    const before = SharedWork.safeParse(row.shared_work).data;
    if (!links.length && !note && !readSharedWork(before)) return { error: "Add a link or a few words first. You can also skip this." };
    if ((before?.saves ?? 0) >= SHARE_LIMITS.saves) return { error: "You have changed this several times. Reply to our email to change it again." };
    const work: SharedWork = { links, note: note || null, at: new Date().toISOString(), saves: (before?.saves ?? 0) + 1 };
    await t.query("update applications set shared_work = $2 where id = $1", [row.id, dbJson(work)]);
    return { applicationId: row.id };
  });
}
