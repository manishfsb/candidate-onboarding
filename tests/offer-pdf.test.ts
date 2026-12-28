import { inflateSync } from "node:zlib";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import TermsPage from "@/app/offer/terms/[token]/page";
import { GET as adminLetter } from "@/app/api/admin/offers/[id]/letter/route";
import { GET as candidateLetter } from "@/app/offer/[token]/letter.pdf/route";
import { GET as managerLetter } from "@/app/offer/terms/[token]/letter.pdf/route";
import { ACCEPTANCE } from "@/features/offer/config";
import { fitsPdf, template, type LetterTerms } from "@/features/offer/letter";
import { letterPdf } from "@/features/offer/letter-pdf";
import { approve, deliver, lookup, requestTerms, revokeRequest, saveDraft, sign, withdraw } from "@/features/offer/service";
import * as messages from "@/lib/adapters/messages";
import { newSession, SESSION_COOKIE } from "@/lib/auth";
import { migrate, openLocal } from "@/lib/db";
import { seedDemo } from "./helpers/demo";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const id = "00000000-0000-4000-8000-000000000206";
const alex = { full_name: "Alex Example", email: "alex@example.com", title: "Designer" };
const terms: LetterTerms = {
  work_location: "New York City (On-site)", region: "us", pay_period: "year", job_title: "Designer", manager_name: "Sam Example",
  manager_email: "sam@example.com", start_date: "2099-07-01", base_salary: 98000, currency: "USD", compensation_structure: "Paid twice a month.",
};
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [key, value] of Object.entries(fields)) f.set(key, value);
  return f;
};

/** How far down the page each piece of text is drawn, in points. */
function heights(drawn: string) {
  const saved: number[][] = [];
  const found: number[] = [];
  let [scale, y] = [1, 0];
  for (const line of drawn.split("\n")) {
    if (line === "q") saved.push([scale, y]);
    else if (line === "Q") [scale, y] = saved.pop()!;
    else if (line.endsWith(" cm") || line.endsWith(" Tm")) {
      const [, , , d, , f] = line.split(" ").map(Number);
      y += scale * f;
      scale *= d;
    } else if (line.endsWith(" TJ")) found.push(y);
  }
  return found;
}

