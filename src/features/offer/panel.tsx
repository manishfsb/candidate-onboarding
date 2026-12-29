import Link from "next/link";
import { MockLabel } from "@/components/panel";
import { Icon } from "@/features/dashboard/icons";
import { sha256 } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { manage } from "./actions";
import { deadlines, offerConfig, utc } from "./config";
import { DraftReview } from "./draft-review";
import { OfferForm } from "./form";
import { loadJobPost } from "./job-post";
import { LetterSteps } from "./letter-steps";
import { LetterView } from "./letter-view";
import { eligible, lookup, messageStatus, pdfVersion, requestUntil, upToDate, type TermsRequest } from "./service";
import { TermsForm } from "./terms-form";
import s from "./offer.module.css";

function Reviewer() {
  return <label>Your name<input required minLength={2} maxLength={offerConfig.maxNameLength} name="reviewer" autoComplete="name"/></label>;
}

/** Emails a private link, so the hiring manager needs no login. */
function AskManager({ request, delivery, suggested, action }: {
  request?: TermsRequest; delivery?: { status: string; is_mock: boolean }; suggested?: { name: string; email: string }; action: (data: FormData) => Promise<string>;
}) {
  const start = request ?? suggested;
  const form = <OfferForm intent="ask" label={request ? "Send a new link" : "Email the letter"} busy="Sending…" action={action}>
    <div className={s.fields}>
      <label>Hiring manager<input name="manager_name" required minLength={2} maxLength={offerConfig.maxNameLength} defaultValue={start?.name}/></label>
      <label>Email<input name="manager_email" type="email" required defaultValue={start?.email}/></label>
    </div>
  </OfferForm>;
  return <div className={s.ask}><div className={s.stack}>
    <h3>Ask the hiring manager</h3>
    {request ? <>
      {delivery?.status !== "sent" ? <p className={s.warning}>The email to {request.name} · {request.email} {["sending", "stuck"].includes(delivery?.status ?? "") ? "may not have arrived" : "did not go out"}. Send a new link.</p>
        : <p>{delivery.is_mock && <><MockLabel/> </>}The letter was emailed to {request.name} · {request.email} · {utc(new Date(request.sent_at))}. The link works until {utc(new Date(requestUntil(request)))}.</p>}
      <details className={s.details}><summary>Ask again or ask someone else</summary>
        <p className={s.muted}>The earlier link stops working.</p>{form}
      </details>
      <p className={s.muted}>Until the offer is sent, {request.name} can change the terms and approve the letter.</p>
      <OfferForm intent="revoke" label="Turn off this link" busy="Turning off…" danger action={action}/>
    </> : <><p className={s.muted}>They get a private link to fill in the letter, see the PDF and approve it. No login is needed.</p>{form}</>}
  </div></div>;
}

/** Shown inside the hiring stages of the candidate. Only one part has the id that emails and the homepage link to. */
export interface OfferParts {
  /** The form and the draft, once every interview is finished. */
  draft: React.ReactNode;
  /** The letter as it was sent for signing. */
  sent: React.ReactNode;
  /** The letter with the signature. */
  signed: React.ReactNode;
}

export async function offerParts(applicationId: string): Promise<OfferParts> {
  const db = await getDb();
  const { person, offer } = await lookup(db, applicationId);
  const action = manage.bind(null, applicationId, offer?.id ?? "");
  if (offer && offer.status !== "draft") {
    const pdf = `/api/admin/offers/${applicationId}/letter${pdfVersion(offer)}`;
    const signed = offer.status === "signed";
    return { draft: null, sent: <Sent offer={offer} email={person.email} pdf={pdf} action={action}/>,
      signed: signed && <Signed offer={offer} email={person.email} pdf={pdf} action={action}/> };
  }
  if (person.status !== "in_interview" || (!offer && !eligible(person))) return { draft: null, sent: null, signed: null };

  const post = await loadJobPost(db, applicationId);
  const [lastInterviewer] = await db.query<{ name: string; email: string }>(
    `select v.name, v.email from interviews i join interviewers v on v.id=i.interviewer_id
     where i.application_id=$1 and i.status='completed' order by i.round desc limit 1`, [applicationId]);
  const request = offer?.terms.request;
  const [asked] = request ? await db.query<{ status: string; is_mock: boolean }>(
    `select ${messageStatus("m")} as status, is_mock from messages m where dedupe_key=$1`, ["offer-terms:" + sha256(request.token)]) : [];
  const waiting = offer && !offer.letter_text;
  const pdf = offer ? `/api/admin/offers/${applicationId}/letter${pdfVersion(offer)}` : "";
  return { sent: null, signed: null, draft: <div id="offer" className={s.panel}>
    {!eligible(person) ? <p className={s.muted}>Available after all interview rounds are complete ({person.done} of {person.needed}).</p> : <>
      <div className={s.heading}>{waiting && request && asked?.status === "sent"
        ? <span className={s.asked} title={`Emailed to ${request.name}, who has to confirm the offer`}><Icon name="mail" size={16}/><Icon name="hourglass" size={14}/>{request.name}</span>
        : <span className={s.tag}>{waiting ? "Waiting for the hiring manager" : offer ? "Draft" : "Ready to draft"}</span>}</div>
      {(request || !offer || waiting) && <AskManager key={"ask" + offer?.id} request={request} delivery={asked} suggested={lastInterviewer} action={action}/>}
      <LetterSteps key="letter" id={offer?.id ?? ""} reuse={Boolean(offer && upToDate(offer, person))} folded={!offer || waiting ? "Fill in the letter yourself" : undefined}
        editor={<TermsForm terms={waiting ? undefined : offer?.terms} candidate={person.full_name} title={person.title} post={post} action={action}/>}
        saved={offer?.letter_text && <DraftReview offer={offer} post={post} pdf={pdf} action={action}><Reviewer/></DraftReview>}/>
      {offer && !waiting && !request && <details className={s.details}><summary>Send this draft to the hiring manager</summary>
        <AskManager suggested={lastInterviewer} action={action}/>
      </details>}
    </>}
  </div> };
}

