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
interface Facts { employers: string[]; education: string[] }

const JOBS = "Employment history";
const SCHOOL = "Education";
const ACCOUNT = "GitHub account";
const PROJECTS = "Projects on the resume";

/** What a difference is about, as far as the words of the resume show it. */
function titleOf(difference: Difference, platform: Platform, { employers }: Facts): string {
  if (platform === "github") return PROJECTS;
  if (platform === "linkedin") {
    const text = difference.resume_says.toLowerCase();
    if (employers.some((employer) => employer.trim() && text.includes(employer.trim().toLowerCase()))) return JOBS;
    if (/\b(?:university|college|school|institute|degree|bachelor|master|diploma)\b/.test(text)) return SCHOOL;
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
  return { mark: "yes", title: ACCOUNT, why: /names an employer/.test(match_reason) ? "It names an employer from the resume" : "Details on it match the candidate" };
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
  const all = [...asks, ...checks];
  return (["ask", "yes", "no"] as const).flatMap((mark) => all.filter((check) => check.mark === mark));
}
