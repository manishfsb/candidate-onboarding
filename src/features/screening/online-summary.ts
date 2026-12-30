import type { ResearchResult } from "@/lib/contracts";
import { isConfirmed, pageKey, type StoredResearch } from "./research";

type Profile = ResearchResult["profiles"][number];
type Platform = Profile["platform"];
export type Difference = ResearchResult["discrepancies"][number];

const NAMES: Record<Platform, string> = { linkedin: "LinkedIn", x: "X", github: "GitHub", portfolio: "Website" };

export const differencesOf = (result: StoredResearch): Difference[] => result.invented?.differences ?? result.discrepancies;

/** Which icon a difference belongs to: the confirmed page that it was found on. */
export function platformOf(difference: Difference, result: StoredResearch): Platform {
  const same = (d: Difference) => d.online_says === difference.online_says && d.resume_says === difference.resume_says && d.source_url === difference.source_url;
  if (result.github?.differences?.some(same)) return "github";
  const source = pageKey(difference.source_url);
  // Invented differences have no link.
  if (!source) return "linkedin";
  // The longest address wins: sam.github.io/work can be the website, and sam.github.io the GitHub account.
  const [page] = result.profiles.filter((p) => isConfirmed(p) && p.url && `${source}/`.startsWith(`${pageKey(p.url)}/`))
    .sort((a, b) => pageKey(b.url)!.length - pageKey(a.url)!.length);
  if (page) return page.platform;
  return source.startsWith("linkedin.com/") ? "linkedin" : source.startsWith("x.com/") ? "x" : source.startsWith("github.com/") ? "github" : "portfolio";
}

/** "yes" is confirmed, "no" could not be checked, and "ask" is a difference that is worth a question. */
export interface OnlineCheck { mark: "yes" | "no" | "ask"; title: string; why: string }
export interface Facts { employers: string[]; education: string[] }
type Github = NonNullable<StoredResearch["github"]>;
type Project = Github["projects"][number];

const JOBS = "Employment history";
const SCHOOL = "Education";
const ACCOUNT = "GitHub account";
const PROJECTS = "Projects on the resume";
const SCHOOL_WORDS = /\b(?:university|college|school|institute|degree|bachelor|master|diploma)\b/i;

/** What a difference is about, as far as the words of the resume show it. */
function titleOf(difference: Difference, platform: Platform, { employers }: Facts): string {
  if (platform === "github") return PROJECTS;
  if (platform === "linkedin") {
    const text = difference.resume_says.toLowerCase();
    if (employers.some((employer) => employer.trim() && text.includes(employer.trim().toLowerCase()))) return JOBS;
    if (SCHOOL_WORDS.test(text)) return SCHOOL;
  }
  return NAMES[platform];
}

/** LinkedIn next to the resume. A tick means that it names the same employer or school. Dates can still differ. */
function sectionCheck(title: string, linkedin: Profile | undefined, part: "experience" | "education"): OnlineCheck {
  if (!linkedin || !isConfirmed(linkedin)) return { mark: "no", title, why: "No LinkedIn profile we could confirm" };
  const result = linkedin.sections?.[part];
  const thing = part === "experience" ? "employer" : "school";
  if (result === "agrees") return { mark: "yes", title, why: `LinkedIn names ${thing === "employer" ? "an employer" : "a school"} from the resume` };
  if (result === "differs") return { mark: "ask", title, why: `LinkedIn names only other ${thing}s` };
  return { mark: "no", title, why: result ? "LinkedIn did not show it. It is probably not public" : "LinkedIn did not show enough to tell" };
}

function accountCheck({ match_reason }: Profile): OnlineCheck {
  if (/email on the application/.test(match_reason))
    return /another name/.test(match_reason)
      ? { mark: "ask", title: ACCOUNT, why: "Same email as the application, but another name" }
      : { mark: "yes", title: ACCOUNT, why: "Its commits use the email on the application" };
  return { mark: "yes", title: ACCOUNT, why: /names an employer/.test(match_reason) ? "It names an employer from the resume" : match_reason };
}

function projectCheck(confirmed: boolean, github: StoredResearch["github"]): OnlineCheck {
  const no = (why: string): OnlineCheck => ({ mark: "no", title: PROJECTS, why });
  const fits = confirmed && github?.projects.find(({ on_resume, readme, code }) => on_resume && (readme?.result === "agrees" || code?.result === "agrees"));
  if (fits) return { mark: "yes", title: PROJECTS, why: `The ${fits.readme?.result === "agrees" ? "README" : "code"} of ${fits.name} fits the resume` };
  if (github?.problem) return no(github.problem.kind === "limit" ? "GitHub’s hourly limit was reached" : "GitHub did not answer");
  if (github?.dead_links.length) return no("A GitHub link leads nowhere. It may be private or renamed");
  if (!confirmed) return no("No GitHub account we could confirm");
  if (github?.not_compared) return no("They were not compared, because that step failed");
  return no(github?.projects.length ? "GitHub did not show enough to tell" : "GitHub shows no public projects");
}

/**
 * What online research confirmed, what is worth asking about, and what could not be checked and why. Written by rules from
 * checked results, so it cannot claim more than was found. X and the website are left to their icons.
 */