interface SentOffer {
  offer: NonNullable<Awaited<ReturnType<typeof lookup>>["offer"]>;
  /** The candidate's address now. The letter keeps the one it was sent to. */
  email: string;
  pdf: string;
  action: (data: FormData) => Promise<string>;
}

function Sent({ offer, email, pdf, action }: SentOffer) {
  const to = offer.terms.review?.recipient ?? email;
  const sent = <p className={s.muted}>Sent to {to} · {utc(offer.sent_at)}</p>;
  if (offer.status === "signed") return <div className={`${s.panel} ${s.stack}`}>
    {sent}
    <LetterView text={offer.letter_text ?? ""} pdf={`${pdf}&view=sent`}/>
  </div>;
  const { signBy } = deadlines(offer.sent_at, offer.terms.start_date);
  const expired = new Date().getTime() >= signBy;
  return <div id="offer" className={`${s.panel} ${s.stack}`}>
    <div><span className={s.tag}>{expired ? "Expired" : "Awaiting signature"}</span></div>
    <p>{expired ? "Signing closed" : "Sign before"} {utc(new Date(signBy))}. {expired && "Withdraw this offer to prepare a new one."}</p>
    {sent}
    <p>Signing link · {to} · {offer.delivery ?? "not delivered"} {offer.mocked && <MockLabel/>} · <Link href="/admin/outbox">View outbox</Link></p>
    {offer.mocked && !expired && <a href={`/offer/${offer.sign_token}`} target="_blank" rel="noreferrer">Open mock signing link ↗</a>}
    {!expired && <Resend action={action} emails={[{ key: "offer", name: "The signing link", to, state: offer.delivery }]}/>}
    <LetterView text={offer.letter_text ?? ""} pdf={pdf}/>
    <details className={s.details}><summary>Withdraw offer</summary>
      <OfferForm action={action} intent="withdraw" label="Withdraw and disable link" busy="Withdrawing…" danger>
        <p>This returns the candidate to the interview stage. Contact them separately about the change.</p>
        <Reviewer/>
        <label>Reason<textarea name="reason" required maxLength={offerConfig.maxTermLength}/></label>
      </OfferForm>
    </details>
  </div>;
}

function Signed({ offer, email, pdf, action }: SentOffer) {
  const to = offer.terms.review?.recipient ?? email;
  return <div id="offer" className={`${s.panel} ${s.stack}`}>
    <Resend action={action} emails={[
      { key: "signed", name: "The manager alert", to: offer.terms.manager_email, state: offer.delivery },
      { key: "signed-copy", name: "The signed copy", to, state: offer.copy },
    ]}/>
    <LetterView text={offer.letter_text ?? ""} pdf={pdf} signature={{ name: offer.signature_name, at: offer.signed_at }}/>
    <div className={s.muted}>
      <p>Manager alert · {offer.terms.manager_email} · {offer.delivery ?? "not delivered"} {offer.mocked && <MockLabel/>} · <Link href="/admin/outbox">View outbox</Link></p>
      <p>Candidate copy · {to} · {offer.copy ?? "not delivered"}</p>
    </div>
    <details className={s.details}><summary>Signing record</summary>
      <p className={s.muted}>In case a signature is disputed<br/>Signed by {offer.signature_name} · {utc(offer.signed_at)}<br/>IP address · {offer.signer_ip}<br/>SHA-256 · {offer.letter_hash}</p>
    </details>
  </div>;
}

/** Emails that failed can be tried again. One that may have arrived is sent again only after a person checked. */
function Resend({ emails, action }: { emails: { key: string; name: string; to: string; state: string | null }[] } & Pick<SentOffer, "action">) {
  return <>
    {emails.some(({ state }) => !state || state === "failed") && <OfferForm intent="retry" label="Retry email" busy="Retrying…" action={action}/>}
    {emails.filter(({ state }) => state === "stuck").map(({ key, name, to }) =>
      <OfferForm key={key} intent="resend" label="Send it again" busy="Sending…" action={action}>
        <input type="hidden" name="email" value={key}/>
        <p className={s.warning}>{name} to {to} may not have arrived, because the app stopped while sending it. Check with them first.</p>
        <label className={s.consent}><input type="checkbox" name="checked" required/>I checked, and it did not arrive.</label>
      </OfferForm>)}
  </>;
}
