import { Icon } from "@/features/dashboard/icons";
import { AutoRefresh } from "@/features/screening/auto-refresh";
import { sha256 } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { manage } from "./actions";
import { asksSoon } from "./auto-ask";
import { deadlines, offerConfig, utc } from "./config";
import { DraftReview } from "./draft-review";
import { OfferForm } from "./form";
import { loadJobPost } from "./job-post";
import { LetterSteps } from "./letter-steps";
import { LetterView } from "./letter-view";
import { eligible, hiringManager, lookup, messageStatus, pdfVersion, requestUntil, upToDate, type TermsRequest } from "./service";
import { TermsForm } from "./terms-form";
import { ToldLine, WaitingLine } from "./waiting-line";
import s from "./offer.module.css";

function Reviewer() {
  return <label>Your name<input required minLength={2} maxLength={offerConfig.maxNameLength} name="reviewer" autoComplete="name"/></label>;
}

/**
 * Who confirms the offer. The app asks and reminds the hiring manager by itself, so there is a button only for what it
 * cannot know: someone else has to do it, or the link has failed or expired.
 */
function AskManager({ request, delivery, manager, soon, action }: {
  request?: TermsRequest; delivery?: Delivery; manager?: { name: string };
  /** The app is about to send the email. */
  soon?: boolean; action: (data: FormData) => Promise<string>;
}) {
  const until = request && new Date(requestUntil(request));
  const broken = until && (!["sent", "sending"].includes(delivery?.status ?? "") || until.getTime() < new Date().getTime());
  return <div className={s.ask}>
    {request && until ? <WaitingLine name={request.name} delivery={delivery?.status ?? null} mocked={delivery?.is_mock} sentAt={new Date(request.sent_at)}
      remindedAt={delivery?.reminded_at} until={until} what="confirm the offer"/>
      : soon && manager && <div className={s.status}><span className={s.asked} title={`The app is emailing ${manager.name}`}><Icon name="mail" size={16}/><Icon name="hourglass" size={14}/>{manager.name}</span><AutoRefresh/></div>}
    {manager && (broken || (!request && !soon)) && <OfferForm intent="ask" label={request ? "Send a new link" : `Email ${manager.name}`} busy="Sending…" action={action}/>}
    <details className={s.other}><summary><Icon name="user" size={15}/>Ask someone else</summary>
      <OfferForm intent="ask" label="Send" busy="Sending…" action={action}>
        <div className={s.fields}>
          <label>Name<input name="manager_name" required minLength={2} maxLength={offerConfig.maxNameLength}/></label>
          <label>Email<input name="manager_email" type="email" required/></label>
        </div>
      </OfferForm>
      {request && <OfferForm intent="revoke" label="Turn off the link" busy="Turning off…" quiet action={action}/>}
    </details>
  </div>;
}
type Delivery = { status: string; is_mock: boolean; reminded_at: Date | null };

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
    const signed = offer.status === "signed", name = offer.terms.review?.candidate ?? person.full_name;
    return { draft: null, sent: <Sent offer={offer} name={name} pdf={pdf} action={action}/>,
      signed: signed && <Signed offer={offer} name={name} pdf={pdf} action={action}/> };
  }
  if (person.status !== "in_interview" || (!offer && !eligible(person))) return { draft: null, sent: null, signed: null };

  const post = await loadJobPost(db, applicationId);
  const [manager, soon] = await Promise.all([hiringManager(db, applicationId, offer), offer ? false : asksSoon(db, applicationId)]);
  const request = offer?.terms.request;
  const [asked] = request ? await db.query<Delivery>(
    `select ${messageStatus("m")} as status, is_mock,
       (select sent_at from messages r where r.dedupe_key=$2 and r.status='sent') as reminded_at
     from messages m where dedupe_key=$1`, ["offer-terms:" + sha256(request.token), "offer-remind:" + sha256(request.token)]) : [];
  const waiting = offer && !offer.letter_text;
  const pdf = offer ? `/api/admin/offers/${applicationId}/letter${pdfVersion(offer)}` : "";
  return { sent: null, signed: null, draft: <div id="offer" className={s.panel}>
    {!eligible(person) ? <p className={s.muted}>Available after all interview rounds are complete ({person.done} of {person.needed}).</p> : <>
      {!waiting && !soon && <div className={s.heading}><span className={s.tag}>{offer ? "Draft" : "Ready to draft"}</span></div>}
      {(request || !offer || waiting) && <AskManager key={"ask" + offer?.id} request={request} delivery={asked} manager={manager} soon={soon} action={action}/>}
      <LetterSteps key="letter" id={offer?.id ?? ""} reuse={Boolean(offer && upToDate(offer, person))} folded={!offer || waiting ? "Fill in the letter yourself" : undefined}
        editor={<TermsForm terms={offer?.letter_text ? offer.terms : manager && { manager_name: manager.name, manager_email: manager.email }} candidate={person.full_name} title={person.title} post={post} action={action}/>}
        saved={offer?.letter_text && <DraftReview offer={offer} post={post} pdf={pdf} action={action}><Reviewer/></DraftReview>}/>
      {offer && !waiting && !request && <details className={s.details}><summary>Send this draft to the hiring manager</summary>
        <AskManager manager={manager} action={action}/>
      </details>}
    </>}
  </div> };
}

