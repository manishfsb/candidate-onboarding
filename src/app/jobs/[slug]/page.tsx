import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JobPost } from "@/features/portal/job-post";
import { BackLink, Icon, Unavailable } from "@/features/portal/job-ui";
import { findJob } from "@/features/portal/jobs";
import styles from "@/features/portal/portal.module.css";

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

  return <JobPost job={job} before={<BackLink />}
    apply={<Link className={styles.button} href={`/jobs/${job.slug}/apply`}>Apply now <Icon name="arrow" /></Link>} />;
}
