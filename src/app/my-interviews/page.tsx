import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { interviewsFor } from "@/features/my-interviews/store";
import { MyInterviews, NoProfile } from "@/features/my-interviews/view";
import { isAdmin, profileOf } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
// Links on this page open interviews without signing in, so its address must not reach other sites.
export const metadata: Metadata = { title: "My interviews", robots: { index: false }, referrer: "no-referrer" };

/** Who it is about comes only from the signed session, never from the address. */
export default async function MyInterviewsPage() {
  const from = await headers();
  const profile = profileOf(from);
  if (!profile) redirect(isAdmin(from) ? "/admin" : "/login");
  const db = await getDb();
  const [person] = await db.query<{ id: string; name: string }>("select id, name from interviewers where id = $1", [profile.id]);
  if (!person) return <NoProfile />;
  const now = new Date();
  return <MyInterviews person={person} recruiter={profile.role === "recruiter"} now={now} {...await interviewsFor(db, person.id, now)} />;
}
