import Link from "next/link";
import { MockLabel, Panel } from "@/components/panel";
import { getDb } from "@/lib/db";
import { isLive } from "@/lib/config";
import { manage } from "./actions";
import { deadlines, offerConfig, today, utc } from "./config";
import { OfferForm } from "./form";
import { loadJobPost, payNote, payWarning, suggest, type JobPost } from "./job-post";
import type { LetterTerms } from "./letter";
import { LetterView } from "./letter-view";
import { eligible, lookup, needsReason } from "./service";
import s from "./offer.module.css";

function TermsForm({ terms, title, post, action }: {
  terms?: Partial<LetterTerms>; title: string; post: JobPost; action: (data: FormData) => Promise<string>;
}) {
  const { maxNameLength, maxTermLength, maxSalary } = offerConfig;
  // A new form starts from the job post. An edit starts from the saved draft.
  const start: Partial<LetterTerms> = { ...suggest(post), ...terms };
  return <OfferForm action={action} intent="draft" label={terms ? "Replace draft" : "Draft letter"}
    busy="Drafting and checking…" standard={isLive.ai()}>
    <div className={s.fields}>
      <label>Confirmed job title<input name="job_title" required maxLength={maxNameLength} defaultValue={start.job_title ?? title}/></label>
      <label>Start date <span>(today or later, UTC)</span><input name="start_date" type="date" required min={today()} defaultValue={start.start_date}/></label>
      <div className={s.pay}>
        <label>Base pay<input name="base_salary" required type="number" inputMode="decimal" min="0.01" max={maxSalary} step="0.01" defaultValue={start.base_salary}/></label>
        <label>Per<select name="pay_period" defaultValue={start.pay_period}>
          <option value="year">Year</option><option value="hour">Hour</option>
        </select></label>
        <label>Currency<select name="currency" required defaultValue={start.currency ?? ""}>
          <option value="" disabled>Choose</option>
          {Intl.supportedValuesOf("currency").map(code => <option key={code}>{code}</option>)}
        </select></label>
        <p className={s.muted}>{payNote(post)}</p>
      </div>
      <label>Compensation structure<textarea name="compensation_structure" rows={3} required maxLength={maxTermLength} placeholder="e.g. Paid twice a month." defaultValue={start.compensation_structure}/></label>
      <label>Work location<input name="work_location" required maxLength={maxNameLength} placeholder={post.location ? undefined : `Choose one: ${post.locationHint}`} defaultValue={start.work_location}/></label>
      <label>Employment rules<select name="region" required defaultValue={start.region ?? ""}>
        <option value="" disabled>Choose</option>
        <option value="us">United States: at-will and Form I-9</option>
        <option value="other">Another country: local labor law</option>
      </select></label>
      <label>Reporting manager<input name="manager_name" required maxLength={maxNameLength} defaultValue={start.manager_name}/></label>
      <label>Manager email<input name="manager_email" type="email" required defaultValue={start.manager_email}/></label>
      <label>Bonus <span>(optional)</span><textarea name="bonus" rows={3} maxLength={maxTermLength} defaultValue={start.bonus}/></label>
      <label>Equity <span>({post.equity ? "in the job post, so our usual wording is filled in" : "not in the job post"})</span><textarea name="equity" rows={3} maxLength={maxTermLength} defaultValue={start.equity}/></label>
    </div>
    <label>Custom terms or conditions <span>(optional)</span>
      <textarea name="custom_terms" rows={3} maxLength={maxTermLength} defaultValue={start.custom_terms}/>
    </label>
    <p className={s.muted}>{isLive.ai() ? "The letter follows our template. Claude adds one personal paragraph and checks for extra promises." : "Claude is mocked. You’ll review a standard letter."} You decide when to send.</p>
  </OfferForm>;
}

function Reviewer() {
  return <label>Your name<input required minLength={2} maxLength={offerConfig.maxNameLength} name="reviewer" autoComplete="name"/></label>;
}

