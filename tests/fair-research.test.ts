import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import InterviewPage from "@/app/interview/[token]/page";
import { ProfilePanel } from "@/features/dashboard/panel";
import { onlineChecks, platformChecks } from "@/features/screening/online-summary";
import { ResearchPanel } from "@/features/screening/panel";
import { checkResearch, joinBrief, type StoredResearch } from "@/features/screening/research";
import { shareWork } from "@/features/screening/share-actions";
import { readSharedWork, saveSharedWork, SHARE_LIMITS } from "@/features/screening/shared-work";
import * as aiAdapter from "@/lib/adapters/ai";
import { ResearchResult } from "@/lib/contracts";
import { migrate, openLocal, type Db } from "@/lib/db";
import { transition } from "@/lib/status";
import { seedDemo } from "./helpers/demo";

const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }), notFound: () => { throw new Error("not found"); } }));
vi.mock("@/lib/adapters/storage", () => ({ saveFile: vi.fn(), prepareStorage: vi.fn(), readStoredFile: vi.fn() }));
vi.mock("@/lib/adapters/ai", async (original) => ({ ...(await original<object>()), generateObject: vi.fn(), generateText: vi.fn() }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const APP = id(203);
const TOKEN = "fair-research-token";
const human = { type: "human", name: "Rachel Stone" } as const;
let db: Db;
beforeAll(async () => {
  for (const key of ["DATABASE_URL", "ANTHROPIC_API_KEY", "GOOGLE_REFRESH_TOKEN", "SLACK_BOT_TOKEN", "FIREFLIES_API_KEY", "DEMO_INBOX"]) vi.stubEnv(key, "");
  db = await openLocal();
  await migrate(db);
  await seedDemo(db);
  (globalThis as unknown as { __db: Promise<Db> }).__db = Promise.resolve(db);
  await db.query("delete from interviews where application_id = $1", [APP]);
  await db.query(
    `insert into interviews (application_id, interviewer_id, round, status, candidate_token, interviewer_token)
     select a.id, j.interviewer_id, 1, 'awaiting_candidate', $2, 'fair-research-interviewer' from applications a join jobs j on j.id = a.job_id where a.id = $1`, [APP, TOKEN]);
});
beforeEach(async () => {
  await db.query("delete from research_profiles where application_id = $1", [APP]);
  await db.query("update applications set shared_work = null, status = 'shortlisted' where id = $1", [APP]);
  after.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.stubEnv("ANTHROPIC_API_KEY", ""); });

type Profile = ResearchResult["profiles"][number];
const LINKEDIN = "https://www.linkedin.com/in/sam-example";
const GITHUB = "https://github.com/sam-example";
const claim = (platform: Profile["platform"], url: string, confidence: Profile["confidence"] = "high"): Profile =>
  ({ platform, url, confidence, match_reason: "Claude's reason.", findings: ["A finding"] });
const conflict = (source_url: string) => ({ resume_says: "2020 - 2024", online_says: "2021 - 2024", source_url, severity: "major" as const });
/** The info icon next to the name, and the icons of the platforms. */
const html = async () => renderToStaticMarkup(await ResearchPanel({ applicationId: APP })) + renderToStaticMarkup(await ProfilePanel({ applicationId: APP }));
const save = (result: StoredResearch) =>
  db.query("insert into research_profiles (application_id, result, model) values ($1, $2, 'test')", [APP, JSON.stringify(result)]);

describe("people with little or nothing online", () => {
  /** What the recruiter should see was written before the first run. `confirmed` is LinkedIn, X, GitHub. */
  const CASES: { who: string; claude: Profile[]; links: Omit<Parameters<typeof checkResearch>[1], "found" | "given"> & { found?: string[]; given?: string[] }; conflicts?: ReturnType<typeof conflict>[]; confirmed: string[]; ask: number; shows: string[] }[] = [
    { who: "has nothing public anywhere", claude: [], links: {}, confirmed: [], ask: 0, shows: ["No LinkedIn profile we could confirm", "No GitHub account we could confirm", "No profile found"] },
    { who: "has a quiet LinkedIn that hides the jobs, private repositories and no X",
      claude: [claim("linkedin", LINKEDIN)], links: { found: [LINKEDIN], given: [LINKEDIN], sections: { experience: "not_visible", education: "agrees" } },
      confirmed: ["linkedin"], ask: 0, shows: ["LinkedIn names a school from the resume", "LinkedIn did not show it. It is probably not public", "No GitHub account we could confirm", "No profile found"] },
    { who: "gave a LinkedIn page that no search can open", claude: [claim("linkedin", LINKEDIN)],
      links: { given: [LINKEDIN], sections: { experience: "not_visible", education: "not_visible" } }, confirmed: [], ask: 0, shows: ["No LinkedIn profile we could confirm", "Not confirmed"] },
    { who: "shares a name with the owner of a GitHub account", claude: [claim("github", GITHUB)], conflicts: [conflict(GITHUB)],
      links: { found: [GITHUB], given: [GITHUB], github: [{ url: GITHUB, shows: "name" }] }, confirmed: [], ask: 0, shows: ["No GitHub account we could confirm", "Not confirmed"] },
    { who: "linked somebody else's GitHub account", claude: [claim("github", GITHUB)], conflicts: [conflict(GITHUB)],
      links: { given: [GITHUB], github: [{ url: GITHUB, shows: "nothing" }] }, confirmed: [], ask: 0, shows: ["No GitHub account we could confirm", "Not confirmed"] },
    { who: "uses a nickname on GitHub, with the same email", claude: [], links: { given: [GITHUB], owned: { url: GITHUB, reason: "Public commits by this account were made with the email on the application.", facts: ["2 public projects."] } },
      confirmed: ["github"], ask: 0, shows: ["Its commits use the email on the application", "The candidate gave another page", `href="${GITHUB}"`, "2 public projects."] },
    { who: "has other dates on LinkedIn", claude: [claim("linkedin", LINKEDIN)], conflicts: [conflict(LINKEDIN)],
      links: { found: [LINKEDIN], sections: { experience: "agrees", education: "agrees" } }, confirmed: ["linkedin"], ask: 1, shows: ["Resume: “2020 - 2024”. LinkedIn: “2021 - 2024”", "Worth asking about: </span>"] },
    { who: "went to the same school as a stranger with the same name", claude: [claim("linkedin", LINKEDIN)], conflicts: [conflict(LINKEDIN)],
      links: { found: [LINKEDIN], sections: { experience: "differs", education: "agrees" } }, confirmed: [], ask: 0, shows: ["No LinkedIn profile we could confirm", "Not confirmed"] },
  ];

  it.each(CASES)("is fair to someone who $who", async ({ claude, links, conflicts = [], confirmed, ask, shows }) => {
    const before = await db.query("select score, result from screenings where application_id = $1 order by id", [APP]);
    const result = checkResearch({ profiles: claude, discrepancies: conflicts }, { found: [], given: [], ...links });
    expect(result.profiles.filter((p) => p.confidence === "high" || p.confidence === "medium").map((p) => p.platform)).toEqual(confirmed);
    expect(result.discrepancies).toHaveLength(ask);
    await save({ ...result, brief: joinBrief(["One.", "Two?"], result) });
    const page = await html();
    for (const text of shows) expect(page).toContain(text);
    if (!ask) expect(page).not.toMatch(/worth asking about/i);
    // An unconfirmed page never shows what it says, because it may be about somebody else.
    if (!confirmed.length) expect(page).not.toContain("A finding");
    expect(await db.query("select score, result from screenings where application_id = $1 order by id", [APP])).toEqual(before);
    expect(await db.query("select status from applications where id = $1", [APP])).toEqual([{ status: "shortlisted" }]);
  });
});

describe("work that the candidate shares", () => {
  const form = (links: string[], note = "") => {
    const data = new FormData();
    links.forEach((link) => data.append("link", link));
    data.set("note", note);
    return data;
  };
  const page = async (search: Record<string, string> = {}) =>
    renderToStaticMarkup(await InterviewPage({ params: Promise.resolve({ token: TOKEN }), searchParams: Promise.resolve(search) } as never));

  it("is optional, and the profile says nothing when they skip it", async () => {
    expect(await page()).toMatch(/Optional[\s\S]*If you skip this, nothing changes/);
    await save({ profiles: [], discrepancies: [], brief: "" });
    expect(await html()).not.toMatch(/From the candidate|shared their work|skipped/);
  });

  it("shows links and the note to the recruiter, safely and without an email address", async () => {
    expect(await shareWork(TOKEN, {}, form(["figma.com/file/abc", "https://example.org/essay", "figma.com/file/abc"], "I led <b>this</b>. Write to me@example.org"))).toEqual({ done: true });
    const shown = await html();
    expect(shown).toContain('href="https://figma.com/file/abc"');
    expect(shown).toContain("I led &lt;b&gt;this&lt;/b&gt;. Write to [email hidden]");
    expect(shown.match(/figma\.com\/file\/abc<\/a>/g)).toHaveLength(1);
    expect(await page()).toContain('value="https://example.org/essay"');
  });

  it.each([
    [["javascript:alert(1)"], "", /not a link/], [["me@example.org"], "", /not a link/], [["my portfolio"], "", /not a link/], [["localhost"], "", /not a link/],
    [["a.com", "b.com", "c.com", "d.com"], "", /up to 3/], [[], "", /first/], [[], "x".repeat(SHARE_LIMITS.note + 1), /under 600/],
  ])("refuses %j and keeps what was typed", async (links, note, message) => {
    const state = await shareWork(TOKEN, {}, form(links, note));
    expect(state).toMatchObject({ error: expect.stringMatching(message), links, note });
    expect(after).not.toHaveBeenCalled();
  });

  it("can be changed and removed again, but not without end", async () => {
    await saveSharedWork(db, TOKEN, { links: ["a.com"], note: "" });
    expect(await saveSharedWork(db, TOKEN, { links: [], note: "" })).toEqual({ applicationId: APP });
    expect(await html()).not.toContain("From the candidate");
    for (let n = 2; n < SHARE_LIMITS.saves; n++) await saveSharedWork(db, TOKEN, { links: [], note: `Try ${n}` });
    expect(await saveSharedWork(db, TOKEN, { links: [], note: "Once more" })).toMatchObject({ error: expect.stringMatching(/several times/) });
  });

  it("is closed to a wrong link, and to someone who has left", async () => {
    expect(await saveSharedWork(db, "wrong", { links: ["a.com"], note: "" })).toHaveProperty("error");
    await transition(db, { applicationId: APP, to: "rejected", actor: human, reason: "Role filled" });
    expect(await saveSharedWork(db, TOKEN, { links: ["a.com"], note: "" })).toHaveProperty("error");
    expect(await page()).not.toContain("Anything you");
  });

  it("is closed on the link of a finished round, while the next round is open", async () => {
    await saveSharedWork(db, TOKEN, { links: ["a.com"], note: "" });
    await db.query("update interviews set status = 'completed' where candidate_token = $1", [TOKEN]);
    expect(await saveSharedWork(db, TOKEN, { links: [], note: "" })).toHaveProperty("error");
    expect(await page()).not.toMatch(/Anything you|a\.com/);
    await db.query("update interviews set status = 'awaiting_candidate' where candidate_token = $1", [TOKEN]);
  });

  it("reads a GitHub account they add later, once, without a web search and without sending the note to Claude", async () => {
    const none = (platform: Profile["platform"]): Profile => ({ platform, url: null, confidence: "no_match", match_reason: "", findings: [] });
    await save({ profiles: [none("linkedin"), none("x"), none("github")], discrepancies: [], brief: "One. Two?" });
    const [{ email }] = await db.query<{ email: string }>("select c.email from candidates c join applications a on a.candidate_id = c.id where a.id = $1", [APP]);
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    const fetch = vi.fn(async (url: string) =>
      url.endsWith("/readme") ? new Response("# tool\n\nA small tool that sorts support tickets.")
      : url.includes("/search/") ? Response.json({ total_count: 0, items: [] })
      : url.includes("/commits") ? Response.json([{ commit: { author: { email } }, author: { login: "sam-example" } }])
      : url.includes("/repos") ? Response.json([{ name: "tool", html_url: `${GITHUB}/tool`, owner: { login: "sam-example" }, description: null, language: "Python", stargazers_count: 0, fork: false, created_at: "2024-01-01T00:00:00Z", pushed_at: null }])
      : Response.json({ html_url: GITHUB, name: null, company: null, location: null, bio: null, blog: "", twitter_username: null, public_repos: 1 }));
    vi.stubGlobal("fetch", fetch);
    vi.mocked(aiAdapter.generateObject).mockResolvedValue({ data: { projects: [] }, model: "test", isMock: false } as never);
    await shareWork(TOKEN, {}, form([`${GITHUB}/tool`], "A private note"));
    await after.mock.calls[0][0]();
    expect(await html()).toMatch(/Also public: tool[\s\S]*The candidate gave another page/);
    expect(aiAdapter.generateText).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(aiAdapter.generateObject).mock.calls)).not.toContain("A private note");
    const requests = fetch.mock.calls.length;
    await shareWork(TOKEN, {}, form([`${GITHUB}/tool`], "Another note"));
    await after.mock.calls[1][0]();
    expect(fetch.mock.calls).toHaveLength(requests);
  });

  it("ignores saved data in an unknown shape", () => {
    for (const saved of [null, {}, { links: "x" }, { links: [], note: null, at: "", saves: 1 }]) expect(readSharedWork(saved)).toBeNull();
  });
});

