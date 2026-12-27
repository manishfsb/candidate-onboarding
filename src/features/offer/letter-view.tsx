import Image from "next/image";
import type { ReactNode } from "react";
import logomark from "@/features/portal/email-assets/logomark.png";
import { ACCEPTANCE, signedOn } from "./config";
import { HEADINGS, fitsPdf, splitLead } from "./letter";
import { LetterViewer } from "./letter-viewer";
import s from "./offer.module.css";

type Signature = { name: string; at: Date };

/** Shows the letter as a PDF. `pdf` is the route that creates it for this reader. */
export function LetterView({ text, pdf, signature }: { text: string; pdf: string; signature?: Signature }) {
  const letter = <LetterText text={text} signature={signature}/>;
  return fitsPdf(text + (signature?.name ?? "")) ? <LetterViewer src={pdf} signed={Boolean(signature)}>{letter}</LetterViewer> : letter;
}

/** Adds the logo, headings and signature. The words are exactly the saved text, which the fingerprint covers. */
export function LetterText({ text, signature, signing }: { text: string; signature?: Signature; /** The fields the candidate signs with. */ signing?: ReactNode }) {
  return <article aria-label="Offer letter" className={s.paper}>
    <p className={s.logo}><Image src={logomark} alt="" width={34} height={33}/>Niural</p>
    {text.split("\n\n").map((block, i) => {
      if (HEADINGS.includes(block)) return <h4 key={i}>{block}</h4>;
      const [lead, rest] = splitLead(block);
      return <p key={i}>{lead && <u>{lead}</u>}{rest}</p>;
    })}
    <div className={s.signature} id="sign">
      {signing ?? <>
        <div className={s.signLines}>
          <div><p className={s.script}>{signature?.name ?? <>&nbsp;</>}</p><span>Candidate signature</span></div>
          <div><p className={s.signDate}>{signature ? signedOn(signature.at) : <>&nbsp;</>}</p><span>Date signed</span></div>
        </div>
        <p className={s.accepted}><span role="img" aria-label={signature ? "Checked" : "Not checked"}>{signature ? "☑" : "☐"}</span><span>{ACCEPTANCE}</span></p>
      </>}
    </div>
  </article>;
}
