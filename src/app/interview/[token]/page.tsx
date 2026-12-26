import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CandidateView } from "@/features/scheduling/candidate-view";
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
  return <CandidateView interview={interview} slots={await slotsOf(db, interview.id)} />;
}
