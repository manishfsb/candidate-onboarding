import { isIP } from "node:net";
import { z } from "zod";
import { sendEmail } from "@/lib/adapters/messages";
import { config } from "@/lib/config";
import { newToken, sha256 } from "@/lib/crypto";
import type { Db } from "@/lib/db";
import { transition } from "@/lib/status";
import { ACCEPTANCE, deadlines, offerConfig, utc } from "./config";
import { offerEmail, termsEmail } from "./emails";
import type { Letter } from "./letter-pdf";
import { fitsPdf, matchesTerms, prepareLetter, Terms, type LetterTerms, type Profile, type Review } from "./letter";

export class OfferError extends Error {}
const stale = "The offer changed. Refresh this page before continuing.";
const linkGone = "This link is no longer available. Ask the recruiter for a new one.";
const unavailable = "This link is no longer available. Ask the hiring team for a new link.";

type Applicant = Profile & { status: string; needed: number; done: number };
/** Who was asked for the terms. The token opens the form without a login. It is never the candidate's token. */
export type TermsRequest = { token: string; name: string; email: string; sent_at: string };
type Offer = {
  id: string; application_id: string; status: "draft" | "sent" | "signed";
  terms: LetterTerms & { review?: Review; request?: TermsRequest };
  /** Empty while the hiring manager has been asked but has not answered. */
  letter_text: string | null; letter_hash: string; sign_token: string;
  reviewed_by: string; sent_at: Date; signed_at: Date; signature_name: string; signer_ip: string;
  /** Message status, or "stuck" when the app stopped while sending. */
  delivery: string | null; mocked: boolean | null;
  /** The candidate's own copy, sent after signing. */
  copy: string | null;
};

const interrupted = `now() - interval '${offerConfig.stuckMinutes} minutes'`;
export const messageStatus = (table: string) =>
  `case when ${table}.status='sending' and ${table}.attempted_at < ${interrupted} then 'stuck' else ${table}.status end`;

// Take the application lock before the offer lock for every state change.
export async function lookup(db: Db, id: string, lock = false) {
  const [person] = await db.query<Applicant>(
    `select a.status, c.full_name, c.email, j.title, j.interview_rounds as needed,
       (select count(distinct round)::int from interviews where application_id=a.id
        and status='completed' and round between 1 and j.interview_rounds) as done
     from applications a join candidates c on c.id=a.candidate_id join jobs j on j.id=a.job_id
     where a.id=$1 ${lock ? "for update of a, c, j" : ""}`, [id]);
  if (!person) throw new OfferError("Application unavailable.");
  const [offer] = await db.query<Offer>(
    `select o.*, ${messageStatus("m")} as delivery, m.is_mock as mocked, ${messageStatus("copy")} as copy from offers o
     left join messages m on m.dedupe_key=(case when o.status='signed' then 'signed:' else 'offer:' end) || o.id
     left join messages copy on copy.dedupe_key='signed-copy:' || o.id
     where o.application_id=$1 and o.status <> 'withdrawn' ${lock ? "for update of o" : ""}`, [id]);
  return { person, offer };
}

export function eligible(p: Applicant) {
  return p.status === "in_interview" && p.done === p.needed;
}

/** `link` is the hiring manager's token. It is checked again under the lock, because it can be replaced at any time. */
export async function saveDraft(db: Db, id: string, previous: string, input: z.input<typeof Terms>, link?: string) {
  const terms = Terms.parse(input);
  const { person, offer } = await lookup(db, id);
  if (!eligible(person)) throw new OfferError("Complete every interview round first.");
  if ((offer?.id ?? "") !== previous || (offer && offer.status !== "draft")) throw new OfferError(stale);
  const { text, review } = await prepareLetter(person, terms);
  return db.tx(async t => {
    const current = await lookup(t, id, true);
    checkLink(current.offer, link);
    if (!eligible(current.person) || person.full_name !== current.person.full_name || person.email !== current.person.email
      || current.offer?.id !== offer?.id || current.offer?.status !== offer?.status) throw new OfferError(stale);
    // Give each revision a fresh id so an open review cannot approve its replacement.
    if (offer) await t.query("update offers set status='withdrawn' where id=$1", [offer.id]);
    const [created] = await t.query<{ id: string }>(
      `insert into offers (application_id,terms,letter_text,sign_token) values ($1,$2,$3,$4) returning id`,
      [id, JSON.stringify({ ...terms, review, request: current.offer?.terms.request }), text, newToken()]);
    return created.id;
  });
}

