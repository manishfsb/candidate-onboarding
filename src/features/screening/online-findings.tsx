import { Icon } from "@/features/dashboard/icons";
import type { ResearchResult } from "@/lib/contracts";
import { emailHider } from "@/lib/hide-emails";
import { differencesOf, isQuoted, NAMES, platformOf } from "./online-summary";
import type { Check, GithubReport } from "./projects";
import { isConfirmed, webUrl, type StoredResearch } from "./research";
import s from "./screening.module.css";

const RESULT = {
  agrees: { icon: "check", words: "Says the same as the resume" },
  differs: { icon: "flag", words: "Says something else than the resume" },
  unclear: { icon: "help", words: "Could not tell" },
} as const;
const hide = emailHider([]);
const SHOW_PROJECTS = 3;

/**
 * What research found on one platform, for the icon that a recruiter points at. It is inside a link, so it has no links of
 * its own. A page that nobody could confirm never shows what it says, because it may be about somebody else.
 */
export function PlatformFindings({ platform, result }: { platform: ResearchResult["profiles"][number]["platform"]; result: StoredResearch }) {
  const profile = result.profiles.find((p) => p.platform === platform && isConfirmed(p));
  const report = platform === "github" ? result.github : undefined;
  const differences = profile ? differencesOf(result).filter((d) => platformOf(d, result) === platform) : [];
  return (
    <>
      {differences.map((d, i) => (
        <span key={i} className={s.ask}><b>Worth asking about</b> The resume says “{hide(d.resume_says)}”, this page says “{hide(d.online_says)}”.</span>
      ))}
      {profile && !report?.projects.length && profile.findings.map((text, i) => <span key={i} className={s.fact}>{hide(text)}</span>)}
      {profile && report && <Projects report={report} />}
      {report && <Problems report={report} />}
    </>
  );
}

function Projects({ report: { projects, contributions } }: { report: GithubReport }) {
  // The projects that the resume names are the ones that were compared.
  const first = [...projects].sort((a, b) => Number(Boolean(b.on_resume)) - Number(Boolean(a.on_resume)));
  return (
    <>
      {first.slice(0, SHOW_PROJECTS).map((p) => (
        <span key={p.name} className={s.repo}>
          <span className={s.about}>
            <b>{p.name}</b>
            {p.stars > 0 && <span><Icon name="star" size={11} />{p.stars}<span className="sr-only"> stars</span></span>}
            {p.languages.length > 0 && <span><Icon name="code" size={11} />{p.languages.slice(0, 2).join(", ")}</span>}
            {p.fork && <span>Copy of another project</span>}
          </span>
          {p.aimed_at_ai && <span>Its README contains instructions for an AI, so it was not compared.</span>}
          {p.readme && p.on_resume && <Compared source="README" check={p.readme} />}
          {p.code && <Compared source="Code" check={p.code} />}
        </span>
      ))}
      {projects.length > SHOW_PROJECTS && <span className={s.fact}>And {projects.length - SHOW_PROJECTS} more</span>}
      {contributions && contributions.total > 0 && (
        <span className={s.fact}>
          {contributions.total} merged {contributions.total === 1 ? "change" : "changes"} in other people’s projects, such as {contributions.repos[0]?.name}
        </span>
      )}
    </>
  );
}

function Compared({ source, check: { result, quote } }: { source: string; check: Check }) {
  const { icon, words } = RESULT[result];
  return (
    <span className={s.compared} data-result={result}>
      <Icon name={icon} size={12} />
      <span><span className="sr-only">{words}. </span>{source}: {quote ? `“${hide(quote)}”` : words.toLowerCase()}</span>
    </span>
  );
}

/** None of it says anything about the candidate. */
function Problems({ report: { dead_links, problem, not_compared, projects } }: { report: GithubReport }) {
  return (
    <>
      {dead_links.map((link) => <span key={link} className={s.fact}>{hide(link.replace("https://", ""))} leads nowhere. It may be private or renamed.</span>)}
      {problem && <span className={s.fact}>{problem.kind === "limit" ? "GitHub’s hourly limit was reached" : "GitHub did not answer"}{projects.length ? ", so some details are missing." : "."}</span>}
      {not_compared && <span className={s.fact}>The projects were not compared with the resume. {hide(not_compared)}</span>}
    </>
  );
}

/** The evidence behind the summary: every difference with its page, and the pages that were confirmed. Works without a mouse. */
export function Evidence({ result }: { result: StoredResearch }) {
  const differences = differencesOf(result);
  const pages = result.profiles.filter((p) => isConfirmed(p) && webUrl(p.url));
  return (
    <>
      {differences.length > 0 && !isQuoted(differences) && (
        <ul className={s.differences}>
          {differences.map((d, i) => (
            <li key={i}>The resume says “{hide(d.resume_says)}”, <Page url={d.source_url}>{NAMES[platformOf(d, result)]}</Page> says “{hide(d.online_says)}”.</li>
          ))}
        </ul>
      )}
      {pages.length > 0 && (
        <p className={s.sources}>Open {pages.map((p, i) => <span key={p.platform}>{i > 0 && " · "}<Page url={p.url}>{NAMES[p.platform]}</Page></span>)}</p>
      )}
    </>
  );
}

function Page({ url, children }: { url: string | null; children: React.ReactNode }) {
  const href = webUrl(url);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : children;
}
