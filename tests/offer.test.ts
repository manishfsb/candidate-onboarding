import { test, expect, vi, afterEach } from "vitest";
import * as ai from "@/lib/adapters/ai";
import { deadlines } from "@/features/offer/config";
import { manage, accept as signAction } from "@/features/offer/actions";
import { requireAdmin } from "@/lib/auth";
import * as messages from "@/lib/adapters/messages";
import { headers } from "next/headers";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireAdmin: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
import assert from "node:assert/strict";
import { migrate, openLocal } from "@/lib/db";
import { seedDemo } from "./helpers/demo";
import { approve, deliver, lookup, readLink, saveDraft, sign, withdraw } from "@/features/offer/service";
import { matchesTerms, prepareLetter, template, Terms, type LetterTerms } from "@/features/offer/letter";
import { findPay, loadJobPost, payWarning, readPost, suggest } from "@/features/offer/job-post";
import snapshot from "@/lib/db/fixtures/niural-jobs.json";
import { sha256 } from "@/lib/crypto";

const id = "00000000-0000-4000-8000-000000000206";
const terms: LetterTerms = {
  work_location: "New York City (On-site)", region: "us", pay_period: "year",
  job_title: "Designer", manager_name: "Sam Example", manager_email: "sam@example.com",
  start_date: "2099-07-01", base_salary: 98000.25, currency: "USD", compensation_structure: "Monthly",
  bonus: "Discretionary", equity: "400 shares", custom_terms: "Remote.\nTravel twice a year.",
};
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [key, value] of Object.entries(fields)) f.set(key, value);
  return f;
};

test("reject invalid pay, currency, email and dates", () => {
  for (const patch of [{ base_salary: 0 }, { base_salary: 0.015 }, { currency: "XYZ" },
    { manager_email: "oops" }, { work_location: "" }, { region: "mars" as "us" }, { compensation_structure: " " }, { start_date: "2099-02-29" }, { start_date: "2000-01-01" }])
    assert.equal(Terms.safeParse({ ...terms, ...patch }).success, false);
});

test("review, withdrawal, replacement, signing and delivery", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const { person } = await lookup(db, id);
  const reviewer = { reviewer: "A Reviewer", confirmed: "on" };
  await assert.rejects(saveDraft(db, id.slice(0, -1) + "5", "", terms, false), /every interview/);
  const first = await saveDraft(db, id, "", terms, false);
  const draft = (await lookup(db, id)).offer;
  assert.match(draft.terms.review!.warning!, /mocked/);
  assert.equal(await readLink(db, draft.sign_token), null);
  const second = await saveDraft(db, id, first, terms, true);
  await assert.rejects(approve(db, id, first, form(reviewer)), /changed/);
  await assert.rejects(approve(db, id, second, form({ reviewer: "A Reviewer" })), /Confirm/);
  await approve(db, id, second, form(reviewer));
  const old = (await lookup(db, id)).offer;
  await db.query("update offers set sent_at=now()-interval '20 days' where id=$1", [second]);
  assert.equal(await readLink(db, old.sign_token), null);
  await withdraw(db, id, second, form({ ...reviewer, reason: "Change start date" }));
  const final = await saveDraft(db, id, "", terms, true);
  await approve(db, id, final, form(reviewer));
  await assert.rejects(approve(db, id, final, form(reviewer)), /changed/);
  vi.spyOn(messages, "sendEmail").mockRejectedValueOnce(new Error("Offline"));
  await expect(manage(id, final, form({ intent: "retry" }))).resolves.toMatch(/delivery failed/);
  await expect(manage(id, final, form({ intent: "retry" }))).resolves.toBe("");
  await deliver(db, id, final);
  const { sign_token: token, letter_hash: hash, letter_text: letter } = (await lookup(db, id)).offer;
  assert.equal(await readLink(db, old.sign_token), null);
  assert.equal(await readLink(db, token + "a"), null);
  assert.equal(hash, sha256(letter));
  const accept = (signature = person.full_name, consent = "on", digest = hash) =>
    sign(db, token, digest, form({ signature, consent }), "203.0.113.9", "Mock browser");
  await assert.rejects(accept("Wrong Person"), /full name/);
  await assert.rejects(accept(undefined, ""), /consent/);
  await assert.rejects(accept(undefined, "on", "changed"), /link/);
  vi.stubEnv("VERCEL", "1");
  vi.mocked(headers).mockResolvedValue(new Headers({ "x-forwarded-for": "203.0.113.50" }));
  await expect(signAction(token, hash, form({ signature: person.full_name, consent: "on" }))).resolves.toMatch(/network address/);
  const attempts = await Promise.all([accept(), accept()]);
  assert.equal(attempts.filter(Boolean).length, 1);
  // The manager alert fails. The candidate still gets a copy, and a retry sends only the alert.
  vi.spyOn(messages, "sendEmail").mockRejectedValueOnce(new Error("Offline"));
  await assert.rejects(deliver(db, id, final), /Offline/);
  expect((await lookup(db, id)).offer).toMatchObject({ delivery: null, copy: "sent" });
  await deliver(db, id, final);
  await deliver(db, id, final);
  expect((await lookup(db, id)).offer).toMatchObject({ delivery: "sent", copy: "sent" });
  const [copy] = await db.query<{ body: string }>("select body from messages where dedupe_key=$1", ["signed-copy:" + final]);
  for (const part of [letter, hash, "203.0.113.9", `Signed by: ${person.full_name}`]) expect(copy.body).toContain(part);
  const signed = (await readLink(db, token))!.offer;
  assert.equal(signed.status, "signed");
  assert.equal(signed.letter_text, letter);
  assert.equal(signed.letter_hash, hash);
  assert.equal(signed.signature_name, person.full_name);
  assert.equal(signed.signer_ip, "203.0.113.9");
  assert.ok(signed.signed_at);
  assert.equal((await lookup(db, id)).person.status, "offer_signed");
  assert.equal((await db.query("select id from messages where application_id=$1 and is_mock", [id])).length, 3);
  assert.equal((await db.query("select id from status_history where application_id=$1 and to_status='offer_signed'", [id])).length, 1);
  await assert.rejects(db.query("update offers set letter_text='changed' where id=$1", [final]), /cannot be changed/);
});