const reviewerName = z.string().trim().min(2).max(offerConfig.maxNameLength);
// Named like the form fields, so an error says which one to check.
const Manager = z.object({ manager_name: reviewerName, manager_email: z.string().trim().toLowerCase().pipe(z.email()) });
export const requestUntil = (request: TermsRequest) => Date.parse(request.sent_at) + offerConfig.linkDays * 86_400_000;

const linkWorks = (request: TermsRequest | undefined, token: string) => request?.token === token && Date.now() < requestUntil(request);
function checkLink(offer: Offer | undefined, link?: string) {
  if (link !== undefined && !linkWorks(offer?.terms.request, link)) throw new OfferError(linkGone);
}

const askedKey = (request: TermsRequest) => "offer-terms:" + sha256(request.token);
/** What became of the email with the hiring manager's link. Null when there never was one. */
export async function askedDelivery(db: Db, request: TermsRequest): Promise<string | null> {
  const [email] = await db.query<{ status: string }>(`select ${messageStatus("m")} as status from messages m where dedupe_key=$1`, [askedKey(request)]);
  return email?.status ?? null;
}

/** Who confirms the offer: whoever was asked, or else the last interviewer. */
export async function hiringManager(db: Db, id: string, offer?: Offer): Promise<{ name: string; email: string } | undefined> {
  if (offer?.terms.request) return offer.terms.request;
  const [last] = await db.query<{ name: string; email: string }>(
    `select v.name, v.email from interviews i join interviewers v on v.id=i.interviewer_id
     where i.application_id=$1 and i.status='completed' order by i.round desc limit 1`, [id]);
  return last;
}

/** Emails the hiring manager a private link to the form. Asking again replaces the link. */
export async function requestTerms(db: Db, id: string, manager: z.input<typeof Manager>) {
  const { manager_name, manager_email } = Manager.parse(manager);
  const request: TermsRequest = { token: newToken(), name: manager_name, email: manager_email, sent_at: new Date().toISOString() };
  const person = await db.tx(async t => {
    const { person, offer } = await lookup(t, id, true);
    if (!eligible(person)) throw new OfferError("Complete every interview round first.");
    if (offer && offer.status !== "draft") throw new OfferError(stale);
    if (offer) await t.query("update offers set terms=$2 where id=$1", [offer.id, JSON.stringify({ ...offer.terms, request })]);
    else await t.query("insert into offers (application_id,terms,sign_token) values ($1,$2,$3)", [id, JSON.stringify({ request }), newToken()]);
    return person;
  });
  await sendEmail({
    applicationId: id, dedupeKey: askedKey(request), to: request.email,
    ...termsEmail({ manager: request.name, candidate: person.full_name, job: person.title, token: request.token, until: utc(new Date(requestUntil(request))) }),
  });
}

/** Ends the hiring manager's access at any time before the offer is sent. */
export async function revokeRequest(db: Db, id: string, revision: string) {
  await db.tx(async t => {
    const { offer } = await lookup(t, id, true);
    if (offer?.id !== revision || offer.status !== "draft") throw new OfferError(stale);
    const terms = { ...offer.terms, request: undefined };
    await t.query(offer.letter_text ? "update offers set terms=$2 where id=$1" : "update offers set terms=$2, status='withdrawn' where id=$1",
      [offer.id, JSON.stringify(terms)]);
  });
}

/** What the PDF needs. The version in the address changes with each draft and status, so a browser never shows an old one. */
export const pdfVersion = (offer: Pick<Offer, "id" | "status">) => `?v=${offer.id}-${offer.status}`;
/** `record` adds the IP address and fingerprint. They settle a dispute about who signed, so only the candidate and the recruiter get them. */
export function letterOf(offer: Offer | undefined, person: Profile, record = false): Letter | null {
  if (!offer?.letter_text) return null;
  return {
    text: offer.letter_text, candidate: offer.terms.review?.candidate ?? person.full_name, region: offer.terms.region,
    signature: offer.status === "signed" ? { name: offer.signature_name, at: offer.signed_at } : undefined,
    record: record && offer.status === "signed" ? { ip: offer.signer_ip, hash: offer.letter_hash } : undefined,
  };
}

/** What the hiring manager's link opens. Null when the link is wrong, old, replaced or withdrawn. */
export async function readRequest(db: Db, token: string) {
  if (!/^[a-zA-Z0-9_-]{32}$/.test(token)) return null;
  const [row] = await db.query<{ application_id: string }>(
    "select application_id from offers where status <> 'withdrawn' and terms->'request'->>'token'=$1", [token]);
  if (!row) return null;
  const { person, offer } = await lookup(db, row.application_id);
  const request = offer?.terms.request;
  if (!request || !linkWorks(request, token)) return null;
  if (offer.status === "draft" && !eligible(person)) return null;
  return { id: row.application_id, person, offer, request };
}

