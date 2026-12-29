import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CandidateScreening } from "@/features/interview/candidate-screening";
import { contextOf, InterviewerPage } from "@/features/interview/interviewer-page";
import { isOpen, loadRound } from "@/features/interview/store";
import { findInterview } from "@/features/scheduling/store";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const metadata: Metadata = { title: "Interview plan and review", robots: { index: false }, referrer: "no-referrer" };

export default async function FeedbackPage({ params }: PageProps<"/interview/feedback/[token]">) {
  const { token } = await params;
  const db = await getDb();
  const interview = await findInterview(db, "interviewer_token", token);
  const round = interview && (await loadRound(db, interview.id));
  if (!round) notFound();
  return <InterviewerPage round={round} {...await contextOf(db, round)} screening={isOpen(round.i) && <CandidateScreening interview={round.i} />} />;
}