test("the start day ends at the next UTC midnight, even before link expiry", () => {
  const sent = new Date("2031-02-01T23:59:00Z");
  expect(deadlines(sent, "2031-02-01")).toEqual({
    signBy: Date.parse("2031-02-02T00:00:00Z"), expires: Date.parse("2031-02-15T23:59:00Z"),
  });
});

test("require admin before reading the form and reject non-decimal salary input", async () => {
  vi.mocked(requireAdmin).mockRejectedValueOnce(new Error("Unauthorized"));
  await expect(manage(id, "", form({}))).rejects.toThrow("Unauthorized");
  vi.stubGlobal("__db", Promise.resolve({}));
  await expect(manage(id, "", form({ intent: "draft", base_salary: "1e5" }))).resolves.toMatch(/base pay/);
});

const alex = { full_name: "Alex Example", email: "alex@example.com", title: "Designer" };
const background = { summary: "Design payroll screens.", facts: ["Led a redesign of a banking app", "Figma"] };

test.each([
  ["an amount", "You will earn $400 a day.", ["Figma"], /number, link/],
  ["a line break that could add a section", "Welcome.\n\nBonus. Free housing.", ["Figma"], /line break/],
  ["a fact that is not in the resume", "Your work at NASA fits this role.", ["Worked at NASA"], /not backed/],
  ["no source for its claims", "Your background fits this role.", [], /not backed/],
])("replace a personal paragraph with %s", async (_, paragraph, facts_used, warning) => {
  const spy = vi.spyOn(ai, "generateObject").mockResolvedValue({
    isMock: false, model: "test", data: { confidence: "high", paragraph, facts_used },
  });
  const result = await prepareLetter(alex, terms, false, background);
  expect(result.text).toBe(template(alex, terms));
  expect(result.review.warning).toMatch(warning);
  expect(spy).toHaveBeenCalledTimes(1);
});

test("only the personal paragraph can differ from the template", () => {
  const personal = "Your redesign of a banking app fits this role well.";
  const letter = template(alex, terms, personal);
  expect(matchesTerms(letter, alex, terms)).toBe(true);
  for (const [from, to] of [["98,000.25", "99,000.25"], ["three weeks", "six weeks"], ["at will", "guaranteed"], ["400 shares", "900 shares"],
    ["Form I-9", "a form"], ["Alex Example", "Sam Example"], ["New York City", "Boston"], ["per year", "per hour"]])
    expect(matchesTerms(letter.replace(from, to), alex, terms), from).toBe(false);
  expect(matchesTerms(letter + "\n\nYou get a car.", alex, terms)).toBe(false);
});

test("US law appears only in US letters, and empty sections are left out", () => {
  const us = template(alex, { ...terms, bonus: "", equity: undefined, custom_terms: "" });
  expect(us).toMatch(/At-will employment/);
  expect(us).not.toMatch(/Bonus\.|Equity\.|Additional terms/);
  const nepal = template(alex, { ...terms, region: "other", work_location: "Nepal (Remote)", currency: "NPR" });
  expect(nepal).toMatch(/labor law of the place where you work/);
  expect(nepal).not.toMatch(/at will|At-will|I-9|401|United States/);
});

