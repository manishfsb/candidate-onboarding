import type { ReactNode } from "react";
import { jobSections, type Section } from "./job-sections";
import { JobInfo } from "./job-ui";
import type { Job, OriginalPost } from "./jobs";
import styles from "./portal.module.css";

export type Part = "title" | "info" | "summary" | NonNullable<Section["part"]>;

/** The post on the careers page. Creating a job shows the same one before it is published, with a way to edit each part. */
export function JobPost({ job, apply, before, edit = (_, shown) => shown }: {
  job: Omit<Job, "status"> & { posting?: OriginalPost };
  apply: ReactNode;
  before?: ReactNode;
  edit?: (part: Part, shown: ReactNode) => ReactNode;
}) {
  return (
    <article className={styles.portal}>
      {before}
      <div className="flex flex-wrap items-center justify-between gap-6 rounded-2xl bg-[#eaf1ff] p-6 sm:p-9">
        <div className="min-w-0 flex-1 basis-lg">
          {edit("title", <h1 className="mb-3 text-3xl font-bold tracking-tight sm:text-4xl">{job.title}</h1>)}
          {edit("info", <JobInfo job={job} />)}
        </div>
        {apply}
      </div>
      <div className="mt-8 max-w-3xl leading-7 text-slate-700 sm:px-9">
        {edit("summary", <p className="text-lg whitespace-pre-line">{job.summary}</p>)}
        {job.posting && (
          <p className="mt-3 text-sm text-slate-600">
            Demo listing · December 24, 2026 ·{" "}
            <a className="text-blue-800 underline" href={job.posting.sourceUrl}>Original posting on Niural</a>
          </p>
        )}
        {jobSections(job).map((section, index) => {
          const shown = <>
            {section.heading && <h2 className="text-xl font-bold text-slate-900">{section.heading}</h2>}
            {section.paragraphs?.map((text, i) => <p key={i}>{text}</p>)}
            {section.bullets && (
              <ul className="list-disc space-y-1.5 pl-5 marker:text-blue-600">
                {section.bullets.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            )}
          </>;
          return <section key={section.part ?? index} className="mt-7 space-y-3">{section.part ? edit(section.part, shown) : shown}</section>;
        })}
        <div className="mt-8">{apply}</div>
      </div>
    </article>
  );
}
