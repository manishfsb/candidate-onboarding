"use client";

import Image from "next/image";
import { useContext, useState, type ReactNode } from "react";
import logomark from "@/features/portal/email-assets/logomark.png";
import { longDate } from "./config";
import { OfferForm } from "./form";
import { ShowSaved } from "./letter-steps";
import s from "./offer.module.css";

type Field = "job_title" | "work_location" | "start_date" | "manager_name" | "manager_email" | "currency" | "base_salary" | "pay_period"
  | "compensation_structure" | "bonus" | "equity" | "custom_terms";
export type Values = Record<Field | "region", string>;

const LINES: Partial<Record<Field, { label: string; empty: string }>> = {
  job_title: { label: "Job title", empty: "job title" },
  work_location: { label: "Work location", empty: "work location" },
  manager_name: { label: "Reporting manager", empty: "reporting manager" },
};
const AREAS: Partial<Record<Field, { label: string; empty: string; required?: boolean }>> = {
  compensation_structure: { label: "Pay structure", empty: "For example: Paid twice a month.", required: true },
  bonus: { label: "Bonus (optional)", empty: "Add a bonus. If this stays empty, the letter leaves it out." },
  equity: { label: "Equity (optional)", empty: "Add equity. If this stays empty, the letter leaves it out." },
  custom_terms: { label: "Additional terms (optional)", empty: "Add other terms. If this stays empty, the letter leaves this section out." },
};

const AMOUNT = "\\d+(\\.\\d{1,2})?|\\d{1,3}(,\\d{3})+(\\.\\d{1,2})?";
/** "120000.5" becomes "120,000.50". A mistyped amount such as "12,00" stays as it is, so the form can refuse it. */
const withCommas = (amount: string) => {
  if (!new RegExp(`^(${AMOUNT})$`).test(amount.trim())) return amount;
  const [whole, cents] = amount.trim().replaceAll(",", "").split(".");
  return whole.replace(/\B(?=(\d{3})+$)/g, ",") + (cents ? "." + cents.padEnd(2, "0") : "");
};

/** The letter as the candidate will read it, with its changeable parts as fields. The fixed wording comes from the letter template. */
export function LetterEditor({ start, candidate, blocks, today, currencies, maxName, maxTerm, locationHint, payNote, equity, action }: {
  start: Values; candidate: string; blocks: Record<"us" | "other", string[]>; today: string; currencies: string[]; maxName: number; maxTerm: number;
  locationHint: string; payNote: string; equity: string; action: (form: FormData) => Promise<string>;
}) {
  const [first] = useState({ ...start, base_salary: withCommas(start.base_salary) });
  const [values, setValues] = useState(first);
  const showSaved = useContext(ShowSaved);
  const confirm = async (form: FormData) => {
    if (!showSaved || Object.entries(first).some(([key, value]) => values[key as keyof Values] !== value)) return action(form);
    showSaved();
    return "";
  };
  const set = (key: keyof Values) => (event: { target: { value: string } }) => setValues(now => ({ ...now, [key]: event.target.value }));

  const control = (key: Field) => {
    const value = values[key];
    const common = { name: key, value, onChange: set(key) };
    const line = LINES[key], area = AREAS[key];
    if (line) return <span className={s.blank} data-value={value || line.empty}>
      <input {...common} type="text" size={1} required maxLength={maxName} aria-label={line.label} placeholder={line.empty}/></span>;
    if (area) return <span className={s.blankArea} data-value={(value || area.empty) + " "}>
      <textarea {...common} rows={1} required={area.required} maxLength={maxTerm} aria-label={area.label} placeholder={area.empty}/></span>;
    if (key === "start_date") return <span className={`${s.blank} ${s.date}`} data-value={longDate(value) || "choose a start date"}>
      <input {...common} type="date" required min={today} aria-label="Start date"
        onClick={event => { try { event.currentTarget.showPicker(); } catch { /* The date can still be typed. */ } }}/></span>;
    if (key === "base_salary") return <span className={s.blank} data-value={value || "base pay"}>
      <input {...common} size={1} required inputMode="decimal" pattern={AMOUNT} title="An amount such as 120,000 or 45.50"
        aria-label="Base pay" placeholder="base pay" onBlur={() => setValues(now => ({ ...now, base_salary: withCommas(now.base_salary) }))}/></span>;
    if (key === "currency") return <span className={s.choice}><select {...common} required aria-label="Currency">
      {!value && <option value="" disabled>currency</option>}{currencies.map(code => <option key={code}>{code}</option>)}</select></span>;
    return <span className={s.choice}><select {...common} aria-label="Pay period"><option value="year">year</option><option value="hour">hour</option></select></span>;
  };

  // Each field appears once. Where the letter repeats a term, the words follow what was typed.
  const seen = new Set<string>();
  const fill = (block: string) => block.split(/\{\{(\w+)\}\}/).map((part, i): ReactNode => {
    if (i % 2 === 0) return part;
    if (part === "full_name") return candidate;
    const key = part as Field;
    if (seen.has(key)) return values[key] || LINES[key]?.empty;
    seen.add(key);
    return <span key={i}>{control(key)}</span>;
  });
  // The letter names the manager. Their address is only used to tell them about the signature, so it is never shown.
  const known = Boolean(first.manager_email) && values.manager_name.trim() === first.manager_name;
  const { us, other } = blocks;
  const region = values.region as "us" | "other" | "";

  const letter = <article aria-label="Offer letter with fields" className={`${s.paper} ${s.write}`}>
    <p className={s.logo}><Image src={logomark} alt="" width={34} height={33}/>Niural</p>
    {us.map((block, i) => {
      const heading = !/[.,}]|\n/.test(block);
      const text = region ? blocks[region][i] : block === other[i] ? block : heading ? "Employment" : "Choose the employment rules to see this part.";
      if (heading) return <h4 key={i}>{text}</h4>;
      const [, lead, rest] = /^((?:Base pay|Pay structure|Bonus|Equity)\.)?([\s\S]*)$/.exec(text)!;
      return <p key={i}>{lead && <u>{lead}</u>}{fill(rest)}</p>;
    })}
  </article>;

  return <OfferForm action={confirm} intent="draft" label="Confirm the letter" busy="Preparing the letter…" beside={letter}>
    <h3>Fill in the letter</h3>
    <p>Click a <span className={s.sample}>blue field</span> in the letter to change it. The other words are Niural’s standard letter.</p>
    <p className={s.muted}>{payNote}</p>
    {equity && <p className={s.muted}>Equity uses our usual wording, because the job post offers it: “{equity}”</p>}
    {locationHint && <p className={s.muted}>The job post names several places. Choose one for the work location: {locationHint}</p>}
    {known ? <input type="hidden" name="manager_email" value={first.manager_email}/>
      : <label>Email of {values.manager_name.trim() || "the reporting manager"}<input name="manager_email" type="email" required maxLength={maxName}
        value={values.manager_email === first.manager_email ? "" : values.manager_email} onChange={set("manager_email")}/></label>}
    <label>Employment rules<select name="region" required value={region} onChange={set("region")}>
      <option value="" disabled>Choose</option>
      <option value="us">United States: at-will and Form I-9</option>
      <option value="other">Another country: local labor law</option>
    </select></label>
    <p className={s.muted}>You will see the finished PDF next. Nothing goes to the candidate yet.</p>
  </OfferForm>;
}
