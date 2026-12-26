import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CandidateView } from "@/features/scheduling/candidate-view";
import { openTimes } from "@/features/scheduling/open-times";
import { findInterview, slotsOf } from "@/features/scheduling/store";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
// Google, Claude and email run after the page has answered.
export const maxDuration = 300;
// The address is the key to this page, so keep it out of search results and other sites' logs.
export const metadata: Metadata = { title: "Your Niural interview", robots: { index: false }, referrer: "no-referrer" };

export default async function InterviewPage({ params }: PageProps<"/interview/[token]">) {
  const { token } = await params;
  const db = await getDb();
  const interview = await findInterview(db, "candidate_token", token);
  if (!interview) notFound();
  const choosing =
    ["awaiting_candidate", "awaiting_interviewer"].includes(interview.status) && interview.offered_at && interview.requests.every((r) => r.done || r.with_booking);
  // Without Google, the suggested times still work: they are held in the database.
  const open = choosing
    ? await openTimes(db, interview).catch((error) => {
        console.error(`Could not list free times for interview ${interview.id}:`, error instanceof Error ? error.message : error);
        return null;
      })
    : null;
  return <CandidateView interview={interview} slots={await slotsOf(db, interview.id)} open={open} />;
}
