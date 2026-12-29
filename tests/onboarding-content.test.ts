import { describe, expect, it } from "vitest";
import { template, type LetterTerms } from "@/features/offer/letter";
import { CHECKS, countryOf, jobTypes, onboardingPage, signedBenefits, teamChannel, type Hire } from "@/features/onboarding/content";
import snapshot from "@/lib/db/fixtures/niural-jobs.json";
import { ONBOARDING_CHECKS } from "@/lib/status";

const terms: LetterTerms = {
  work_location: "New York City (On-site)", region: "us", pay_period: "year", job_title: "AI Product Operator",
  manager_name: "Marcus Lee", manager_email: "marcus.lee@example.com", start_date: "2031-01-27",
  base_salary: 98765, currency: "USD", compensation_structure: "Paid twice a month.",
};
const letter = (changes: Partial<LetterTerms> = {}) =>
  template({ full_name: "Ethan Parker", email: "ethan@example.com", title: "AI Product Operator" }, { ...terms, ...changes });
const hire = (changes: Partial<Hire> = {}): Hire => ({
  title: terms.job_title, jobTitle: terms.job_title, team: "Product", workLocation: terms.work_location,
  startDate: terms.start_date, managerName: terms.manager_name, managerEmail: terms.manager_email, letter: letter(), ...changes,
});
const section = (h: Hire, id: string) => onboardingPage(h).find((s) => s.id === id)!;
const jobs = snapshot.jobs.map((job) => ({ ...job, workLocation: `${job.locations.join(" or ")} (${job.workplace})` }));

describe("onboarding content", () => {
  it("fits every published job", () => {
    const count: Record<string, number> = {};
    for (const job of jobs) {
      const country = countryOf(job.workLocation) ?? "confirm";
      count[country] = (count[country] ?? 0) + 1;
      const page = onboardingPage(hire({ title: job.title, jobTitle: job.title, team: job.team, workLocation: job.workLocation }));
      expect(page.every((s) => s.text || s.items?.length)).toBe(true);
      expect(page.find((s) => s.id === "team")!.text).not.toContain("Your manager will introduce");
    }
    // Two posts say "India or Nepal". The signed offer has to name one.
    expect(count).toEqual({ us: 12, nepal: 16, india: 3, confirm: 2 });
  });

  it("names the manager without showing an email address", () => {
    expect(section(hire(), "help").text).toContain("Ask Marcus Lee about your role");
    expect(JSON.stringify(onboardingPage(hire()))).not.toContain("@");
  });

  it("finds night shift, remote and intern jobs", () => {
    const types = jobs.map((job) => jobTypes({ title: job.title, jobTitle: job.title, workLocation: job.workLocation }));
    expect(types.filter((t) => t.nightShift)).toHaveLength(6);
    expect(types.filter((t) => t.remote)).toHaveLength(3);
    expect(types.filter((t) => t.intern)).toHaveLength(1);
    expect(jobTypes({ title: "International Payroll Lead", jobTitle: "Internal Tools Lead", workLocation: "Nepal" }).intern).toBe(false);
  });

  it("keeps the night shift note when the offer leaves it out of the title", () => {
    const text = JSON.stringify(section(hire({ title: "AI Product Operator", jobTitle: "AI Product Operator (Night Shift)" }), "first-day"));
    expect(text).toContain("night shift");
  });

  it("repeats the benefits of the signed letter word for word", () => {
    for (const region of ["us", "other"] as const) {
      const signed = letter({ region });
      const benefits = section(hire({ letter: signed }), "benefits").text!;
      expect(benefits).toBe(signedBenefits(signed));
      expect(signed).toContain(`Benefits\n\n${benefits}`);
    }
    expect(section(hire({ letter: "An older letter" }), "benefits").text).toContain("signed offer letter");
  });

  it("shows US paperwork only in the US, and asks HR when the country is unclear", () => {
    expect(JSON.stringify(section(hire(), "paperwork"))).toContain("Form I-9");
    for (const workLocation of ["Nepal (Remote)", "India (On-site)", "India or Nepal (On-site)", "Berlin"])
      expect(JSON.stringify(section(hire({ workLocation }), "paperwork"))).not.toMatch(/I-9|W-4/);
    expect(section(hire({ workLocation: "Berlin" }), "paperwork").items).toEqual([expect.stringContaining("HR will send")]);
  });

  it("keeps team details until the checks are complete, and never shows pay", () => {
    const page = onboardingPage(hire());
    expect(page.filter((s) => s.stage === "onboarded").map((s) => s.id)).toEqual(["team"]);
    expect(JSON.stringify(page.filter((s) => s.stage === "joined"))).not.toContain(teamChannel("Product"));
    expect(JSON.stringify(page)).not.toMatch(/98,?765/);
  });

  it("asks only for what the signed letter names", () => {
    const signed = letter();
    for (const words of ["background check", "professional references", "right to work", "employee agreement"]) expect(signed).toContain(words);
    expect(CHECKS.map((check) => check.id)).toEqual([...ONBOARDING_CHECKS]);
  });

  it("makes valid channel names and handles a team it does not know", () => {
    expect(teamChannel("Customer Success")).toBe("team-customer-success");
    expect(teamChannel("R&D / Labs!")).toBe("team-r-d-labs");
    expect(section(hire({ team: "constructor" }), "team").text).toContain("Your manager will introduce");
  });
});
