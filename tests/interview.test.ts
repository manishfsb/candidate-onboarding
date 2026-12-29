import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as aiAdapter from "@/lib/adapters/ai";
import * as messages from "@/lib/adapters/messages";
import * as notetaker from "@/lib/adapters/notetaker";
import { POST as cron } from "@/app/api/cron/interviews/route";
import { POST as webhook } from "@/app/api/webhooks/fireflies/route";
import { listCandidates } from "@/features/dashboard/candidates";
import { checkAnalysis } from "@/features/interview/analysis";
import { byWords, keepProven } from "@/features/interview/check";
import { finishWithoutFeedback, reportNotHeld, settleFeedback, submitFeedback } from "@/features/interview/feedback";
import { advance, runInterviewJobs } from "@/features/interview/flow";
import { earlierThan, fairNotes, leftOpen } from "@/features/interview/earlier";
import { checkGuide, factsFor, withFocus, writeGuide, type Fact, type Question } from "@/features/interview/guide";
import { limits, purposeOf } from "@/features/interview/config";
import { contextOf, InterviewerPage } from "@/features/interview/interviewer-page";
import { saveNotes, setRecording } from "@/features/interview/notes";
import { coverageOf } from "@/features/interview/labels";
import { savePlan } from "@/features/interview/plan";
import { InterviewPanel, roundCards } from "@/features/interview/panel";
import { assumedSpeaker, contains, personalQuestion, personalTopics, turnsOf, whoSaid } from "@/features/interview/quotes";
import { RecordingNotice } from "@/features/interview/recording-notice";
import { dropSummary, givenUp, runStep, transcriptChanged, type Steps } from "@/features/interview/steps";
import { isLate, jobOf, loadRound, roundsOf, type Round } from "@/features/interview/store";
import { actionLabel, checkSummary, plainDisagreements, sourcesFor, whyPaused, withoutIds } from "@/features/interview/summary";
import { pointsByStage, readLabel, stageName } from "@/features/interview/by-stage";
import { beginScheduling, openInterview } from "@/features/scheduling/offer";
import { hmacSha256 } from "@/lib/crypto";
import { migrate, openLocal, type Db } from "@/lib/db";
import { transition } from "@/lib/status";
import { seedDemo } from "./helpers/demo";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (work: () => unknown) => void later.push(work) }));
vi.mock("@/features/screening/auto-refresh", () => ({ AutoRefresh: () => "[refreshing]" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/adapters/storage", () => ({ saveFile: vi.fn(), prepareStorage: vi.fn(), readStoredFile: vi.fn() }));
vi.mock("@/lib/adapters/ai", async (original) => ({ ...(await original<object>()), generateObject: vi.fn() }));
vi.mock("@/lib/adapters/notetaker", async (original) => ({
  ...(await original<object>()), joinMeeting: vi.fn(), findMeeting: vi.fn(), fetchNotes: vi.fn(),
}));
const later = vi.hoisted(() => [] as (() => unknown)[]);
const generateObject = vi.mocked(aiAdapter.generateObject);
const [joinMeeting, findMeeting, fetchNotes] = [vi.mocked(notetaker.joinMeeting), vi.mocked(notetaker.findMeeting), vi.mocked(notetaker.fetchNotes)];

const app = (n: number) => `00000000-0000-4000-8000-${String(200 + n).padStart(12, "0")}`;
const MEET = "https://meet.google.com/abc-defg-hij";
const GOOD = "Explained the import problem step by step and fixed it with a check on totals.";
let db: Db;

/** Claude's next answers, by task. Without one, the sample answer is used. */
let claude: Partial<Record<"guide" | "plan" | "analysis" | "check" | "summary", unknown>> = {};
const task = (system: string) =>
  system.startsWith("You prepare") ? "guide" : system.startsWith("You screen") ? "plan" : system.startsWith("You compare") ? "analysis" : system.startsWith("You check") ? "check" : "summary";
const calls = (name: string) => generateObject.mock.calls.filter(([input]) => task(input.system) === name);

beforeAll(async () => {
  for (const key of ["DATABASE_URL", "GOOGLE_REFRESH_TOKEN", "SLACK_BOT_TOKEN", "DEMO_INBOX", "CRON_SECRET", "ANTHROPIC_API_KEY"]) vi.stubEnv(key, "");
  db = await openLocal();
  await migrate(db);
  vi.stubGlobal("__db", Promise.resolve(db));
});

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubEnv("FIREFLIES_API_KEY", "");
  vi.stubEnv("FIREFLIES_WEBHOOK_SECRET", "hook-secret");
  claude = {};
  later.length = 0;
  for (const mock of [joinMeeting, findMeeting, fetchNotes, generateObject]) mock.mockReset();
  joinMeeting.mockResolvedValue({ isMock: false });
  findMeeting.mockResolvedValue(null);
  generateObject.mockImplementation(async ({ schema, system, mock }) => {
    const answer = claude[task(system)];
    if (answer instanceof Error) throw answer;
    return { data: schema.parse(answer ?? mock()) as never, model: "test-model", isMock: !answer };
  });
  await db.query("truncate interviewers, candidates, webhook_events cascade");
  await seedDemo(db);
  // Only candidate 5's booked interview matters, unless a test says otherwise.
  await db.query("delete from interviews where application_id <> $1", [app(5)]);
  await db.query("update applications set status = 'in_interview' where id = $1", [app(5)]);
});

const current = async () => (await roundsOf(db, app(5))).at(-1)!;
/** Moves the booked time, in minutes from now. */
async function startsIn(minutes: number): Promise<Round> {
  await db.query(
    `update interview_slots set starts_at = now() + make_interval(mins => $2), ends_at = now() + make_interval(mins => $2 + 45)
     where interview_id = $1`, [(await current()).i.id, minutes]);
  return current();
}
const mails = (name: string) => db.query<{ recipient: string; body: string }>("select recipient, body from messages where dedupe_key like $1", [`interview-${name}:%`]);
const page = async () => {
  const round = await current();
  return renderToStaticMarkup(createElement(InterviewerPage, { round, ...(await contextOf(db, round)) }));
};
/** The summary, and the card of every round as it appears next to the hiring stages. */
const panel = async () => renderToStaticMarkup(await InterviewPanel({ applicationId: app(5) }))
  + Object.values(await roundCards(app(5))).map((card) => renderToStaticMarkup(card)).join("");
const agoStep = (step: string, hours: number) =>
  db.query("update interview_steps set done_at = now() - make_interval(hours => $2) where step = $1", [step, hours]);
const recorded = async () => {
  vi.stubEnv("FIREFLIES_API_KEY", "key");
  await db.query("update interviews set meet_link = $1", [MEET]);
};
const real = (content = "Rachel Stone: Do you know SQL?\nSam: I write joins most days.", summary = "They talked about SQL.") =>
  ({ externalId: "ff-1", meetingLink: `${MEET}?authuser=0`, content, summary, isMock: false });

const people = { candidate: "Sam Park", interviewer: "Rachel Stone" };

describe("quotes", () => {
  const turns = turnsOf("[00:12] Rachel Stone: Do you use SQL daily?\nSam Park: I do.\nSam Park: I write “window functions”  most days.\nand joins\n");

  it("joins following lines by one speaker and ignores case, spacing and quotation marks", () => {
    expect(turns).toHaveLength(2);
    expect(whoSaid(turns, 'I do. i write "window functions" most days', people)).toBe("candidate");
    expect(whoSaid(turns, "most days. and joins", people)).toBe("candidate"); // A line without a name continues the turn.
    expect(whoSaid(turns, "I do and I write joins", people)).toBe("nobody");
    expect(contains("anything", " “” ")).toBe(false);
  });

  it("does not take the interviewer's words as evidence", () => {
    expect(whoSaid(turns, "use SQL daily", people)).toBe("someone_else");
    expect(whoSaid(turnsOf("Interviewer: You led ten people?"), "led ten people", people)).toBe("someone_else");
  });

  it("credits the candidate only when it is certain who spoke", () => {
    const said = (transcript: string, who = people) => whoSaid(turnsOf(transcript), "I led the migration", who);
    expect(said("Rachel Stone: Hi.\nUnknown: I led the migration.")).toBe("unclear");
    expect(said("Speaker 1: Hi.\nSpeaker 2: I led the migration.")).toBe("unclear");
    expect(said("Rachel Stone: Hi.\nSam: Hi.\nPat Jones: I led the migration.")).toBe("unclear");
    expect(said("Rachel Stone: Hi.\nSam P.: I led the migration.")).toBe("candidate");
    expect(said("Rachel Stone: Hi.\nSam Patel: I led the migration.\nSam Park: Hi.")).toBe("unclear");
    // A nickname, but the only other person in the call. The page says that this was assumed.
    expect(assumedSpeaker(turnsOf("Rachel Stone: Hi.\nsparky99: Hi."), people)).toBe("sparky99");
    expect(assumedSpeaker(turnsOf("Rachel Stone: Hi.\nSam: Hi."), people)).toBeNull();
    expect(said("Rachel Stone: Hi.\nsparky99: I led the migration.")).toBe("candidate");
    expect(said("Interviewer: Hi.\nCandidate: I led the migration.")).toBe("candidate");
    // Both are called Sam.
    const sams = { candidate: "Sam Park", interviewer: "Sam Stone" };
    expect(said("Sam Stone: Hi.\nSam Park: I led the migration.", sams)).toBe("candidate");
    expect(said("Sam Stone: I led the migration.\nSam Park: Hi.", sams)).toBe("someone_else");
    expect(said("Sam: I led the migration.", sams)).toBe("unclear");
  });

  it("finds personal topics without tripping over technical words", () => {
    for (const text of ["He is young and energetic.", "She has two kids.", "Strong accent.", "Asked about maternity leave", "He seems very old for this"])
      expect(personalTopics(text), text).toHaveLength(1);
    for (const text of ["Explained foreign keys and why the flag is off.", "The old system was slow.", "Young companies need this.", "Disabled the job, then fixed it.", "Works with medical data."])
      expect(personalTopics(text), text).toEqual([]);
    expect(personalTopics("He is young. Good SQL. She has two kids.")).toHaveLength(2);
  });
});

describe("what Claude returns is checked", () => {
  it("drops guide questions about nothing on the list and personal ones", () => {
    const facts: Fact[] = [1, 2, 3, 4].map((n) => ({ id: `R${n}`, topic: "requirement", text: `Need ${n}` }));
    const q = (about: string, question: string) => ({ about, title: question.slice(0, 40), question, listen_for: "x" });
    const good = facts.map((f) => q(f.id, `Tell me about ${f.text}`));
    expect(checkGuide([q("Z9", "Made up?"), q("R1", "Do you have kids?"), ...good, good[0]], facts)).toHaveLength(4);
    expect(() => checkGuide(good.slice(0, 2), facts)).toThrow(/enough/);
  });

  it("marks evidence as not proven when the quote is invented, and fills in what is missing", () => {
    const result = checkAnalysis({
      summary: "They talked about SQL at St. Mary's. Payroll was not discussed.", open_questions: [], addressed_to_ai: false,
      topics: [
        { id: "T1", evidence: "strong", covered: "enough", asked: null, quote: "I write joins", note: "ok" },
        { id: "T2", evidence: "strong", covered: "enough", asked: null, quote: "I ran a team of 50", note: "invented" },
        { id: "T4", evidence: "none", covered: "enough", asked: "Do you know SQL?", quote: null, note: "Asked" },
        { id: "T5", evidence: "none", covered: "enough", asked: "Have you led people?", quote: null, note: "Nobody asked this" },
        { id: "T6", evidence: "not_asked", covered: "no", asked: null, quote: null, note: "Did not come up" },
      ],
    }, ["SQL", "Leading", "Writing", "Joins", "Teams", "Payroll"], real().content, people);
    expect(result.summary).toBe("They talked about SQL at St. Mary's.");
    expect(result.topics.map((r) => [r.evidence, Boolean(r.unproven)])).toEqual(
      [["strong", false], ["none", true], ["none", true], ["none", false], ["not_asked", false], ["not_asked", false]]);
  });

  it("never shows the candidate's own question as the interviewer's", () => {
    const check = (transcript: string, evidence: "strong" | "none") => checkAnalysis({ summary: "", open_questions: [], addressed_to_ai: false,
      topics: [{ id: "T1", evidence, covered: "enough", asked: "Do you use SQL?", quote: evidence === "strong" ? "I write joins every day" : null, note: "" }] }, ["SQL"], transcript, people).topics[0];
    expect(check("Rachel Stone: Hello.\nSam: Do you use SQL? I write joins every day.", "strong")).toMatchObject({ evidence: "strong", asked: null });
    expect(check("Rachel Stone: Do you use SQL?\nSam: Do you use SQL? I write joins every day.", "strong")).toMatchObject({ asked: "Do you use SQL?" });
    expect(check("Rachel Stone: Hello.\nSam: Do you use SQL?", "none")).toMatchObject({ evidence: "not_asked" });
    // The candidate can appear under a second name, so an unnamed speaker proves nothing.
    expect(check("Rachel Stone: Hello.\nSam: I write joins every day.\nSpeaker 2: Do you use SQL?", "strong")).toMatchObject({ evidence: "strong", asked: null });
    expect(check("Rachel Stone: Hello.\nSam: I write joins every day.\nMarcus Lee: Do you use SQL?", "strong")).toMatchObject({ asked: "Do you use SQL?" });
    // Nobody can be told apart, so a person has to read it.
    expect(check("Speaker 1: Do you use SQL?\nSpeaker 2: No.", "none")).toMatchObject({ evidence: "none", unproven: true });
  });

  it("cuts a personal remark out everywhere it was written", () => {
    const fair = (notes: string, ...quotes: string[]) => fairNotes({ feedback: { notes, bias_check: { flags: quotes.map((quote) => ({ kind: "personal", quote })) } } } as never);
    expect(fair("She is too young. Strong SQL work. She is too young.", "She is too young.")).toBe("[left out] Strong SQL work. [left out]");
    expect(fair("She’s  too young! Strong SQL.\n\nSQL: she's too\nyoung", "She's too young")).toBe("[left out]! Strong SQL.\n\nSQL: [left out]");
    // Whole words only: the rest of the review stays readable.
    expect(fair("Her age came up. She can manage people.", "age")).toBe("Her [left out] came up. She can manage people.");
  });

  it("asks exactly one question about the focus of the round", () => {
    const { ask } = purposeOf(3, 3);
    const q = (title: string, about: string): Question => ({ title, about, question: "?", listen_for: "", topic: "requirement" });
    const others = ["A", "B", "C", "D", "E", "F"].map((title) => q(title, title));
    const count = (questions: Question[]) => questions.filter(({ about }) => about === ask.text).length;
    const added = withFocus(others, [], ask, 6);
    expect(added).toHaveLength(6);
    expect(added[0]).toMatchObject({ about: ask.text, title: "Reliable in production" });
    expect(withFocus([q("One", ask.text), ...others.slice(0, 3), q("Two", ask.text)], [], ask, 6).map(({ title }) => title)).toEqual(["One", "A", "B", "C"]);
    expect(count(withFocus([q("One", ask.text), ...others], [q("Mine", ask.text)], ask, 6))).toBe(0);
  });

  it("does not count a second question about the focus towards the minimum", () => {
    const facts: Fact[] = [{ id: "M1", topic: "focus", text: "Focus" }, ...[1, 2, 3].map((n): Fact => ({ id: `R${n}`, topic: "requirement", text: `Need ${n}` }))];
    const ask = (...ids: string[]) => ids.map((about, n) => ({ about, title: `Topic ${n}`, question: "Tell me more?", listen_for: "x" }));
    expect(() => checkGuide(ask("M1", "M1", "R1", "R2"), facts)).toThrow(/enough/);
    expect(checkGuide(ask("M1", "M1", "R1", "R2", "R3"), facts).map(({ about }) => about)).toEqual(["Focus", "Need 1", "Need 2", "Need 3"]);
  });

  it("keeps only flags that quote the feedback, and contradictions that quote the transcript", () => {
    const flag = (kind: "contradicted" | "unsupported" | "vague", quote: string, transcript_quote: string | null = null) => ({ kind, quote, transcript_quote, concern: "c", suggestion: "s" });
    const data = { summary: "", flags: [flag("contradicted", "no SQL", "I write joins"), flag("contradicted", "never on time", "invented"), flag("vague", "not in the notes")] };
    const input = { notes: "Has no SQL. Is never on time.", transcript: { content: real().content } };
    expect(keepProven(data, input).flags.map((f) => f.kind)).toEqual(["contradicted", "unsupported"]);
    expect(keepProven(data, { ...input, transcript: null }).flags).toEqual([]);
  });

  it("adds an obvious personal remark that Claude missed", () => {
    expect(keepProven({ flags: [], summary: "" }, { notes: "Good SQL. She is pregnant.", transcript: null }).flags).toMatchObject([{ kind: "personal", quote: "She is pregnant." }]);
  });

  it("never shows the ids of its sources", () => {
    const sources = [{ id: "S1", label: "Resume gap" }, { id: "S3", label: "Research" }, { id: "S10", label: "Third Interview, transcript" }, { id: "S11", label: "Third Interview, transcript" }];
    for (const [text, shown] of [
      ["SQL was not shown (S1).", "SQL was not shown."],
      ["SQL was not shown [S1, S10].", "SQL was not shown."],
      ["S10, S11 and S1 leave this open.", "Resume gap and Third Interview, transcript leave this open."],
      ["Is it real, given S10 and S11?", "Is it real, given Third Interview, transcript?"],
      ["As S1 says, no SQL.", "As Resume gap says, no SQL."],
      ["Uses AWS S3, S4HANA and iOS11.", "Uses AWS S3, S4HANA and iOS11."],
    ]) expect(withoutIds(text, sources)).toBe(shown);
    expect(withoutIds("S3 leaves the employment dates unclear.", sources)).toBe("Research leaves the employment dates unclear.");
    // One of the sources is about Amazon's storage, so nobody can tell.
    expect(withoutIds("Moved the files to S3.", [...sources, { id: "S4", label: "Resume strength", text: "Built uploads on S3" }])).toBe("Moved the files to S3.");
    // Older summaries do not say what the ids stood for.
    expect(withoutIds("S10 leaves payroll open.")).toBe("An earlier note leaves payroll open.");
    expect(withoutIds("Is the sample note in S10, S11 and S12 real?")).toBe("Is the sample note in earlier notes real?");
  });

  it("never counts a difference found online against someone by itself", () => {
    const sources = sourcesFor([], {
      screening: { score: 70, threshold: 60, result: { strengths: [], gaps: ["No SQL"] } },
      research: { profiles: [], brief: "", discrepancies: [{ resume_says: "Lead", online_says: "Associate", source_url: "https://example.com", severity: "major" }] },
    } as never);
    const id = (label: string) => sources.find((source) => source.label === label)!.id;
    const point = (text: string, ...labels: string[]) => ({ text, sources: labels.map(id) });
    const { against } = checkSummary({
      headline: "", disagreements: [], for: [], open_questions: [], action: "discuss", action_reason: "",
      against: [point("The title is different online", "Research"), point("No SQL", "Resume gap")],
    }, sources, []);
    expect(against.map((p) => p.text)).toEqual(["No SQL"]);
  });

  it("drops summary points without real sources, and suggests no decision without feedback", () => {
    const sources = [{ id: "S1", label: "Resume gap", text: "x" }, { id: "S2", label: "Recruiter Screen, transcript", text: "y" }];
    const data = {
      headline: "h", open_questions: [], action: "offer" as const, action_reason: "r",
      disagreements: [{ text: "one-sided", sources: ["S1"] }, { text: "real", sources: ["S1", "S2"] }],
      for: [{ text: "invented", sources: ["S9"] }, { text: "ok", sources: ["S2"] }], against: [],
    };
    expect(checkSummary(data, sources, ["hire"])).toMatchObject({ action: "offer", disagreements: [{ text: "real" }], for: [{ text: "ok", sources: ["Recruiter Screen, transcript"] }] });
    expect(checkSummary(data, sources, []).action).toBe("discuss");
    // The suggestion has to fit the interviewers' own words.
    expect(checkSummary(data, sources, ["no_hire"]).action).toBe("discuss");
    expect(checkSummary(data, sources, ["hire", "unsure"]).action).toBe("discuss");
    expect(checkSummary({ ...data, action: "do_not_continue" }, sources, ["hire"]).action).toBe("discuss");
    expect(checkSummary({ ...data, action: "do_not_continue" }, sources, ["no_hire"]).action).toBe("do_not_continue");
  });
});

describe("the interviewer's plan", () => {
  const own = (title: string, question = `Tell me about ${title}.`) => ({ title, question, topic: "own", about: "", listen_for: "" });
  const save = async (plan: unknown, options = {}) =>
    savePlan(db, (await current()).i.interviewer_token, { plan: JSON.stringify(plan), forEveryone: false, ...options });

  it("keeps what the interviewer saved, also when Claude finishes later", async () => {
    await startsIn(600);
    const answer = generateObject.getMockImplementation()!;
    generateObject.mockImplementationOnce(async (input) => { await save([own("Working with customers")]); return answer(input); });
    await runInterviewJobs();
    const { guide } = await current();
    expect(guide).toMatchObject({ questions: [{ title: "Working with customers" }], edited_at: expect.any(String) });
    expect(await page()).toContain("Working with customers");
    expect(await panel()).toContain("Changed by");
  });

  it("refuses what cannot be used", async () => {
    await startsIn(600);
    await expect(save("x")).rejects.toThrow("could not be read");
    await expect(save([])).rejects.toThrow("at least one topic");
    await expect(save([own("")])).rejects.toThrow("short name");
    await expect(save([own("SQL"), own("sql ")])).rejects.toThrow("Two topics");
    await expect(save(Array.from({ length: 9 }, (_, n) => own(`Topic ${n}`)))).rejects.toThrow("at most 8");
    expect((await current()).guide).toBeNull();
    await expect(savePlan(db, "wrong", { plan: JSON.stringify([own("SQL")]), forEveryone: false })).rejects.toThrow("not valid");
  });

  it("never saves a personal question", async () => {
    await startsIn(600);
    for (const question of ["Do you have kids?", "How old are you?", "Where are you originally from?", "Are you married?", "What are your hobbies?", "What was your last salary?", "Do you pray?"])
      await expect(save([own("SQL"), own("Other", question)]), question).rejects.toThrow("Personal questions are not allowed");
    expect(calls("plan")).toHaveLength(0); // The word list is enough for these.
    // Reworded: Claude finds it.
    claude.plan = { personal: [{ id: "Q2", about: "family life" }] };
    await expect(save([own("SQL"), own("Mornings", "Who takes the little ones to school?")])).rejects.toThrow("“Mornings” asks about something personal (family life)");
    expect((await current()).guide).toBeNull();
    // Claude is down: the word list still counts, and the profile says that only it was used.
    claude.plan = new Error("down");
    await expect(save([own("Family", "Do you have kids?")])).rejects.toThrow("not allowed");
    await save([own("SQL")]);
    expect(await panel()).toContain("only a word list looked for personal questions");
    // The next save reads all of it again, and only what is new after that.
    claude.plan = { personal: [] };
    await save([own("SQL")]);
    expect(await panel()).not.toContain("only a word list looked");
    const before = calls("plan").length;
    await save([own("SQL")]);
    expect(calls("plan")).toHaveLength(before);
  });

  it("does not take a work question for a personal one", () => {
    for (const text of ["How did you earn the team's trust?", "What was your first programming language?", "Tell me about a hobby project.", "How did you handle patients' health data?", "How old was the system you replaced?", "Why this role?"])
      expect(personalQuestion(text), text).toBeNull();
  });

  it("is fixed once the interview starts, and Claude writes no plan after that", async () => {
    await startsIn(-1);
    await expect(save([own("SQL")])).rejects.toThrow("has started");
    await runInterviewJobs();
    expect(calls("guide")).toHaveLength(0);
  });

  it("reuses general topics for the next candidate, but never points about this one", async () => {
    await startsIn(600);
    await expect(save([{ ...own("Gap in 2023"), topic: "gap", about: "No work in 2023" }], { forEveryone: true })).rejects.toThrow("only about this candidate");
    await save([own("Working with customers"), { ...own("Gap in 2023"), topic: "gap", about: "No work in 2023" }], { forEveryone: true });
    const [template] = await db.query<{ questions: { title: string }[] }>("select questions from interview_templates");
    expect(template.questions.map((q) => q.title)).toEqual(["Working with customers"]);
    // As if this were the next candidate for the job.
    await db.query("update interviews set guide = null");
    await db.query("delete from interview_steps");
    await runInterviewJobs();
    const titles = (await current()).guide!.questions.map((q) => q.title);
    expect(titles[0]).toBe("Working with customers");
    expect(titles.length).toBeGreaterThan(1);
    expect(titles).not.toContain("Gap in 2023");
    expect(calls("guide")[0][0].prompt).toContain("already_planned");
  });

  it("is what the transcript is held against", async () => {
    await startsIn(600);
    await save([own("Working with SQL"), own("Payroll")]);
    await startsIn(-50);
    claude.analysis = { summary: "They talked about joins.", open_questions: [], addressed_to_ai: false, topics: [
      { id: "T1", evidence: "strong", covered: "enough", asked: "Do you know SQL?", quote: "I write joins most days", note: "Uses it daily" },
      { id: "T2", evidence: "not_asked", covered: "no", asked: null, quote: null, note: "Did not come up" }] };
    await saveNotes(db, (await current()).i.id, real(), "fireflies");
    await advance((await current()).i.id);
    expect(calls("analysis")[0][0].prompt).toContain("Payroll");
    const html = await page();
    // Before their own opinion: what came up, without a judgement.
    expect(html).toContain("They talked about joins.");
    expect(html).toMatch(/Covered well enough[\s\S]*Not covered/);
    expect(html).not.toMatch(/Enough evidence|Uses it daily/);
    expect(await panel()).toContain("1 with enough evidence, 1 not asked");
  });

  it("saves stars, topic notes and a strong answer with the review", async () => {
    await startsIn(600);
    await save([own("Working with SQL"), own("Payroll")]);
    const { i } = await startsIn(-50);
    await submitFeedback(db, i.interviewer_token, { recommendation: "strong_yes", notes: GOOD, topics: [
      { topic: "Working with SQL", stars: 4, note: "Joins every\nday" }, { topic: "Payroll", stars: null, note: "" }, { topic: "Made up", stars: 5, note: "" }] });
    expect((await current()).feedback).toMatchObject({
      recommendation: "hire", strong: true, ratings: [{ topic: "Working with SQL", stars: 4 }], notes: `${GOOD}\n\nWorking with SQL: Joins every day` });
    await advance(i.id);
    expect(await page()).toMatch(/4 of 5[\s\S]*Joins every day/); // The note is back next to its topic.
    const cards = await roundCards(app(5));
    expect(Object.keys(cards)).toEqual(["1"]);
    const card = renderToStaticMarkup(cards[1]);
    for (const text of ["Strong yes", "4 of 5", "Joins every day", "Interview plan"]) expect(card).toContain(text);
    // The feedback is shown once, with its stage. Below the profile there is only the summary of all rounds.
    const below = renderToStaticMarkup(await InterviewPanel({ applicationId: app(5) }));
    expect(below).toContain("Interview summary");
    expect(below).not.toContain("Joins every day");
    expect(calls("summary")[0][0].prompt).toContain("Working with SQL 4 of 5");
  });
});

describe("before and during the interview", () => {
  it("writes the guide once and emails it a day ahead", async () => {
    await startsIn(60 * 30);
    await runInterviewJobs();
    expect((await current()).guide?.questions.length).toBeGreaterThan(3);
    expect(await mails("guide")).toHaveLength(0);
    await startsIn(60 * 20);
    await Promise.all([runInterviewJobs(), runInterviewJobs()]);
    expect(calls("guide")).toHaveLength(1);
    const [mail, ...more] = await mails("guide");
    expect(more).toHaveLength(0);
    expect(mail.body).toContain("/interview/feedback/");
    expect(await page()).toContain("These topics become your review");
  });

  it("tries a failed step again later and stops after three tries", async () => {
    claude.guide = new Error("down");
    await startsIn(600);
    const { i } = await current();
    for (let n = 0; n < 5; n++) {
      await runInterviewJobs();
      await runInterviewJobs();
      await db.query("update interview_steps set tried_at = now() - interval '11 minutes'");
    }
    expect(calls("guide")).toHaveLength(3);
    expect((await loadRound(db, i.id))!.steps.guide?.error).toBeTruthy();
    expect(await panel()).toContain("The plan could not be drafted.");
  });

  it("sends the notetaker once to a real call, two minutes before it starts", async () => {
    await startsIn(-5);
    await runInterviewJobs();
    expect(joinMeeting).not.toHaveBeenCalled(); // No key.
    await recorded();
    await startsIn(5);
    await runInterviewJobs();
    expect(joinMeeting).not.toHaveBeenCalled(); // Too early.
    await startsIn(2);
    await Promise.all([runInterviewJobs(), runInterviewJobs()]);
    expect(joinMeeting).toHaveBeenCalledTimes(1);
    expect(findMeeting).not.toHaveBeenCalled(); // No transcript to look for yet.
    await startsIn(-1);
    await runInterviewJobs();
    expect(joinMeeting).toHaveBeenCalledTimes(1); // Not a second bot once it starts.
  });

  it("still sends the notetaker when the timed job was late, and not to someone who refused just before", async () => {
    await recorded();
    const { i } = await startsIn(1);
    await setRecording(db, i.id, false);
    await runInterviewJobs();
    expect(joinMeeting).not.toHaveBeenCalled();
    await setRecording(db, i.id, true);
    await startsIn(-10);
    await runInterviewJobs();
    expect(joinMeeting).toHaveBeenCalledTimes(1);
  });

  it("never sends the notetaker or keeps a recording after a refusal, until it is allowed again", async () => {
    await recorded();
    const { i } = await startsIn(-1);
    const notice = async () => renderToStaticMarkup(await RecordingNotice({ interview: i }));
    expect(await notice()).toContain("You can say no");
    await setRecording(db, i.id, false);
    expect(await notice()).toContain("will not be recorded");
    expect(await page()).toContain("does not want to be recorded");
    await runInterviewJobs();
    expect(joinMeeting).not.toHaveBeenCalled();
    expect(await saveNotes(db, i.id, real(), "fireflies")).toBe(false);
    await startsIn(-60);
    await runInterviewJobs();
    expect(findMeeting).not.toHaveBeenCalled();
    await setRecording(db, i.id, true);
    await saveNotes(db, i.id, real(), "fireflies");
    await setRecording(db, i.id, false); // Refused after the call: what was recorded goes.
    expect((await current()).transcript).toBeNull();
  });

  it("answers the timed job only with the secret", async () => {
    vi.stubEnv("CRON_SECRET", "s");
    const call = (secret: string) => cron(new Request("http://x", { method: "POST", headers: { authorization: `Bearer ${secret}` } }));
    expect((await call("wrong")).status).toBe(401);
    expect((await call("s")).status).toBe(200);
    vi.stubEnv("CRON_SECRET", "");
  });
});

describe("transcripts from Fireflies", () => {
  const send = (payload: object, secret = "hook-secret") => {
    const body = JSON.stringify(payload);
    return webhook(new Request("http://x", { method: "POST", body, headers: { "x-hub-signature": `sha256=${hmacSha256(secret, body)}` } }));
  };
  const event = { event: "meeting.transcribed", timestamp: 1, meeting_id: "ff-1" };

  beforeEach(async () => { await recorded(); await startsIn(-60); });

  it("refuses a wrong signature and ignores other events", async () => {
    expect((await send(event, "wrong")).status).toBe(401);
    expect(await (await send({ ...event, event: "meeting.bot_joined" })).json()).toEqual({ result: "ignored" });
    expect((await send({ hello: 1 })).status).toBe(400);
    expect(fetchNotes).not.toHaveBeenCalled();
  });

  it("matches the meeting by its link, saves it once and analyses it afterwards", async () => {
    fetchNotes.mockResolvedValue(real());
    expect(await (await send(event)).json()).toEqual({ result: "processed" });
    expect(await (await send({ ...event, timestamp: 2 })).json()).toEqual({ result: "duplicate" });
    expect(later).toHaveLength(1);
    await later[0]();
    expect((await current()).transcript).toMatchObject({ is_mock: false, summary: "They talked about SQL.", analysis: { model: "test-model" } });
    // A transcript does not end the interview. That needs the interviewer.
    expect((await current()).i.status).toBe("confirmed");
  });

  it("saves Fireflies' summary without its star marks", async () => {
    await saveNotes(db, (await current()).i.id, real(undefined, "- **Invoices:** Built a service."), "fireflies");
    expect((await current()).transcript?.summary).toBe("- Invoices: Built a service.");
  });

  it("asks Fireflies to try again when the transcript is not ready", async () => {
    fetchNotes.mockRejectedValueOnce(new Error("not ready")).mockResolvedValue(real());
    expect((await send(event)).status).toBe(503);
    expect((await send(event)).status).toBe(200);
  });

  it("does not attach someone else's meeting", async () => {
    fetchNotes.mockResolvedValue({ ...real(), meetingLink: "https://meet.google.com/zzz-zzzz-zzz" });
    expect((await send(event)).status).toBe(200);
    expect((await current()).transcript).toBeNull();
  });

  it("finds the transcript itself when the webhook got lost", async () => {
    await runInterviewJobs();
    expect((await current()).steps.notes?.error).toContain("no transcript");
    findMeeting.mockResolvedValue("ff-1");
    fetchNotes.mockResolvedValue(real());
    await db.query("update interview_steps set tried_at = now() - interval '11 minutes'");
    await runInterviewJobs();
    expect((await current()).transcript?.external_id).toBe("ff-1");
  });

  it("lets a real transcript replace the sample but never the other way round, and keeps the longer recording", async () => {
    const { i } = await current();
    const sample = notetaker.mockNotes("mock:1");
    await saveNotes(db, i.id, sample, "fireflies");
    await saveNotes(db, i.id, real(), "fireflies");
    expect((await current()).transcript?.is_mock).toBe(false);
    expect(await saveNotes(db, i.id, sample, "fireflies")).toBe(false);
    expect(await saveNotes(db, i.id, { ...real("Sam: Hi."), externalId: "ff-2" }, "fireflies")).toBe(false);
    expect(await saveNotes(db, i.id, { ...real(`${real().content}\nSam: And more.`), externalId: "ff-3" }, "fireflies")).toBe(true);
    // A recruiter's correction stays.
    expect(await saveNotes(db, i.id, { ...real("Sam: Short."), externalId: "p" }, "pasted")).toBe(true);
    expect(await saveNotes(db, i.id, { ...real(`${real().content} And a lot more.`), externalId: "ff-4" }, "fireflies")).toBe(false);
  });

  it("keeps what Fireflies sent when a corrected copy takes its place, and shows it with the reason", async () => {
    const { i } = await startsIn(-60);
    const sent = "Laptop: Do you know SQL?\nLaptop: I write joins most days.";
    await saveNotes(db, i.id, notetaker.mockNotes("mock:1"), "fireflies");
    await saveNotes(db, i.id, real(sent), "fireflies");
    expect((await current()).transcript?.original).toBeNull(); // Nothing was corrected yet.
    expect(await page()).not.toContain("Original from Fireflies");

    const paste = (content: string) => saveNotes(db, i.id, { ...real(content), externalId: "p" }, "pasted");
    await paste("Rachel Stone: Do you know SQL?\nSam: I write joins most days.");
    await db.query("update transcripts set original_note = 'Claude separated the speakers.' where interview_id = $1", [i.id]);
    for (const html of [await page(), await panel()]) {
      expect(html).toContain("Original from Fireflies");
      expect(html).toMatch(/2 lines, .*all under one name: <b>Laptop<\/b>/);
      expect(html).toContain("<b>Laptop</b><span>I write joins most days.</span>");
      expect(html).toContain("Claude separated the speakers.");
    }
    // Another correction keeps the original. The reason was about the earlier copy.
    await paste("Rachel Stone: Do you know SQL?\nSam Park: I write joins most days.");
    expect((await current()).transcript).toMatchObject({ original: sent, original_note: null });
    // Refusing the recording removes what Fireflies sent, also behind a corrected copy.
    await setRecording(db, i.id, false);
    expect((await current()).transcript).toMatchObject({ source: "pasted", original: null });
  });

  it("does not offer the sample as an original", async () => {
    const { i } = await startsIn(-60);
    await saveNotes(db, i.id, notetaker.mockNotes("mock:1"), "fireflies");
    await saveNotes(db, i.id, { ...real(), externalId: "p" }, "pasted");
    expect((await current()).transcript?.original).toBeNull();
  });

  it("uses Claude's summary when Fireflies has none, and keeps the analysis when only the summary changes", async () => {
    const { i } = await current();
    claude.analysis = { summary: "Written by Claude.", topics: [], open_questions: [], addressed_to_ai: false };
    await saveNotes(db, i.id, real(undefined, ""), "fireflies");
    await advance(i.id);
    expect((await current()).transcript?.summary).toBe("Written by Claude.");
    await saveNotes(db, i.id, real(), "fireflies");
    await advance(i.id);
    expect((await current()).transcript?.summary).toBe("They talked about SQL.");
    expect(calls("analysis")).toHaveLength(1);
  });
});

describe("feedback", () => {
  const send = async (notes = GOOD, recommendation = "hire") => {
    const id = await submitFeedback(db, (await current()).i.interviewer_token, { recommendation, notes });
    await advance(id);
  };

  it("is asked for after the interview, reminded once, then passed to a recruiter", async () => {
    await startsIn(-50);
    await runInterviewJobs();
    await runInterviewJobs();
    expect(await mails("ask")).toHaveLength(1);
    expect(await mails("remind")).toHaveLength(0);
    await agoStep("ask", 25);
    await runInterviewJobs();
    await runInterviewJobs();
    expect(await mails("remind")).toHaveLength(1);
    expect(isLate(await current())).toBe(false);
    await agoStep("remind", 25);
    expect(await panel()).toContain("has not sent feedback after a reminder");
  });

  describe("with a notetaker", () => {
    /** The notetaker was let in, and Claude can answer. */
    const joined = async (minutes: number) => {
      await recorded();
      vi.stubEnv("ANTHROPIC_API_KEY", "key");
      const { i } = await startsIn(minutes);
      await db.query("insert into interview_steps (interview_id, step, done_at) values ($1, 'notetaker', now()) on conflict (interview_id, step) do update set done_at = now()", [i.id]);
      claude.analysis = { summary: "They talked about SQL.", open_questions: [], addressed_to_ai: false, topics: [
        { id: "T1", evidence: "none", covered: "enough", asked: "Do you know SQL?", quote: null, note: "A weak answer." },
        { id: "T2", evidence: "not_asked", covered: "no", asked: null, quote: null, note: "" }] };
      return i;
    };
    afterEach(() => vi.stubEnv("ANTHROPIC_API_KEY", ""));
    /** As the webhook does it. */
    const arrives = async (id: string) => { await saveNotes(db, id, real(), "fireflies"); await advance(id); };

    it("is asked for as soon as Claude has read the transcript, before the planned end", async () => {
      const i = await joined(-20);
      await runInterviewJobs();
      expect(await page()).toContain("Happening now");
      expect(await mails("ready")).toHaveLength(0);
      await arrives(i.id);
      await runInterviewJobs();
      const sent = await mails("ready");
      expect(sent).toHaveLength(1);
      expect(sent[0].recipient).toBe(i.interviewer_email);
      expect(sent[0].body).toContain("Claude has done its first assessment");
      expect(sent[0].body).toContain(": covered well enough");
      expect(sent[0].body).toContain(": not covered");
      expect(sent[0].body).toContain(`/login?as=${i.interviewer_id}`);
      // Their own view comes first, and the private link stays out.
      expect(sent[0].body).not.toMatch(/weak answer|not shown/i);
      expect(sent[0].body).not.toContain(i.interviewer_token);
      expect(await mails("ask")).toHaveLength(0);
      expect(await page()).toContain("Waiting for your review");
      expect(await page()).not.toContain("both confirmed");
    });

    it("finds the transcript of a call that ended early, also without the webhook, and does not ask Fireflies all the time", async () => {
      await joined(-9);
      await runInterviewJobs();
      expect(findMeeting).not.toHaveBeenCalled();
      await startsIn(-20);
      await runInterviewJobs();
      await runInterviewJobs();
      expect(findMeeting).toHaveBeenCalledTimes(1);
      expect(await mails("ready")).toHaveLength(0);
      findMeeting.mockResolvedValue("ff-1");
      fetchNotes.mockResolvedValue(real());
      await db.query("update interview_steps set tried_at = now() - interval '3 minutes' where step = 'notes'");
      await runInterviewJobs();
      expect(await mails("ready")).toHaveLength(1);
      expect(await mails("ask")).toHaveLength(0);
    });

    it("waits while a call runs long, asks without a transcript after a while, and still tells when it comes", async () => {
      const i = await joined(-50);
      await runInterviewJobs();
      expect(await mails("ask")).toHaveLength(0);
      await startsIn(-45 - 46);
      await runInterviewJobs();
      expect(await mails("ask")).toHaveLength(1);
      await arrives(i.id);
      expect(await mails("ready")).toHaveLength(1);
      // The day until the reminder starts again with the second email.
      await agoStep("ask", 25);
      await runInterviewJobs();
      expect(await mails("remind")).toHaveLength(0);
      await agoStep("ready", 25);
      await runInterviewJobs();
      expect(await mails("remind")).toHaveLength(1);
    });

    it("is asked for at the planned end when the notetaker never got in", async () => {
      await recorded();
      await startsIn(-50);
      await runInterviewJobs();
      expect(await mails("ask")).toHaveLength(1);
    });

    it("is asked for without the assessment when Claude fails for good", async () => {
      const i = await joined(-20);
      claude.analysis = new Error("down");
      await arrives(i.id);
      expect(await mails("ask")).toHaveLength(0);
      for (let n = 0; n < 2; n++) {
        await db.query("update interview_steps set tried_at = now() - interval '11 minutes' where step = 'analysis'");
        await advance(i.id);
      }
      await runInterviewJobs();
      expect([await mails("ask"), await mails("ready")].map((m) => m.length)).toEqual([1, 0]);
    });

    it("sends nothing when the review came first, or when the transcript is from before the interview", async () => {
      const i = await joined(20);
      await arrives(i.id);
      expect(await mails("ready")).toHaveLength(0);
      expect(await page()).toContain("Planned");
      await startsIn(-20);
      await submitFeedback(db, i.interviewer_token, { recommendation: "hire", notes: GOOD });
      await advance(i.id);
      expect(await mails("ready")).toHaveLength(0);
    });
  });

  it("is refused before the start, when incomplete, twice, or with a wrong link", async () => {
    const { i } = await startsIn(30);
    const submit = (token = i.interviewer_token, notes = GOOD, recommendation = "hire") => submitFeedback(db, token, { recommendation, notes });
    await expect(submit()).rejects.toThrow("not started");
    await startsIn(-30);
    await expect(submit(i.candidate_token)).rejects.toThrow("not valid");
    await expect(submit(undefined, "ok")).rejects.toThrow("at least a sentence");
    await expect(submit(undefined, undefined, "toString")).rejects.toThrow("Choose a recommendation");
    const results = await Promise.allSettled([submit(), submit()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await current()).i.status).toBe("completed");
  });

  it("counts at once when nothing is flagged, then the summary is written", async () => {
    await startsIn(-50);
    await send();
    const round = await current();
    expect(round.feedback?.settled_at).toBeTruthy();
    expect(round.transcript?.is_mock).toBe(true); // The sample stands in and is labelled.
    expect(round.decision_summary).toBeTruthy();
    expect(await panel()).toMatch(/title="Not this conversation\. Left out of the decision summary\."><span[^>]*>Mocked</);
    // It must not count for or against anyone.
    expect(round.feedback?.bias_check?.compared).toBe("nothing");
    expect(calls("check")[0][0].prompt).toContain("No transcript is available");
    expect(calls("summary")[0][0].prompt).not.toContain(", transcript");
    expect(calls("summary")).toHaveLength(1);
  });

  it("tells a topic that was only touched on from one that was covered, and never calls it not covered once something was said", () => {
    const covered = (covered: "enough" | "briefly" | "no", evidence: "some" | "not_asked" = "some") => coverageOf(checkAnalysis({ summary: "", open_questions: [], addressed_to_ai: false,
      topics: [{ id: "T1", evidence, covered, asked: null, quote: "I write joins", note: "" }] }, ["SQL"], "Rachel Stone: Hello.\nSam: I write joins.", people).topics[0]).label;
    expect([covered("enough"), covered("briefly"), covered("no"), covered("enough", "not_asked")]).toEqual(["Covered well enough", "Only touched on", "Only touched on", "Not covered"]);
    // Saved before Claude judged this.
    expect(coverageOf({ evidence: "strong" }).label).toBe("Came up");
  });

  it("shows the transcript analysis to the interviewer only after their own opinion", async () => {
    await startsIn(-50);
    await saveNotes(db, (await current()).i.id, real(), "fireflies");
    await advance((await current()).i.id);
    expect(await page()).not.toContain("What the transcript shows");
    expect(await page()).not.toContain("They talked about SQL.");
    await send();
    expect(await page()).toContain("What the transcript shows");
  });

  it("waits for the interviewer to edit or explain a flagged passage", async () => {
    await startsIn(-50);
    await send("Good at SQL. He is young and energetic, a nice fit.");
    const { i, feedback, decision_summary } = await current();
    expect(feedback).toMatchObject({ settled_at: null, bias_check: { flags: [{ kind: "personal" }] } });
    expect(decision_summary).toBeNull();
    expect(await page()).toContain("look at one passage again");
    const settle = (notes: string, reason = "") => settleFeedback(db, i.interviewer_token, { notes, reason });
    await expect(settle(feedback!.notes)).rejects.toThrow("write why");
    // A new personal remark cannot slip in with the edit.
    expect(await settle("Good at SQL. The strong accent would bother customers.")).toMatchObject({ final: false });
    expect(await page()).toContain("The strong accent would bother customers.");
    expect((await current()).feedback?.settled_at).toBeNull();
    expect(await settle("Good at SQL, with clear examples of joins.")).toMatchObject({ final: true });
    await expect(settle("Changed my mind about all of it.")).rejects.toThrow("already saved");
    await advance(i.id);
    expect(await current()).toMatchObject({ feedback: { original_notes: "Good at SQL. He is young and energetic, a nice fit.", kept_reason: null } });
    expect((await current()).decision_summary).toBeTruthy();
  });

  it("keeps personal wording out of the summary, also when the interviewer keeps it", async () => {
    await startsIn(-50);
    await send("Good at SQL. He is young and energetic, a nice fit. Clear answers.");
    const { i, feedback } = await current();
    await settleFeedback(db, i.interviewer_token, { notes: feedback!.notes, reason: "I meant motivated" });
    await advance(i.id);
    expect(fairNotes(await current())).toBe("Good at SQL. [left out] Clear answers.");
    expect(calls("summary")[0][0].prompt).not.toMatch(/young/i);
    expect(await panel()).toContain("I meant motivated");
  });

  it("compares the feedback with a transcript that arrives later, without asking the interviewer again", async () => {
    await recorded();
    await startsIn(-50);
    await send("Friendly and clear. Has never used SQL.", "no_hire");
    expect((await current()).decision_summary).toBeNull(); // Waits for the transcript.
    claude.check = { summary: "", flags: [{ kind: "contradicted", quote: "Has never used SQL", concern: "c", suggestion: "s", transcript_quote: "I write joins most days" }] };
    await saveNotes(db, (await current()).i.id, real(), "fireflies");
    await advance((await current()).i.id);
    await advance((await current()).i.id);
    expect(await current()).toMatchObject({ feedback: { bias_check: { compared: "transcript", flags: [{ kind: "contradicted" }] } } });
    expect((await current()).feedback?.settled_at).toBeTruthy();
    expect(calls("check")).toHaveLength(2);
    expect(calls("summary")).toHaveLength(1);
    expect(calls("summary")[0][0].prompt).toContain("but the transcript says");
    expect(await panel()).toContain("but the transcript says “I write joins most days”");
    // A corrected transcript is compared again, and what the old one showed is dropped.
    claude.check = { summary: "", flags: [] };
    await saveNotes(db, (await current()).i.id, { ...real("Rachel Stone: SQL?\nSam: No, I have never used it."), externalId: "p" }, "pasted");
    expect(await panel()).not.toContain("but the transcript says");
    await advance((await current()).i.id);
    expect((await current()).feedback?.bias_check).toMatchObject({ compared: "transcript", flags: [] });
    expect(calls("check")).toHaveLength(3);
  });

  it("hides the old summary while new evidence is being read", async () => {
    await startsIn(-50);
    await send();
    const { i, decision_summary } = await current();
    expect(decision_summary).toBeTruthy();
    claude.analysis = { summary: "s", topics: [], open_questions: [], addressed_to_ai: false };
    await saveNotes(db, i.id, real(), "pasted");
    expect((await current()).decision_summary).toBeNull();
    await advance(i.id);
    expect((await current()).decision_summary).toBeTruthy();
    expect(calls("summary").at(-1)![0].prompt).toContain(", transcript");
  });

  it("asks once about a kept passage, and only for the new one after an edit", async () => {
    await startsIn(-50);
    await send("Good at SQL. He is young and energetic.");
    const { i } = await current();
    const both = "Good at SQL. He is young and energetic. She has two kids.";
    expect(await settleFeedback(db, i.interviewer_token, { notes: both, reason: "I meant motivated" })).toMatchObject({ final: false });
    expect(await page()).toContain("look at one passage again");
    expect(await settleFeedback(db, i.interviewer_token, { notes: both, reason: "They said so" })).toMatchObject({ final: true });
    expect(await current()).toMatchObject({ feedback: { kept_reason: "I meant motivated / They said so", original_notes: "Good at SQL. He is young and energetic." } });
    expect(fairNotes(await current())).toBe("Good at SQL. [left out] [left out]");
  });

  it("does not let a longer personal remark hide behind the one that was kept", async () => {
    await startsIn(-50);
    await send("Good at SQL. She is pregnant.");
    const { i } = await current();
    const notes = "Good at SQL. She is pregnant and her strong accent is a problem.";
    expect(await settleFeedback(db, i.interviewer_token, { notes, reason: "Relevant for the start date" })).toMatchObject({ final: false });
    expect(await settleFeedback(db, i.interviewer_token, { notes, reason: "Same" })).toMatchObject({ final: true });
    expect(fairNotes(await current())).toBe("Good at SQL. [left out]");
  });

  it("does not bring back a comparison with a transcript that was withdrawn while Claude was reading", async () => {
    await recorded();
    await startsIn(-50);
    await saveNotes(db, (await current()).i.id, real(), "fireflies");
    await send("Good at SQL. He is young and energetic.");
    const { i } = await current();
    const contradiction = { kind: "contradicted", quote: "Has never used SQL", concern: "c", suggestion: "s", transcript_quote: "I write joins most days" };
    const answer = generateObject.getMockImplementation()!;
    generateObject.mockImplementationOnce(async (input) => {
      await setRecording(db, i.id, false);
      claude.check = { summary: "", flags: [contradiction] };
      return answer(input);
    });
    await expect(settleFeedback(db, i.interviewer_token, { notes: "Has never used SQL, sadly for us.", reason: "" })).rejects.toThrow("Something changed");
    expect(JSON.stringify((await current()).feedback?.bias_check)).not.toContain("I write joins");
  });

  it("never saves the analysis of an old transcript against its correction", async () => {
    await startsIn(-50);
    const { i } = await current();
    await saveNotes(db, i.id, real(), "pasted");
    const answer = generateObject.getMockImplementation()!;
    generateObject.mockImplementationOnce(async (input) => {
      await saveNotes(db, i.id, real("Rachel Stone: SQL?\nSam: Never used it."), "pasted");
      claude.analysis = { summary: "Old.", topics: [], open_questions: [], addressed_to_ai: false };
      return answer(input);
    });
    await advance(i.id);
    expect((await current()).transcript?.analysis).toBeNull();
    claude.analysis = { summary: "New.", topics: [], open_questions: [], addressed_to_ai: false };
    await advance(i.id);
    expect((await current()).transcript?.analysis?.summary).toBe("New.");
    expect(calls("analysis").at(-1)![0].prompt).toContain("Never used it");
  });

  it("leaves a sample analysis of a real transcript out, and replaces it once there is a key", async () => {
    await startsIn(-50);
    await saveNotes(db, (await current()).i.id, real(), "pasted");
    await send();
    expect((await current()).transcript?.analysis?.is_mock).toBe(true);
    expect(await panel()).not.toContain("the transcript does not show them");
    expect(calls("summary")[0][0].prompt).not.toContain(", transcript");
    vi.stubEnv("ANTHROPIC_API_KEY", "key");
    claude.analysis = { summary: "Real.", topics: [], open_questions: [], addressed_to_ai: false };
    await advance((await current()).i.id);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect((await current()).transcript?.analysis?.is_mock).toBe(false);
  });

  it("shows the sample and the failure when Fireflies never delivers", async () => {
    await recorded();
    await startsIn(-50);
    await send();
    expect((await current()).transcript).toBeNull();
    await db.query("update interview_steps set tries = $1 where step = 'notes'", [limits.notesTries]);
    await advance((await current()).i.id);
    expect((await current()).transcript?.is_mock).toBe(true);
    expect(await panel()).toContain("Fireflies did not deliver a transcript.");
    fetchNotes.mockResolvedValue(real());
    await saveNotes(db, (await current()).i.id, real(), "fireflies");
    expect((await current()).transcript?.is_mock).toBe(false);
  });

  it("falls back to the word list when Claude is down, and says so", async () => {
    claude.check = new Error("down");
    await startsIn(-50);
    await send("Good at SQL, but she is pregnant.");
    expect((await current()).feedback?.bias_check).toMatchObject({ words_only: true, flags: [{ kind: "personal" }] });
    expect(await page()).toContain("Claude was not available");
  });

  it("still shows plain disagreements when the summary fails", async () => {
    claude.summary = new Error("down");
    await db.query("update screenings set score = 90, threshold = 60 where application_id = $1", [app(5)]);
    await startsIn(-50);
    await send(GOOD, "no_hire");
    const html = await panel();
    expect(html).toContain("above the threshold of 60");
    expect(html).toContain("The summary could not be written.");
  });
});

describe("other ways an interview ends", () => {
  it("tells the recruiter when it did not take place, and stops asking", async () => {
    const { i } = await startsIn(-50);
    await reportNotHeld(db, i.interviewer_token, "Nobody joined");
    await runInterviewJobs();
    const round = await current();
    expect(round.i.status).toBe("confirmed"); // Does not count as a finished round.
    expect(round.i.attention).toContain("Nobody joined");
    expect(await mails("ask")).toHaveLength(0);
    // A mistake can be corrected.
    await submitFeedback(db, i.interviewer_token, { recommendation: "hire", notes: GOOD });
    expect(await current()).toMatchObject({ i: { status: "completed", attention: null }, not_held_at: null });
  });

  it("can be finished by a recruiter without feedback, which the summary shows first", async () => {
    const { i } = await startsIn(-50);
    claude.summary = { headline: "h", disagreements: [], for: [], against: [], open_questions: [], action: "offer", action_reason: "r" };
    await finishWithoutFeedback(db, i.id, "Rachel is on leave");
    await advance(i.id);
    expect((await current()).decision_summary?.action).toBe("discuss");
    expect(await panel()).toContain("There is no feedback from");
  });

  it("does nothing more after a rejection", async () => {
    const { i } = await startsIn(-50);
    await transition(db, { applicationId: app(5), to: "rejected", actor: { type: "human", name: "Admin" }, reason: "x" });
    await runInterviewJobs();
    expect(await mails("ask")).toHaveLength(0);
    await expect(submitFeedback(db, i.interviewer_token, { recommendation: "hire", notes: GOOD })).rejects.toThrow("closed");
  });

  it("waits for a recruiter before round 2 when the evidence disagrees, and says why", async () => {
    await db.query("update jobs set interview_rounds = 2 where id = (select job_id from applications where id = $1)", [app(5)]);
    await db.query("update screenings set score = 90, threshold = 60 where application_id = $1", [app(5)]);
    const { i } = await startsIn(-50);
    claude.summary = { headline: "h", disagreements: [], for: [], against: [], open_questions: [], action: "discuss", action_reason: "SQL is disputed." };
    await submitFeedback(db, i.interviewer_token, { recommendation: "hire", notes: GOOD });
    await advance(i.id);
    expect(await db.query("select 1 from interviews where application_id = $1 and round = 2", [app(5)])).toHaveLength(0);
    expect(await panel()).toMatch(/Next round on hold[\s\S]*SQL is disputed[\s\S]*Send interview times/);
  });

  it("waits with round 2's summary until round 1's feedback is final", async () => {
    const { i } = await startsIn(-50);
    await submitFeedback(db, i.interviewer_token, { recommendation: "unsure", notes: "Good at SQL. He is young and energetic." });
    await advance(i.id);
    const [two] = await db.query<{ id: string }>(
      `insert into interviews (application_id, interviewer_id, round, status, candidate_token, interviewer_token)
       values ($1, $2, 2, 'completed', 'c2', 'i2') returning id`, [i.application_id, i.interviewer_id]);
    await submitFeedback(db, "i2", { recommendation: "hire", notes: GOOD });
    await advance(two.id);
    expect(calls("summary")).toHaveLength(0);
    expect(await panel()).toMatch(/Waiting for [\w ]+ to edit or keep/);
    await settleFeedback(db, i.interviewer_token, { notes: "Good at SQL, with clear examples.", reason: "" });
    await advance(two.id);
    expect((await loadRound(db, two.id))!.decision_summary).toBeTruthy();
  });

  it("drops the summaries of later rounds when an earlier round changes", async () => {
    const { i } = await startsIn(-50);
    await db.query(
      `insert into interviews (application_id, interviewer_id, round, status, candidate_token, interviewer_token, decision_summary)
       values ($1, $2, 2, 'completed', 'c2', 'i2', '{}')`, [i.application_id, i.interviewer_id]);
    await dropSummary(db, i.id);
    expect(await db.query("select 1 from interviews where decision_summary is not null")).toHaveLength(0);
  });

  it.each([["hire", 1], ["unsure", 0]])("after %s, starts the next round by itself: %i", async (recommendation, started) => {
    await db.query("update jobs set interview_rounds = 2 where id = (select job_id from applications where id = $1)", [app(5)]);
    const { i } = await startsIn(-50);
    await submitFeedback(db, i.interviewer_token, { recommendation, notes: GOOD });
    await advance(i.id);
    expect(await db.query("select 1 from interviews where application_id = $1 and round = 2", [app(5)])).toHaveLength(started);
  });
});

describe("each round builds on the ones before it", () => {
  const topic = (title: string, question: string) => ({ title, question, topic: "requirement", about: "", listen_for: "" });
  const shown = (title: string, evidence: string, more = {}) => ({ topic: title, evidence, quote: null, note: "", ...more });
  /** Round 1 is over, with a real transcript. Round 2 is booked for later. */
  async function twoRounds({ notes = "Clear about their work. Not sure they talked to the users.", rounds = 3 } = {}) {
    await db.query("update jobs set interview_rounds = $2 where id = (select job_id from applications where id = $1)", [app(5), rounds]);
    const { i } = await startsIn(-50);
    await db.query("update interviews set guide = $2 where id = $1", [i.id, JSON.stringify({ model: "m", is_mock: false, questions: [topic("SQL", "Planned question?"), topic("Leading", "Whom did you lead?"), topic("Writing", "What do you write?")] })]);
    await saveNotes(db, i.id, real(), "fireflies");
    claude.analysis = { summary: "s", open_questions: ["Who used the tool?"], addressed_to_ai: false, topics: [
      { id: "T1", evidence: "strong", covered: "enough", asked: "Do you know SQL?", quote: "I write joins most days", note: "Daily" },
      { id: "T2", evidence: "not_asked", covered: "no", asked: null, quote: null, note: "" }, { id: "T3", evidence: "none", covered: "enough", asked: "Do you know SQL?", quote: null, note: "" }] };
    const [two] = await db.query<{ id: string }>(
      `insert into interviews (application_id, interviewer_id, round, status, candidate_token, interviewer_token)
       values ($1, $2, 2, 'confirmed', 'c2', 'i2') returning id`, [i.application_id, i.interviewer_id]);
    await db.query("insert into interview_slots (interview_id, interviewer_id, starts_at, ends_at, status) values ($1, $2, now() + interval '3 days', now() + interval '3 days 45 minutes', 'confirmed')", [two.id, i.interviewer_id]);
    const finish = async () => { await submitFeedback(db, i.interviewer_token, { recommendation: "hire", notes, topics: [{ topic: "SQL", stars: 4, note: "" }] }); await advance(i.id); };
    return { i, two: two.id, finish };
  }

  it("gives the next plan the questions and answers, and never what the earlier interviewer thought", async () => {
    const { two, finish } = await twoRounds();
    await finish();
    await advance(two);
    const { system, prompt } = calls("guide").at(-1)![0];
    for (const text of ["Do you know SQL?", "I write joins most days", "Who used the tool?", "Not asked in the recruiter screen: Leading", "Left open in the recruiter screen: Writing", "product design and skills interview", "How they would solve a realistic problem"])
      expect(prompt).toContain(text);
    expect(prompt).not.toContain("Why this role interests them");
    expect(system).toContain("Never reveal");
    const html = await page();
    expect(html).toMatch(/This round:[\s\S]*scope, design/);
    // The author's name is there as this round's interviewer too, so it is the opinion that is looked for.
    for (const text of [prompt, html]) expect(text).not.toMatch(/Not sure they talked|Clear about their work|"stars"|\d of 5|feedback on the|>Yes<|Strong yes/);
    expect(html).not.toMatch(/Earlier interviews<|I write joins most days/);
    // The same while they write their own review.
    await db.query("update interview_slots set starts_at = now() - interval '3 minutes', ends_at = now() + interval '40 minutes' where interview_id = $1", [two]);
    expect(await page()).not.toMatch(/Earlier interviews<|Not sure they talked|I write joins most days/);
  });

  it("suggests what the last interview left out, and drafts nothing again for feedback alone", async () => {
    const { i, two, finish } = await twoRounds();
    await finish();
    const facts = (await contextOf(db, (await loadRound(db, two))!)).facts.filter((f) => f.topic === "open").map((f) => f.text);
    expect(facts).toEqual(["Who used the tool?", "Not asked in the recruiter screen: Leading", "Left open in the recruiter screen: Writing"]);
    await advance(two);
    const drafts = calls("guide").length;
    await dropSummary(db, i.id);
    await advance(two);
    expect(calls("guide")).toHaveLength(drafts);
  });

  it("drafts the next plan again when an earlier transcript changes, unless it was edited or emailed", async () => {
    const { two, finish } = await twoRounds();
    await advance(two);
    expect(calls("guide")).toHaveLength(1);
    expect(calls("guide")[0][0].prompt).not.toContain("earlier_interviews");
    await finish();
    await advance(two);
    expect(calls("guide")).toHaveLength(2);
    expect(calls("guide")[1][0].prompt).toContain("earlier_interviews");
    await advance(two);
    expect(calls("guide")).toHaveLength(2);
    const [first] = await roundsOf(db, app(5));
    await savePlan(db, "i2", { plan: JSON.stringify([topic("Mine", "My question?")]), forEveryone: false });
    await transcriptChanged(db, first.i.id);
    await advance(two);
    expect(calls("guide")).toHaveLength(2);
    await db.query("update interviews set guide = guide - 'edited_at' where id = $1", [two]);
    await db.query("insert into interview_steps (interview_id, step, tries, tried_at, done_at) values ($1, 'guide_email', 1, now(), now())", [two]);
    await transcriptChanged(db, first.i.id);
    await advance(two);
    expect(calls("guide")).toHaveLength(2);
  });

  it("waits with the email until an outdated plan is replaced, and says so when that fails", async () => {
    const { i, two } = await twoRounds();
    await advance(two);
    const emailed = () => db.query("select 1 from messages where dedupe_key = $1", [`interview-guide:${two}`]);
    await db.query("update interview_slots set starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' where interview_id = $1", [two]);
    await transcriptChanged(db, i.id);
    expect(await page()).toContain("Claude is updating this plan");
    claude.guide = new Error("overloaded");
    for (let n = 0; n < 2; n++) {
      await advance(two);
      expect(await emailed()).toHaveLength(0);
      await db.query("update interview_steps set tried_at = now() - interval '1 hour' where step = 'guide'");
    }
    // The last try failed too. The interviewer still needs a plan, and sees what it lacks.
    await advance(two);
    expect(await emailed()).toHaveLength(1);
    expect(await page()).toContain("could not update this plan");
    // The review form uses the same questions.
    await db.query("update interview_slots set starts_at = now() - interval '3 minutes', ends_at = now() + interval '40 minutes' where interview_id = $1", [two]);
    expect(await page()).toContain("could not update this plan");
  });

  it("never carries one candidate's project into the plan for the next", async () => {
    const { i, two, finish } = await twoRounds();
    await finish();
    const job = await jobOf(db, app(5));
    claude.guide = { questions: [
      { about: "M1", title: "Invoice assistant", question: "How would you extend the invoice assistant for Acme?", listen_for: "x" },
      ...job.requirements.slice(0, 3).map((_, n) => ({ about: `R${n + 1}`, title: `Acme ${n}`, question: "How did you test the Acme assistant?", listen_for: "x" })),
    ] };
    await advance(two);
    const drafted = (await loadRound(db, two))!.guide!.questions;
    expect(drafted.length).toBeGreaterThanOrEqual(4);
    await expect(savePlan(db, "i2", { plan: JSON.stringify(drafted), forEveryone: true })).rejects.toThrow("only about this candidate");
    // A page that was opened before the mark existed does not send it.
    const unmarked = drafted.map((q) => ({ ...q, from_earlier: undefined }));
    await expect(savePlan(db, "i2", { plan: JSON.stringify(unmarked), forEveryone: true })).rejects.toThrow("only about this candidate");
    // Changing a word does not make it general. A topic that the interviewer adds is.
    await savePlan(db, "i2", { plan: JSON.stringify([{ ...drafted[0], title: "Changed" }, { ...topic("Testing", "How do you test?"), topic: "own" }]), forEveryone: true });
    const [{ questions }] = await db.query<{ questions: Question[] }>("select questions from interview_templates where round = 2");
    expect(questions.map(({ title }) => title)).toEqual(["Testing"]);
    expect(i.round).toBe(1);
    // A plan from before the mark: nobody knows where its questions came from.
    await db.query("update interviews set guide = $2 where id = $1", [two, JSON.stringify({ questions: unmarked, model: "m", is_mock: false })]);
    await expect(savePlan(db, "i2", { plan: JSON.stringify(unmarked), forEveryone: true })).rejects.toThrow("only about this candidate");
  });

  it("names only the topic in the sample questions", async () => {
    const past = { round: 1, name: "Recruiter Screen", topics: [{ topic: "SQL", question: "", shown: "none" as const, answer: null, note: "Thin", planned: true }], open_questions: [] };
    const job = await jobOf(db, app(5));
    const facts = factsFor(job, { screening: null, research: null }, [past], 2);
    const { questions } = await writeGuide(job, facts, { round: 2, earlier: [past] });
    const asked = questions.map(({ title, question }) => `${title} ${question}`).join("\n");
    expect(asked).toContain("SQL");
    expect(asked).not.toMatch(/left open|thin|recruiter screen/i);
  });

  it("uses the sample transcript of a made-up interview, marks it for people and does not tell Claude", async () => {
    const { i, two, finish } = await twoRounds();
    await finish();
    const label = /Who used the tool\?/;
    const mocked = /Mocked<\/span><p>Who used the tool\?/;
    await db.query("update interviews set guide = $2 where id = $1", [two, JSON.stringify({ questions: [topic("Mine", "My question?")], model: "m", is_mock: false })]);
    expect(await page()).toMatch(label);
    expect(await page()).not.toMatch(mocked);
    // A stand-in for a real interview is another conversation, so nothing is taken from it.
    await db.query("update transcripts set is_mock = true where interview_id = $1", [i.id]);
    expect(await page()).not.toMatch(label);
    await db.query("update feedback set bias_check = $2 where interview_id = $1", [i.id, JSON.stringify({ flags: [], model: "sample", is_mock: true, summary: "", compared: "nothing" })]);
    expect(await page()).toMatch(mocked);
    expect(renderToStaticMarkup((await roundCards(app(5)))[1])).toMatch(/Review by [\s\S]{0,60}<span[^>]*>Mocked<\/span>/);
    const own = (await loadRound(db, i.id))!;
    expect(renderToStaticMarkup(createElement(InterviewerPage, { round: own, ...(await contextOf(db, own)) }))).toMatch(/Your review <span[^>]*>Mocked<\/span>/);
    await transcriptChanged(db, i.id);
    await advance(two);
    expect(calls("guide").at(-1)![0].prompt).toContain("Who used the tool?");
    expect(calls("guide").at(-1)![0].prompt).not.toMatch(/is_mock|sample/i);
  });

  it("leaves out samples, plans that nobody knows were asked, and topics that a later round settled", async () => {
    const past = (n: number, analysis: object | null, more = {}) => ({
      i: { round: n, interviewer_name: `P${n}` }, guide: { questions: [topic("SQL", "Planned?")] }, feedback: null, transcript: analysis && { is_mock: false, analysis }, ...more,
    }) as unknown as Round;
    const said = (evidence: string) => ({ open_questions: [], topics: [shown("SQL", evidence)] });
    expect(earlierThan([past(1, null)], 2)).toEqual([]);
    expect(earlierThan([past(1, null, { transcript: { is_mock: true, analysis: said("strong") } })], 2)).toEqual([]);
    expect(leftOpen(earlierThan([past(1, said("none"))], 2))).toEqual([{ text: "Left open in the recruiter screen: SQL" }]);
    // Nobody planned topics, so they are the job's requirements. Those are on the list anyway.
    expect(leftOpen(earlierThan([past(1, { ...said("not_asked"), open_questions: ["Which tools?"] }, { guide: null })], 2))).toEqual([{ text: "Which tools?" }]);
    expect(leftOpen(earlierThan([past(1, said("none")), past(2, said("strong"))], 3))).toEqual([]);
    expect(earlierThan([past(2, said("none"))], 2)).toEqual([]);
  });

  it("never suggests an offer while more interviews are planned", async () => {
    const { finish } = await twoRounds();
    claude.summary = { headline: "h", disagreements: [], for: [], against: [], open_questions: [], action: "offer", action_reason: "Ready." };
    await finish();
    const [one] = await roundsOf(db, app(5));
    expect(one.decision_summary).toMatchObject({ action: "another_interview", stage: { round: 1, rounds: 3 } });
    expect(actionLabel(one.decision_summary!)).toBe("Go on to the technical interview");
    expect(await panel()).not.toContain("Ready.");
    const { prompt } = calls("summary").at(-1)![0];
    expect(prompt).toMatch(/after interview 1 of 3[\s\S]*Still planned:\n- Technical Interview[\s\S]*- Final Interview/);
    expect(actionLabel({ action: "another_interview", stage: { round: 3, rounds: 3 } })).toBe("Hold another interview");
    expect(actionLabel({ action: "another_interview" })).toBe("Hold another interview"); // Written before stages were saved.
  });
});

describe("the summary by stage", () => {
  const point = (text: string, ...sources: string[]) => ({ text, sources });

  it("reads the stage and the kind of source from a label", () => {
    expect(readLabel("Resume gap")).toMatchObject({ round: 0, kind: "resume" });
    expect(readLabel("Research")).toMatchObject({ round: 0, kind: "online" });
    expect(readLabel("Technical Interview, transcript")).toMatchObject({ round: 2, kind: "transcript" });
    expect(readLabel("Interview Round 4, Marcus Lee")).toMatchObject({ round: 4, kind: "person" });
    expect(readLabel("Interview Round 7, transcript")).toMatchObject({ round: 7, kind: "transcript" });
    expect([0, 1, 4, 9].map(stageName)).toEqual(["Resume", "First interview", "Fourth interview", "Interview 9"]);
  });

  it("puts each point once, under the latest stage that shows it", () => {
    const stages = pointsByStage({
      for: [point("Builds tools", "Resume strength", "Recruiter Screen, transcript"), point("Ships fast", "Final Interview, Marcus Lee")],
      against: [point("No SQL", "Resume gap")],
    }, [1, 2, 3]);
    expect(stages.map(({ round, points }) => [round, points.map((p) => `${p.for ? "+" : "-"}${p.text}`)]))
      .toEqual([[0, ["-No SQL"]], [1, ["+Builds tools"]], [2, []], [3, ["+Ships fast"]]]);
    expect(stages[1].points[0].sources.map(({ kind }) => kind)).toEqual(["resume", "transcript"]);
    expect(pointsByStage(null, [1])).toEqual([{ round: 1, points: [] }]);
  });
});

describe("an interview that is being arranged", () => {
  const settings = (rounds: number) => db.query("update jobs set interview_rounds = $2 where id = (select job_id from applications where id = $1)", [app(5), rounds]);
  const unbook = (status = "awaiting_candidate") => db.query("update interviews set status = $1", [status]);
  const only = async () => (await db.query<{ guide: { questions: Question[] } | null }>("select guide from interviews"))[0];
  const card = async (round: number) => renderToStaticMarkup((await roundCards(app(5)))[round]);

  it("has its questions before a time is chosen, also while the candidate is Shortlisted", async () => {
    for (const status of ["awaiting_candidate", "awaiting_interviewer"]) {
      await unbook(status);
      await db.query("update applications set status = 'shortlisted' where id = $1", [app(5)]);
      await db.query("update interviews set guide = null");
      await db.query("delete from interview_steps");
      expect(await card(1)).toContain("Claude is drafting the questions");
      await runInterviewJobs();
      await runInterviewJobs();
      expect((await only()).guide!.questions.length).toBeGreaterThanOrEqual(4);
      expect(await card(1)).toMatch(/Suggested questions[\s\S]*<ol/);
    }
    expect(calls("guide")).toHaveLength(2);
    // Nothing goes to the interviewer before there is a booking.
    expect(await mails("guide")).toHaveLength(0);
  });

  it("keeps the same questions when it is booked, and emails them then", async () => {
    await unbook();
    await runInterviewJobs();
    const { guide } = await only();
    await unbook("confirmed");
    await startsIn(600);
    await runInterviewJobs();
    expect((await only()).guide).toEqual(guide);
    expect(calls("guide")).toHaveLength(1);
    expect(await mails("guide")).toHaveLength(1);
  });

  it("waits for research that is still running, but not for one that is stuck", async () => {
    await unbook();
    await db.query("insert into research_profiles (application_id, result, model) values ($1, '{\"state\": \"running\"}', 'none')", [app(5)]);
    await runInterviewJobs();
    expect(calls("guide")).toHaveLength(0);
    await db.query("update research_profiles set created_at = now() - interval '1 hour'");
    await runInterviewJobs();
    expect(calls("guide")).toHaveLength(1);
  });

  it("drafts nothing after a rejection, and says when Claude fails", async () => {
    await unbook();
    claude.guide = new Error("overloaded");
    await runInterviewJobs();
    expect(await card(1)).toMatch(/could not be drafted[\s\S]*Try again/);
    await db.query("delete from interview_steps");
    await db.query("update applications set status = 'rejected' where id = $1", [app(5)]);
    await runInterviewJobs();
    expect(calls("guide")).toHaveLength(1);
  });

  it("is drafted again when an earlier transcript changes", async () => {
    await settings(3);
    const { i } = await startsIn(-50);
    await submitFeedback(db, i.interviewer_token, { recommendation: "hire", notes: GOOD });
    await advance(i.id); // Round 1 is settled first, because its checks change what the questions build on.
    const two = (await openInterview(db, app(5)))!;
    const drafted = async () => { const before = calls("guide").length; await runInterviewJobs(); return calls("guide").length - before; };
    expect([await drafted(), await drafted()]).toEqual([1, 0]);
    await transcriptChanged(db, i.id);
    expect((await loadRound(db, two))!.guide).toMatchObject({ outdated: true });
    expect(await card(2)).toMatch(/Claude is updating these questions[\s\S]*<ol/);
    expect([await drafted(), await drafted()]).toEqual([1, 0]);
    expect((await loadRound(db, two))!.guide).not.toHaveProperty("outdated");
    expect(await card(2)).not.toContain("updating");
  });

  it("adds an extra interview only when a person asks, with the last interviewer", async () => {
    await settings(1);
    const { i } = await startsIn(-50);
    claude.summary = { headline: "h", disagreements: [{ text: "Ownership is disputed.", sources: ["S1", "S2"] }], for: [], against: [], open_questions: ["Who ran it?"], action: "another_interview", action_reason: "Depth is unclear." };
    await submitFeedback(db, i.interviewer_token, { recommendation: "hire", notes: GOOD });
    await advance(i.id);
    expect(await panel()).toMatch(/Ownership is disputed\.<\/p>[\s\S]{0,120}aria-label="From: Resume/); // A disagreement shows its sources.
    expect(await panel()).toMatch(/Hold another interview[\s\S]*Depth is unclear[\s\S]*Send [^<]*&#x27;s times/);
    expect(await openInterview(db, app(5))).toBeNull();
    // The interviewer of the job is someone else by now.
    const [other] = await db.query<{ id: string }>("insert into interviewers (name, email) values ('Other Person', 'other@example.com') returning id");
    await db.query("update jobs set interviewer_id = $1", [other.id]);
    expect(await openInterview(db, app(5), { extraAfter: other.id })).toBeNull();
    // Pressed twice at once.
    const [extra, again] = await Promise.all([1, 2].map(() => openInterview(db, app(5), { extraAfter: i.id })));
    expect(extra).toBe(again);
    expect((await loadRound(db, extra!))!.i).toMatchObject({ round: 2, interviewer_id: i.interviewer_id, status: "awaiting_candidate" });
    expect(await panel()).not.toMatch(/Send [^<]*&#x27;s times/);
    await advance(extra!);
    // There is no transcript, and what the interviewer wrote is never passed on.
    expect(calls("guide").at(-1)![0].prompt).not.toContain(GOOD);
    // The extra round is over and Claude suggests an offer. A page from before that still has the button.
    await db.query("update interviews set status = 'completed', decision_summary = '{\"action\": \"offer\"}' where id = $1", [extra]);
    for (const extraAfter of [i.id, extra!]) expect(await openInterview(db, app(5), { extraAfter })).toBeNull();
    // Cancelled: the button is back.
    await db.query("update interviews set status = 'cancelled' where id = $1", [extra]);
    expect(await panel()).toMatch(/Send [^<]*&#x27;s times/);
    await db.query("update applications set status = 'rejected' where id = $1", [app(5)]);
    await beginScheduling(app(5), { extraAfter: i.id });
    expect(await db.query("select 1 from interviews where status = 'awaiting_candidate'")).toHaveLength(0);
  });
});

describe("plain disagreements", () => {
  const round = (n: number, recommendation: string | null, evidence: "strong" | "none" | "not_asked" = "strong", ratings: { topic: string; stars: number }[] = []) => ({
    i: { round: n, status: "completed", interviewer_name: "Rachel" },
    feedback: recommendation && { author: `P${n}`, recommendation, ratings, notes: "Has no SQL", bias_check: null },
    transcript: { analysis: { topics: [{ topic: "SQL.", evidence }, { topic: "Go", evidence: "not_asked" }] } },
  }) as unknown as Round;
  const none = { screening: null, research: null };
  const plain = (...input: Parameters<typeof plainDisagreements>) => plainDisagreements(...input).map((d) => d.text);

  it("compares interviewers with each other and with the transcript", () => {
    expect(plain([round(1, "hire")], none)).toEqual([]);
    const byMany = (...authors: string[]) => plain(authors.map((author, n) => { const r = round(n + 1, n ? "no_hire" : "hire"); return { ...r, feedback: { ...r.feedback, author } } as Round; }), none)[0];
    expect(byMany("Dana Ellis", "Marcus Lee")).toMatch(/^The interviewers disagree: Dana Ellis .*, Marcus Lee /);
    expect(byMany("Marcus Lee", "Marcus Lee")).toMatch(/^The answers differ between rounds: Marcus Lee \(Recruiter Screen\) .*, Marcus Lee \(Technical Interview\) /);
    expect(plain([round(1, "hire", "none")], none)).toEqual([expect.stringMatching(/does not show them: SQL\.$/)]);
    expect(plain([{ ...round(1, "hire", "none"), transcript: { ...round(1, null, "none").transcript, is_mock: true } } as Round], none)).toEqual([]);
    // Never asked is not a point against anyone.
    expect(plain([round(1, "hire", "not_asked")], none)).toEqual([]);
    // Covered in another round is enough.
    expect(plain([round(1, "hire", "none"), round(2, "hire")], none)).toEqual([]);
    expect(plain([round(1, null)], none)[0]).toContain("no feedback");
    // The stars have to fit the transcript.
    expect(plain([round(1, "unsure", "none", [{ topic: "SQL.", stars: 5 }])], none)[0]).toContain("does not show it");
    expect(plain([round(1, "unsure", "strong", [{ topic: "SQL.", stars: 1 }])], none)[0]).toContain("strong evidence");
    expect(plain([round(1, "unsure", "strong", [{ topic: "SQL.", stars: 5 }, { topic: "Go", stars: 5 }])], none)).toEqual([expect.stringContaining("does not come up")]);
    expect(plain([round(1, "unsure", "strong", [{ topic: "SQL.", stars: 4 }, { topic: "Go", stars: 2 }])], none)).toEqual([]);
    // Something that was not shown yet does not stop the next round. A disagreement does.
    const summary = { action: "another_interview" as const, action_reason: "", disagreements: [], is_mock: false };
    const rounds = [round(1, "hire", "none")];
    expect(whyPaused(rounds, plainDisagreements(rounds, none), summary)).toBeNull();
    expect(whyPaused([], plainDisagreements([round(1, "hire"), round(2, "no_hire")], none), summary)).toContain("disagree");
    expect(whyPaused([], [], { ...summary, disagreements: [{ text: "Dates differ.", sources: [] }] })).toBe("Dates differ.");
    expect(whyPaused([], [], { ...summary, action: "discuss" })).toBeTruthy(); // Also without a reason.
    const uncompared = { ...round(1, "hire"), feedback: { bias_check: { compared: "nothing", flags: [] } } } as unknown as Round;
    expect(whyPaused([uncompared], [], summary)).toContain("could not be compared");
  });
});

it("claims a step for one run only, and does not repeat finished work", async () => {
  const { i } = await current();
  const work = vi.fn(async () => {});
  expect((await Promise.all([1, 2, 3].map(() => runStep(db, i.id, "guide", work)))).filter(Boolean)).toHaveLength(1);
  expect(work).toHaveBeenCalledTimes(1);
  expect(byWords("Solid answers about SQL.")).toEqual([]);
});

it("does not give up on a last try that is still running", () => {
  const steps = (error: string | null, minutes: number) =>
    ({ notes: { step: "notes", tries: limits.notesTries, tried_at: new Date(Date.now() - minutes * 60_000), done_at: null, error } }) as Steps;
  expect(givenUp(steps(null, 1), "notes")).toBe(false);
  expect(givenUp(steps(null, 11), "notes")).toBe(true); // The app stopped.
  expect(givenUp(steps("no", 1), "notes")).toBe(true);
});

it("throws away the result of an attempt whose input changed meanwhile", async () => {
  const { i } = await current();
  const saved: string[] = [];
  let release = () => {};
  const old = runStep(db, i.id, "summary", async () => {
    await new Promise<void>((done) => { release = done; });
    return async () => void saved.push("old");
  });
  await vi.waitFor(async () => expect((await current()).steps.summary).toBeTruthy());
  await dropSummary(db, i.id);
  expect(await runStep(db, i.id, "summary", async () => async () => void saved.push("new"))).toBe(true);
  release();
  expect(await old).toBe(false);
  expect(saved).toEqual(["new"]);
});

describe("asking the hiring manager for the offer", () => {
  /** Two finished rounds, the last one held by somebody else. The last yes is settled now. */
  async function finished({ strong = true } = {}) {
    await db.query("update jobs set interview_rounds = 2 where id = (select job_id from applications where id = $1)", [app(5)]);
    const first = (await current()).i;
    const [marcus] = await db.query<{ id: string }>(
      "insert into interviewers (id, name, email) values (gen_random_uuid(), 'Marcus Lee', 'marcus@example.com') returning id");
    await db.query("update interviews set status = 'completed' where id = $1", [first.id]);
    const [last] = await db.query<{ id: string }>(
      `insert into interviews (application_id, interviewer_id, round, status, candidate_token, interviewer_token)
       values ($1, $2, 2, 'completed', gen_random_uuid(), gen_random_uuid()) returning id`, [app(5), marcus.id]);
    for (const [interview, vote] of [[first.id, true], [last.id, strong]])
      await db.query(
        `insert into feedback (interview_id, author, recommendation, strong, notes, bias_check, settled_at)
         values ($1, 'Someone', 'hire', $2, 'Good answers.', '{"flags": [], "model": "sample"}', now())`, [interview, vote]);
    return { first: first.id, last: last.id };
  }
  const asked = () => db.query<{ recipient: string; status: string }>("select recipient, status from messages where dedupe_key like 'offer-terms:%' order by created_at");
  const offers = () => db.query<{ status: string }>("select status from offers where application_id = $1", [app(5)]);
  const again = () => db.query("update interview_steps set tried_at = now() - interval '1 hour' where step = 'offer_terms'");

  it("emails the last interviewer once, even when every round is checked at the same time", async () => {
    const { first, last } = await finished();
    await Promise.all([advance(first), advance(last), advance(last)]);
    await advance(last);
    expect(await asked()).toEqual([{ recipient: "marcus@example.com", status: "sent" }]);
    expect(await offers()).toEqual([{ status: "draft" }]);
    const board = async () => (await listCandidates()).rows.find((r) => r.id === app(5))!;
    expect(await board()).toMatchObject({ stage: "offer", status: "in_interview", asked: { name: "Marcus Lee", sent: true } });
    await db.query("update messages set status = 'failed' where dedupe_key like 'offer-terms:%'");
    expect((await board()).asked).toEqual({ name: "Marcus Lee", sent: false });
    await db.query("update offers set letter_text = 'Dear Sam' where application_id = $1", [app(5)]);
    expect((await board()).asked).toBeNull();
  });

  it("does nothing after a plain yes, or when a person already started or stopped the offer", async () => {
    const { last } = await finished({ strong: false });
    await advance(last);
    expect(await asked()).toEqual([]);
    await db.query("update feedback set strong = true");
    await db.query("insert into offers (application_id, status, terms, sign_token) values ($1, 'withdrawn', '{}', 'stopped')", [app(5)]);
    await advance(last);
    expect(await asked()).toEqual([]);
    expect(await offers()).toEqual([{ status: "withdrawn" }]);
  });

  it("asks again for a new last yes, when the stopped offer is older", async () => {
    const { last } = await finished();
    await db.query("insert into offers (application_id, status, terms, sign_token, created_at) values ($1, 'withdrawn', '{}', 'older', now() - interval '1 day')", [app(5)]);
    await advance(last);
    expect(await asked()).toHaveLength(1);
  });

  it("tries a failed email again, and stops when a person turned the link off", async () => {
    const { last } = await finished();
    const send = vi.spyOn(messages, "sendEmail").mockRejectedValue(new Error("Gmail is down"));
    await advance(last);
    expect(await asked()).toEqual([]);
    expect(await offers()).toHaveLength(1);
    send.mockRestore();
    await advance(last);
    expect(await asked()).toEqual([]); // still within the pause
    await again();
    await advance(last);
    expect(await asked()).toEqual([{ recipient: "marcus@example.com", status: "sent" }]);
    expect(await offers()).toHaveLength(1);

    await db.query("update interview_steps set done_at = null where step = 'offer_terms'");
    await db.query("update offers set status = 'withdrawn' where application_id = $1", [app(5)]);
    await again();
    await advance(last);
    expect(await asked()).toHaveLength(1);
  });
});
