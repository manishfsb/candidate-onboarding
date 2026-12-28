"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { MockLabel } from "@/components/panel";
import type { FormErrors, Receipt } from "./applications";
import type { Contact } from "./contact";
import { BackLink, Icon } from "./job-ui";
import type { Listing } from "./jobs";
import styles from "./portal.module.css";
import { keepResume, newResume, resumeSession, sendResume } from "./resume-session";

const inputs = [
  { name: "fullName", label: "Full name", type: "text", autoComplete: "name", maxLength: 150 },
  { name: "email", label: "Email address", type: "email", autoComplete: "email", maxLength: 254 },
  { name: "phone", label: "Phone number", type: "tel", autoComplete: "tel", maxLength: 40, optional: true },
  { name: "linkedin", label: "LinkedIn profile URL or username", type: "url", placeholder: "https://www.linkedin.com/in/your-name" },
  { name: "portfolio", label: "Portfolio URL or GitHub username", type: "url", placeholder: "https://your-site.com or your-username", optional: true },
] as const;

/** What the resume filled in, or why it could not. */
type Autofill = { state: "reading" } | { state: "carried" } | { state: "failed"; reason: string } | { state: "done"; found: string[]; isMock: boolean };

const labels: Record<keyof Contact, string> = {
  fullName: "name", email: "email", phone: "phone number", linkedin: "LinkedIn", portfolio: "portfolio",
};
const list = new Intl.ListFormat("en");

type Props = { jobs: Listing[]; initialId: string; maxBytes: number };

