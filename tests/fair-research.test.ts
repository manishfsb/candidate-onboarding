import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import InterviewPage from "@/app/interview/[token]/page";
import { ProfilePanel } from "@/features/dashboard/panel";
import { onlineSummary } from "@/features/screening/online-summary";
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
    { who: "has nothing public anywhere", claude: [], links: {}, confirmed: [], ask: 0, shows: ["could not confirm any online profile", "we found no LinkedIn, X, or GitHub page", "This is common", "Nothing public found"] },
    { who: "has a quiet LinkedIn that hides the jobs, private repositories and no X",
      claude: [claim("linkedin", LINKEDIN)], links: { found: [LINKEDIN], given: [LINKEDIN], sections: { experience: "not_visible", education: "agrees" } },
      confirmed: ["linkedin"], ask: 0, shows: ["LinkedIn (same school) is probably theirs.", "LinkedIn did not show us their jobs", "no X or GitHub page", "Nothing public found"] },
    { who: "gave a LinkedIn page that no search can open", claude: [claim("linkedin", LINKEDIN)],
      links: { given: [LINKEDIN], sections: { experience: "not_visible", education: "not_visible" } }, confirmed: [], ask: 0, shows: ["LinkedIn did not show us their jobs and school", "Not confirmed"] },
    { who: "shares a name with the owner of a GitHub account", claude: [claim("github", GITHUB)], conflicts: [conflict(GITHUB)],
      links: { found: [GITHUB], given: [GITHUB], github: [{ url: GITHUB, shows: "name" }] }, confirmed: [], ask: 0, shows: ["nothing proves that the GitHub account is theirs", "Not confirmed"] },
    { who: "linked somebody else's GitHub account", claude: [claim("github", GITHUB)], conflicts: [conflict(GITHUB)],
      links: { given: [GITHUB], github: [{ url: GITHUB, shows: "nothing" }] }, confirmed: [], ask: 0, shows: ["nothing proves that the GitHub account is theirs", "Not confirmed"] },
    { who: "uses a nickname on GitHub, with the same email", claude: [], links: { given: [GITHUB], owned: { url: GITHUB, reason: "Public commits by this account were made with the email on the application.", facts: ["2 public projects."] } },
      confirmed: ["github"], ask: 0, shows: ["GitHub (same email) is very likely theirs.", "Research confirmed another page than the candidate gave", `href="${GITHUB}"`, "2 public projects."] },
    { who: "has other dates on LinkedIn", claude: [claim("linkedin", LINKEDIN)], conflicts: [conflict(LINKEDIN)],
      links: { found: [LINKEDIN], sections: { experience: "agrees", education: "agrees" } }, confirmed: ["linkedin"], ask: 1, shows: ["One detail is worth asking about: the resume says “2020 - 2024” and LinkedIn says “2021 - 2024”", "Worth asking about</b>"] },
    { who: "went to the same school as a stranger with the same name", claude: [claim("linkedin", LINKEDIN)], conflicts: [conflict(LINKEDIN)],
      links: { found: [LINKEDIN], sections: { experience: "differs", education: "agrees" } }, confirmed: [], ask: 0, shows: ["nothing proves that the LinkedIn page is theirs", "Not confirmed"] },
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
    expect(await html()).toMatch(/confirmed another page than the candidate gave[\s\S]*>tool</);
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

describe("the summary next to the name", () => {
  const page = (platform: Profile["platform"], confidence: Profile["confidence"], over: Partial<Profile> = {}): Profile =>
    ({ platform, url: confidence === "no_match" ? null : `https://${platform}.example`, confidence, match_reason: "", findings: [], ...over });
  const hidden = { sections: { experience: "not_visible", education: "agrees" } } as const;
  const github = (over: object) => ({ github: { username: "sam", projects: [], contributions: null, dead_links: [], ...over } });
  const CASES: [string, Partial<StoredResearch>, RegExp][] = [
    ["hidden jobs", { profiles: [page("linkedin", "medium", hidden), page("x", "no_match")] }, /LinkedIn did not show us their jobs, probably because that is not public; we found no X page/],
    ["GitHub's limit", { profiles: [page("linkedin", "high"), page("github", "no_match")], ...github({ problem: { kind: "limit", until: null } }) }, /GitHub’s hourly limit was reached\.$/],
    ["a dead link", { profiles: [page("linkedin", "high"), page("github", "no_match")], ...github({ dead_links: ["https://github.com/sam"] }) }, /a GitHub link leads nowhere, so it may be private or renamed\.$/],
    ["nothing at all", { profiles: [page("linkedin", "no_match"), page("x", "no_match"), page("github", "no_match")] }, /^We could not confirm any online profile.*no LinkedIn, X, or GitHub page.*does not change the score\.$/],
    ["several differences", { profiles: [page("linkedin", "high")], discrepancies: [conflict(LINKEDIN), conflict(LINKEDIN)] }, /2 details on LinkedIn differ from the resume/],
    ["everything found", { profiles: [page("linkedin", "high", { sections: { experience: "agrees", education: "agrees" } })] }, /^LinkedIn \(same jobs and school\) is very likely theirs\. Nothing we could compare differs/],
  ];
  it.each(CASES)("has three sentences and says what is missing: %s", (_, over, says) => {
    const summary = onlineSummary({ profiles: [], discrepancies: [], brief: "", ...over });
    expect(summary).toHaveLength(3);
    expect(summary.join(" ")).toMatch(says);
    expect(summary.join(" ").length).toBeLessThan(420);
  });
});

