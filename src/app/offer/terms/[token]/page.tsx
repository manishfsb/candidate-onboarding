import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { answerRequest } from "@/features/offer/actions";
import { utc } from "@/features/offer/config";
import { DraftReview } from "@/features/offer/draft-review";
import { loadJobPost } from "@/features/offer/job-post";
import { LetterView } from "@/features/offer/letter-view";
import { pdfVersion, readRequest } from "@/features/offer/service";
import { TermsForm } from "@/features/offer/terms-form";
import s from "@/features/offer/offer.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Confirm an offer · Niural", robots: { index: false, follow: false }, referrer: "no-referrer",
};

/** The hiring manager's page: the form, then the letter, then what happened to it. */
export default async function TermsPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = await getDb();
  const found = await readRequest(db, token);
  if (!found) return <div className={s.portal}>
    <div className={s.card}>
      <h1>This link is no longer available</h1>
      <p>Use the latest link in your email. If it still doesn’t open, ask the recruiter for a new one.</p>
    </div>
  </div>;
  const { id, person, offer, request } = found;
  const action = answerRequest.bind(null, token, offer.id);
  const draft = offer.status === "draft";
  const post = draft ? await loadJobPost(db, id) : null;
  const pdf = `/offer/terms/${token}/letter.pdf${pdfVersion(offer)}`;
  const manager = { manager_name: request.name, manager_email: request.email };

  return <div className={s.portal} key={offer.id + offer.status}>
    <div className={s.lead}>
      <div>
        <p className={s.kicker}>Niural · {!draft ? "Offer sent" : offer.letter_text ? "Step 2 of 2: check the letter" : "Step 1 of 2: confirm the terms"}</p>
        <h1>Offer for {person.full_name}</h1>
      </div>
      <p className={s.muted}>{person.title}</p>
    </div>
    <div id="offer" className={s.answer}>
      {post && !offer.letter_text && <div className={s.card}><TermsForm terms={manager} title={person.title} post={post} action={action} label="Confirm and see the letter"/></div>}
      {post && offer.letter_text && <>
        <DraftReview offer={offer} post={post} pdf={pdf} action={action}/>
        <details className={`${s.details} ${s.edit}`}><summary>Change the terms</summary>
          <p className={s.muted}>Update the letter to apply changes, or close this section to approve the saved letter.</p>
          <div className={s.card}><TermsForm terms={offer.terms} title={person.title} post={post} action={action} label="Update the letter"/></div>
        </details>
      </>}
      {!draft && <div className={s.columns}>
        <LetterView text={offer.letter_text ?? ""} pdf={pdf} signature={offer.status === "signed" ? { name: offer.signature_name, at: offer.signed_at } : undefined}/>
        <aside className={s.card}><div className={s.stack} role="status">
          <h2>{offer.status === "signed" ? "Offer signed" : "Offer approved"}</h2>
          <p className={s.success}>{offer.status === "signed" ? `${offer.signature_name} signed on ${utc(offer.signed_at)}.` : `You are done. ${person.full_name} signs next, and we email ${offer.terms.manager_name} when they do.`}</p>
          {offer.status === "sent" && ["failed", "stuck"].includes(offer.delivery ?? "") && <p className={s.warning}>The email to the candidate may not have gone out. The recruiter can send it again.</p>}
        </div></aside>
      </div>}
    </div>
  </div>;
}
