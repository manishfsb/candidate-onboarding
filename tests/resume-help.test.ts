import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as readDetails } from "@/app/api/resume/details/route";
import { POST as findMatches } from "@/app/api/resume/matches/route";
import { checkContact } from "@/features/portal/contact";
import { openJobDetails } from "@/features/portal/jobs";
import { placesOf } from "@/features/portal/places";
import { checkMatches, matchRoles, type Fit } from "@/features/portal/role-matches";
import { keepResume, newResume, resumeSession } from "@/features/portal/resume-session";
import { submissionLimits } from "@/features/portal/submission-limits";
import type { Resume } from "@/features/screening/resume";
import * as aiAdapter from "@/lib/adapters/ai";
import { config } from "@/lib/config";
import { migrate, openLocal, type Db } from "@/lib/db";
import { seed } from "@/lib/db/seed";
import { simplePdf } from "@/lib/db/simple-pdf";
import { simpleDocx } from "./helpers/docx";

vi.mock("@/lib/adapters/ai", async (original) => {
  const real = await original<typeof aiAdapter>();
  return { ...real, generateObject: vi.fn(real.generateObject) };
});
const generateObject = vi.mocked(aiAdapter.generateObject);
const real = await vi.importActual<typeof aiAdapter>("@/lib/adapters/ai");

let db: Db;
beforeAll(async () => {
  for (const key of ["ANTHROPIC_API_KEY", "DATABASE_URL", "SUPABASE_URL", "SUPABASE_SECRET_KEY"]) vi.stubEnv(key, "");
  db = await openLocal();
  await migrate(db);
  await seed(db);
  (globalThis as unknown as { __db: Promise<Db> }).__db = Promise.resolve(db);
});
beforeEach(() => {
  generateObject.mockReset().mockImplementation(real.generateObject);
});

const LINES = [
  "Taylor Example",
  "taylor@example.com | (555) 010-0142",
  "EXPERIENCE", "Brightwater Logistics (current)",
  "SKILLS", "Python, SQL, REST APIs",
];
const pdf = simplePdf(LINES);
const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const upload = (bytes: Buffer, name = "cv.pdf", type = "application/pdf", headers?: HeadersInit) => {
  const body = new FormData();
  body.set("resume", new File([new Uint8Array(bytes)], name, { type }));
  return new Request("http://localhost/api/resume/details", { method: "POST", body, headers });
};
const asText = (text: string, links: string[] = []): Resume => ({ kind: "text", text, links });
const nothing = { name_on_resume: null, email: null, phone: null, links: [] };

describe("checking contact details", () => {
  it("keeps details that are in the text, whatever their spacing or capitals", () => {
    const found = { name_on_resume: "Taylor Example", email: "Taylor@Example.com", phone: "+977 980 555 0142", links: [] };
    expect(checkContact(found, asText("TAYLOR  EXAMPLE\nTaylor@Example.com\n+977-980-555-0142"))).toEqual({
      fullName: "Taylor Example", email: "taylor@example.com", phone: "+977 980 555 0142",
    });
  });

  it("drops details that are not in the text or that the form would refuse", () => {
    const found = { name_on_resume: "Sam Rivera", email: "taylor@example.com", phone: "555 010 0142", links: [] };
    expect(checkContact(found, asText("Taylor Example, taylor at example dot com"))).toEqual({});
    expect(checkContact({ ...nothing, email: "not an address", phone: "on request" }, { kind: "pdf", pdf })).toEqual({});
  });

  it("turns any LinkedIn address into the form's format and ignores company pages", () => {
    const linkedin = (address: string) =>
      checkContact({ ...nothing, links: [{ site: "linkedin", address }] }, asText("x")).linkedin;
    for (const address of ["linkedin.com/in/taylor", "http://np.linkedin.com/in/taylor/en?trk=x", "in/taylor", "@taylor"])
      expect(linkedin(address)).toBe("https://www.linkedin.com/in/taylor");
    expect(linkedin("https://www.linkedin.com/company/niural")).toBeUndefined();
  });

  it("needs the phone number in one piece", () => {
    const phone = (text: string) => checkContact({ ...nothing, phone: "+1 415-555-0142" }, asText(text)).phone;
    expect(phone("Call +1 (415) 555 0142.")).toBe("+1 415-555-0142");
    expect(phone("Born 1. Room 415, 555 people, code 0142")).toBeUndefined();
    expect(phone("Order 914155550142")).toBeUndefined();
    const extension = (text: string, number: string) => checkContact({ ...nothing, phone: number }, asText(text)).phone;
    for (const number of ["(555) 010-0142 x12", "(555) 010-0142 ext. 12"]) expect(extension(`Phone: ${number}`, number)).toBe(number);
  });

  it("takes only links that Claude read as the candidate's own", () => {
    const links = ["https://www.linkedin.com/in/pat-reference", "https://github.com/employer", "https://github.com/taylor"];
    expect(checkContact(nothing, asText("x", links))).toEqual({});
    const own = [{ site: "linkedin" as const, address: "https://www.linkedin.com/in/taylor" }, { site: "github" as const, address: "https://github.com/taylor" }];
    expect(checkContact({ ...nothing, links: own }, asText("x", links))).toEqual({
      linkedin: "https://www.linkedin.com/in/taylor", portfolio: "https://github.com/taylor",
    });
    expect(checkContact({ ...nothing, links: [...own, { site: "other", address: "taylor.example.com" }] }, asText("x", links)).portfolio)
      .toBe("https://taylor.example.com");
  });
});

