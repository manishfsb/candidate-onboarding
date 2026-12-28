import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InterviewerView } from "@/features/scheduling/interviewer-view";
import { reviewOf } from "@/features/scheduling/open-times";
import { findInterview } from "@/features/scheduling/store";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const metadata: Metadata = { title: "Interview time request", robots: { index: false }, referrer: "no-referrer" };

export default async function ReviewPage({ params, searchParams }: PageProps<"/interview/review/[token]">) {
  const { token } = await params;
  const db = await getDb();
  const interview = await findInterview(db, "interviewer_token", token);
  if (!interview) notFound();
  return <InterviewerView {...await reviewOf(db, interview, (await searchParams).other === "1")} />;
}