export async function OfferPanel({ applicationId }: { applicationId: string }) {
  const db = await getDb();
  const { person, offer } = await lookup(db, applicationId);
  if (!offer && person.status !== "in_interview") return null;
  const { post } = await loadJobPost(db, applicationId);
  const action = manage.bind(null, applicationId, offer?.id ?? "");
  const review = offer?.terms.review;
  const draft = offer?.status === "draft";
  const signed = offer?.status === "signed";
  const signBy = offer?.sent_at && deadlines(offer.sent_at, offer.terms.start_date).signBy;
  const expired = !signed && signBy && new Date().getTime() >= signBy;
  const status = signed ? "Signed" : expired ? "Expired" : draft ? "Draft" : offer ? "Awaiting signature" : "Ready to draft";
  return <Panel key={offer?.id ?? "new"} title="Offer letter">
    <div id="offer" className={s.panel}>
      <div className={s.heading}>
        {(eligible(person) || (offer && !draft)) && <span className={signed ? s.green : s.tag}>{status}</span>}
      </div>
      {(!offer || draft) && !eligible(person) ?
        <p className={s.muted}>Available after all interview rounds are complete ({person.done} of {person.needed}).</p>
        : !offer ? <TermsForm title={person.title} post={post} action={action}/>
        : draft ? <>
          <div className={s.review}>
            <LetterView text={offer.letter_text}/>
            <div className={s.stack}>
              <h3>Review before sending</h3>
              <p>To {review?.candidate} · {review?.recipient}</p>
              {review && <>
                <p className={s.muted}>Draft · {review.source}{review.confidence && ` · ${review.confidence} confidence`}</p>
                <p className={s.success}>Names, start date, salary and other terms matched the profile and form at drafting.</p>
                {payWarning(post, offer.terms) && <p className={s.warning}>{payWarning(post, offer.terms)}</p>}
                {Boolean(review.facts?.length) && <div>
                  <p className={s.muted}>Personal paragraph, from the resume:</p>
                  <ul className={s.facts}>{review.facts!.map(fact => <li key={fact}>{fact}</li>)}</ul>
                </div>}
                {review.warning && <p className={s.warning}>{review.warning}</p>}
                {review.check && <div className={s.stack}>
                  <p className={s.muted}>Promise check against the form · {review.check.model} · {review.check.confidence} confidence</p>
                  {review.check.flags.length === 0 ? <p>No extra promises flagged.</p> :
                    review.check.flags.map((flag, i) => <div className={s.warning} key={i}>
                      <blockquote>“{flag.quote}”</blockquote>{flag.concern}
                    </div>)}
                </div>}
                <OfferForm intent="approve" label="Approve and send" busy="Sending…" action={action}>
                  <Reviewer/>
                  {needsReason(review) && <label>How did you verify the promises in this letter?
                    <textarea name="reason" required maxLength={offerConfig.maxTermLength}/></label>}
                  <label className={s.consent}><input type="checkbox" name="confirmed" required/>
                    I confirm all rounds were cleared and I reviewed the full letter and its promises.</label>
                  {!isLive.google() && <p className={s.muted}><MockLabel/> Email goes to the outbox only.</p>}
                </OfferForm>
              </>}
            </div>
          </div>
          <details className={s.details}><summary>Edit terms and replace draft</summary>
            <p className={s.muted}>Replace the draft to apply changes, or close this section to review the saved letter.</p>
            <TermsForm terms={offer.terms} title={person.title} post={post} action={action}/>
          </details>
        </> : <div className={s.stack}>
          {signed ? <p className={s.success}>Signed by <strong>{offer.signature_name}</strong> · {utc(offer.signed_at)} · IP {offer.signer_ip}</p> :
            <p>{expired ? "Signing closed" : "Sign before"} {utc(new Date(signBy))}. {expired && "Withdraw this offer to prepare a new one."}</p>}
          <p className={s.muted}>Approved by {offer.reviewed_by} · {utc(offer.sent_at)}</p>
          <p>{signed ? "Manager alert" : "Signing link"} · {signed ? offer.terms.manager_email : review?.recipient ?? person.email} · {offer.delivery ?? "not delivered"}
            {" "}{offer.mocked && <MockLabel/>} · <Link href="/admin/outbox">View outbox</Link></p>
          {signed && <p>Candidate copy · {review?.recipient ?? person.email} · {offer.copy ?? "not delivered"}</p>}
          {offer.mocked && !signed && !expired && <a href={`/offer/${offer.sign_token}`} target="_blank" rel="noreferrer">Open mock signing link ↗</a>}
          {!expired && [offer.delivery, ...(signed ? [offer.copy] : [])].some(sent => !sent || sent === "failed") &&
            <OfferForm intent="retry" label="Retry email" busy="Retrying…" action={action}/>}
          <details className={s.details}><summary>View {signed ? "signed" : "sent"} letter</summary>
            <LetterView text={offer.letter_text} signature={signed ? { name: offer.signature_name, at: offer.signed_at } : undefined}/>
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