describe("the checklist next to the name", () => {
  const page = (platform: Profile["platform"], confidence: Profile["confidence"], over: Partial<Profile> = {}): Profile =>
    ({ platform, url: confidence === "no_match" ? null : { linkedin: LINKEDIN, github: GITHUB, x: "https://x.com/sam", portfolio: "https://sam.example.dev" }[platform], confidence, match_reason: "", findings: [], ...over });
  const sections = (experience: string, education: string) => ({ sections: { experience, education } }) as Partial<Profile>;
  const email = { match_reason: "Public commits by this account were made with the email on the application." };
  const github = (over: object) => ({ github: { username: "sam", projects: [], contributions: null, dead_links: [], ...over } }) as Partial<StoredResearch>;
  const tool = (over: object) => ({ name: "tool", url: `${GITHUB}/tool`, description: null, stars: 0, forks: 0, fork: false, created_at: null, pushed_at: null, languages: [], on_resume: null, readme: null, ...over });
  const resume = { employers: ["Fernhill Labs"], education: ["BS, Example State University"] };
  const NO_LINKEDIN = ["no Employment history: No LinkedIn profile we could confirm", "no Education: No LinkedIn profile we could confirm"];
  const NO_GITHUB = "no Projects on the resume: No GitHub account we could confirm";
  const HIDDEN = "LinkedIn did not show it. It is probably not public";

  /** Every row was written before the first run. */
  const CASES: [string, Partial<StoredResearch>, string[]][] = [
    ["the user's own result: school and email match, jobs hidden, README unclear", {
      profiles: [page("linkedin", "medium", sections("not_visible", "agrees")), page("x", "no_match"), page("github", "high", email)], ...github({ projects: [tool({ readme: { result: "unclear", quote: null } })] }) },
      ["yes Education: LinkedIn names a school from the resume", "yes GitHub account: Its commits use the email on the application", `no Employment history: ${HIDDEN}`, "no Projects on the resume: GitHub did not show enough to tell"]],
    ["nothing at all", { profiles: [page("linkedin", "no_match"), page("x", "no_match"), page("github", "no_match")] }, [...NO_LINKEDIN, NO_GITHUB]],
    ["pages that nobody could confirm", { profiles: [page("linkedin", "low", sections("agrees", "agrees")), page("github", "low")] }, [...NO_LINKEDIN, NO_GITHUB]],
    ["everything found", { profiles: [page("linkedin", "high", sections("agrees", "agrees")), page("github", "medium", { match_reason: "The account names an employer from the resume." })],
      ...github({ projects: [tool({ on_resume: "Built a tool", readme: { result: "agrees", quote: "A tool" } })] }) },
      ["yes Employment history: LinkedIn names an employer from the resume", "yes Education: LinkedIn names a school from the resume", "yes GitHub account: It names an employer from the resume", "yes Projects on the resume: The README of tool fits the resume"]],
    ["other dates at an employer", { profiles: [page("linkedin", "high", sections("agrees", "agrees"))], discrepancies: [{ ...conflict(LINKEDIN), resume_says: "Lead at Fernhill Labs, 2020", online_says: "Lead since 2021" }] },
      ["ask Employment history: Resume: “Lead at Fernhill Labs, 2020”. LinkedIn: “Lead since 2021”", "yes Education: LinkedIn names a school from the resume", NO_GITHUB]],
    ["other dates at a school", { profiles: [page("linkedin", "medium", sections("not_visible", "agrees"))], discrepancies: [{ ...conflict(LINKEDIN), resume_says: "Example State University, 2020", online_says: "2021" }] },
      ["ask Education: Resume: “Example State University, 2020”. LinkedIn: “2021”", `no Employment history: ${HIDDEN}`, NO_GITHUB]],
    ["a difference that names neither a job nor a school", { profiles: [page("linkedin", "medium", sections("not_visible", "agrees"))], discrepancies: [conflict(LINKEDIN)] },
      ["ask LinkedIn: Resume: “2020 - 2024”. LinkedIn: “2021 - 2024”", "yes Education: LinkedIn names a school from the resume", `no Employment history: ${HIDDEN}`, NO_GITHUB]],
    ["another school on LinkedIn", { profiles: [page("linkedin", "medium", sections("agrees", "differs"))] },
      ["ask Education: LinkedIn names only other schools", "yes Employment history: LinkedIn names an employer from the resume", NO_GITHUB]],
    ["the right email on an account with another name", { profiles: [page("github", "medium", { match_reason: `${email.match_reason} The account shows another name, so ask whose it is.` })] },
      ["ask GitHub account: Same email as the application, but another name", ...NO_LINKEDIN, "no Projects on the resume: GitHub shows no public projects"]],
    ["a project that says something else", { profiles: [page("github", "high", email)], ...github({ projects: [tool({ on_resume: "Used by 60 agents", readme: { result: "differs", quote: "A prototype" } })], differences: [{ ...conflict(`${GITHUB}/tool`), resume_says: "Used by 60 agents", online_says: "README: A prototype" }] }),
      discrepancies: [{ ...conflict(`${GITHUB}/tool`), resume_says: "Used by 60 agents", online_says: "README: A prototype" }] },
      ["ask Projects on the resume: Resume: “Used by 60 agents”. GitHub: “README: A prototype”", "yes GitHub account: Its commits use the email on the application", ...NO_LINKEDIN]],
    ["GitHub's limit", { profiles: [page("github", "no_match")], ...github({ problem: { kind: "limit", until: null } }) }, [...NO_LINKEDIN, "no Projects on the resume: GitHub’s hourly limit was reached"]],
    ["GitHub without an answer", { profiles: [page("github", "no_match")], ...github({ problem: { kind: "failed", until: null } }) }, [...NO_LINKEDIN, "no Projects on the resume: GitHub did not answer"]],
    ["a dead link", { profiles: [page("github", "no_match")], ...github({ dead_links: [GITHUB] }) }, [...NO_LINKEDIN, "no Projects on the resume: A GitHub link leads nowhere. It may be private or renamed"]],
    ["projects that were not compared", { profiles: [page("github", "high", email)], ...github({ projects: [tool({})], not_compared: "Claude did not answer." }) },
      ["yes GitHub account: Its commits use the email on the application", ...NO_LINKEDIN, "no Projects on the resume: They were not compared, because that step failed"]],
  ];
  it.each(CASES)("marks what is confirmed, and says why the rest is not: %s", (_, over, rows) => {
    const checks = onlineChecks({ profiles: [], discrepancies: [], brief: "", ...over }, resume);
    expect(checks.map(({ mark, title, why }) => `${mark} ${title}: ${why}`)).toEqual(rows);
  });

  it("asks for nothing that the resume does not have", () => {
    const checks = onlineChecks({ profiles: [], discrepancies: [], brief: "" }, { employers: [], education: [] });
    expect(checks.map(({ title }) => title)).toEqual(["Projects on the resume"]);
  });
});