test("read pay, equity and place from the published job posts", () => {
  const read = (slug: string) => {
    const j = snapshot.jobs.find((job) => job.slug === slug)!;
    const post = readPost({ ...j, location: `${j.locations.join(" or ")} (${j.workplace})`, responsibilities: [], requirements: [] });
    return { post, start: suggest(post) };
  };
  expect(read("ai-product-operator-new-york-city").start).toMatchObject({ base_salary: 120000, pay_period: "year", currency: "USD", region: "us", equity: expect.stringContaining("four years") });
  expect(read("product-manager-new-york-city").start.base_salary).toBe(140000);
  expect(read("peo-customer-success-specialist-broker-partners-new-york-city").start).toMatchObject({ base_salary: 80000, equity: undefined });
  expect(read("ai-product-operator-intern-new-york-city").start).toMatchObject({ base_salary: 25, pay_period: "hour" });
  // On-target earnings include commission, so they are never used as base pay.
  const sales = read("account-executive-san-francisco");
  expect(sales.start.base_salary).toBeUndefined();
  expect(sales.start.compensation_structure).toMatch(/on-target earnings are up to USD 350,000/);
  expect(payWarning(sales.post, { ...terms, base_salary: 350000 })).toMatch(/below/);
  expect(read("sales-engineer-san-francisco").start.work_location).toBeUndefined();
  expect(read("manual-qa-nepal").start).toMatchObject({ base_salary: undefined, currency: undefined, region: "other" });
  const { post } = read("ai-product-operator-new-york-city");
  expect(payWarning(post, { ...terms, base_salary: 120000 })).toBeNull();
  expect(payWarning(post, { ...terms, base_salary: 121000 })).toMatch(/outside/);
  expect(payWarning(post, { ...terms, base_salary: 90000, currency: "EUR" })).toMatch(/USD/);
});

test("read pay from jobs written in the dashboard", () => {
  const pay = (text: string) => findPay([{ text }]);
  expect(pay("Salary: $80 - 120K")).toMatchObject({ low: 80000, high: 120000, kind: "year" });
  expect(pay("The salary is $95,000.")).toMatchObject({ high: 95000 });
  expect(pay("We pay $30 to $40 per hour.")).toMatchObject({ high: 40, kind: "hour" });
  for (const text of ["We raised $52M in our Series A.", "Pay clients: manage $200M+ in payroll.", "Competitive salary", "Handle $500 refunds."])
    expect(pay(text), text).toBeNull();
});

test.each(["flagged", "unverified quote", "unavailable", "low confidence"])(
  "require and record a human reason when Claude's check is %s", async mode => {
    const db = await openLocal();
    await migrate(db);
    await seedDemo(db);
    const { facts } = await loadJobPost(db, id);
    const quote = mode === "unverified quote" ? "Missing quote" : "We look forward to working with you";
    const generate = vi.spyOn(ai, "generateObject").mockResolvedValueOnce({
      model: "Claude", isMock: false, data: { paragraph: "Your background fits this role.", facts_used: facts.slice(0, 1), confidence: "high" },
    });
    if (mode === "unavailable") generate.mockRejectedValueOnce(new Error("Timeout"));
    else generate.mockResolvedValueOnce({
      model: "Claude", isMock: false, data: mode === "low confidence" ? { confidence: "low", flags: [] }
        : { confidence: "high", flags: [{ quote, concern: "Check this wording" }] },
    });
    const revision = await saveDraft(db, id, "", terms, false);
    const review = (await lookup(db, id)).offer.terms.review!;
    if (mode === "unverified quote" || mode === "unavailable") expect(review.check).toBeUndefined();
    if (mode === "flagged") expect(review.check?.flags[0].quote).toBe(quote);
    const reviewer = { reviewer: "Sam Example", confirmed: "on" };
    await expect(approve(db, id, revision, form(reviewer))).rejects.toThrow(/Explain/);
    expect((await lookup(db, id)).offer.status).toBe("draft");
    const reason = "I compared each statement with the approved form.";
    await approve(db, id, revision, form({ ...reviewer, reason }));
    const [event] = await db.query("select reason from status_history where application_id=$1 and to_status='offer'", [id]);
    expect(event.reason).toContain(reason);
  },
);

test.each([
  ["Vercel's own header, never the one a visitor can set", "1", { "x-vercel-forwarded-for": "198.51.100.7", "x-forwarded-for": "203.0.113.50" }, "198.51.100.7"],
  ["the address added last by the nearest proxy", "", { "x-forwarded-for": "203.0.113.50, 198.51.100.8" }, "198.51.100.8"],
  ["an IPv6 address", "1", { "x-vercel-forwarded-for": "2001:db8::7" }, "2001:db8::7"],
])("record %s", async (_, vercel, sent, expected) => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  vi.stubEnv("VERCEL", vercel);
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const { person } = await lookup(db, id);
  const revision = await saveDraft(db, id, "", terms, true);
  await approve(db, id, revision, form({ reviewer: "A Reviewer", confirmed: "on" }));
  const { sign_token, letter_hash } = (await lookup(db, id)).offer;
  vi.mocked(headers).mockResolvedValue(new Headers({ ...sent, "user-agent": "Mock browser" } as Record<string, string>));
  const before = Date.now();
  await expect(signAction(sign_token, letter_hash, form({ signature: person.full_name, consent: "on" }))).resolves.toBe("");
  const [row] = await db.query<{ signer_ip: string; signer_user_agent: string; signed_at: Date }>(
    "select signer_ip, signer_user_agent, signed_at from offers where id=$1", [revision]);
  expect(row).toMatchObject({ signer_ip: expected, signer_user_agent: "Mock browser" });
  expect(Math.abs(row.signed_at.getTime() - before)).toBeLessThan(60_000);
});
