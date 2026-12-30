import { Icon } from "@/features/dashboard/icons";
import { LocalTime } from "@/features/dashboard/local-time";
import type { Check, GithubReport, Project } from "./projects";
import { webUrl } from "./research";
import s from "./screening.module.css";

const RESULT = {
  agrees: { icon: "check", words: "Says the same as the resume" },
  differs: { icon: "flag", words: "Says something else than the resume" },
  unclear: { icon: "help", words: "Could not tell" },
} as const;

/** Facts from GitHub, and what each project says next to the resume. */
export function GithubProjects({ report }: { report: GithubReport }) {
  const { projects, contributions } = report;
  return (
    <>
      {projects.length > 0 && (
        <ul className={s.projects}>
          {projects.map((project) => <li key={project.name}><ProjectCard project={project} /></li>)}
        </ul>
      )}
      {contributions && contributions.total > 0 && (
        <p className={s.merged}>
          <Icon name="merge" size={16} />
          <span>
            {contributions.total} merged {contributions.total === 1 ? "change" : "changes"} in other people’s projects:{" "}
            {contributions.repos.slice(0, 4).map(({ name, url, count }, i) => (
              <span key={name}>{i > 0 && ", "}<Name name={name} url={url} />{count > 1 && ` (${count})`}</span>
            ))}
            {contributions.repos.length > 4 && ` and ${contributions.repos.length - 4} more`}
          </span>
        </p>
      )}
    </>
  );
}

function ProjectCard({ project: p }: { project: Project }) {
  return (
    <>
      <p className={s.project}>
        <strong><Name name={p.name} url={p.url} /></strong>
        <span title="Stars"><Icon name="star" size={13} />{p.stars}<span className="sr-only"> stars</span></span>
        <span title="Forks: copies made by other people"><Icon name="fork" size={13} />{p.forks}<span className="sr-only"> forks</span></span>
        {p.languages.length > 0 && <span><Icon name="code" size={13} />{p.languages.slice(0, 3).join(", ")}</span>}
        {p.pushed_at && <span title="Last change"><Icon name="clock" size={13} /><span className="sr-only">Last change </span><LocalTime at={new Date(p.pushed_at)} dateOnly /></span>}
      </p>
      {p.fork && <p className={s.note}>A copy of somebody else’s project.</p>}
      {p.description && <p>{p.description}</p>}
      {p.on_resume && <p className={s.claim}><Icon name="post" size={14} /><span><span className="sr-only">On the resume: </span>{p.on_resume}</span></p>}
      {p.aimed_at_ai && <p className={s.warning}>This README contains instructions for an AI. It was not compared.</p>}
      {p.readme && p.on_resume && <Compared source="README" check={p.readme} />}
      {p.code && <Compared source="Code" check={p.code} note={p.code.note} file={p.code.file} />}
    </>
  );
}

function Compared({ source, check: { result, quote }, note, file }: { source: string; check: Check; note?: string | null; file?: string | null }) {
  const { icon, words } = RESULT[result];
  return (
    <p className={s.compared} data-result={result} title={`${source}: ${words}`}>
      <Icon name={icon} size={14} />
      <span><span className="sr-only">{words}. </span><b>{source}</b> {note}{" "}
        {!quote ? words.toLowerCase() : file ? <code title={file}>{quote}</code> : <>“{quote}”</>}</span>
    </p>
  );
}

/** What GitHub or Claude could not answer. None of it says anything about the candidate. */
export function GithubProblems({ report: { dead_links, problem, not_compared, projects } }: { report: GithubReport }) {
  return (
    <>
      {dead_links.map((link) => (
        <p key={link} className={s.warning}>
          {link.replace("https://", "")} leads nowhere. It may be private or renamed. Ask the candidate for the right link.
        </p>
      ))}
      {problem && (
        <p className={s.warning}>
          {problem.kind === "limit" ? "GitHub’s hourly limit was reached" : "GitHub did not answer"}
          {projects.length ? ", so some details are missing." : "."}
          {problem.until && <> Try again after <LocalTime at={new Date(problem.until)} />.</>}
        </p>
      )}
      {not_compared && <p className={s.warning}>The projects were not compared with the resume. {not_compared}</p>}
    </>
  );
}

function Name({ name, url }: { name: string; url: string | null }) {
  const href = webUrl(url);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow">{name}</a> : name;
}
