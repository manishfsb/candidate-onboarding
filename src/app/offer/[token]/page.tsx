import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { accept } from "@/features/offer/actions";
import { offerConfig, utc } from "@/features/offer/config";
import { OfferForm } from "@/features/offer/form";
import { LetterView } from "@/features/offer/letter-view";
import { pdfVersion, readLink } from "@/features/offer/service";
import s from "@/features/offer/offer.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your offer · Niural", robots: { index: false, follow: false }, referrer: "no-referrer",
};

export default async function OfferPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await readLink(await getDb(), token);
  if (!link) return <div className={s.portal}>
    <div className={s.card}>
      <h1>Offer link unavailable</h1>
      <p>Use the latest link in your email. If it still doesn’t open, ask the hiring team for a new link.</p>
    </div>
  </div>;
  const { offer, letter, candidate, signBy, expires } = link;
  const signed = offer.status === "signed";

  return <div className={s.portal}>
    <div className={s.lead}>
      <div>
        <p className={s.kicker}>Niural · {signed ? "Signed offer" : "Employment offer"}</p>
        <h1>{offer.terms.job_title}</h1>
      </div>
      <p className={s.muted}>{signed ? "Signed" : "Issued"} {utc(signed ? offer.signed_at : offer.sent_at)}</p>
    </div>
    <div className={s.columns}>
      <LetterView text={letter} pdf={`/offer/${token}/letter.pdf${pdfVersion(offer)}`} signature={signed ? { name: offer.signature_name, at: offer.signed_at } : undefined}/>
      <aside className={s.card}>
        {signed ? <div className={s.stack} role="status">
          <h2>Offer accepted</h2>
          <p className={s.success}>Signed by <strong>{offer.signature_name}</strong><br/>{utc(offer.signed_at)}</p>
          <p>Your signature is recorded and we’re emailing you a copy. You can also open the signed PDF and save it before {utc(new Date(expires))}.</p>
          <p className={s.muted}>Letter fingerprint (SHA-256)<br/>{offer.letter_hash}</p>
        </div> : <OfferForm intent="accept" label="Sign and accept offer" busy="Recording signature…" action={accept.bind(null, token, offer.letter_hash)}>
          <h2>Accept your offer</h2>
          <p>Read the full letter, then sign before <strong>{utc(new Date(signBy))}</strong>.</p>
          <label>Full name<input name="signature" type="text" autoComplete="name" maxLength={offerConfig.maxNameLength} required aria-describedby="sign-as"/></label>
          <p className={s.muted} id="sign-as">Enter your name as it appears in the letter, {candidate}.</p>
          <label className={s.consent}>
            <input name="consent" required type="checkbox"/>
            I accept the terms in this letter and agree to use my typed name as my electronic signature.
          </label>
          <p className={s.muted}>We’ll record your signature, signing time, IP address and browser information. You cannot change your signature once submitted.</p>
        </OfferForm>}
      </aside>
    </div>
  </div>;
}
