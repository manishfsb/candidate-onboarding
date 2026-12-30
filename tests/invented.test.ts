import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfilePanel } from "@/features/dashboard/panel";
import { backgroundOf } from "@/features/interview/store";
import { inventedKind, inventResearch, projectName } from "@/features/screening/invented";
import { addInvented, choosePeople, plannedPeople, removeInvented } from "@/features/screening/load-invented";
import { ResearchPanel, ScreeningPanel } from "@/features/screening/panel";
import { loadSubject, researchApplication, type StoredResearch } from "@/features/screening/research";
import * as aiAdapter from "@/lib/adapters/ai";
import { migrate, openLocal, type Db } from "@/lib/db";
import { seedDemo } from "./helpers/demo";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/adapters/ai", async (original) => {
  const real = await original<typeof aiAdapter>();
  return { ...real, generateObject: vi.fn(real.generateObject), generateText: vi.fn(real.generateText) };
});

let db: Db;
const id = (n: number) => `00000000-0000-4000-8000-000000000${n}`;
const [PRIYA, OMAR, GRACE] = [203, 206, 205].map(id);
beforeAll(async () => {
  for (const key of ["ANTHROPIC_API_KEY", "DATABASE_URL"]) vi.stubEnv(key, "");
  db = await openLocal();
  await migrate(db);
  await seedDemo(db);
  vi.stubGlobal("__db", Promise.resolve(db));
});
beforeEach(async () => {
  vi.clearAllMocks();
  await db.query("delete from research_profiles");
});
const latest = async (n: string) => (await db.query<{ result: StoredResearch; is_mock: boolean }>("select result, is_mock from research_profiles where application_id = $1 order by id desc limit 1", [n]))[0];
const panel = async (n: string) => renderToStaticMarkup(await ResearchPanel({ applicationId: n })) + renderToStaticMarkup(await ProfilePanel({ applicationId: n }));

describe("invented profiles", () => {
  it("shows a match, a difference and nothing found, all marked as mocked and without links", async () => {
    for (const person of [PRIYA, OMAR, GRACE]) expect(await researchApplication(person)).toBe("done");
    const [match, difference, nothing] = await Promise.all([PRIYA, OMAR, GRACE].map(panel));
    for (const html of [match, difference, nothing]) {
      expect(html).toContain("Mocked</span>");
      expect(html).toContain("None of it is real.");
      expect(html).not.toContain("data-confirmed");
    }
    for (const text of ["are very likely theirs", "Mocked · None of it is real", "Cobalt Payments", "invoice-review", "Says the same as the resume", "example-org/toolkit"]) expect(match).toContain(text);
    expect(match).not.toContain("Worth asking about");
    for (const text of ["2 details on LinkedIn and GitHub differ from the resume", "Worth asking about", "payment-ledger", "This is a prototype that is not in use yet"]) expect(difference).toContain(text);
    expect(nothing).toContain("could not confirm any online profile");
    expect(nothing).not.toContain("No search was run");
  });

  it("never counts as confirmed, and never reaches the interview questions or the decision summary", async () => {
    await researchApplication(OMAR);
    expect((await latest(OMAR)).result.invented!.differences).toHaveLength(2);
    expect((await backgroundOf(db, OMAR)).research!.discrepancies).toEqual([]);
    expect(renderToStaticMarkup(await ProfilePanel({ applicationId: OMAR }))).not.toContain("data-confirmed");
  });

  it("moves the start of a job by a year when the resume has dates", async () => {
    const subject = await loadSubject(db, OMAR);
    const roles = [{ employer: "Trellis Bank", title: "Engineer", dates: "March 2021 - present" }];
    const { invented, profiles } = await inventResearch(subject, { ...subject.screening!, roles, achievements: [] }, "difference");
    expect(invented!.differences).toMatchObject([{ resume_says: "Engineer, Trellis Bank, March 2021 - present", online_says: "Engineer, Trellis Bank, March 2022 - present" }]);
    expect(profiles.at(-1)).toMatchObject({ platform: "github", confidence: "no_match" });
  });

  it("invents nothing for anybody else, and never asks the real Claude", async () => {
    expect(inventedKind("Sam Rivera")).toBeNull();
    expect(inventedKind("constructor")).toBeNull();
    expect(await researchApplication(id(204))).toBe("done");
    expect(await panel(id(204))).toContain("No search was run, because this is a mock.");
    vi.clearAllMocks();
    await addInvented(db, PRIYA, "match");
    expect(aiAdapter.generateObject).not.toHaveBeenCalled();
    expect(aiAdapter.generateText).not.toHaveBeenCalled();
  });

  it.each([
    ["Rebuilt a payment ledger with zero downtime", "payment ledger"],
    ["Automated invoice review, saving 30 hours a week", "invoice review"],
    ["Built a support triage tool that cut first-reply time", "support triage tool"],
    ["Managed 45 accounts with 98% renewal", null],
    ["Promoted", null],
  ])("takes a project name from %j", (text, name) => expect(projectName(text)).toBe(name));
});

describe("adding them to a database", () => {
  const real = { profiles: [], discrepancies: [], brief: "Priya fits. Nothing on the resume was confirmed online. Ask about SQL?" };

  it("covers real research without deleting it, keeps the written brief, and can be undone", async () => {
    await db.query("insert into research_profiles (application_id, result, model) values ($1, $2, 'claude-test')", [PRIYA, JSON.stringify(real)]);
    expect(await addInvented(db, PRIYA, "match")).toBe("added");
    expect(await addInvented(db, PRIYA, "match")).toBe("already there");
    expect(await latest(PRIYA)).toMatchObject({ is_mock: true, result: { brief: "Priya fits. Ask about SQL?" } });
    expect(renderToStaticMarkup(await ScreeningPanel({ applicationId: PRIYA }))).toContain("Priya fits. Ask about SQL?");
    expect(await removeInvented(db, PRIYA)).toBe(1);
    expect(await latest(PRIYA)).toMatchObject({ is_mock: false, result: real });
    expect(await removeInvented(db, PRIYA)).toBe(0);
  });

  it("refuses a name that could be the wrong person", async () => {
    const [grace, omar] = await plannedPeople(db);
    const twin = { ...grace, id: id(299), email: "other@example.com" };
    expect(choosePeople([grace, omar], ["Grace Kim", grace.id], true)).toEqual([grace]);
    expect(() => choosePeople([grace, twin], ["Grace Kim"], false)).toThrow(/Several applications[\s\S]*Nothing was changed/);
    expect(choosePeople([grace, twin], [twin.id], true)).toEqual([twin]);
    const researched = { ...omar, research: real, is_mock: false };
    expect(() => choosePeople([researched], ["Omar Haddad"], true)).toThrow("has real research");
    expect(choosePeople([researched], [omar.id], true)).toEqual([researched]);
    expect(() => choosePeople([grace], ["Sam Rivera"], true)).toThrow("Not in the list");
  });

  it("lists only people with a planned profile, and waits for running research", async () => {
    expect((await plannedPeople(db)).map(({ name, kind }) => [name, kind])).toEqual([["Grace Kim", "nothing"], ["Omar Haddad", "difference"], ["Priya Nair", "match"]]);
    await db.query("insert into research_profiles (application_id, result, model) values ($1, $2, 'none')", [OMAR, JSON.stringify({ ...real, state: "running" })]);
    expect(await addInvented(db, OMAR, "difference")).toBe("research is running");
    expect(await addInvented(db, id(201), "match")).toBe("not screened");
  });
});