describe("the resume that is carried along", () => {
  const file = (name: string) => new File(["x"], name);

  it("is forgotten as soon as another file is chosen, also when that one cannot be read", () => {
    keepResume(newResume(), { file: file("taylor.pdf"), contact: { fullName: "Taylor" } });
    expect(resumeSession().contact).toEqual({ fullName: "Taylor" });
    newResume();
    expect(resumeSession()).toEqual({});
  });

  it("ignores a slow answer about an earlier file", () => {
    const first = newResume();
    const second = newResume();
    keepResume(second, { file: file("casey.pdf"), contact: { fullName: "Casey" } });
    keepResume(first, { file: file("taylor.pdf"), contact: { fullName: "Taylor" } });
    expect(resumeSession()).toMatchObject({ file: { name: "casey.pdf" }, contact: { fullName: "Casey" } });
  });
});

describe("filling in the form", () => {
  it.each([["PDF", upload(pdf)], ["DOCX", upload(simpleDocx(LINES), "cv.docx", docxMime)]])("reads a %s and saves nothing", async (_, request) => {
    const response = await readDetails(request);
    expect(await response.json()).toEqual({
      contact: { fullName: "Taylor Example", email: "taylor@example.com", phone: "(555) 010-0142" }, isMock: true,
    });
    expect(await db.query("select 1 from candidates")).toEqual([]);
  });

  it("explains bad files, other documents and failures without leaking the cause", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const errorOf = async (response: Response) => [response.status, (await response.json()).errors.resume];
    expect(await errorOf(await readDetails(upload(Buffer.from("hello"))))).toEqual([422, expect.stringMatching(/couldn’t read this file/)]);
    expect(generateObject).not.toHaveBeenCalled();
    generateObject.mockResolvedValueOnce({ data: { ...nothing, is_resume: false }, model: "x", isMock: false });
    expect(await errorOf(await readDetails(upload(pdf)))).toEqual([422, "This file doesn’t look like a résumé."]);
    generateObject.mockRejectedValueOnce(new Error("secret detail"));
    expect(await errorOf(await readDetails(upload(pdf)))).toEqual([503, "We can’t read résumés right now."]);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret detail");
  });

  it("limits reads apart from submissions", async () => {
    vi.stubEnv("VERCEL", "1");
    try {
      const attempt = () => readDetails(upload(Buffer.from("x"), "cv.pdf", "application/pdf", { "x-vercel-forwarded-for": "203.0.113.9" }));
      for (let i = 0; i < submissionLimits.attemptsPerIp; i++) expect((await attempt()).status).toBe(422);
      expect((await attempt()).status).toBe(429);
    } finally {
      vi.stubEnv("VERCEL", "");
    }
  });
});

