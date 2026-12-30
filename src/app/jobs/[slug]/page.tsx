import { cache } from "react";
import { notFound } from "next/navigation";
import { ApplyLink } from "@/features/portal/apply-link";
import { JobPost } from "@/features/portal/job-post";
import { BackLink, Unavailable } from "@/features/portal/job-ui";
import { findJob } from "@/features/portal/jobs";

export const dynamic = "force-dynamic";

const getJob = cache(findJob);

export async function generateMetadata({ params }: PageProps<"/jobs/[slug]">) {
  const job = await getJob((await params).slug);
  return job ? { title: `${job.title} | Careers at Niural`, description: job.summary } : {};
}

export default async function JobPage({ params }: PageProps<"/jobs/[slug]">) {
  const job = await getJob((await params).slug);
  if (!job) notFound();
  if (job.status !== "open") return <Unavailable job={job} />;

  return <JobPost job={job} before={<BackLink />} apply={<ApplyLink slug={job.slug} />} />;
}