export function needsReason(review: Review) {
  return Boolean(review.check && (review.check.flags.length > 0 || review.check.confidence === "low"));
}

/** False when the letter needs a new draft: the profile changed, the wording changed, or Claude has not checked it. */
export function upToDate(offer: Offer, person: Profile) {
  const { review } = offer.terms;
  return Boolean(review?.check) && review?.candidate === person.full_name && review.recipient === person.email
    && matchesTerms(offer.letter_text, person, offer.terms);
}

export async function approve(db: Db, id: string, revision: string, form: FormData, link?: string) {
  const reviewer = reviewerName.parse(form.get("reviewer"));
  const reason = z.string().trim().max(offerConfig.maxTermLength).parse(form.get("reason") ?? "");
  if (form.get("confirmed") !== "on") throw new OfferError("Confirm you reviewed the letter and interview results.");
  await db.tx(async t => {
    const { person, offer } = await lookup(t, id, true);
    checkLink(offer, link);
    if (!eligible(person) || offer?.id !== revision || offer.status !== "draft") throw new OfferError(stale);
    // One more interview can be arranged after the last planned one. An offer must not cross with its invitation.
    const [open] = await t.query("select 1 from interviews where application_id=$1 and status not in ('completed', 'cancelled')", [id]);
    if (open) throw new OfferError("Another interview is still open. The recruiter has to finish or cancel it before the offer goes out.");
    const terms = Terms.safeParse(offer.terms);
    const review = offer.terms.review;
    if (!terms.success || person.full_name !== review?.candidate || person.email !== review.recipient ||
      !offer.letter_text || !matchesTerms(offer.letter_text, person, terms.data)) {
      throw new OfferError("The profile, start date or letter needs a new draft. Edit the terms and draft again.");
    }
    if (needsReason(review) && !reason) throw new OfferError("Explain why the flagged terms are fine.");
    await transition(t, { applicationId: id, to: "offer", actor: { type: "human", name: reviewer },
      reason: ["Cleared interviews and approved the offer.", review.warning, reason].filter(Boolean).join(" ") });
    await t.query(
      `update offers set status='sent', reviewed_by=$2, reviewed_at=now(), sent_at=now(),
       letter_hash=$3 where id=$1`, [revision, reviewer, sha256(offer.letter_text)]);
  });
}

export async function withdraw(db: Db, id: string, revision: string, form: FormData) {
  const reason = z.string().trim().min(1).max(offerConfig.maxTermLength).parse(form.get("reason"));
  const name = reviewerName.parse(form.get("reviewer"));
  await db.tx(async t => {
    const { person, offer } = await lookup(t, id, true);
    if (person.status !== "offer" || offer?.id !== revision || offer.status !== "sent") throw new OfferError(stale);
    await transition(t, { applicationId: id, to: "in_interview", actor: { type: "human", name },
      reason: `Withdrew offer: ${reason}` });
    await t.query("update offers set status='withdrawn' where id=$1", [revision]);
  });
}

// Delivery is separate from the transaction. Both initial delivery and retries use the same key.
export async function deliver(db: Db, id: string, revision: string) {
  const { person, offer } = await lookup(db, id);
  if (offer?.id !== revision || offer.status === "draft") throw new OfferError(stale);
  const signed = offer.status === "signed";
  const { signBy } = deadlines(offer.sent_at, offer.terms.start_date);
  if (!signed && (person.status !== "offer" || Date.now() >= signBy)) throw new OfferError(unavailable);
  const candidate = offer.terms.review?.candidate ?? person.full_name;
  const recipient = offer.terms.review?.recipient ?? person.email;
  if (!signed) {
    await sendEmail({
      applicationId: id, dedupeKey: "offer:" + revision, to: recipient,
      ...offerEmail({ candidate, job: offer.terms.job_title, token: offer.sign_token, signBy: utc(new Date(signBy)) }),
    });
    return;
  }
  const attachment = await signedPdf(offer, person);
  // One failed email must not stop the other. A retry sends only what failed.
  const results = await Promise.allSettled([
    sendEmail({
      applicationId: id, dedupeKey: "signed:" + revision, to: offer.terms.manager_email, subject: `Offer signed by ${candidate}`,
      text: `${candidate} signed the offer for ${offer.terms.job_title} at ${utc(offer.signed_at)}.\n\nView the signed record: ${config.appUrl()}/admin/candidates/${id}#offer`,
    }),
    sendEmail({
      applicationId: id, dedupeKey: "signed-copy:" + revision, to: recipient, subject: "Your signed offer from Niural",
      text: signedCopy(offer, candidate, Boolean(attachment)), attachment,
    }),
  ]);
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
}