describe("the evidence behind the summary", () => {
  const none = { ...claim("x", ""), url: null, confidence: "no_match" as const, findings: [] };
  const info = async (over: object) => {
    await db.query("delete from research_profiles where application_id = $1", [APP]);
    await save({ profiles: [claim("linkedin", LINKEDIN), none, claim("github", GITHUB)], discrepancies: [], brief: "", ...over });
    return renderToStaticMarkup(await ResearchPanel({ applicationId: APP }));
  };

  it("can be read and opened without a mouse", async () => {
    const page = await info({ discrepancies: [conflict(LINKEDIN), { ...conflict(`${GITHUB}/tool`), online_says: "written in Ruby" }] });
    for (const url of [LINKEDIN, GITHUB, `${GITHUB}/tool`]) expect(page).toContain(`href="${url}"`);
    for (const text of ["2 details on LinkedIn and GitHub", "2021 - 2024", "written in Ruby"]) expect(page).toContain(text);
  });

  it("links to the page of a single short difference, and to the address that the candidate gave", async () => {
    const page = await info({ profiles: [claim("linkedin", "https://www.linkedin.com/in/found-example")], discrepancies: [conflict("https://www.linkedin.com/in/found-example/details/experience")] });
    expect(page).toContain('href="https://www.linkedin.com/in/found-example/details/experience"');
    expect(page).toMatch(/<a href="https:\/\/[^"]*linkedin\.com\/in\/[^"]*"[^>]*>LinkedIn link from the candidate</);
  });

  it("shows without a mouse what each confirmed page says, with a link to each project", async () => {
    const project = { name: "tool", url: `${GITHUB}/tool`, description: null, stars: 0, forks: 0, fork: false, created_at: null, pushed_at: null, languages: ["Go"], on_resume: null, readme: null };
    const page = await info({ github: { username: "sam-example", projects: [project], contributions: null, dead_links: [] } });
    expect(page).toMatch(/What each page shows<\/summary>[\s\S]*A finding[\s\S]*href="https:\/\/github\.com\/sam-example\/tool"[^>]*>tool</);
  });

  it("opens the GitHub account behind a github.io page, and gives each difference to the closest page", async () => {
    const pages = "https://sam-example.github.io";
    const over = { profiles: [claim("github", pages), claim("portfolio", `${pages}/work`)], discrepancies: [conflict(`${pages}/work`), { ...conflict(`${pages}/about`), online_says: "2018" }] };
    const page = await info(over);
    expect(page).toMatch(/>website<\/a> says “2021 - 2024”[\s\S]*>GitHub<\/a> says “2018”/);
    expect(await html()).toMatch(/href="https:\/\/github\.com\/sam-example"[^>]*aria-label="GitHub"/);
  });

  it("says when GitHub answers again", async () => {
    const page = await info({ github: { username: "", projects: [], contributions: null, dead_links: [], problem: { kind: "limit", until: "2026-12-30T20:00:00.000Z" } } });
    expect(page).toMatch(/GitHub answers again at <time dateTime="2026-12-30T20:00:00\.000Z"/);
  });

  it("keeps a difference with the page it came from", async () => {
    const pages = "https://sam-example.github.io";
    const over = { profiles: [claim("github", pages)], discrepancies: [conflict(`${pages}/about`)] };
    expect(await info(over)).toContain("GitHub says “2021 - 2024”");
    expect(await html()).toMatch(/Worth asking about<\/b>/);
  });
});
