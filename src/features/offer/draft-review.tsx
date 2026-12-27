import type { ReactNode } from "react";
import { MockLabel } from "@/components/panel";
import { isLive } from "@/lib/config";
import { offerConfig } from "./config";
import { OfferForm } from "./form";
import { payWarning, type JobPost } from "./job-post";
import type { LetterTerms, Review } from "./letter";
import { LetterView } from "./letter-view";
import { needsReason } from "./service";
import s from "./offer.module.css";

/** Replaces the PDF below it with the editable letter while it is open. */
export function EditLetter({ children }: { children: ReactNode }) {
  return <details className={s.edit}><summary><span>Edit the letter</span><span>Back to the saved letter</span></summary>{children}</details>;
}

/** The finished letter with its checks, and the button that sends it. */
export function DraftReview({ offer, post, pdf, action, children }: {
  offer: { letter_text: string | null; terms: LetterTerms & { review?: Review } }; post: JobPost; pdf: string;
  action: (form: FormData) => Promise<string>; children?: ReactNode;
}) {
  const { review } = offer.terms;
  if (!offer.letter_text || !review) return null;
  const warning = payWarning(post, offer.terms);
  return <div className={s.review}>
    <LetterView text={offer.letter_text} pdf={pdf}/>
    <div className={s.stack}>
      <h3>Review before sending</h3>
      <p>To {review.candidate} · {review.recipient}</p>
      <p className={s.success}>The letter uses our template and the confirmed terms.</p>
      {warning && <p className={s.warning}>{warning}</p>}
      {review.warning && <p className={s.warning}>{review.warning}</p>}
      {review.check && <div className={s.stack}>
        <p className={s.muted}>Typed terms checked by {review.check.model} · {review.check.confidence} confidence</p>
        {review.check.flags.length === 0 ? <p>No problems found in the typed terms.</p> :
          review.check.flags.map((flag, i) => <div className={s.warning} key={i}>
            {/* Drafts saved before the field was recorded have none. */}
            <strong>{(flag.field ?? "typed terms").replaceAll("_", " ").replace(/^./, c => c.toUpperCase())}</strong>
            <blockquote>“{flag.quote}”</blockquote>{flag.concern}
          </div>)}
      </div>}
      <OfferForm intent="approve" label="Approve and send to candidate" busy="Sending…" action={action}>
        {children}
        {needsReason(review) && <label>Why are these terms fine?
          <textarea name="reason" required maxLength={offerConfig.maxTermLength}/></label>}
        <label className={s.consent}><input type="checkbox" name="confirmed" required/>
          I confirm all rounds were cleared and I reviewed the full letter.</label>
        {!isLive.google() && <p className={s.muted}><MockLabel/> Email goes to the outbox only.</p>}
      </OfferForm>
    </div>
  </div>;
}
