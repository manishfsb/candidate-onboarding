import Image from "next/image";
import logomark from "@/features/portal/email-assets/logomark.png";
import { utc } from "./config";
import { HEADINGS, LEADS } from "./letter";
import s from "./offer.module.css";

/** Adds the logo, headings and signature. The words are exactly the saved text, which the fingerprint covers. */
export function LetterView({ text, signature }: { text: string; signature?: { name: string; at: Date } }) {
  return <article aria-label="Offer letter" className={s.paper}>
    <p className={s.logo}><Image src={logomark} alt="" width={34} height={33}/>Niural</p>
    {text.split("\n\n").map((block, i) => {
      if (HEADINGS.includes(block)) return <h4 key={i}>{block}</h4>;
      const lead = LEADS.find(words => block.startsWith(words + " "));
      return <p key={i}>{lead ? <><u>{lead}</u>{block.slice(lead.length)}</> : block}</p>;
    })}
    <div className={s.signature}>
      {signature ? <>
        <p className={s.script}>{signature.name}</p>
        <p>{signature.name} · Signed electronically {utc(signature.at)}</p>
      </> : <><p className={s.script}>&nbsp;</p><p>Candidate signature</p></>}
    </div>
  </article>;
}