describe("the card on each icon", () => {
  const resume = { employers: ["Fernhill Labs"], education: ["BS, Example State University"] };
  const project = (name: string, over: object = {}) => ({ name, url: `${GITHUB}/${name}`, description: null, stars: 0, forks: 0, fork: false, created_at: null, pushed_at: null, languages: ["Python"], on_resume: null, readme: null, ...over });
  const github = (over: object) => ({ username: "sam", projects: [], contributions: null, dead_links: [], ...over }) as StoredResearch["github"];
  const byEmail = { ...claim("github", GITHUB), match_reason: "Public commits by this account were made with the email on the application." };
  const SAME_EMAIL = "yes Account: Its commits use the email on the application";
  const unclear = { result: "unclear", quote: null };

  /** Every row was written before the first run. */
  const CASES: [string, Profile["platform"], Partial<StoredResearch>, string[], string[]][] = [
    ["LinkedIn with hidden jobs", "linkedin", { profiles: [{ ...claim("linkedin", LINKEDIN, "medium"), findings: ["Example State University, 2016 - 2020"], sections: { experience: "not_visible", education: "agrees" } }] },
      ["yes Education: Example State University, 2016 - 2020", "no Employment history: LinkedIn did not show it. It is probably not public"], []],
    ["LinkedIn with another date", "linkedin", { profiles: [{ ...claim("linkedin", LINKEDIN), sections: { experience: "agrees", education: "agrees" } }], discrepancies: [{ ...conflict(LINKEDIN), resume_says: "Lead at Fernhill Labs, 2020", online_says: "Lead since 2021" }] },
      ["ask Employment history: Resume: “Lead at Fernhill Labs, 2020”. LinkedIn: “Lead since 2021”", "yes Education: LinkedIn names a school from the resume"], []],
    ["a page that nobody could confirm", "linkedin", { profiles: [{ ...claim("linkedin", LINKEDIN, "low"), match_reason: "Only the name matches.", findings: ["Secret finding"] }] }, ["no Profile: Only the name matches."], []],
    ["no X profile", "x", { profiles: [{ ...claim("x", "", "no_match"), url: null }] }, [], []],
    ["a confirmed website", "portfolio", { profiles: [claim("portfolio", "https://sam.example.dev")] }, ["yes Profile: Claude's reason."], ["A finding"]],
    ["the user's own GitHub", "github", { profiles: [byEmail], github: github({ projects: [project("copilot", { readme: unclear }), project("one"), project("two"), project("three"), project("four")], contributions: { total: 0, repos: [] } }) },
      [SAME_EMAIL, "no copilot, Python: README was not enough to tell"], ["Also public: one, two and 2 more"]],
    ["GitHub projects of every kind", "github", { profiles: [byEmail], discrepancies: [{ ...conflict(`${GITHUB}/ledger`), resume_says: "Used by 60 agents", online_says: "README: A prototype" }],
      github: github({ projects: [project("ledger", { on_resume: "Used by 60 agents", readme: { result: "differs", quote: "A prototype" } }), project("triage", { stars: 48, on_resume: "Sorts tickets", readme: { result: "agrees", quote: "Sorts tickets by topic" } }), project("trap", { readme: unclear, aimed_at_ai: true })], contributions: { total: 3, repos: [{ name: "example-org/toolkit", url: null, count: 3 }] } }) },
      ["ask ledger: Resume: “Used by 60 agents”. GitHub: “README: A prototype”", SAME_EMAIL, "yes triage, Python, 48 stars: README: “Sorts tickets by topic”", "no trap, Python: Its README has instructions for an AI, so it was not compared"],
      ["3 merged changes in other people’s projects, such as example-org/toolkit"]],
    ["a README that fits although the language differs", "github", { profiles: [byEmail], discrepancies: [{ ...conflict(`${GITHUB}/ledger`), resume_says: "A ledger in Go", online_says: "written in Python" }],
      github: github({ projects: [project("ledger", { on_resume: "A ledger in Go", readme: { result: "agrees", quote: "A ledger for payments" } })] }) },
      ["ask ledger: Resume: “A ledger in Go”. GitHub: “written in Python”", SAME_EMAIL, "yes ledger, Python: README: “A ledger for payments”"], []],
    ["GitHub's limit without an account", "github", { profiles: [{ ...claim("github", "", "no_match"), url: null }], github: github({ problem: { kind: "limit", until: null } }) }, [], ["GitHub’s hourly limit was reached, so some details are missing"]],
    ["a dead link", "github", { profiles: [{ ...claim("github", "", "no_match"), url: null }], github: github({ dead_links: [GITHUB] }) }, [], ["github.com/sam-example leads nowhere. It may be private or renamed"]],
  ];
  it.each(CASES)("shows what is confirmed on it, and why the rest is not: %s", (_, platform, over, rows, notes) => {
    const card = platformChecks(platform, { profiles: [], discrepancies: [], brief: "", ...over }, resume);
    expect(card.checks.map(({ mark, title, why }) => `${mark} ${title}: ${why}`)).toEqual(rows);
    expect(card.notes).toEqual(notes);
  });
});