describe("matching roles", () => {
  const facts = { Y1: "2 years of work in total, from the job dates", R1: "Analyst at Brightwater (2 years)", S1: "Lists the skill: SQL" };
  const match = (role: number, evidence: string[], fit: Fit = "strong") => ({ role, fit, gap: null, reasons: [{ asks: "D1", text: "You did this work.", evidence }] });

  it("compares the closest ten roles in full, without the name or contact details", async () => {
    const response = await findMatches(upload(pdf));
    const result = await response.json();
    expect(result).toMatchObject({ compared: 10, open: 33, isMock: true, contact: { email: "taylor@example.com" } });
    expect(result.matches).toHaveLength(config.roleMatching.showRoles);
    const [reading, comparison] = generateObject.mock.calls.map(([input]) => input);
    expect(reading.prompt).toContain("\n33. ");
    expect(comparison.prompt.match(/"role": /g)).toHaveLength(10);
    expect(comparison.prompt).not.toMatch(/Taylor|taylor@|010-0142/);
    expect(await db.query("select 1 from applications")).toEqual([]);
  });

  it("leaves out roles elsewhere before comparing, when a place is chosen", async () => {
    const ask = async (place: string) => {
      const body = new FormData();
      body.set("resume", new File([new Uint8Array(pdf)], "cv.pdf", { type: "application/pdf" }));
      body.set("place", place);
      return (await findMatches(new Request("http://localhost", { method: "POST", body }))).json();
    };
    const us = await ask("United States");
    expect(us).toMatchObject({ compared: 10, open: 12 });
    expect(us.matches.every((match: { job: { location: string } }) => /New York|San Francisco/.test(match.job.location))).toBe(true);
    expect(await ask("India")).toMatchObject({ compared: 5, open: 5 });
    expect(await ask("Atlantis")).toMatchObject({ compared: 0, open: 0, matches: [] });
  });

  it("reads places from the location of any job", () => {
    expect(placesOf("New York City (On-site)")).toEqual(["United States"]);
    expect(placesOf("San Francisco or New York City (On-site)")).toEqual(["United States"]);
    expect(placesOf("India or Nepal (On-site)")).toEqual(["India", "Nepal"]);
    expect(placesOf("Remote, US")).toEqual(["United States"]);
    expect(placesOf("Berlin (Hybrid)")).toEqual(["Berlin"]);
  });

  it("compares every role when there are ten or fewer, whatever the shortlist says", async () => {
    const jobs = (await openJobDetails()).slice(0, 4);
    generateObject.mockImplementationOnce(async (input) => {
      const answer = await real.generateObject(input);
      return { ...answer, data: { ...(answer.data as object), shortlist: [] } } as never;
    });
    expect(await matchRoles({ kind: "pdf", pdf }, jobs)).toMatchObject({ compared: 4, open: 4 });
  });

  it("ignores roles that do not exist and returns no match for an empty shortlist", async () => {
    const jobs = await openJobDetails();
    const shortlist = (numbers: number[]) => generateObject.mockImplementationOnce(async (input) => {
      const answer = await real.generateObject(input);
      return { ...answer, data: { ...(answer.data as object), shortlist: numbers } } as never;
    });
    shortlist([0, 99, 2, 2, -1]);
    expect(await matchRoles({ kind: "pdf", pdf }, jobs)).toMatchObject({ compared: 1 });
    shortlist([]);
    expect(await matchRoles({ kind: "pdf", pdf }, jobs)).toMatchObject({ compared: 0, matches: [] });
  });

  it("drops repeats, unknown roles and reasons without a real job, project or degree", async () => {
    const jobs = (await openJobDetails()).map((job) => ({ ...job, experience_level: "Any" }));
    const answer = { matches: [match(1, ["R1"], "good"), match(1, ["R1"]), match(99, ["R1"]), match(2, ["R7"]), match(3, ["S1", "Y1"]), match(4, ["R1", "R9"])] };
    expect(checkMatches(answer, jobs, facts, 2).map((row) => [row.job.id, row.fit, row.reasons[0].evidence])).toEqual([
      [jobs[3].id, "strong", [facts.R1]],
      [jobs[0].id, "good", [facts.R1]],
    ]);
  });

  it("drops a reason with a number that is in neither the resume nor the role", async () => {
    const [job] = (await openJobDetails()).map((row) => ({ ...row, experience_level: "Any", summary: "Pays 1,200 people." }));
    const texts = ["You managed a team of 20 engineers.", "Your 2 years at Brightwater fit a role that pays 1200 people."];
    const answer = { matches: [{ role: 1, fit: "strong" as const, gap: null, reasons: texts.map((text, i) => ({ asks: `D${i + 1}`, text, evidence: ["R1"] })) }] };
    expect(checkMatches(answer, [job], facts, 2)[0].reasons.map((reason) => reason.text)).toEqual([texts[1]]);
  });

  it("shows the role's own line for each reason, once, and drops lines the role does not have", async () => {
    const [job] = (await openJobDetails()).map((row) => ({ ...row, experience_level: "Any", responsibilities: ["Run payroll", "Write reports"], requirements: ["SQL"] }));
    const reason = (asks: string) => ({ asks, text: `About ${asks[0]}.`, evidence: ["R1"] });
    const lines = (...asks: string[]) => checkMatches({ matches: [{ role: 1, fit: "good", gap: null, reasons: asks.map(reason) }] }, [job], facts, 2)[0]?.reasons.map((r) => r.asks);
    expect(lines("D2", "Q1")).toEqual(["Write reports", "SQL"]);
    expect(lines("D9", "Q1", "Q1")).toEqual(["SQL"]);
    expect(lines("Run payroll", "constructor")).toBeUndefined();
  });

  it("does not tick a line about years when the job dates are too short for it", async () => {
    const [job] = (await openJobDetails()).map((row) => ({ ...row, experience_level: "6+ years", responsibilities: ["Run payroll"], requirements: ["6+ years of payroll experience"] }));
    const reasons = ["Q1", "D1"].map((asks) => ({ asks, text: "You ran payroll.", evidence: ["R1"] }));
    const asked = (years: number) => checkMatches({ matches: [{ role: 1, fit: "good", gap: null, reasons }] }, [job], facts, years)[0].reasons.map((r) => r.asks);
    expect(asked(2)).toEqual(["Run payroll"]);
    expect(asked(7)).toEqual(["6+ years of payroll experience", "Run payroll"]);
  });

  it("lowers a role that asks for more years than the job dates show", async () => {
    const [job] = await openJobDetails();
    const check = (level: string, years: number | null) => checkMatches({ matches: [match(1, ["R1"])] }, [{ ...job, experience_level: level }], facts, years)[0];
    expect(check("6+ years", 2)).toMatchObject({ fit: "possible", gap: "the experience asked for, 6+ years (your job dates add up to 2 years)" });
    expect(check("1–3 years", 2)).toMatchObject({ fit: "strong", gap: null });
    expect(check("6+ years", null)).toMatchObject({ fit: "strong" });
  });
});
