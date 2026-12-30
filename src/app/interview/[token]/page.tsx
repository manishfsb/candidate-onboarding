import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CandidateView } from "@/features/scheduling/candidate-view";
import { moveProblem } from "@/features/scheduling/move";
import { openTimes } from "@/features/scheduling/open-times";
import { findInterview, offerOf, slotsOf } from "@/features/scheduling/store";
import { shareWork } from "@/features/screening/share-actions";
import { ShareForm } from "@/features/screening/share-form";
import { SHARE_LIMITS, sharedWorkFor } from "@/features/screening/shared-work";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
// Google, Claude and email run after the page has answered.
export const maxDuration = 300;
// The address is the key to this page, so keep it out of search results and other sites' logs.
export const metadata: Metadata = { title: "Your Niural interview", robots: { index: false }, referrer: "no-referrer" };

export default async function InterviewPage({ params, searchParams }: PageProps<"/interview/[token]">) {
  const { token } = await params;
  const db = await getDb();
  const interview = await findInterview(db, "candidate_token", token);
  if (!interview) notFound();
  const slots = await slotsOf(db, interview.id);
  const booked = slots.find((slot) => slot.status === "confirmed");
  const query = await searchParams;
  const changing = query.change === "1" && interview.status === "confirmed";
  // Nothing to choose while the interviewer is asked about a time. Their own times are on the page already.
  const asked = slots.some((slot) => slot.status === "awaiting_interviewer");
  const choosing = asked ? false : changing ? booked && !moveProblem(interview, booked) :
    interview.status === "awaiting_candidate" && interview.offered_at && !offerOf(interview) && interview.requests.every((r) => r.done || r.with_booking);
  // Without Google, the suggested times still work: they are held in the database.
  const open = choosing
    ? await openTimes(db, interview).catch((error) => {
        console.error(`Could not list free times for interview ${interview.id}:`, error instanceof Error ? error.message : error);
        return null;
      })
    : null;
  const withdrawing = query.withdraw === "1";
  const share = changing || withdrawing ? null : await sharedWorkFor(db, token);
  return (
    <>
      <CandidateView interview={interview} slots={slots} open={open} changing={changing} withdrawing={withdrawing} />
      {share && <ShareForm action={shareWork.bind(null, token)} saved={share.saved && { links: share.saved.links, note: share.saved.note }} given={share.given} limits={SHARE_LIMITS} />}
    </>
  );
}
