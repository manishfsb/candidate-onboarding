import type { ReactNode } from "react";
import { portalDisplay } from "./display-config";
import { jobSections, type Section } from "./job-sections";
import { Icon, JobInfo } from "./job-ui";
import type { Job, OriginalPost } from "./jobs";
import { ABOUT_NIURAL } from "./niural";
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

function hasOperatorHighlights(job: Post) {
  if (!job.posting || job.id !== portalDisplay.operator.id) return false;
  const duties = job.posting.sections.flatMap(s => s.field === "responsibilities" ? s.bullets ?? [] : []);
  return duties.length === job.responsibilities.length && duties.every((text, i) => job.responsibilities[i] === text);
}

function Highlights({ job, operator }: { job: Post; operator: boolean }) {
  const highlights = operator ? portalDisplay.operator.highlights : job.responsibilities.slice(0, icons.length).map(text => ({ title: "", text }));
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

function FullDescription({ posting, apply }: { posting: OriginalPost; apply: ReactNode }) {
  return (
    <footer className={styles.footer}>
      <details>
        <summary>Full job description <Icon name="down" /></summary>
        {posting.sections.map((section, i) => (
          <section key={i} className="mt-6 space-y-3">
            {section.heading && <h2>{section.heading}</h2>}
            <SectionText {...section} />
          </section>
        ))}
        <div className="mt-7">{apply}</div>
      </details>
      <a href={posting.sourceUrl} target="_blank" rel="noopener noreferrer">
        Original posting <Icon name="external" />
      </a>
    </footer>
  );
}

/** Shared by the public page and the dashboard's editable preview. */
export function JobPost({ job, apply, before, edit: editor }: {
  job: Post;
  apply: ReactNode;
  before?: ReactNode;
  edit?: (part: Part, shown: ReactNode) => ReactNode;
}) {
  const sections = jobSections(job);
  const edit = editor ?? ((_: Part, shown: ReactNode) => shown);
  const operator = hasOperatorHighlights(job);
  const intro = sections.find(s => /^(about the (job|role)|the role|overview|job summary)$/i.test(s.heading ?? ""));
  const pay = job.pay || sections.find(s => s.heading === "Compensation")?.paragraphs?.[0];
  const about = sections.find(s => s.heading === "About Niural") ?? { paragraphs: [ABOUT_NIURAL] };
  const why = sections.find(s => /^why (join )?niural/i.test(s.heading ?? ""));
  // Some original posts put the offer in the last sentence of "Why Niural".
  const offer = sections.find(s => /^what we offer$/i.test(s.heading ?? ""));
  const terms = job.posting && why?.paragraphs?.find(text => text.includes("We offer "))?.match(/We offer .*/)?.[0];
  // Keep qualifiers such as alternatives to a degree alongside the bullets they introduce.
  const requirements = sections.filter(s => s.field === "requirements" || s.part === "requirements" || s.part === "nice_to_have");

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
            {edit("responsibilities", <Highlights job={job} operator={operator} />)}
            {job.posting && (
              <details className={styles.duties}>
                <summary>{intro ? "About the role and all" : "See all"} {job.responsibilities.length} duties <Icon name="down" /></summary>
                {intro && <SectionText {...intro} />}
                <SectionText bullets={job.responsibilities} />
              </details>
            )}
          </>,
          Requirements: requirements.map((section, i) => (
            <section className="space-y-3 not-first:mt-6" key={section.part ?? i}>
              {edit(section.part ?? "requirements", <>
                {section.heading && <h2>{section.heading}</h2>}
                <SectionText {...section} />
              </>)}
            </section>
          )),
          Benefits: pay || offer || terms ? <>
            <h2>{pay && (offer || terms) ? "Pay and benefits" : pay ? "Compensation" : "Benefits"}</h2>
            {pay && <p className="font-semibold">{pay}</p>}
            {offer ? <SectionText {...offer} /> : terms && <p>{terms}</p>}
          </> : null,
          Niural: <>
            {edit("about", <><h2>About Niural</h2><SectionText {...about} /></>)}
            {job.why_niural ? edit("why_niural", <>
              <h2>Why Niural</h2><p className="whitespace-pre-line">{job.why_niural}</p>
            </>) : why && <><h2>{why.heading}</h2><SectionText {...why} /></>}
          </>,
        }} />
        {job.posting && <FullDescription posting={job.posting} apply={apply} />}
        {!job.posting && job.responsibilities.length > icons.length && <div className="mt-6">{apply}</div>}
      </div>
    </article>
  );
}
