"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { MockLabel } from "@/components/panel";
import type { FormErrors, Receipt } from "./applications";
import type { Contact } from "./contact";
import { Icon } from "./job-ui";
import type { Listing } from "./jobs";
import { placesOf } from "./places";
import styles from "./portal.module.css";
import { chooseResume, markApplied, useResumeSession } from "./resume-session";
import { Sky } from "./sky";

const inputs = [
  { name: "fullName", label: "Full name", type: "text", autoComplete: "name", maxLength: 150 },
  { name: "email", label: "Email address", type: "email", autoComplete: "email", maxLength: 254 },
  { name: "phone", label: "Phone number", type: "tel", autoComplete: "tel", maxLength: 40, optional: true },
  { name: "linkedin", label: "LinkedIn", type: "text", placeholder: "Profile URL or username" },
  { name: "portfolio", label: "Portfolio or GitHub", type: "text", placeholder: "Website or username", optional: true },
] as const;

const LOGO = "text-2xl font-bold tracking-tighter text-blue-700 sm:text-3xl";

type Props = {
  jobs: Listing[]; initialId: string; maxBytes: number;
  /** For the dashboard: everything can be read, and nothing can be filled in or sent. */
  preview?: boolean;
};

export function ApplicationForm({ jobs, initialId, maxBytes, preview = false }: Props) {
  const [jobId, setJobId] = useState(initialId);
  const [sponsorship, setSponsorship] = useState<"yes" | "no">();
  const [errors, setErrors] = useState<FormErrors>({});
  const focusError = useRef(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [sending, setSending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
  const { file: attachment, contact, reading, error: readError, isMock } = useResumeSession();
  /** The values that a resume filled in, so that nothing typed by hand is ever replaced. */
  const filled = useRef<Contact>({});
  const job = jobs.find((item) => item.id === jobId) ?? jobs[0];
  const limit = `${maxBytes / 1024 ** 2} MB`;
  const tooLarge = `Choose a résumé no larger than ${limit}.`;

  useEffect(() => {
    if (receipt) successRef.current?.focus();
    else if (focusError.current) {
      formRef.current?.querySelector<HTMLElement>('input[aria-invalid="true"], select[aria-invalid="true"], [aria-invalid="true"] input, [role="alert"]')?.focus();
      focusError.current = false;
    }
  }, [receipt, errors]);

  // Preserve any fields edited by the applicant when a file changes or a pending read finishes.
  useEffect(() => {
    const used: (keyof Contact)[] = [];
    for (const { name } of inputs) {
      const input = formRef.current?.elements.namedItem(name);
      if (!(input instanceof HTMLInputElement) || (input.value && input.value !== filled.current[name])) continue;
      input.value = contact?.[name] ?? "";
      input.toggleAttribute("data-autofilled", Boolean(input.value));
      if (contact?.[name]) used.push(name);
    }
    filled.current = Object.fromEntries(used.map((name) => [name, contact?.[name]]));
  }, [contact, attachment]);

  function showErrors(errors: FormErrors) {
    focusError.current = true;
    setErrors(errors);
  }

  function clearError(...keys: (keyof FormErrors)[]) {
    if (!keys.some((key) => errors[key]) && !errors.form) return;
    const next = { ...errors };
    for (const key of keys) delete next[key];
    delete next.form;
    setErrors(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || reading || preview) return;
    const body = new FormData(event.currentTarget);
    const missing: FormErrors = {};
    if (!body.has("requiresSponsorship")) missing.requiresSponsorship = "Select Yes or No to continue.";
    if (!attachment) missing.resume = readError ?? "Choose a résumé to apply.";
    if (!attachment || missing.requiresSponsorship) {
      showErrors(missing);
      return;
    }
    body.set("resume", attachment);
    setSending(true);
    try {
      const response = await fetch("/api/applications", { method: "POST", body });
      if (response.status === 413) {
        showErrors({ resume: tooLarge });
        return;
      }
      const data = await response.json();
      if (response.ok) {
        markApplied(jobId);
        setReceipt(data);
      }
      else showErrors(data.errors ?? { form: "We couldn’t confirm your submission. Please try again." });
    } catch {
      showErrors({ form: "We couldn’t confirm your submission. Check your connection and try again." });
    } finally {
      setSending(false);
    }
  }

  function field(key: keyof FormErrors) {
    return {
      id: key,
      name: key,
      required: key !== "portfolio" && key !== "phone",
      className: styles.field,
      onChange: () => clearError(key),
      "aria-invalid": Boolean(errors[key]),
      "aria-describedby": errors[key] ? `${key}-error` : undefined,
    };
  }

  function error(key: keyof FormErrors) {
    return errors[key] && <p id={`${key}-error`} className="mt-2 text-sm text-red-800">{errors[key]}</p>;
  }

  if (receipt) return (
    <div className={styles.portal}>
      <section className="mx-auto max-w-xl rounded-2xl bg-blue-50 px-6 py-12 text-center">
        <Icon name="check" className="mx-auto mb-5 size-12 rounded-full bg-blue-700 p-3 text-white" />
        <h1 tabIndex={-1} ref={successRef} className="text-3xl font-bold tracking-tight">Application received</h1>
        <p className="mt-4">We received your demo submission for {receipt.title}. No details were sent to Niural.</p>
        <p className="mt-3">We keep only the first application for each email address and role. Repeat submissions won’t replace your résumé or send another email.</p>
        <Link href="/careers" className="mt-6 inline-block font-semibold text-blue-800 underline">View open roles</Link>
      </section>
    </div>
  );

  return (
    <form ref={formRef} method="post" encType="multipart/form-data" action="/api/applications"
      noValidate onSubmit={submit} data-preview={preview || undefined} className={`${styles.portal} ${styles.application}`}>
      <label hidden>Leave this field blank<input type="text" name="companyFax" tabIndex={-1} autoComplete="off" /></label>
      <aside className={styles.rolePanel}>
        <div className="relative z-10 max-sm:pr-[24%]">
          {/* In the dashboard's preview, no link leads away from the dashboard. */}
          {preview ? <span className={LOGO}>Niural</span> : <Link href="/careers" aria-label="Niural careers" className={LOGO}>Niural</Link>}
          <label htmlFor="jobId" className="mt-9 block text-sm text-slate-600 max-sm:sr-only">Applying for</label>
          <div className="relative mt-2 flex items-start justify-between gap-3 rounded-lg focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-blue-700">
            <h2 className="min-w-0 text-xl leading-tight font-bold tracking-tight text-balance wrap-anywhere sm:text-3xl">{job.title}</h2>
            <Icon name="down" className="mt-0.5 size-6 shrink-0 rounded-full bg-white p-1 text-blue-700 sm:size-7" />
            <select {...field("jobId")} className="absolute inset-0 size-full cursor-pointer opacity-0" disabled={sending || preview}
              value={jobId} onChange={(event) => {
                setJobId(event.target.value);
                setSponsorship(undefined);
                clearError("jobId", "requiresSponsorship");
              }}>
              {jobs.map((item) => <option key={item.id} value={item.id}>{item.title} - {item.location}</option>)}
            </select>
          </div>
          {error("jobId")}
          <div className="mt-2 grid gap-3 text-sm sm:mt-6">
            <span className="flex items-center gap-2"><Icon name="pin" className="size-4 shrink-0 text-blue-700" />{job.location}</span>
            <span className="hidden items-center gap-2 sm:flex"><Icon name="team" className="size-4 text-blue-700" />{job.team}</span>
            <span className="hidden items-center gap-2 sm:flex"><Icon name="level" className="size-4 text-blue-700" />{job.experience_level}</span>
          </div>
        </div>
        <div className={styles.scene}><Sky /></div>
      </aside>
      <fieldset disabled={sending || preview} className="grid min-w-0 content-center gap-4 p-5 sm:px-7 sm:py-6 lg:px-10">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Your application</h1>
        <div>
          <label htmlFor="resume" className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-700 ${attachment
            ? "border-emerald-200 bg-emerald-50 hover:border-emerald-600"
            : "border-dashed border-blue-400 bg-blue-50 hover:bg-blue-100"}`}>
            <Icon name={attachment ? "document" : "upload"} className={`size-9 shrink-0 rounded-lg bg-white p-2 shadow-sm ${attachment ? "text-emerald-700" : "text-blue-700"}`} />
            <span className="min-w-0 flex-1 text-sm font-semibold wrap-anywhere">
              {attachment ? attachment.name : <span className="text-blue-800">Autofill from resume</span>}
              <span aria-live="polite" className={`mt-0.5 flex items-center gap-1 text-xs font-normal ${attachment ? "text-emerald-800" : "text-slate-600"}`}>
                {reading ? "Checking file…" : attachment ? <><Icon name="confirmed" className="size-4 shrink-0" /> Résumé attached</> : `PDF or DOCX · Up to ${limit}`}
              </span>
            </span>
            {attachment && <span className="text-sm font-semibold text-blue-800">Replace</span>}
            <input {...field("resume")} type="file" accept=".pdf,.docx" className="sr-only"
              aria-label={attachment ? `Replace résumé, ${attachment.name}` : "Autofill from resume"} required={!attachment}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (attachment) setSponsorship(undefined);
                const form = event.target.form;
                setErrors((old) => Object.fromEntries(Object.entries(old).filter(([key]) => {
                  if (key === "resume" || key === "form") return false;
                  const input = form?.elements.namedItem(key);
                  return !(input instanceof HTMLInputElement) || (input.value && input.value !== filled.current[key as keyof Contact]);
                })));
                event.target.value = "";
                void chooseResume(file, "details", maxBytes);
              }} />
          </label>
          {error("resume")}
          <div aria-live="polite" className="text-sm text-slate-600 empty:hidden">
            {readError && !errors.resume && <p className="mt-2">{readError}{attachment && " Please fill in the fields yourself."}</p>}
            {contact && !Object.keys(contact).length && <p className="mt-2">We found nothing to fill in. Please complete the fields yourself.</p>}
            {isMock && <MockLabel />}
          </div>
        </div>
        <div className="grid gap-2.5">
          {inputs.map(({ label, name, ...input }) => {
            const { optional, ...props } = { optional: false, ...input };
            return (
              <div key={name} className={styles.contactField}>
                <label className="mb-1 block text-sm font-medium" htmlFor={name}>
                  {label}{optional && <span className="text-xs font-normal text-slate-500"> (optional)</span>}
                  <span className={styles.autofilled} title="Autofilled from résumé">
                    <Icon name="star" className="ml-1.5 inline size-3.5 text-blue-700" />
                    <span className="sr-only">Autofilled from résumé</span>
                  </span>
                </label>
                <input {...field(name)} {...props} onChange={(event) => {
                  event.currentTarget.removeAttribute("data-autofilled");
                  delete filled.current[name];
                  clearError(name);
                }} />
                {error(name)}
              </div>
            );
          })}
        </div>
        <div role="radiogroup" aria-labelledby="visa-question" aria-required="true"
          aria-invalid={Boolean(errors.requiresSponsorship)}
          aria-describedby={errors.requiresSponsorship ? "visa-examples requiresSponsorship-error" : "visa-examples"}>
          <p id="visa-question" className="text-sm font-semibold">Will you now or in the future require sponsorship?</p>
          <p id="visa-examples" className="mt-1 text-[0.8125rem] text-slate-600">
            {placesOf(job.location).includes("United States")
              ? "Examples include H-1B and O-1 work visas."
              : "For a work visa or permit in the country where this role is based."}
          </p>
          <div className="mt-2.5 grid grid-cols-2 gap-3">
            {(["yes", "no"] as const).map((value) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[0.625rem] border border-slate-300 px-3 text-sm font-medium hover:border-blue-600 has-checked:border-blue-700 has-checked:bg-blue-50 has-checked:text-blue-800">
                <input type="radio" name="requiresSponsorship" value={value} required checked={sponsorship === value}
                  className="size-4 accent-blue-700"
                  aria-describedby={errors.requiresSponsorship ? "requiresSponsorship-error" : undefined}
                  onChange={() => {
                    setSponsorship(value);
                    clearError("requiresSponsorship");
                  }} />
                {value === "yes" ? "Yes" : "No"}
              </label>
            ))}
          </div>
          {error("requiresSponsorship")}
        </div>
        {errors.form && <p role="alert" tabIndex={-1} className="text-red-800">{errors.form}</p>}
        <button type="submit" disabled={!!reading} className={styles.button}>
          {sending ? "Submitting…" : reading ? "Checking résumé…" : "Submit application"} <Icon name="arrow" />
        </button>
        <p className="flex items-center justify-center gap-1.5 text-center text-xs text-slate-600">
          <Icon name="shield" className="size-4 shrink-0" />
          <span>Claude helps review applications. {preview ? "Privacy" : <a href="/privacy" target="_blank" className="text-blue-800 underline underline-offset-2">Privacy</a>}</span>
        </p>
      </fieldset>
    </form>
  );
}