export function onlineChecks(result: StoredResearch, resume: Facts): OnlineCheck[] {
  const of = (platform: Platform) => result.profiles.find((p) => p.platform === platform);
  const github = result.profiles.find((p) => p.platform === "github" && isConfirmed(p));
  const asks = differencesOf(result).map((d): OnlineCheck => {
    const platform = platformOf(d, result);
    return { mark: "ask", title: titleOf(d, platform, resume), why: `Resume: “${d.resume_says}”. ${NAMES[platform]}: “${d.online_says}”` };
  });
  const checks = [
    ...(resume.employers.length ? [sectionCheck(JOBS, of("linkedin"), "experience")] : []),
    ...(resume.education.length ? [sectionCheck(SCHOOL, of("linkedin"), "education")] : []),
    ...(github ? [accountCheck(github)] : []),
    projectCheck(Boolean(github), result.github),
  ].filter(({ title }) => !asks.some((ask) => ask.title === title));
  return inOrder([...asks, ...checks]);
}

/** A question comes first, and what could not be checked comes last. */
const inOrder = (checks: OnlineCheck[]) => (["ask", "yes", "no"] as const).flatMap((mark) => checks.filter((check) => check.mark === mark));

const SHOW_PROJECTS = 3;
const SHOW_NOTES = 3;
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** The same for one platform, for the card on its icon. `notes` are facts that prove nothing about the candidate. */
export function platformChecks(platform: Platform, result: StoredResearch, resume: Facts): { checks: OnlineCheck[]; notes: string[] } {
  const found = result.profiles.filter((p) => p.platform === platform);
  const profile = found.find(isConfirmed);
  const github = platform === "github" ? result.github : undefined;
  const notes = github ? problemsOf(github) : [];
  if (!profile) {
    const [other] = found;
    // Its content is never shown, because it may be about somebody else.
    return { notes, checks: other && other.confidence !== "no_match" ? [{ mark: "no", title: platform === "github" ? "Account" : "Profile", why: other.match_reason }] : [] };
  }

  const projects = github?.projects ?? [];
  const asks = differencesOf(result).filter((d) => platformOf(d, result) === platform).map((d): OnlineCheck => ({
    mark: "ask", why: `Resume: “${d.resume_says}”. ${NAMES[platform]}: “${d.online_says}”`,
    // An invented project has no address, but its resume line says which one it is.
    title: projects.find((p) => (p.url && p.url === d.source_url) || (p.on_resume && p.on_resume === d.resume_says))?.name ?? titleOf(d, platform, resume),
  }));
  let checks: OnlineCheck[];
  // A README can fit the resume although another detail of the project differs. Then both are shown.
  if (platform === "linkedin" && profile.sections) {
    // The line from the page says more than "a school".
    const line = (words: RegExp | string[]) => profile.findings.find((text) => Array.isArray(words)
      ? words.some((word) => word.trim() && text.toLowerCase().includes(word.trim().toLowerCase())) : words.test(text));
    const own = (check: OnlineCheck, text?: string) => (check.mark === "yes" && text ? { ...check, why: text } : check);
    checks = [
      ...(resume.employers.length ? [own(sectionCheck(JOBS, profile, "experience"), line(resume.employers))] : []),
      ...(resume.education.length ? [own(sectionCheck(SCHOOL, profile, "education"), line(SCHOOL_WORDS))] : []),
    ];
  } else if (platform === "github") {
    const compared = projects.filter((p) => p.readme || p.code || p.aimed_at_ai);
    const shown = [...compared].sort((a, b) => Number(Boolean(b.on_resume)) - Number(Boolean(a.on_resume))).slice(0, SHOW_PROJECTS);
    checks = [{ ...accountCheck(profile), title: "Account" }, ...shown.map(oneProject)];
    const rest = projects.filter((p) => !shown.includes(p)).map(({ name }) => name);
    if (rest.length) notes.unshift(`Also public: ${rest.slice(0, 2).join(", ")}${rest.length > 2 ? ` and ${rest.length - 2} more` : ""}`);
    if (!projects.length) notes.unshift(...profile.findings.slice(0, SHOW_NOTES));
    const { total = 0, repos = [] } = github?.contributions ?? {};
    if (total) notes.push(`${count(total, "merged change")} in other people’s projects${repos[0] ? `, such as ${repos[0].name}` : ""}`);
  } else {
    checks = [{ mark: "yes", title: "Profile", why: profile.match_reason }];
    notes.push(...profile.findings.slice(0, SHOW_NOTES));
  }
  return { notes, checks: inOrder([...asks, ...checks.filter(({ mark, title }) => !asks.some((ask) => title === ask.title || (mark !== "yes" && title.startsWith(`${ask.title}, `))))]) };
}

function oneProject({ name, languages, stars, on_resume, readme, code, aimed_at_ai }: Project): OnlineCheck {
  const title = [name, ...languages.slice(0, 1), ...(stars ? [count(stars, "star")] : [])].join(", ");
  if (aimed_at_ai) return { mark: "no", title, why: "Its README has instructions for an AI, so it was not compared" };
  const fits = on_resume ? (readme?.result === "agrees" ? { from: "README", ...readme } : code?.result === "agrees" ? { from: "Code", ...code } : null) : null;
  return fits ? { mark: "yes", title, why: `${fits.from}: “${fits.quote}”` } : { mark: "no", title, why: `${readme ? "README" : "Code"} was not enough to tell` };
}

/** What went wrong with GitHub. None of it says anything about the candidate. */
const problemsOf = ({ dead_links, problem, not_compared }: Github): string[] => [
  ...dead_links.map((link) => `${link.replace("https://", "")} leads nowhere. It may be private or renamed`),
  ...(problem ? [problem.kind === "limit" ? "GitHub’s hourly limit was reached, so some details are missing" : "GitHub did not answer, so some details are missing"] : []),
  ...(not_compared ? ["The projects were not compared, because that step failed"] : []),
];
