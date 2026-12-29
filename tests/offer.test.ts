import { test, expect, vi, afterEach } from "vitest";
import * as ai from "@/lib/adapters/ai";
import { deadlines } from "@/features/offer/config";
import { answerRequest, manage, accept as signAction } from "@/features/offer/actions";
import { offerParts } from "@/features/offer/panel";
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
import { remindManagers } from "@/features/offer/remind";
import { approve, deliver, lookup, readLink, readRequest, requestTerms, saveDraft, sign, upToDate, withdraw } from "@/features/offer/service";
import { BLANKS, FIELDS, matchesTerms, template, Terms, wording, type LetterTerms } from "@/features/offer/letter";
import { checkReading } from "@/features/dashboard/job-text";
import { findEquity, findPay, payNote, payWarning, readPost, suggest } from "@/features/offer/job-post";
import snapshot from "@/lib/db/fixtures/niural-jobs.json";
import { sha256 } from "@/lib/crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LetterSteps } from "@/features/offer/letter-steps";
import { DraftReview } from "@/features/offer/draft-review";
import { TermsForm } from "@/features/offer/terms-form";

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

/** What each part of the offer shows on the candidate's profile. */
const shown = async () => Object.fromEntries(Object.entries(await offerParts(id)).flatMap(([part, node]) =>
  node ? [[part, renderToStaticMarkup(createElement("div", null, node))]] : []));

