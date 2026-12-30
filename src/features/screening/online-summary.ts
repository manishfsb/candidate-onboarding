import type { ResearchResult } from "@/lib/contracts";
import { isConfirmed, pageKey, type StoredResearch } from "./research";

type Profile = ResearchResult["profiles"][number];
type Platform = Profile["platform"];
export type Difference = ResearchResult["discrepancies"][number];

export const NAMES: Record<Platform, string> = { linkedin: "LinkedIn", x: "X", github: "GitHub", portfolio: "website" };
const and = (items: string[]) => new Intl.ListFormat("en").format(items);
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** A longer quote is left to the icons, so that the summary stays short. */
const SHORT = 90;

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

/** True if the summary already quotes the only difference. */
export const isQuoted = (differences: Difference[]) =>
  differences.length === 1 && differences[0].resume_says.length <= SHORT && differences[0].online_says.length <= SHORT;

/** The detail that ties a page to the candidate. */
function why(profile: Profile): string {
  const { experience, education } = profile.sections ?? {};
  if (experience === "agrees") return education === "agrees" ? "same jobs and school" : "same jobs";
  if (education === "agrees") return "same school";
  if (/email on the application/.test(profile.match_reason)) return `same email${/another name/.test(profile.match_reason) ? ", but another name" : ""}`;
  return "matching details";
}

/** Whose pages these are, and how sure that is. */
function owner(confirmed: Profile[]): string {
  const sure = confirmed.every(({ confidence }) => confidence === "high");
  const pages = and(confirmed.map((p) => `${p.platform === "portfolio" ? "the website" : NAMES[p.platform]} (${why(p)})`));
  return `${upper(pages)} ${confirmed.length === 1 ? "is" : "are"} ${sure ? "very likely" : "probably"} theirs.`;
}

function comparison(result: StoredResearch): string {
  const differences = differencesOf(result);
  if (differences.length === 1) {
    const [d] = differences;
    const name = NAMES[platformOf(d, result)];
    return isQuoted(differences)
      ? `One detail is worth asking about: the resume says “${d.resume_says}” and ${name} says “${d.online_says}”.`
      : `One detail on ${name} differs from the resume and is worth asking about.`;
  }
  if (differences.length)
    return `${differences.length} details on ${and([...new Set(differences.map((d) => NAMES[platformOf(d, result)]))])} differ from the resume and are worth asking about.`;
  const project = result.github?.projects.find(({ on_resume, readme, code }) => on_resume && (readme?.result === "agrees" || code?.result === "agrees"));
  return `Nothing we could compare differs from the resume${project ? `, and the GitHub project ${project.name} fits what it says` : ""}.`;
}

/** What could not be seen or proved, and why. The most important first. */
function gaps({ profiles, github }: StoredResearch): string[] {
  const of = (platform: Platform) => profiles.find((p) => p.platform === platform);
  const found: string[] = [];
  const linkedin = of("linkedin");
  if (linkedin && linkedin.confidence !== "no_match") {
    const { experience, education } = linkedin.sections ?? {};
    const hidden = [experience === "not_visible" && "jobs", education === "not_visible" && "school"].filter((part) => part !== false);
    if (hidden.length) found.push(`LinkedIn did not show us their ${and(hidden)}, probably because that is not public`);
    else if (!isConfirmed(linkedin)) found.push("nothing proves that the LinkedIn page is theirs");
  }
  if (github?.problem) found.push(github.problem.kind === "limit" ? "GitHub’s hourly limit was reached" : "GitHub did not answer");
  else if (github?.not_compared) found.push("the GitHub projects could not be compared with the resume");
  if (github?.dead_links.length) found.push("a GitHub link leads nowhere, so it may be private or renamed");
  for (const platform of ["github", "x", "portfolio"] as const)
    if (of(platform)?.confidence === "low" && !(platform === "github" && github?.problem)) found.push(`nothing proves that the ${NAMES[platform]} ${platform === "portfolio" ? "is" : "account is"} theirs`);
  const missing = profiles.filter((p) => p.confidence === "no_match" && !(p.platform === "github" && (github?.dead_links.length || github?.problem)));
  if (missing.length) found.push(`we found no ${new Intl.ListFormat("en", { type: "disjunction" }).format(missing.map(({ platform }) => NAMES[platform]))} page that is clearly theirs`);
  if (github?.projects.length && found.length < 2) found.push("private code on GitHub is not visible");
  return found;
}

/**
 * What online research found, in three sentences: whose pages these are, what they say next to the resume, and what could
 * not be checked. Written by rules from checked results, so it cannot claim more than was found.
 */
export function onlineSummary(result: StoredResearch): string[] {
  const confirmed = result.profiles.filter(isConfirmed);
  const missing = gaps(result).slice(0, 3);
  if (!confirmed.length)
    return [
      "We could not confirm any online profile as theirs.",
      missing.length ? `The reason: ${missing.join("; ")}.` : "The search found nothing that is clearly about them.",
      "This is common, says nothing about their work, and does not change the score.",
    ];
  return [
    owner(confirmed), comparison(result),
    missing.length ? `Some things could not be checked: ${missing.join("; ")}.` : "Private pages and posts could not be checked.",
  ];
}