/** The words drawn on each page, without spaces, because a line break replaces a space. */
function pages(pdf: Buffer) {
  return [...pdf.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(([, stream]) => {
    let drawn = "";
    try { drawn = inflateSync(Buffer.from(stream, "latin1")).toString("latin1"); } catch { return []; }
    if (!drawn.includes("BT")) return [];
    for (const y of heights(drawn)) {
      expect(y).toBeGreaterThan(20);
      expect(y).toBeLessThan(760);
    }
    const hex = [...drawn.matchAll(/\[(.*?)\] TJ/g)].flatMap(([, run]) => [...run.matchAll(/<([0-9a-f]+)>/g)].map(([, h]) => h)).join("");
    return [new TextDecoder("windows-1252").decode(Buffer.from(hex, "hex")).replace(/\s/g, "")];
  });
}
const squash = (text: string) => text.replace(/\s/g, "");

test.each([
  ["a usual letter", {}, 1],
  ["special characters", { bonus: "Up to “10%” – at the company’s discretion… €5,000 • max, café" }, 1],
  ["terms longer than a page", { custom_terms: "A line of the list.\n".repeat(99).trim(), region: "other" as const }, 3],
])("the PDF has every word of %s, in order, with page numbers", async (_, patch, least) => {
  const text = template(alex, { ...terms, ...patch });
  const found = pages(await letterPdf({ text, candidate: alex.full_name, region: "us" }));
  expect(found.length).toBeGreaterThanOrEqual(least);
  const body = found.map((page, i) => {
    const footer = `Offerletter·AlexExamplePage${i + 1}of${found.length}`;
    expect(page.startsWith(footer)).toBe(true);
    return page.slice(footer.length);
  }).join("");
  expect(body).toBe("Niural" + squash(text) + squash("Candidate signature Date signed" + ACCEPTANCE));
});

test("letters the PDF fonts cannot draw are shown as text only", () => {
  expect(fitsPdf("Zoë Nuñez-Šimon – “ok” €5")).toBe(true);
  for (const name of ["Łukasz", "मनिष", "李雷", "🎉"]) expect(fitsPdf(name), name).toBe(false);
});

test("each link opens only its own letter, and only while it works", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  vi.stubEnv("ADMIN_PASSWORD", "test-password");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const url = "http://localhost/letter";
  const manager = async (token: string) => managerLetter(new Request(url), { params: Promise.resolve({ token }) });
  const candidate = async (token: string) => candidateLetter(new Request(url), { params: Promise.resolve({ token }) });
  const admin = async (session?: string, key = id) => adminLetter(new Request(url, { headers: session ? { cookie: `${SESSION_COOKIE}=${session}` } : {} }),
    { params: Promise.resolve({ id: key }) });
  const current = async () => (await lookup(db, id)).offer;
  const read = async (response: Response) => pages(Buffer.from(await response.arrayBuffer())).join("");

  await requestTerms(db, id, form({ manager_name: "Marcus Lee", manager_email: "marcus@example.com" }));
  const waiting = await current();
  const token = waiting.terms.request!.token;
  expect((await manager(token)).status).toBe(404); // no letter yet
  const draft = await saveDraft(db, id, waiting.id, terms, token);
  const { sign_token } = await current();

  const shown = await manager(token);
  expect(shown.status).toBe(200);
  expect(shown.headers.get("content-type")).toBe("application/pdf");
  expect(shown.headers.get("cache-control")).toBe("private, no-store");
  expect(await read(shown)).toContain("USD98,000peryear");
  // The candidate cannot see a draft, and the two links do not work in each other's place.
  for (const response of [await candidate(sign_token), await candidate(token), await manager(sign_token), await manager("x".repeat(32))])
    expect(response.status).toBe(404);
  expect((await admin()).status).toBe(401);
  expect((await admin("wrong")).status).toBe(401);
  expect((await admin(newSession().value, "nope")).status).toBe(404);
  expect((await admin(newSession().value)).status).toBe(200);

  await revokeRequest(db, id, draft);
  expect((await manager(token)).status).toBe(404);
  await approve(db, id, draft, form({ reviewer: "A Reviewer", confirmed: "on" }));
  expect(await read(await candidate(sign_token))).toContain("Candidatesignature");

  const { offer, person } = await lookup(db, id);
  await sign(db, sign_token, offer.letter_hash, form({ signature: person.full_name, consent: "on" }), "203.0.113.9", "Mock browser");
  const signed = await read(await candidate(sign_token));
  expect(signed).toMatch(new RegExp(squash(person.full_name) + "Candidatesignature[A-Z][a-z]+\\d{1,2},20\\d\\dat\\d{1,2}:\\d\\d[AP]MUTCDatesigned"));
  expect(signed).toContain(offer.letter_hash);
  expect(signed).toContain("SignedfromIPaddress:203.0.113.9");
  const recruiters = await read(await admin(newSession().value));
  expect(recruiters).toContain("SignedfromIPaddress:203.0.113.9");
  // The Offer stage shows the letter as it was sent, without the signature and its record.
  const asSent = await read(await adminLetter(new Request(url + "?view=sent", { headers: { cookie: `${SESSION_COOKIE}=${newSession().value}` } }), { params: Promise.resolve({ id }) }));
  expect(asSent).toContain("USD98,000peryear");
  expect(asSent).not.toMatch(/203\.0\.113\.9|AMUTCDatesigned|PMUTCDatesigned/);

  // The page shows the PDF. The download button saves the same file.
  const open = await candidateLetter(new Request(url), { params: Promise.resolve({ token: sign_token }) });
  const save = await candidateLetter(new Request(url + "?v=1&download=1"), { params: Promise.resolve({ token: sign_token }) });
  const name = `filename="Offer letter - ${person.full_name}.pdf"`;
  expect(open.headers.get("content-disposition")).toMatch(/^inline; /);
  expect(save.headers.get("content-disposition")).toMatch(/^attachment; /);
  for (const response of [open, save]) expect(response.headers.get("content-disposition")).toContain(name);
  expect(await read(save)).toBe(signed);

  // The candidate's email has the signed PDF. The manager's alert does not.
  const send = vi.spyOn(messages, "sendEmail");
  await deliver(db, id, draft);
  const mails = send.mock.calls.map(([mail]) => mail);
  expect(mails.map(({ attachment }) => attachment?.filename)).toEqual([undefined, `Offer letter - ${person.full_name}.pdf`]);
  expect(pages(mails[1].attachment!.pdf).join("")).toBe(signed);
  expect(mails[1].text).toContain("attached as a PDF");
  for (const part of ["203.0.113.9", offer.letter_hash]) expect(mails[1].text).not.toContain(part);
});

