import Link from "next/link";
import { MockLabel, Panel } from "@/components/panel";
import { sha256 } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { manage } from "./actions";
import { deadlines, offerConfig, utc } from "./config";
import { DraftReview } from "./draft-review";
import { OfferForm } from "./form";
import { loadJobPost } from "./job-post";
import { LetterView } from "./letter-view";
import { eligible, lookup, messageStatus, pdfVersion, requestUntil, type TermsRequest } from "./service";
import { TermsForm } from "./terms-form";
import s from "./offer.module.css";

function Reviewer() {
  return <label>Your name<input required minLength={2} maxLength={offerConfig.maxNameLength} name="reviewer" autoComplete="name"/></label>;
}

/** Emails a private form link, so the hiring manager needs no login. */
function AskManager({ request, delivery, suggested, action }: {
  request?: TermsRequest; delivery?: { status: string; is_mock: boolean }; suggested?: { name: string; email: string }; action: (data: FormData) => Promise<string>;
}) {
  const start = request ?? suggested;
  const form = <OfferForm intent="ask" label={request ? "Send a new link" : "Email the form"} busy="Sending…" action={action}>
    <div className={s.fields}>
      <label>Hiring manager<input name="manager_name" required minLength={2} maxLength={offerConfig.maxNameLength} defaultValue={start?.name}/></label>
      <label>Email<input name="manager_email" type="email" required defaultValue={start?.email}/></label>
    </div>
  </OfferForm>;
  return <div className={s.ask}><div className={s.stack}>
    <h3>Ask the hiring manager</h3>
    {request ? <>
      {delivery?.status !== "sent" ? <p className={s.warning}>The email to {request.name} · {request.email} {["sending", "stuck"].includes(delivery?.status ?? "") ? "may not have arrived" : "did not go out"}. Send a new link.</p>
        : <p>{delivery.is_mock && <><MockLabel/> </>}The form was emailed to {request.name} · {request.email} · {utc(new Date(request.sent_at))}. The link works until {utc(new Date(requestUntil(request)))}.</p>}
      <details className={s.details}><summary>Ask again or ask someone else</summary>
        <p className={s.muted}>The earlier link stops working.</p>{form}
      </details>
      <p className={s.muted}>Until the offer is sent, {request.name} can change the terms and approve the letter.</p>
      <OfferForm intent="revoke" label="Turn off this link" busy="Turning off…" danger action={action}/>
    </> : <><p className={s.muted}>They get a private link to confirm the terms, see the letter and approve it. No login is needed.</p>{form}</>}
  </div></div>;
}