test("review, withdrawal, replacement, signing and delivery", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const { person } = await lookup(db, id);
  const reviewer = { reviewer: "A Reviewer", confirmed: "on" };
  await assert.rejects(saveDraft(db, id.slice(0, -1) + "5", "", terms), /every interview/);
  expect(Object.keys(await shown())).toEqual(["draft"]);
  const first = await saveDraft(db, id, "", terms);
  // The profile has only the email. The letter is filled in and approved behind the emailed link.
  const profile = (await shown()).draft;
  expect(profile).toContain("Ask someone else");
  expect(profile).not.toMatch(/Fill in the letter|Dear |base_salary|Approve/i);
  const draft = (await lookup(db, id)).offer;
  assert.match(draft.terms.review!.warning!, /did not check/);
  assert.equal(await readLink(db, draft.sign_token), null);
  const second = await saveDraft(db, id, first, terms);
  await assert.rejects(approve(db, id, first, form(reviewer)), /changed/);
  await assert.rejects(approve(db, id, second, form({ reviewer: "A Reviewer" })), /Confirm/);
  // One more interview is being arranged, so the offer waits.
  const [extra] = await db.query<{ id: string }>(
    `insert into interviews (application_id, interviewer_id, round, candidate_token, interviewer_token)
     select application_id, interviewer_id, 9, 'extra-c', 'extra-i' from interviews where application_id=$1 limit 1 returning id`, [id]);
  await assert.rejects(approve(db, id, second, form(reviewer)), /interview is still open/);
  await db.query("update interviews set status='cancelled' where id=$1", [extra.id]);
  await approve(db, id, second, form(reviewer));
  const old = (await lookup(db, id)).offer;
  const sent = await shown();
  expect(Object.keys(sent)).toEqual(["sent"]);
  expect(sent.sent).toMatch(/id="offer"[\s\S]*did not go out[\s\S]*Withdraw offer/);
  await db.query("update offers set sent_at=now()-interval '20 days' where id=$1", [second]);
  assert.equal(await readLink(db, old.sign_token), null);
  await withdraw(db, id, second, form({ ...reviewer, reason: "Change start date" }));
  const final = await saveDraft(db, id, "", terms);
  await approve(db, id, final, form(reviewer));
  await assert.rejects(approve(db, id, final, form(reviewer)), /changed/);
  vi.spyOn(messages, "sendEmail").mockRejectedValueOnce(new Error("Offline"));
  await expect(manage(id, final, form({ intent: "retry" }))).resolves.toMatch(/delivery failed/);
  await expect(manage(id, final, form({ intent: "retry" }))).resolves.toBe("");
  await deliver(db, id, final);
  const { sign_token: token, letter_hash: hash, letter_text: letter } = (await lookup(db, id)).offer;
  assert.equal(await readLink(db, old.sign_token), null);
  assert.equal(await readLink(db, token + "a"), null);
  assert.equal(hash, sha256(letter!));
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
  expect(copy.body).toContain("attached as a PDF");
  expect(copy.body).not.toContain(letter);
  expect(copy.body).toContain(`Signed by: ${person.full_name}`);
  for (const part of [hash, "203.0.113.9"]) expect(copy.body).not.toContain(part);
  const signed = (await readLink(db, token))!.offer;
  assert.equal(signed.status, "signed");
  assert.equal(signed.letter_text, letter);
  assert.equal(signed.letter_hash, hash);
  assert.equal(signed.signature_name, person.full_name);
  // The Offer stage keeps the letter as it was sent. Only the Signed stage shows the signature.
  const after = await shown();
  expect(Object.keys(after)).toEqual(["sent", "signed"]);
  expect(after.sent).toContain("The letter was emailed to");
  for (const part of [sent.sent, after.sent, after.signed]) expect(part.replace(/(href|value)="[^"]*"/g, "")).not.toMatch(/@[a-z]/i);
  expect(after.sent).not.toMatch(/id="offer"|Withdraw|aria-label="Checked"|203\.0\.113\.9/);
  expect(after.signed).toMatch(/id="offer"[\s\S]*aria-label="Checked"[\s\S]*Signed by[\s\S]*203\.0\.113\.9/);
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
test("the editable letter has every field once and the same words as the saved letter", () => {
  const written = { id: "", location: "New York City", summary: "", responsibilities: [], requirements: [] };
  // A job from the form keeps its pay in its own field.
  expect(readPost({ ...written, pay: "$80,000 to $95,000 per year" }).pay).toMatchObject({ low: 80_000, high: 95_000, kind: "year" });
  expect(readPost({ ...written, pay: "$25 an hour" }).pay).toMatchObject({ low: 25, kind: "hour" });
  // Another currency, or a place with its own dollars: a person enters both.
  for (const other of [{ pay: "CAD $100,000 per year" }, { pay: "€60,000 per year" }, { pay: "cad $100,000 per year" }, { pay: "$100,000 per year", location: "Edmonton (Hybrid)" }, { pay: "$100,000 per year" }]) {
    const found = readPost({ ...written, location: "Remote", ...other });
    expect(suggest(found)).toMatchObject({ base_salary: undefined, currency: undefined });
    expect(payNote(found)).toContain(other.pay);
    expect(payWarning(found, { base_salary: 100_000, pay_period: "year", currency: "CAD" })).toBeNull();
  }
  expect(readPost({ ...written, location: "Toronto", pay: "USD $100,000 per year" }).pay).toMatchObject({ high: 100_000 });
  const post = readPost(written);
  const full = { ...terms, base_salary: 1234567.5, bonus: "A bonus.", equity: "Some equity.", custom_terms: "More terms." };
  for (const region of ["us", "other"] as const) {
    const html = renderToStaticMarkup(createElement(TermsForm, { terms: { ...full, region }, candidate: alex.full_name, title: "Designer", post, action: async () => "" }));
    for (const key of [...FIELDS, "region"]) expect(html.split(`name="${key}"`), key).toHaveLength(2);
    expect(html).toContain('value="1,234,567.50"');
    // Every saved paragraph appears in the editable letter once its fields are filled in.
    const filled = wording(BLANKS, region).join("\n\n").replace(/\{\{(\w+)\}\}/g, (_, key) =>
      key === "full_name" ? alex.full_name : key === "base_salary" ? "1,234,567.50" : key === "start_date" ? "July 1, 2099" : String(full[key as keyof typeof full]));
    expect(filled).toBe(template(alex, { ...full, region }));
    expect(html).toContain(region === "us" ? "Form I-9 and show" : "The labor law of the place");
  }
  const blank = renderToStaticMarkup(createElement(TermsForm, { candidate: "{{job_title}}", title: "Designer", post: { ...post, region: "" }, action: async () => "" }));
  expect(blank).toContain("Dear {{job_title}},");
  expect(blank).toContain("Choose the employment rules to see this part.");
  expect(blank).toContain("choose a start date");
});

test("the page opens on the editable letter, even when a saved letter exists", () => {
  for (const reuse of [true, false]) {
    const html = renderToStaticMarkup(createElement(LetterSteps, { id: "a", reuse, editor: "The fields", saved: "The PDF" }));
    expect(html).toContain("The fields");
    expect(html).not.toMatch(/The PDF|Edit the letter/);
  }
});

test("a saved letter is reused only while it still fits", async () => {
  const review = { candidate: alex.full_name, recipient: alex.email, check: { model: "Claude", confidence: "high", flags: [] } };
  const offer = (patch = {}, text = template(alex, terms)) => ({ letter_text: text, terms: { ...terms, review, ...patch } }) as unknown as Parameters<typeof upToDate>[0];
  expect(upToDate(offer(), alex)).toBe(true);
  expect(upToDate(offer({ review: { ...review, check: undefined } }), alex)).toBe(false);
  expect(upToDate(offer(), { ...alex, email: "new@example.com" })).toBe(false);
  expect(upToDate(offer(), { ...alex, full_name: "Alex New" })).toBe(false);
  expect(upToDate(offer({}, template(alex, terms) + " Old wording."), alex)).toBe(false);
  expect(upToDate({ letter_text: null, terms: {} } as unknown as Parameters<typeof upToDate>[0], alex)).toBe(false);
});

test("base pay may be typed with commas, in the right places only", async () => {
  vi.stubGlobal("__db", Promise.resolve({}));
  for (const bad of ["12,00", "1,2,3", ",100", "120,000.505", "-5", "1e5"])
    await expect(manage(id, "", form({ intent: "draft", base_salary: bad })), bad).resolves.toMatch(/Enter base pay/);
  for (const good of ["120,000", "1,234,567.50", "45.5"])
    await expect(manage(id, "", form({ intent: "draft", base_salary: good })), good).resolves.not.toMatch(/Enter base pay/);
});

test("the letter must match the template and the form exactly", async () => {
  const letter = template(alex, terms);
  expect(letter).toContain("At Niural, we understand how important it is that each person brings");
  expect(letter).not.toMatch(/Microsoft/);
  expect(matchesTerms(letter, alex, terms)).toBe(true);
  for (const [from, to] of [["98,000.25", "99,000.25"], ["three weeks", "six weeks"], ["Together we can", "Together we might"], ["at will", "guaranteed"], ["400 shares", "900 shares"],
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

test("pay from a pasted job stays what it was, up to the offer", () => {
  const nothing = { jobs: 1, title: null, team: null, location: null, experience: null, summary: [], responsibilities: [], requirements: [], nice_to_have: [] };
  const offer = (line: string, answer: string, location = "New York") => {
    const { pay } = checkReading({ ...nothing, pay: answer }, [line]).fields;
    const post = readPost({ id: "new", location, summary: "", responsibilities: [], requirements: [], pay });
    return { ...suggest(post), note: payNote(post), warning: payWarning(post, { base_salary: 1, pay_period: "year", currency: "USD" }) };
  };
  expect(offer("OTE $85K - $110K", "$85K - $110K")).toMatchObject({ base_salary: undefined, currency: "USD", compensation_structure: expect.stringContaining("on-target earnings are up to USD 110,000") });
  expect(offer("Pay is $85K - $110K including commission.", "$85K - $110K").base_salary).toBeUndefined();
  expect(offer("On target earnings $85K - $110K", "$85K - $110K")).toMatchObject({ base_salary: undefined, compensation_structure: expect.stringContaining("on-target earnings") });
  for (const line of ["Total compensation $85K - $110K", "Yearly earnings of $110K", "Pay package: $110K", "$110K including bonus"])
    expect(offer(line, line.match(/\$.*K/)![0]).base_salary, line).toBeUndefined();
  expect(offer("$5,000 per month", "$5,000").base_salary).toBeUndefined();
  expect(offer("$20 - $25 per hour", "$20 - $25")).toMatchObject({ base_salary: 25, pay_period: "hour" });
  expect(offer("$80,000 to $95,000", "$80,000 to $95,000")).toMatchObject({ base_salary: 95000, currency: "USD" });
  for (const line of ["CAD $80,000 to $95,000 per year", "C$80,000 to C$95,000", "$80,000 to $95,000 CAD", "€60,000 - €70,000", "Salary: 90,000 NPR"])
    expect(offer(line, line, "Toronto"), line).toMatchObject({ base_salary: undefined, currency: undefined, note: expect.stringContaining("Enter the base pay and the currency"), warning: null });
  // Claude left the currency out.
  for (const line of ["$80,000 to $95,000 CAD", "$80,000 to $95,000 CAD per year", "CAD $80,000 to $95,000", "$80,000 to $95,000 Canadian dollars", "$80,000 to $95,000. All amounts in CAD."])
    for (const answer of ["$80,000 to $95,000", "80,000", "95,000"])
      expect(offer(line, answer, "Toronto"), `${line} / ${answer}`).toMatchObject({ base_salary: undefined, currency: undefined });
  for (const answer of ["$80,000 to $95,000", "80,000", "95,000"]) expect(offer("C$80,000 to C$95,000", answer, "Toronto").base_salary, answer).toBeUndefined();
  // Other money in the job does not make the pay foreign.
  expect(suggest(readPost({ id: "new", location: "New York", summary: "", responsibilities: ["Check €5,000 refunds", "Draw parts in CAD"], requirements: [], pay: "$80K - $95K" })))
    .toMatchObject({ base_salary: 95000, currency: "USD" });
});

test("a bonus or an unclear amount never becomes base pay", () => {
  const pay = (text: string) => findPay([{ heading: "Compensation", text }]);
  expect(pay("Signing bonus $5,000. Annual salary $90,000 to $110,000.")).toMatchObject({ low: 90000, high: 110000, kind: "year" });
  expect(pay("Base salary $90,000. OTE $150,000.")).toMatchObject({ high: 90000, kind: "year" });
  expect(pay("$30 - $40. Paid hourly.")).toMatchObject({ high: 40, kind: "hour" });
  for (const text of ["Base pay $35/hr.", "Base pay $35/hour.", "Base pay is $35 an hour."])
    expect(pay(text), text).toMatchObject({ high: 35, kind: "hour" });
  for (const text of ["Salary $90,000 plus bonus. Incentive pay $5,000.", "Base pay $35.", "Salary $5,000 per month.", "Variable pay $50,000. Total $140,000.", "Signing bonus $5,000.", "Salary is competitive with a $5,000 signing bonus.", "Salary $90,000 or $110,000 by level.",
    "Salary $90,000 in Austin. Salary $110,000 in New York."])
    expect(pay(text), text).toBeNull();
});

test("equity is suggested only when the post clearly offers it", () => {
  expect(findEquity(["Great team. We offer competitive salary and equity."])).toBe("We offer competitive salary and equity.");
  for (const text of ["Salary $90,000. No equity or stock options are offered.", "We don't offer equity.", "Competitive salary. Equity is not included.",
    "Experience administering stock options for clients.", "We value diversity, equity and inclusion.", "Private equity background.",
    "We offer salary only, in lieu of equity.", "We offer salary instead of equity.", "You may receive equity later.", "Salary and equity."])
    expect(findEquity([text]), text).toBe("");
  expect(findEquity(["We offer salary and equity.", "This role is not eligible for equity."])).toBe("");
});

test.each(["flagged", "low confidence", "unverified quote", "quote from another part", "unavailable"])("a person decides when Claude's check of the typed terms is %s", async mode => {
  const db = await openLocal();
  await migrate(db);
  await seedDemo(db);
  const generate = vi.spyOn(ai, "generateObject");
  if (mode === "unavailable") generate.mockRejectedValue(new Error("Timeout"));
  else generate.mockResolvedValue({ model: "Claude", isMock: false, data: mode === "low confidence" ? { confidence: "low", flags: [] }
    : { confidence: "high", flags: [{ field: "equity", quote: mode === "flagged" ? "400 shares" : mode === "quote from another part" ? "three weeks of paid vacation" : "Missing quote", concern: "Check this" }] } });
  const revision = await saveDraft(db, id, "", terms);
  const { review } = (await lookup(db, id)).offer.terms;
  const reviewer = { reviewer: "Sam Example", confirmed: "on" };
  if (mode === "unverified quote" || mode === "quote from another part" || mode === "unavailable") {
    expect(review!.check).toBeUndefined();
    expect(review!.warning).toMatch(/did not check/);
    return;
  }
  await expect(approve(db, id, revision, form(reviewer))).rejects.toThrow(/Explain/);
  expect((await lookup(db, id)).offer.status).toBe("draft");
  const reason = "The board approved this grant.";
  await approve(db, id, revision, form({ ...reviewer, reason }));
  const [event] = await db.query("select reason from status_history where application_id=$1 and to_status='offer'", [id]);
  expect(event.reason).toContain(reason);
});

test("the hiring manager gets an email, confirms the terms, sees the letter and approves it", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  vi.stubEnv("APP_URL", "https://hiring.example.com");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const manager = { manager_name: "Dana Ellis", manager_email: "Dana@Example.com " };
  const typed = Object.fromEntries(Object.entries(terms).map(([key, value]) => [key, String(value)]));
  const draft = form({ ...typed, intent: "draft" }), send = () => form({ intent: "approve", confirmed: "on" });
  const current = async () => (await lookup(db, id)).offer;
  const gone = /no longer available/;

  await expect(requestTerms(db, id.slice(0, -1) + "5", manager)).rejects.toThrow(/every interview/);
  await expect(manage(id, "", form({ intent: "ask", manager_name: "Dana Ellis", manager_email: "nope" }))).resolves.toMatch(/manager email/);
  expect(await current()).toBeUndefined();
  await expect(manage(id, "", form({ intent: "ask", ...manager }))).resolves.toBe("");
  const old = (await current()).terms.request!.token;
  const [mail] = await db.query<{ recipient: string; body: string }>("select recipient, body from messages where dedupe_key=$1", ["offer-terms:" + sha256(old)]);
  expect(mail.recipient).toBe("dana@example.com");
  expect(mail.body).toContain(`https://hiring.example.com/offer/terms/${old}`);

  // Asking again replaces the link.
  await expect(manage(id, "", form({ intent: "ask", ...manager }))).resolves.toBe("");
  const { id: asked, terms: { request }, sign_token: hidden } = await current();
  const token = request!.token;
  expect(await readRequest(db, old)).toBeNull();
  await expect(answerRequest(old, asked, draft)).resolves.toMatch(gone);
  expect(token).not.toBe(hidden);
  expect(await readRequest(db, hidden)).toBeNull();
  expect(await readLink(db, token)).toBeNull();

  // Nothing can be approved before there is a letter, and the link cannot do what only a recruiter may do.
  await expect(answerRequest(token, asked, send())).resolves.toMatch(/new draft/);
  for (const intent of ["withdraw", "retry", "ask"])
    await expect(answerRequest(token, asked, form({ intent, reason: "x", ...manager }))).resolves.toMatch(/Choose/);
  await expect(answerRequest(token, asked, form({ ...typed, intent: "draft", start_date: "" }))).resolves.toMatch(/start date/);

  await expect(answerRequest(token, asked, draft)).resolves.toBe("");
  const letter = await current();
  expect(letter.letter_text).toContain("USD 98,000.25");
  expect(letter.terms.request!.token).toBe(token);
  await expect(answerRequest(token, asked, send())).resolves.toMatch(/changed/);
  await expect(answerRequest(token, letter.id, form({ intent: "approve", confirmed: "on", reviewer: "Somebody Else" }))).resolves.toBe("");
  const sent = await current();
  expect(sent).toMatchObject({ status: "sent", reviewed_by: "Dana Ellis", delivery: "sent" });
  await expect(answerRequest(token, sent.id, draft)).resolves.not.toBe("");
  expect((await current()).status).toBe("sent");
  expect((await readRequest(db, token))!.offer.status).toBe("sent");

  await withdraw(db, id, sent.id, form({ reviewer: "Rachel Stone", reason: "Position changed" }));
  expect(await readRequest(db, token)).toBeNull();
});

test("replacing or turning off the link stops work that already started, also once a letter exists", async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const ask = (name: string) => manage(id, "", form({ intent: "ask", manager_name: name, manager_email: "manager@example.com" }));
  const current = async () => (await lookup(db, id)).offer;
  const typed = form({ ...Object.fromEntries(Object.entries(terms).map(([key, value]) => [key, String(value)])), intent: "draft" });
  await ask("Dana Ellis");
  const first = await current();

  // The recruiter replaces the link while Claude is still checking Dana's terms.
  vi.spyOn(ai, "generateObject").mockImplementationOnce(async () => { await ask("Marcus Lee"); throw new Error("Slow"); })
    .mockRejectedValue(new Error("Unavailable"));
  await expect(answerRequest(first.terms.request!.token, first.id, typed)).resolves.toMatch(/no longer available/);
  const second = await current();
  expect(second).toMatchObject({ id: first.id, letter_text: null, terms: { request: { name: "Marcus Lee" } } });
  const token = second.terms.request!.token;
  await expect(answerRequest(token, second.id, typed)).resolves.toBe("");

  // The recruiter can still turn it off after the letter exists. The letter stays.
  const third = await current();
  await expect(manage(id, second.id, form({ intent: "revoke" }))).resolves.toMatch(/changed/);
  await expect(manage(id, third.id, form({ intent: "revoke" }))).resolves.toBe("");
  expect(await readRequest(db, token)).toBeNull();
  await expect(approve(db, id, third.id, form({ reviewer: "Marcus Lee", confirmed: "on" }), token)).rejects.toThrow(/no longer available/);
  expect(await current()).toMatchObject({ id: third.id, status: "draft", letter_text: third.letter_text });

  // The same draft can then go to someone else.
  await ask("Rachel Stone");
  const { id: same, terms: { request: next } } = await current();
  expect(same).toBe(third.id);
  expect((await readRequest(db, next!.token))!.offer.letter_text).toBe(third.letter_text);

  // Without a letter there is nothing to keep.
  await withdrawDraft(db);
  await ask("Dana Ellis");
  await expect(manage(id, (await current()).id, form({ intent: "revoke" }))).resolves.toBe("");
  expect(await current()).toBeUndefined();
});
const withdrawDraft = (db: Awaited<ReturnType<typeof openLocal>>) => db.query("update offers set status='withdrawn' where application_id=$1", [id]);

test("an interrupted email is sent again only after a person checked", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const revision = await saveDraft(db, id, "", terms);
  await manage(id, revision, form({ intent: "approve", reviewer: "A Reviewer", confirmed: "on" }));
  const state = async () => (await lookup(db, id)).offer.delivery;
  expect(await state()).toBe("sent");
  const interrupt = (minutes: number) => db.query(
    "update messages set status='sending', attempted_at=now() - make_interval(mins => $2::int) where dedupe_key=$1", ["offer:" + revision, minutes]);
  await interrupt(1);
  await manage(id, revision, form({ intent: "resend", checked: "on", email: "offer" }));
  expect(await state()).toBe("sending");
  await interrupt(20);
  expect(await state()).toBe("stuck");
  await manage(id, revision, form({ intent: "retry" }));
  expect(await state()).toBe("stuck");
  await expect(manage(id, revision, form({ intent: "resend" }))).resolves.toMatch(/Confirm/);
  await expect(manage(id, revision, form({ intent: "resend", checked: "on", email: "offer" }))).resolves.toBe("");
  expect(await state()).toBe("sent");

  // After signing, two emails can be interrupted. Confirming one leaves the other alone.
  const { person, offer } = await lookup(db, id);
  await sign(db, offer.sign_token, offer.letter_hash, form({ signature: person.full_name, consent: "on" }), "203.0.113.9", "Mock browser");
  await deliver(db, id, revision);
  await db.query("update messages set status='sending', attempted_at=now() - interval '20 minutes' where dedupe_key in ($1,$2)", ["signed:" + revision, "signed-copy:" + revision]);
  await expect(manage(id, revision, form({ intent: "resend", checked: "on", email: "everything" }))).resolves.not.toBe("");
  await expect(manage(id, revision, form({ intent: "resend", checked: "on", email: "signed-copy" }))).resolves.toBe("");
  expect((await lookup(db, id)).offer).toMatchObject({ delivery: "stuck", copy: "sent" });
});

test("a draft saved before flags had a field name still opens", () => {
  const review = { candidate: alex.full_name, recipient: alex.email, check: { model: "Claude", confidence: "high", flags: [{ quote: "400 shares", concern: "How many?" }] } };
  const offer = { letter_text: template(alex, terms), terms: { ...terms, review } } as unknown as Parameters<typeof DraftReview>[0]["offer"];
  const html = renderToStaticMarkup(createElement(DraftReview, { offer, pdf: "/letter.pdf", action: async () => "", post: readPost({ id: "", location: "New York", summary: "", responsibilities: [], requirements: [] }) }));
  expect(html).toContain("Typed terms</strong>");
  expect(html).toContain("400 shares");
});

test("the hiring manager gets one reminder after a day, and the card says it with icons", async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const ask = (name: string) => manage(id, "", form({ intent: "ask", manager_name: name, manager_email: `${name.split(" ")[0]}@example.com` }));
  const reminders = () => db.query<{ recipient: string; body: string }>("select recipient, body from messages where dedupe_key like 'offer-remind:%' order by created_at");
  const wait = (hours: number) => db.query(
    "update offers set terms = jsonb_set(terms, '{request,sent_at}', to_jsonb((now() - make_interval(hours => $2::int))::text)) where application_id=$1 and status='draft'", [id, hours]);
  await ask("Marcus Lee");
  await wait(23);
  expect(await remindManagers(db)).toEqual({ reminded: 0, failed: 0 });
  let card = (await shown()).draft;
  expect(card).toMatch(/Marcus Lee[\s\S]*2[23] hours ago[\s\S]*13d 1h/);
  expect(card.split("Ask someone else")[1].split("</form>")[0]).not.toContain("value=\"Marcus");
  expect(card).not.toMatch(/Fill in the letter|Dear |Ask again|Send a new link|Reminded|link works until/i);
  expect(card.replace(/value="[^"]*"/g, "")).not.toMatch(/@[a-z]/i);

  // A failed reminder is tried again, and two runs at once send one.
  await wait(25);
  const send = vi.spyOn(messages, "sendEmail").mockRejectedValueOnce(new Error("Offline"));
  expect(await remindManagers(db)).toEqual({ reminded: 0, failed: 1 });
  send.mockRestore();
  await Promise.all([remindManagers(db), remindManagers(db)]);
  await remindManagers(db);
  expect(await reminders()).toMatchObject([{ recipient: "marcus@example.com" }]);
  expect((await reminders())[0].body).toContain((await lookup(db, id)).offer.terms.request!.token);
  card = (await shown()).draft;
  expect(card).toContain("Reminder sent by the app");

  // Someone else gets their own reminder. A link that was turned off gets none.
  await ask("Dana Ellis");
  await remindManagers(db);
  expect(await reminders()).toHaveLength(1);
  await wait(25);
  await remindManagers(db);
  expect((await reminders()).map((m) => m.recipient)).toEqual(["marcus@example.com", "dana@example.com"]);
  await ask("Marcus Lee");
  await wait(25);
  await manage(id, (await lookup(db, id)).offer.id, form({ intent: "revoke" }));
  await remindManagers(db);
  expect(await reminders()).toHaveLength(2);
});

test("nobody is reminded when the first email never went out, or the link has expired", async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  await requestTerms(db, id, { manager_name: "Marcus Lee", manager_email: "marcus@example.com" });
  const age = (hours: number) => db.query("update offers set terms = jsonb_set(terms, '{request,sent_at}', to_jsonb((now() - make_interval(hours => $2::int))::text)) where application_id=$1", [id, hours]);
  await age(25);
  await db.query("update messages set status='failed' where dedupe_key like 'offer-terms:%'");
  expect(await remindManagers(db)).toEqual({ reminded: 0, failed: 0 });
  expect((await shown()).draft).toContain("Send a new link");
  await db.query("update messages set status='sent' where dedupe_key like 'offer-terms:%'");
  await age(15 * 24);
  expect(await remindManagers(db)).toEqual({ reminded: 0, failed: 0 });
  expect((await shown()).draft).toMatch(/expired[\s\S]*Send a new link/);
});

test("the form link stops after 14 days, and a failed email says so", async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const ask = () => manage(id, "", form({ intent: "ask", manager_name: "Dana Ellis", manager_email: "dana@example.com" }));
  vi.spyOn(messages, "sendEmail").mockRejectedValueOnce(new Error("Offline"));
  await expect(ask()).resolves.toMatch(/could not be sent/);
  await expect(ask()).resolves.toBe("");
  const { token } = (await lookup(db, id)).offer.terms.request!;
  expect(await readRequest(db, token)).not.toBeNull();
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 15 * 86_400_000);
  expect(await readRequest(db, token)).toBeNull();
});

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
  const revision = await saveDraft(db, id, "", terms);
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