/** The emails of one offer. The value starts the message's dedupe key. */
export const OfferEmail = z.enum(["offer", "signed", "signed-copy"]);

/** After a person checked that one interrupted email did not arrive, this lets that email be sent again. */
export async function releaseStuck(db: Db, id: string, revision: string, email: z.infer<typeof OfferEmail>) {
  await db.query(
    `update messages set status='failed', error='The app stopped while sending' where application_id=$1
     and dedupe_key=$2 and status='sending' and attempted_at < ${interrupted}`,
    [id, `${email}:${revision}`]);
}

/** Nothing when the PDF fonts cannot draw a name, or when it cannot be created. The email then holds the letter as text. */
async function signedPdf(offer: Offer, person: Profile) {
  const letter = letterOf(offer, person, true);
  if (!letter || !fitsPdf(letter.text + offer.signature_name)) return undefined;
  try {
    // Loaded only here, so the other offer pages do not load the PDF library.
    const { letterPdf, pdfName } = await import("./letter-pdf");
    return { filename: pdfName(letter.candidate), pdf: await letterPdf(letter) };
  } catch (error) {
    console.error("Signed PDF failed", offer.id, error instanceof Error ? error.message : error);
    return undefined;
  }
}

/** The candidate keeps this after the link closes, so it holds the whole letter. The IP address and fingerprint are only in the PDF and on the recruiter's page. */
function signedCopy(offer: Offer, candidate: string, attached: boolean) {
  return [
    `Dear ${candidate},`,
    `Thank you for signing. ${attached ? "Your signed offer letter is attached as a PDF. Please save it for your records." : "Keep this email. It is your copy of the signed offer."}`,
    `Signed by: ${offer.signature_name}\nSigned at: ${utc(offer.signed_at)}`,
    `Accepted: ${ACCEPTANCE}`,
    ...(attached ? ["The Niural Recruiting Team"] : ["The letter you signed:", "----------", offer.letter_text, "----------"]),
  ].join("\n\n");
}

export async function readLink(db: Db, token: string, lock = false) {
  if (!/^[a-zA-Z0-9_-]{32}$/.test(token)) return null;
  const [link] = await db.query<{ application_id: string }>(
    "select application_id from offers where sign_token=$1 and status in ('sent','signed')", [token]);
  if (!link) return null;
  const { person, offer } = await lookup(db, link.application_id, lock);
  if (!offer || offer.sign_token !== token || !offer.letter_text || sha256(offer.letter_text) !== offer.letter_hash)
    return null;
  const { expires, signBy } = deadlines(offer.sent_at, offer.terms.start_date);
  const valid = offer.status === "sent" ? person.status === "offer" && Date.now() < signBy
    : offer.status === "signed" && Date.now() < expires;
  if (!valid) return null;
  return { offer, person, letter: offer.letter_text, candidate: offer.terms.review?.candidate ?? person.full_name, signBy, expires };
}

const normalized = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

export async function sign(db: Db, token: string, hash: string, form: FormData, ip: string, agent: string) {
  return db.tx(async t => {
    const link = await readLink(t, token, true);
    if (!link || link.offer.letter_hash !== hash) throw new OfferError(unavailable);
    const { offer, candidate } = link;
    if (offer.status === "signed") return null;
    const signature = z.string().trim().min(1).max(offerConfig.maxNameLength).parse(form.get("signature"));
    if (normalized(signature) !== normalized(candidate)) throw new OfferError(`Enter your full name as shown: ${candidate}.`);
    if (form.get("consent") !== "on") throw new OfferError("Confirm your consent to sign electronically.");
    if (!isIP(ip)) throw new OfferError("We couldn’t record your network address. Contact the hiring team.");
    await transition(t, { applicationId: offer.application_id, to: "offer_signed",
      actor: { type: "candidate", name: signature }, reason: "Accepted the offer and agreed to sign electronically." });
    await t.query(
      `update offers set status='signed', signature_name=$2, signed_at=now(), signer_ip=$3,
       signer_user_agent=$4 where id=$1`, [offer.id, signature, ip, agent.slice(0, 512)]);
    return { id: offer.application_id, revision: offer.id };
  });
}
