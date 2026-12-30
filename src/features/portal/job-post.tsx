import type { ReactNode } from "react";
import { roleSections, type Section } from "./job-sections";
import { Icon, JobInfo } from "./job-ui";
import type { Job, OriginalPost } from "./jobs";
import { RoleTabs } from "./role-tabs";
import { Sky } from "./sky";
import portal from "./portal.module.css";
import styles from "./job-post.module.css";

export type Part = "title" | "info" | "summary" | NonNullable<Section["part"]>;
type Post = Omit<Job, "status"> & { posting?: OriginalPost };

function SectionText({ paragraphs, bullets }: Section) {
  return <>
    {paragraphs?.map((text, i) => <p key={i}>{text}</p>)}
    {!!bullets?.length && <ul className="list-disc space-y-2 pl-5 marker:text-blue-600">
      {bullets.map((item, i) => <li key={i}>{item}</li>)}
    </ul>}
  </>;
}

const icons = ["app", "flow", "plug", "sales"] as const;

function Highlights({ job, highlights }: { job: Post; highlights: { title: string; text: string }[] }) {
  return <>
    <ul className={styles.highlights}>
      {highlights.map(({ title, text }, i) => (
        <li key={i}>
          <span><Icon name={icons[i]} className="size-5" /></span>
          <div>{title && <h3>{title}</h3>}<p>{text}</p></div>
        </li>
      ))}
    </ul>
    {!job.posting && job.responsibilities.length > icons.length && (
      <div className="mt-5"><SectionText bullets={job.responsibilities.slice(icons.length)} /></div>
    )}
  </>;
}

/** Shared by the public page and the dashboard's editable preview. */
export function JobPost({ job, apply, before, edit: editor }: {
  job: Post;
  apply: ReactNode;
  before?: ReactNode;
  edit?: (part: Part, shown: ReactNode) => ReactNode;
}) {
  const edit = editor ?? ((_: Part, shown: ReactNode) => shown);
  const { operator, highlights, overview, remainingCount, requirements, benefits, company, pay, wageSentence } = roleSections(job, icons.length);
  const more = operator ? `all ${remainingCount} duties` : remainingCount === 1 ? "1 more duty" : `${remainingCount} more duties`;
  const sections = (items: Section[]) => items.map((section, i) => {
    const content = <>
      {section.heading && <h2>{section.heading}</h2>}
      <SectionText {...section} />
    </>;
    return (
      <section className="space-y-3 not-first:mt-6" key={section.part ?? i}>
        {section.part ? edit(section.part, content) : content}
      </section>
    );
  });

  return (
    <article className={`${portal.portal} ${styles.post}`}>
      <header className={styles.cover}>
        <div className={styles.art}><Sky /></div>
        <div className={styles.intro}>
          {before}
          {edit("title", <h1>{job.title}</h1>)}
          {edit("info", <JobInfo job={job} locationFirst />)}
          <div className={styles.actions}>
            {apply}
            {pay && edit("pay", <strong>{pay}</strong>)}
          </div>
        </div>
      </header>
      <div className={styles.body}>
        <RoleTabs preview={!!editor} panels={{
          Overview: <>
            <h2>{operator ? "What you’ll build" : "What you’ll do"}</h2>
            {edit("summary", <p className="whitespace-pre-line">{job.summary}</p>)}
            {edit("responsibilities", <Highlights job={job} highlights={highlights} />)}
            {overview.length > 0 && (
              <details className={styles.duties}>
                <summary>
                  <span>{remainingCount ? `Role details and ${more}` : "Role details"}</span>
                  <Icon name="down" />
                </summary>
                {sections(overview)}
                <div className="mt-6">{apply}</div>
              </details>
            )}
          </>,
          Requirements: sections(requirements),
          Benefits: pay || benefits.length ? <>
            <h2>{pay && benefits.length ? "Pay and benefits" : pay ? "Compensation" : "Benefits"}</h2>
            {wageSentence ? <p>{wageSentence}</p> : pay && <p className="font-semibold">{pay}</p>}
            {benefits.map((section, i) => <SectionText key={i} {...section} />)}
          </> : null,
          Niural: sections(company),
        }} />
        {job.posting && (
          <a className={styles.source} href={job.posting.sourceUrl} target="_blank" rel="noopener noreferrer">
            Original posting <Icon name="external" />
          </a>
        )}
        {!job.posting && job.responsibilities.length > icons.length && <div className="mt-6">{apply}</div>}
      </div>
    </article>
  );
}
