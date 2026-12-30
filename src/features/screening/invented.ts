import type { generateObject } from "@/lib/adapters/ai";
import { type GithubRepo, mockGithub, type MockAccount } from "@/lib/adapters/github";
import type { ResearchResult } from "@/lib/contracts";
import { compareProjects } from "./projects";
import type { StoredResearch, Subject } from "./research";
import type { StoredScreening } from "./score";

/**
 * Invented LinkedIn, X and GitHub profiles for people from the sample and demo data. They are built from the person's own
 * resume, always saved as a mock, and shown as "Mocked". They have no links, because an address could belong to a real person.
 */
export const KINDS = ["match", "difference", "nothing"] as const;
export type Kind = (typeof KINDS)[number];

const PEOPLE: Record<string, Kind> = {
  // Sample people
  "Priya Nair": "match", "Omar Haddad": "difference", "Grace Kim": "nothing",
  // Demo people
  "Ethan Parker": "match", "Morgan Demo": "difference", "Sophia Martinez": "nothing",
};
export const inventedKind = (name: string): Kind | null => (Object.hasOwn(PEOPLE, name) ? PEOPLE[name] : null);

type Profile = ResearchResult["profiles"][number];
type Discrepancy = ResearchResult["discrepancies"][number];
const REASON = "Invented for the demo.";

/** The brief is left empty: it is about the resume and is not invented. */
export async function inventResearch(subject: Pick<Subject, "full_name" | "job_title">, screening: StoredScreening, kind: Kind): Promise<StoredResearch> {
  const none = (platform: Profile["platform"]): Profile => ({ platform, url: null, confidence: "no_match", match_reason: REASON, findings: [] });
  const base = { discrepancies: [], brief: "" };
  if (kind === "nothing") return { ...base, profiles: [none("linkedin"), none("x"), none("github")], invented: { differences: [] } };

  const linkedin = inventLinkedin(screening, kind);
  const github = await inventGithub(subject, screening, kind);
  const [skill = subject.job_title, other] = screening.skills;
  const found = (platform: Profile["platform"], findings: string[]): Profile => ({ ...none(platform), confidence: "high", findings });
  return {
    ...base,
    profiles: [
      { ...found("linkedin", linkedin.findings), sections: { experience: "agrees", education: screening.education.length ? "agrees" : "not_visible" } },
      found("x", [`Posts about ${skill} at work${other ? `, and compares it with ${other}` : ""}`, "Prefers small releases and early feedback from users"]),
      github ? found("github", []) : none("github"),
    ],
    invented: { differences: [...linkedin.differences, ...(github?.discrepancies ?? [])] },
    ...(github && { github: { ...github.report, differences: github.discrepancies } }),
  };
}

function inventLinkedin({ roles, employers, education, years_experience: years }: StoredScreening, kind: Kind): { findings: string[]; differences: Discrepancy[] } {
  const jobs = roles?.length ? roles : employers.map((employer) => ({ employer, title: "", dates: null }));
  const line = (job: (typeof jobs)[number]) => [job.title, job.employer, job.dates].filter(Boolean).join(", ");
  const findings = [...jobs.slice(0, 3).map(line), ...education.slice(0, 1)];
  if (kind === "match") return { findings, differences: [] };
  // The first job starts a year later than on the resume.
  const dated = jobs.findIndex((job) => /\b20\d\d\b/.test(job.dates ?? ""));
  if (dated >= 0 && dated < 3) {
    const online = { ...jobs[dated], dates: jobs[dated].dates!.replace(/\b20\d\d\b/, (year) => String(Number(year) + 1)) };
    findings[dated] = line(online);
    return { findings, differences: [{ resume_says: line(jobs[dated]), online_says: line(online), source_url: "", severity: "major" }] };
  }
  const fewer = Math.max(1, Math.round(years) - 2);
  return { findings, differences: [{ resume_says: `${years} years of experience`, online_says: `jobs from the last ${fewer} ${fewer === 1 ? "year" : "years"}`, source_url: "", severity: "major" }] };
}

/** The thing that was built, in the words of the resume: "Rebuilt a payment ledger with zero downtime" gives "payment ledger". */
export function projectName(achievement: string): string | null {
  const [phrase] = achievement.split(/[,.;:(]|\s(?:that|which|with|for|from|by|to|in|on|at|of|and|used|using|across|over)\s|\s(?=\d)/i);
  const parts = phrase.trim().split(/\s+/).slice(1).filter((word) => !/^(?:a|an|the|our|its|new|internal)$/i.test(word));
  return parts.length >= 2 && parts.length <= 4 && parts.every((word) => /^[\w-]+$/.test(word)) ? parts.join(" ").toLowerCase() : null;
}

/** The invented project goes through the real comparison. */
async function inventGithub({ full_name }: Pick<Subject, "full_name">, screening: StoredScreening, kind: Kind) {
  const claim = screening.achievements.find((text) => projectName(text));
  if (!claim) return null;
  const name = projectName(claim)!;
  const username = full_name.toLowerCase().replace(/[^a-z\d]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 39) || "invented";
  const language = screening.skills.find((skill) => /^(?:python|typescript|javascript|java|go|ruby|rust|php|kotlin|swift)$/i.test(skill)) ?? "TypeScript";
  const about = kind === "match" ? `${claim.replace(/\.$/, "")}.` : "This is a prototype that is not in use yet.";
  const repo = (over: Partial<GithubRepo> & { name: string; readme: string | null; files?: Record<string, string> }): MockAccount["repos"][number] => ({
    owner: username, url: null, description: null, language, stars: 0, forks: 0, fork: false,
    created_at: "2024-03-04T00:00:00Z", pushed_at: "2026-11-20T00:00:00Z", branch: "main", languages: [language], ...over,
  });
  const account: MockAccount = {
    user: { url: "", name: full_name, company: null, location: null, bio: null, website: null, x_url: null, public_repos: 2 },
    repos: [
      repo({ name: name.replaceAll(" ", "-"), stars: kind === "match" ? 48 : 2, forks: kind === "match" ? 7 : 0, readme: `# ${name}\n\n${about}\n`,
        ...(kind === "match" && { files: { "src/index.ts": `// ${name}: the main step, called for every new item.\nexport async function run(items) {\n  return items.map(check);\n}\n` } }) }),
      repo({ name: "dotfiles", language: "Shell", stars: 1, readme: null }),
    ],
    contributions: kind === "match" ? { total: 3, repos: [{ name: "example-org/toolkit", url: null, count: 3 }] } : { total: 0, repos: [] },
  };
  // Never the real Claude: an invented project is judged by the rule that stands in for it.
  const rule = (async (input: Parameters<typeof generateObject>[0]) => ({ data: input.mock(), model: "mock", isMock: true })) as typeof generateObject;
  return compareProjects(mockGithub({ [username]: account }), { username, repos: account.repos },
    { achievements: screening.achievements, skills: screening.skills, requirements: undefined, links: [] }, rule);
}
