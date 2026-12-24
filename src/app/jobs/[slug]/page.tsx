import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { findJob } from "@/features/portal/jobs";
import { BackLink, Icon, JobInfo, Unavailable } from "@/features/portal/job-ui";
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

  const sections = job.posting?.sections ?? [
    { heading: "Responsibilities", bullets: job.responsibilities },
    { heading: "Requirements", bullets: job.requirements },
  ];
  return (
    <article className={styles.portal}>
      <BackLink />
      <div className="flex flex-wrap items-center justify-between gap-6 rounded-2xl bg-[#eaf1ff] p-6 sm:p-9">
        <div className="min-w-0 flex-1 basis-lg">
          <h1 className="mb-3 text-3xl font-bold tracking-tight sm:text-4xl">{job.title}</h1>
          <JobInfo job={job} />
        </div>
        <Link className={styles.button} href={`/jobs/${job.slug}/apply`}>Apply now <Icon name="arrow" /></Link>
      </div>
      <div className="mt-8 max-w-3xl leading-7 text-slate-700 sm:px-9">
        <p className="text-lg">{job.summary}</p>
        {job.posting && (
          <p className="mt-3 text-sm text-slate-600">
            Demo listing · December 24, 2026 ·{" "}
            <a className="text-blue-800 underline" href={job.posting.sourceUrl}>Original posting on Niural</a>
          </p>
        )}
        {sections.map((section, index) => (
          <section key={index} className="mt-7 space-y-3">
            {section.heading && <h2 className="text-xl font-bold text-slate-900">{section.heading}</h2>}
            {"paragraphs" in section && section.paragraphs?.map((text, i) => <p key={i}>{text}</p>)}
            {section.bullets && (
              <ul className="list-disc space-y-1.5 pl-5 marker:text-blue-600">
                {section.bullets.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            )}
          </section>
        ))}
        <Link className={`${styles.button} mt-8`} href={`/jobs/${job.slug}/apply`}>Apply now <Icon name="arrow" /></Link>
      </div>
    </article>
  );
}