describe("the info window", () => {
  const info = async (over: object) => {
    await save({ profiles: [claim("linkedin", LINKEDIN), claim("github", GITHUB)], discrepancies: [], brief: "", ...over });
    return renderToStaticMarkup(await ResearchPanel({ applicationId: APP }));
  };

  it("has the checklist only: no links that the icons already have, and nothing about X", async () => {
    const page = await info({});
    expect(page).toContain("Employment history");
    expect(page).not.toMatch(/<a |Open |What each page shows|\bX\b|<details/);
  });

  it("never shows an email address", async () => {
    expect(await info({ discrepancies: [{ ...conflict(LINKEDIN), online_says: "Write to sam@example.org" }] })).toContain("Write to [email hidden]");
  });

  it("opens the GitHub account behind a github.io page, and gives each difference to the closest page", async () => {
    const pages = "https://sam-example.github.io";
    const over = { profiles: [claim("github", pages), claim("portfolio", `${pages}/work`)], discrepancies: [conflict(`${pages}/work`), { ...conflict(`${pages}/about`), online_says: "2018" }] };
    expect(await info(over)).toMatch(/Website[\s\S]*Website: “2021 - 2024”[\s\S]*GitHub: “2018”/);
    expect(await html()).toMatch(/href="https:\/\/github\.com\/sam-example"[^>]*aria-label="GitHub"/);
    expect(await html()).toMatch(/Worth asking about: <\/span>/);
  });

  it("says when GitHub answers again", async () => {
    const page = await info({ github: { username: "", projects: [], contributions: null, dead_links: [], problem: { kind: "limit", until: "2026-12-30T20:00:00.000Z" } } });
    expect(page).toMatch(/GitHub answers again at <time dateTime="2026-12-30T20:00:00\.000Z"/);
  });
});
