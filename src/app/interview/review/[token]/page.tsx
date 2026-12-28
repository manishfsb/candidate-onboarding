import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hoursFromNow } from "@/features/scheduling/availability";
import { InterviewerView } from "@/features/scheduling/interviewer-view";
import { clashingSlots, openTimes } from "@/features/scheduling/open-times";
import { findInterview, slotsOf } from "@/features/scheduling/store";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const metadata: Metadata = { title: "Interview time request", robots: { index: false }, referrer: "no-referrer" };

export default async function ReviewPage({ params, searchParams }: PageProps<"/interview/review/[token]">) {
  const { token } = await params;
  const db = await getDb();
  const interview = await findInterview(db, "interviewer_token", token);
  if (!interview) notFound();
  const slots = await slotsOf(db, interview.id);
  const asking = interview.status === "awaiting_interviewer";
  const asked = slots.filter((slot) => asking && slot.status === "awaiting_interviewer" && slot.starts_at > hoursFromNow(config.scheduling.confirmHours));
  // Without Google, the page still works: the interviewer knows their own calendar.
  const failed = (error: unknown) => {
    console.error(`Could not check the calendar for interview ${interview.id}:`, error instanceof Error ? error.message : error);
    return null;
  };
  const taken = (asked.length && (await clashingSlots(interview, asked).catch(failed))) || new Set<string>();
  const options = asked.filter((slot) => !taken.has(slot.id));
  const choosing = asking && ((await searchParams).other === "1" || !options.length);
  return (
    <InterviewerView interview={interview} slots={slots} options={options} taken={taken.size} choosing={choosing}
      open={choosing ? await openTimes(db, interview, "interviewer").catch(failed) : null} />
  );
}