export function ApplicationForm({ jobs, initialId, maxBytes }: Props) {
  const [jobId, setJobId] = useState(initialId);
  const [errors, setErrors] = useState<FormErrors>({});
  const focusError = useRef(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [sending, setSending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
  const [autofill, setAutofill] = useState<Autofill | undefined>(() => (resumeSession().file ? { state: "carried" } : undefined));
  const reading = useRef<AbortController>(null);
  /** The values that a resume filled in, so that nothing typed by hand is ever replaced. */
  const filled = useRef<Contact>({});
  const job = jobs.find((item) => item.id === jobId) ?? jobs[0];
  const limit = `${maxBytes / 1024 ** 2} MB`;
  const tooLarge = `Choose a resume no larger than ${limit}.`;

  useEffect(() => {
    if (receipt) successRef.current?.focus();
    else if (focusError.current) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus();
      focusError.current = false;
    }
  }, [receipt, errors]);

  // A resume chosen earlier in this visit comes along, so it is not asked for again.
  useEffect(() => {
    const { file, contact } = resumeSession();
    const input = formRef.current?.elements.namedItem("resume");
    if (!file || !(input instanceof HTMLInputElement) || input.files?.length) return;
    const files = new DataTransfer();
    files.items.add(file);
    input.files = files.files;
    if (contact) fill(contact);
  }, []);

  /** Fills empty fields, and replaces values that came from an earlier resume. Returns which. */
  function fill(contact: Contact) {
    const used: (keyof Contact)[] = [];
    for (const name of Object.keys(labels) as (keyof Contact)[]) {
      const input = formRef.current?.elements.namedItem(name);
      if (!(input instanceof HTMLInputElement) || (input.value && input.value !== filled.current[name])) continue;
      input.value = contact[name] ?? "";
      if (contact[name]) used.push(name);
    }
    // Only what was filled in here. A typed value that happens to match the resume is still the person's own.
    filled.current = Object.fromEntries(used.map((name) => [name, contact[name]]));
    return used;
  }

  async function readResume(file: File | undefined) {
    reading.current?.abort();
    setAutofill(undefined);
    // Details of the last resume may belong to someone else. What was typed by hand stays.
    fill({});
    const mine = newResume();
    if (!file) return;
    if (file.size > maxBytes) {
      setErrors({ ...errors, resume: tooLarge });
      return;
    }
    const current = (reading.current = new AbortController());
    setAutofill({ state: "reading" });
    const { data, error } = await sendResume<{ contact: Contact; isMock: boolean }>("details", file, current.signal);
    if (current.signal.aborted) return;
    if (!data) {
      setAutofill({ state: "failed", reason: error });
      return;
    }
    const found = fill(data.contact);
    keepResume(mine, { file, contact: data.contact });
    // A message about a field that is now filled would be out of date.
    setErrors((old) => Object.fromEntries(Object.entries(old).filter(([key]) => !found.includes(key as keyof Contact))));
    setAutofill({ state: "done", found: found.map((name) => labels[name]), isMock: data.isMock });
  }

  function showErrors(errors: FormErrors) {
    focusError.current = true;
    setErrors(errors);
  }

  function clearError(key: keyof FormErrors) {
    if (!errors[key] && !errors.form) return;
    const next = { ...errors };
    delete next[key];
    delete next.form;
    setErrors(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    reading.current?.abort();
    setAutofill(undefined);
    const body = new FormData(event.currentTarget);
    const resume = body.get("resume");
    if (resume instanceof File && resume.size > maxBytes) {
      showErrors({ resume: tooLarge });
      return;
    }
    setSending(true);
    try {
      const response = await fetch("/api/applications", { method: "POST", body });
      if (response.status === 413) {
        showErrors({ resume: tooLarge });
        return;
      }
      const data = await response.json();
      if (response.ok) setReceipt(data);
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
        <p className="mt-3">We keep only the first application for each email address and role. Repeat submissions won’t replace your resume or send another email.</p>
        <Link href="/careers" className="mt-6 inline-block font-semibold text-blue-800 underline">View open roles</Link>
      </section>
    </div>
  );

  return (
    <div className={styles.portal}>
      <div className="mx-auto max-w-2xl">
        <BackLink href={`/jobs/${job.slug}`}>View role description</BackLink>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Apply to Niural</h1>
        <p className="mt-4 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Demo application · Use fictional details and a sample resume. Nothing is sent to Niural.</p>
        <p className="mt-2 text-slate-600">All fields are required unless marked optional.</p>
        <form ref={formRef} method="post" encType="multipart/form-data" action="/api/applications"
          noValidate onSubmit={submit} className="mt-7">
          <label hidden>Leave this field blank<input type="text" name="companyFax" tabIndex={-1} autoComplete="off" /></label>
          <fieldset disabled={sending} className="grid min-w-0 gap-5 sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2">
              <label className="mb-2 block font-medium" htmlFor="jobId">Role</label>
              <select {...field("jobId")} value={jobId} onChange={(event) => {
                setJobId(event.target.value);
                clearError("jobId");
              }}>
                {jobs.map((item) => <option key={item.id} value={item.id}>{item.title} - {item.location}</option>)}
              </select>
              {error("jobId")}
            </div>
            <div className="min-w-0 sm:col-span-2">
              <label htmlFor="resume" className="mb-2 flex flex-wrap items-center gap-2 font-medium">
                <Icon name="upload" className="size-5" /> Resume
                <span className="text-sm font-normal text-slate-600">PDF or DOCX, up to {limit}</span>
              </label>
              <input {...field("resume")} type="file" accept=".pdf,.docx" onChange={(event) => {
                clearError("resume");
                readResume(event.target.files?.[0]);
              }} />
              {error("resume")}
              <p aria-live="polite" className="mt-2 text-sm text-slate-600">
                {!autofill && "Claude, an AI model, reads your resume when you choose it and fills in the empty fields below."}
                {autofill?.state === "carried" && "Your resume and details are carried over from earlier. Please check before you submit."}
                {autofill?.state === "reading" && "Reading your resume. You can keep typing…"}
                {autofill?.state === "failed" && `${autofill.reason} Please fill in the fields yourself.`}
                {autofill?.state === "done" && (autofill.found.length
                  ? `Filled in from your resume: ${list.format(autofill.found)}. Please check before you submit.`
                  : "We found nothing to fill in. Please complete the fields yourself.")}
                {autofill?.state === "done" && autofill.isMock && <> <MockLabel /></>}
              </p>
            </div>
            {inputs.map(({ label, name, ...input }) => {
              const { optional, ...props } = { optional: false, ...input };
              return (
              <div key={name} className={props.type === "url" || props.type === "tel" ? "sm:col-span-2" : ""}>
                <label className="mb-2 block font-medium" htmlFor={name}>
                  {label}{optional && <span className="font-normal text-slate-500"> (optional)</span>}
                </label>
                <input {...field(name)} {...props} />
                {error(name)}
              </div>
              );
            })}
            {errors.form && <p role="alert" tabIndex={-1} className="text-red-800 sm:col-span-2">{errors.form}</p>}
            <p className="text-sm text-slate-600 sm:col-span-2">
              Claude, an AI model, helps to review applications. See{" "}
              <a href="/privacy" target="_blank" className="text-blue-800 underline">how we use your information</a>.
            </p>
            <button type="submit" className={`${styles.button} sm:col-span-2 sm:justify-self-start`}>
              {sending ? "Submitting…" : "Submit application"} <Icon name="arrow" />
            </button>
          </fieldset>
        </form>
      </div>
    </div>
  );
}
