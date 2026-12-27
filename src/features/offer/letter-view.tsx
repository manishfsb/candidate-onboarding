import Image from "next/image";
import logomark from "@/features/portal/email-assets/logomark.png";
import { utc } from "./config";
import { HEADINGS, fitsPdf, splitLead } from "./letter";
import { LetterViewer } from "./letter-viewer";
import s from "./offer.module.css";

type Signature = { name: string; at: Date };

/** Shows the letter as a PDF. `pdf` is the route that creates it for this reader. */
export function LetterView({ text, pdf, signature }: { text: string; pdf: string; signature?: Signature }) {
  const letter = <LetterText text={text} signature={signature}/>;
  return fitsPdf(text + (signature?.name ?? "")) ? <LetterViewer src={pdf}>{letter}</LetterViewer> : letter;
}

/** Adds the logo, headings and signature. The words are exactly the saved text, which the fingerprint covers. */
function LetterText({ text, signature }: { text: string; signature?: Signature }) {
  return <article aria-label="Offer letter" className={s.paper}>
    <p className={s.logo}><Image src={logomark} alt="" width={34} height={33}/>Niural</p>
    {text.split("\n\n").map((block, i) => {
      if (HEADINGS.includes(block)) return <h4 key={i}>{block}</h4>;
      const [lead, rest] = splitLead(block);
      return <p key={i}>{lead && <u>{lead}</u>}{rest}</p>;
    })}
    <div className={s.signature}>
      {signature ? <>
        <p className={s.script}>{signature.name}</p>
        <p>{signature.name} · Signed electronically {utc(signature.at)}</p>
      </> : <><p className={s.script}>&nbsp;</p><p>Candidate signature</p></>}
    </div>
  </article>;
}
