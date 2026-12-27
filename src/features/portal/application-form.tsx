"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import type { FormErrors, Receipt } from "./applications";
import { BackLink, Icon } from "./job-ui";
import type { Listing } from "./jobs";
import styles from "./portal.module.css";

const inputs = [
  { name: "fullName", label: "Full name", type: "text", autoComplete: "name", maxLength: 150 },
  { name: "email", label: "Email address", type: "email", autoComplete: "email", maxLength: 254 },
  { name: "linkedin", label: "LinkedIn profile URL or username", type: "url", placeholder: "https://www.linkedin.com/in/your-name" },
  { name: "portfolio", label: "Portfolio URL or GitHub username", type: "url", placeholder: "https://your-site.com or your-username" },
] as const;

type Props = { jobs: Listing[]; initialId: string; maxBytes: number };

export function ApplicationForm({ jobs, initialId, maxBytes }: Props) {
  const [jobId, setJobId] = useState(initialId);
  const [errors, setErrors] = useState<FormErrors>({});
  const focusError = useRef(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [sending, setSending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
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
      required: key !== "portfolio",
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
            {inputs.map(({ label, name, ...props }) => (
              <div key={name} className={props.type === "url" ? "sm:col-span-2" : ""}>
                <label className="mb-2 block font-medium" htmlFor={name}>
                  {label}{name === "portfolio" && <span className="font-normal text-slate-500"> (optional)</span>}
                </label>
                <input {...field(name)} {...props} />
                {error(name)}
              </div>
            ))}
            <div className="min-w-0 sm:col-span-2">
              <label htmlFor="resume" className="mb-2 flex flex-wrap items-center gap-2 font-medium">
                <Icon name="upload" className="size-5" /> Resume
                <span className="text-sm font-normal text-slate-600">PDF or DOCX, up to {limit}</span>
              </label>
              <input {...field("resume")} type="file" accept=".pdf,.docx" />
              {error("resume")}
            </div>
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
