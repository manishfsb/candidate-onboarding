import { notFound } from "next/navigation";
import { ProfilePanel } from "@/features/dashboard/panel";
import { interviewSummary, roundCards } from "@/features/interview/panel";
import { offerParts } from "@/features/offer/panel";
import { onboardingDetails } from "@/features/onboarding/panel";
import { schedulingParts } from "@/features/scheduling/panel";
import { ResearchPanel, ScreeningPanel } from "@/features/screening/panel";
import { getDb } from "@/lib/db";

/** Shared by all phases. Edit your phase's panel, not this file. */
export default async function CandidatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) notFound();
  const db = await getDb();
  const [candidate] = await db.query<{ full_name: string; title: string; location: string }>(
    `select c.full_name, j.title, j.location from applications a
     join candidates c on c.id = a.candidate_id
     join jobs j on j.id = a.job_id
     where a.id = $1`,
    [id],
  );
  if (!candidate) notFound();
  const [interviews, summary, scheduling, offer, onboarding] = await Promise.all([
    roundCards(id), interviewSummary(id), schedulingParts(id), offerParts(id), onboardingDetails(id),
  ]);
  return (
    <>
      <div data-name className="flex items-center gap-1.5">
        <h1 className="text-2xl font-semibold">{candidate.full_name}</h1>
        <ResearchPanel applicationId={id} />
      </div>
      <p className="mb-6 text-stone-600">{candidate.title} · {candidate.location}</p>
      <ProfilePanel
        applicationId={id}
        screening={<ScreeningPanel applicationId={id} />}
        interviews={interviews}
        summary={summary}
        scheduling={scheduling}
        offer={offer}
        onboarding={onboarding}
      />
    </>
  );
}
