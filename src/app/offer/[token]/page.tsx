import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { accept } from "@/features/offer/actions";
import { signedOn } from "@/features/offer/config";
import { LetterText, LetterView } from "@/features/offer/letter-view";
import { pdfVersion, readLink } from "@/features/offer/service";
import { SignForm } from "@/features/offer/sign-form";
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

  return <div className={`${s.portal} ${s.sheet}`} id="offer">
    <div className={s.lead}>
      <div>
        <p className={s.kicker}>Niural · {signed ? "Signed offer" : "Employment offer"}</p>
        <h1>{offer.terms.job_title}</h1>
      </div>
      <p className={s.muted}>{signed ? <>Signed {signedOn(offer.signed_at)}</> : <>Sign before {signedOn(new Date(signBy))} · <a href="#sign">Go to signature ↓</a></>}</p>
    </div>
    {signed ? <>
      <p className={`${s.success} ${s.done}`} role="status">Offer accepted. We’re emailing you a copy. You can also save the signed letter here before {signedOn(new Date(expires))}.</p>
      <LetterView text={letter} pdf={`/offer/${token}/letter.pdf${pdfVersion(offer)}`} signature={{ name: offer.signature_name, at: offer.signed_at }}/>
    </> : <LetterText text={letter} signing={<SignForm candidate={candidate} action={accept.bind(null, token, offer.letter_hash)}/>}/>}
  </div>;
}
