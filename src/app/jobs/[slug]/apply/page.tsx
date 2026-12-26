import { notFound } from "next/navigation";
import { ApplicationForm } from "@/features/portal/application-form";
import { Unavailable } from "@/features/portal/job-ui";
import { findJob, openJobs } from "@/features/portal/jobs";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export const metadata = { title: "Apply to Niural" };

export default async function ApplyPage({ params }: PageProps<"/jobs/[slug]/apply">) {
  const { slug } = await params;
  const jobs = await openJobs();
  const selected = jobs.find((job) => job.slug === slug);
  if (selected) return <ApplicationForm jobs={jobs} initialId={selected.id} maxBytes={config.resume.maxBytes} />;

  const job = await findJob(slug);
  if (!job) notFound();
  return <Unavailable job={job} />;
}