interface SentOffer {
  offer: NonNullable<Awaited<ReturnType<typeof lookup>>["offer"]>;
  /** The candidate, as named in the letter. */
  name: string;
  pdf: string;
  action: (data: FormData) => Promise<string>;
}

function Sent({ offer, name, pdf, action }: SentOffer) {
  if (offer.status === "signed") return <div className={`${s.panel} ${s.stack}`}>
    <div className={s.status}><ToldLine name={name} delivery="sent" what={`The letter was emailed to ${name}`} at={offer.sent_at}/></div>
    <LetterView text={offer.letter_text ?? ""} pdf={`${pdf}&view=sent`}/>
  </div>;
  const { signBy } = deadlines(offer.sent_at, offer.terms.start_date);
  const expired = new Date().getTime() >= signBy;
  return <div id="offer" className={`${s.panel} ${s.stack}`}>
    <WaitingLine name={name} delivery={offer.delivery} mocked={offer.mocked} sentAt={offer.sent_at} until={new Date(signBy)} what="sign the offer"/>
    {expired && <p>Withdraw this offer to prepare a new one.</p>}
    {offer.mocked && !expired && <a href={`/offer/${offer.sign_token}`} target="_blank" rel="noreferrer">Open mock signing link ↗</a>}
    {!expired && <Resend action={action} emails={[{ key: "offer", what: "The signing link", to: name, state: offer.delivery }]}/>}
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

function Signed({ offer, name, pdf, action }: SentOffer) {
  const manager = offer.terms.manager_name;
  return <div id="offer" className={`${s.panel} ${s.stack}`}>
    <Resend action={action} emails={[
      { key: "signed", what: "The alert", to: manager, state: offer.delivery },
      { key: "signed-copy", what: "The signed copy", to: name, state: offer.copy },
    ]}/>
    <div className={s.status}>
      <ToldLine name={manager} delivery={offer.delivery} mocked={offer.mocked} what={`${manager} was told about the signature`} at={offer.signed_at}/>
      <ToldLine name={name} delivery={offer.copy} mocked={offer.mocked} what={`${name} has the signed copy`} at={offer.signed_at}/>
    </div>
    <LetterView text={offer.letter_text ?? ""} pdf={pdf} signature={{ name: offer.signature_name, at: offer.signed_at }}/>
    <details className={s.details}><summary>Signing record</summary>
      <p className={s.muted}>In case a signature is disputed<br/>Signed by {offer.signature_name} · {utc(offer.signed_at)}<br/>IP address · {offer.signer_ip}<br/>SHA-256 · {offer.letter_hash}</p>
    </details>
  </div>;
}

/** Emails that failed can be tried again. One that may have arrived is sent again only after a person checked. */
function Resend({ emails, action }: { emails: { key: string; what: string; to: string; state: string | null }[] } & Pick<SentOffer, "action">) {
  return <>
    {emails.some(({ state }) => !state || state === "failed") && <OfferForm intent="retry" label="Retry email" busy="Retrying…" action={action}/>}
    {emails.filter(({ state }) => state === "stuck").map(({ key, what, to }) =>
      <OfferForm key={key} intent="resend" label="Send it again" busy="Sending…" action={action}>
        <input type="hidden" name="email" value={key}/>
        <p className={s.warning}>{what} to {to} may not have arrived, because the app stopped while sending it. Check with them first.</p>
        <label className={s.consent}><input type="checkbox" name="checked" required/>I checked, and it did not arrive.</label>
      </OfferForm>)}
  </>;
}