test("the signed copy has the letter as text when the PDF cannot draw the name", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  await db.query("update candidates set full_name='Łukasz Example' where id=(select candidate_id from applications where id=$1)", [id]);
  const draft = await saveDraft(db, id, "", terms);
  await approve(db, id, draft, form({ reviewer: "A Reviewer", confirmed: "on", reason: "Fine." }));
  const { offer } = await lookup(db, id);
  await sign(db, offer.sign_token, offer.letter_hash, form({ signature: "Łukasz Example", consent: "on" }), "203.0.113.9", "Mock browser");
  const send = vi.spyOn(messages, "sendEmail");
  await deliver(db, id, draft);
  const copy = send.mock.calls[1][0];
  expect(copy.attachment).toBeUndefined();
  expect(copy.text).toContain(offer.letter_text);
  expect(copy.text).not.toContain("attached");
  for (const part of ["203.0.113.9", offer.letter_hash]) expect(copy.text).not.toContain(part);
});

test("a withdrawn offer has no PDF", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  const draft = await saveDraft(db, id, "", terms);
  await approve(db, id, draft, form({ reviewer: "A Reviewer", confirmed: "on" }));
  const { sign_token } = (await lookup(db, id)).offer;
  await withdraw(db, id, draft, form({ reviewer: "A Reviewer", reason: "Changed" }));
  expect((await candidateLetter(new Request("http://localhost"), { params: Promise.resolve({ token: sign_token }) })).status).toBe(404);
});

test("the hiring manager's signed copy leaves out the IP address and fingerprint", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  const db = await openLocal();
  vi.stubGlobal("__db", Promise.resolve(db));
  await migrate(db);
  await seedDemo(db);
  await requestTerms(db, id, form({ manager_name: "Marcus Lee", manager_email: "marcus@example.com" }));
  const waiting = (await lookup(db, id)).offer;
  const draft = await saveDraft(db, id, waiting.id, terms, waiting.terms.request!.token);
  await approve(db, id, draft, form({ reviewer: "Marcus Lee", confirmed: "on" }));
  const { offer, person } = await lookup(db, id);
  await sign(db, offer.sign_token, offer.letter_hash, form({ signature: person.full_name, consent: "on" }), "203.0.113.9", "Mock browser");
  const token = offer.terms.request!.token;
  for (const address of ["http://localhost/letter", "http://localhost/letter?v=1&download=1"]) {
    const response = await managerLetter(new Request(address), { params: Promise.resolve({ token }) });
    expect(response.status).toBe(200);
    const text = pages(Buffer.from(await response.arrayBuffer())).join("");
    expect(text).toContain(squash(person.full_name) + "Candidatesignature");
    for (const part of ["203.0.113.9", offer.letter_hash, "IPaddress", "fingerprint"]) expect(text).not.toContain(part);
  }
  const page = renderToStaticMarkup(await TermsPage({ params: Promise.resolve({ token }) }));
  expect(page).toContain("Offer signed");
  for (const part of ["203.0.113.9", offer.letter_hash]) expect(page).not.toContain(part);
  const send = vi.spyOn(messages, "sendEmail");
  await deliver(db, id, draft);
  for (const [mail] of send.mock.calls) for (const part of ["203.0.113.9", offer.letter_hash]) expect(mail.text).not.toContain(part);
});