export async function OfferPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const { person, offer } = await lookup(db, applicationId);
  if (!offer && person.status !== "in_interview") return null;
  const post = await loadJobPost(db, applicationId);
  const [lastInterviewer] = await db.query<{ name: string; email: string }>(
    `select v.name, v.email from interviews i join interviewers v on v.id=i.interviewer_id
     where i.application_id=$1 and i.status='completed' order by i.round desc limit 1`, [applicationId]);
  const action = manage.bind(null, applicationId, offer?.id ?? "");
  const review = offer?.terms.review;
  const request = offer?.terms.request;
  const [asked] = request ? await db.query<{ status: string; is_mock: boolean }>(
    `select ${messageStatus("m")} as status, is_mock from messages m where dedupe_key=$1`, ["offer-terms:" + sha256(request.token)]) : [];
  const draft = offer?.status === "draft";
  const waiting = draft && !offer.letter_text;
  const signed = offer?.status === "signed";
  const signBy = offer?.sent_at && deadlines(offer.sent_at, offer.terms.start_date).signBy;
  const expired = !signed && signBy && new Date().getTime() >= signBy;
  const status = signed ? "Signed" : expired ? "Expired" : waiting ? "Waiting for the hiring manager" : draft ? "Draft" : offer ? "Awaiting signature" : "Ready to draft";
  const pdf = offer ? `/api/admin/offers/${applicationId}/letter${pdfVersion(offer)}` : "";
  const candidateEmail = review?.recipient ?? person.email;
  const emails = !offer || draft ? [] : signed ? [
    { key: "signed", name: "The manager alert", to: offer.terms.manager_email, state: offer.delivery },
    { key: "signed-copy", name: "The signed copy", to: candidateEmail, state: offer.copy },
  ] : [{ key: "offer", name: "The signing link", to: candidateEmail, state: offer.delivery }];
  return <Panel key={offer?.id ?? "new"} title="Offer letter">
    <div id="offer" className={s.panel}>
      <div className={s.heading}>
        {(eligible(person) || (offer && !draft)) && <span className={signed ? s.green : s.tag}>{status}</span>}
      </div>
      {(!offer || draft) && !eligible(person) ?
        <p className={s.muted}>Available after all interview rounds are complete ({person.done} of {person.needed}).</p>
        : !offer || waiting ? <>
          <AskManager request={request} delivery={asked} suggested={lastInterviewer} action={action}/>
          <details className={s.details}><summary>Fill in the form yourself</summary>
            <TermsForm title={person.title} post={post} action={action} label="Create the letter"/>
          </details>
        </>
        : draft ? <>
          {request && <AskManager request={request} delivery={asked} action={action}/>}
          <DraftReview offer={offer} post={post} pdf={pdf} action={action}><Reviewer/></DraftReview>
          <details className={`${s.details} ${s.edit}`}><summary>Edit terms and replace draft</summary>
            <p className={s.muted}>Replace the draft to apply changes, or close this section to review the saved letter.</p>
            <TermsForm terms={offer.terms} title={person.title} post={post} action={action} label="Replace draft"/>
          </details>
          {!request && <details className={s.details}><summary>Send this draft to the hiring manager</summary>
            <AskManager suggested={lastInterviewer} action={action}/>
          </details>}
        </> : <div className={s.stack}>
          {signed ? <p className={s.success}>Signed by <strong>{offer.signature_name}</strong> · {utc(offer.signed_at)} · IP {offer.signer_ip}</p> :
            <p>{expired ? "Signing closed" : "Sign before"} {utc(new Date(signBy))}. {expired && "Withdraw this offer to prepare a new one."}</p>}
          <p className={s.muted}>Approved by {offer.reviewed_by} · {utc(offer.sent_at)}</p>
          <p>{signed ? "Manager alert" : "Signing link"} · {signed ? offer.terms.manager_email : candidateEmail} · {offer.delivery ?? "not delivered"}
            {" "}{offer.mocked && <MockLabel/>} · <Link href="/admin/outbox">View outbox</Link></p>
          {signed && <p>Candidate copy · {candidateEmail} · {offer.copy ?? "not delivered"}</p>}
          {offer.mocked && !signed && !expired && <a href={`/offer/${offer.sign_token}`} target="_blank" rel="noreferrer">Open mock signing link ↗</a>}
          {!expired && emails.some(({ state }) => !state || state === "failed") &&
            <OfferForm intent="retry" label="Retry email" busy="Retrying…" action={action}/>}
          {!expired && emails.filter(email => email.state === "stuck").map(({ key, name, to }) =>
            <OfferForm key={key} intent="resend" label="Send it again" busy="Sending…" action={action}>
              <input type="hidden" name="email" value={key}/>
              <p className={s.warning}>{name} to {to} may not have arrived, because the app stopped while sending it. Check with them first.</p>
              <label className={s.consent}><input type="checkbox" name="checked" required/>I checked, and it did not arrive.</label>
            </OfferForm>)}
          <details className={s.details}><summary>View {signed ? "signed" : "sent"} letter</summary>
            <LetterView text={offer.letter_text ?? ""} pdf={pdf} signature={signed ? { name: offer.signature_name, at: offer.signed_at } : undefined}/>
            <p className={s.muted}>SHA-256 · {offer.letter_hash}</p>
          </details>
          {!signed && <details className={s.details}><summary>Withdraw offer</summary>
            <OfferForm action={action} intent="withdraw" label="Withdraw and disable link" busy="Withdrawing…" danger>
              <p>This returns the candidate to the interview stage. Contact them separately about the change.</p>
              <Reviewer/>
              <label>Reason<textarea name="reason" required maxLength={offerConfig.maxTermLength}/></label>
            </OfferForm>
          </details>}
        </div>}
    </div>
  </Panel>;
}
