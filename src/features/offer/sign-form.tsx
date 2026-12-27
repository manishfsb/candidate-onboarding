"use client";

import { useState } from "react";
import { ACCEPTANCE, offerConfig, today, longDate } from "./config";
import { OfferForm } from "./form";
import s from "./offer.module.css";

/** The signature part of the letter. The candidate types their name on the line, and the date fills in next to it. */
export function SignForm({ candidate, action }: { candidate: string; action: (form: FormData) => Promise<string> }) {
  const [name, setName] = useState("");
  return <OfferForm action={action} intent="accept" label="Sign and accept offer" busy="Recording signature…">
    <div className={s.signLines}>
      <label>
        <input className={s.script} name="signature" type="text" required maxLength={offerConfig.maxNameLength} autoComplete="name" spellCheck={false}
          placeholder="Click to sign" value={name} onChange={event => setName(event.target.value)} aria-describedby="sign-as"/>
        <span>Candidate signature</span>
      </label>
      <div><p className={s.signDate}>{name.trim() ? longDate(today()) : <>&nbsp;</>}</p><span>Date signed</span></div>
    </div>
    <p id="sign-as">Type your full name as it appears in this letter: {candidate}.</p>
    <label className={s.consent}><input name="consent" type="checkbox" required/><span>{ACCEPTANCE}</span></label>
    <p>We record your signature, the signing time, your IP address and browser information. You cannot change your signature afterwards.</p>
  </OfferForm>;
}
