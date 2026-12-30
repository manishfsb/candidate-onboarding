"use client";

import Link from "next/link";
import { useState } from "react";
import { MockLabel } from "@/components/panel";
import { Icon, JobInfo, TeamIcon } from "./job-ui";
import styles from "./portal.module.css";
import { chooseResume, useResumeSession } from "./resume-session";
import { portalDisplay } from "./display-config";
import type { Fit, RoleMatch } from "./role-matches";

const FIT = {
  strong: { label: "Strong match", color: "text-emerald-700", bars: 3 },
  good: { label: "Good match", color: "text-blue-700", bars: 2 },
  possible: { label: "Worth a look", color: "text-slate-600", bars: 1 },
};

function FitLabel({ fit }: { fit: Fit }) {
  const { label, color, bars } = FIT[fit];
  return (
    <span className={`mt-1 flex items-center justify-center gap-1.5 text-xs font-semibold sm:justify-start ${color}`}>
      <svg aria-hidden="true" className="hidden size-4 sm:block" viewBox="0 0 16 16" fill="currentColor">
        {[6, 10, 14].map((height, i) => (
          <rect key={height} x={1 + 5 * i} y={15 - height} width="3.5" height={height} rx="1" opacity={i < bars ? 1 : 0.22} />
        ))}
      </svg>
      {label}
    </span>
  );
}

function Evidence({ facts }: { facts: string[] }) {
  const text = facts.join("; ");
  if (text.length <= portalDisplay.evidenceChars) return <p className="mt-0.5 text-slate-600"><span className="sr-only">From your resume: </span>{text}</p>;
  return (
    <details className="mt-1 text-slate-600">
      <summary className="w-fit cursor-pointer text-blue-800 hover:underline">Resume evidence</summary>
      <p className="mt-1">{text}</p>
    </details>
  );
}

function MatchPane({ matches }: { matches: RoleMatch[] }) {
  const [selected, setSelected] = useState(0);
  const { job, reasons, gap } = matches[selected];
  const href = `/jobs/${job.slug}`;
  return (
    <div className="grid border-y border-slate-200 sm:grid-cols-[36%_1fr]">
      <div role="group" aria-label="Select a suggested role"
        style={{ "--columns": matches.length } as React.CSSProperties}
        className="grid grid-cols-[repeat(var(--columns),minmax(0,1fr))] content-start gap-1 border-b border-slate-200 bg-slate-50 p-1.5 sm:grid-cols-1 sm:gap-2 sm:border-r sm:border-b-0 sm:p-3">
        {matches.map(({ job: option, fit }, index) => (
          <button key={option.id} type="button" aria-pressed={selected === index} aria-controls="match-detail"
            onClick={() => setSelected(index)}
            className="flex min-w-0 cursor-pointer items-center justify-center gap-1 rounded-xl border border-transparent px-1 py-3 text-center hover:bg-white aria-pressed:border-blue-500 aria-pressed:bg-white aria-pressed:text-blue-800 aria-pressed:shadow-sm sm:justify-between sm:p-4 sm:text-left">
            <span className="min-w-0 text-sm font-semibold tracking-tight wrap-anywhere sm:text-base">
              {option.title}
              {matches.some(({ job: other }) => other.id !== option.id && other.title === option.title) &&
                <span className="block text-xs font-normal text-slate-600">{option.location}</span>}
              <FitLabel fit={fit} />
            </span>
            <Icon name="down" className="hidden size-4 shrink-0 -rotate-90 sm:block" />
          </button>
        ))}
      </div>
      <div id="match-detail" aria-live="polite" className="flex min-w-0 flex-col gap-4 p-4 sm:p-6">
        <div className="flex items-center gap-3">
          <TeamIcon team={job.team} />
          <div className="min-w-0 wrap-anywhere">
            <h3 className="mb-1 text-lg font-semibold tracking-tight">{job.title}</h3>
            <JobInfo job={job} />
          </div>
        </div>
        <ul key={job.id} className="space-y-3 text-sm wrap-anywhere">
          {reasons.map(({ text, evidence }, index) => (
            <li key={index} className="flex gap-2">
              <Icon name="confirmed" className="mt-0.5 size-4 shrink-0 text-emerald-700" />
              <div><p className="font-semibold">{text}</p><Evidence facts={evidence} /></div>
            </li>
          ))}
          {gap && <li className="flex gap-2 text-slate-600">
            <Icon name="info" className="mt-0.5 size-4 shrink-0 text-amber-700" />
            <span>Not shown on your resume: {gap}</span>
          </li>}
        </ul>
        <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <Link prefetch={false} href={href} className={styles.button}>View role <Icon name="arrow" /></Link>
          <Link prefetch={false} href={`${href}/apply`} className="inline-flex min-h-11 items-center font-semibold text-blue-800 hover:underline">Apply with resume</Link>
        </div>
      </div>
    </div>
  );
}

export function RoleMatcher({ maxBytes, openRoles }: { maxBytes: number; openRoles: number }) {
  const { file, result, error, reading } = useResumeSession();
  const limit = `${maxBytes / 1024 ** 2} MB`;
  const matches = result?.matches.slice(0, portalDisplay.matches) ?? [];
  const ready = !!file;
  return (
    <section aria-labelledby="match-title" className="mt-8 rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className={ready ? "flex flex-wrap items-center justify-between gap-2 p-4 sm:px-6" : "grid items-center gap-5 p-5 sm:grid-cols-2 sm:p-7"}>
        <div>
          <h2 id="match-title" className="flex items-center gap-2 text-xl font-bold tracking-tight sm:text-2xl">
            {ready && <Icon name="star" className="size-6 text-blue-700" />}
            {result ? "Your matches" : ready ? "Your resume" : "Match your resume to open roles"}
            {result?.isMock && <MockLabel />}
          </h2>
          {!ready && <p className="mt-1 text-sm text-slate-600">
            Claude AI compares your resume with {openRoles === 1 ? "our open role" : `all ${openRoles} open roles`}.
          </p>}
        </div>
        <label className={`flex min-h-11 max-w-full cursor-pointer items-center justify-center gap-2 rounded-xl border text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-700 hover:bg-blue-50 ${ready
          ? "border-slate-200 px-3 text-slate-700"
          : "flex-col border-dashed border-blue-400 bg-slate-50 p-5 font-semibold text-blue-800"}`}>
          <input className="sr-only" type="file" accept=".pdf,.docx" id="match-resume"
            aria-label={ready ? `Replace resume, ${file.name}` : "Choose a resume"}
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              event.target.value = "";
              if (chosen) void chooseResume(chosen, "matches", maxBytes);
            }} />
          {ready ? <>
            <Icon name="document" className="size-4 shrink-0" />
            <span className="max-w-56 truncate" title={file.name}>{file.name}</span>
            <Icon name="swap" className="size-4 shrink-0 text-blue-700" />
          </> : <>
            <Icon name="cloud" className="size-7" />
            Choose a resume
            <span className="text-xs font-normal text-slate-600">PDF or DOCX · Up to {limit}</span>
          </>}
        </label>
      </div>
      <div role="status" className="px-5 text-sm text-slate-700 sm:px-6">
        {reading && <p className="pb-4">{reading === "matches" ? "Comparing your resume with open roles. This takes 10 to 20 seconds…" : "Reading your resume…"}</p>}
        {file && !reading && !result && (
          <button type="button" className="mb-3 min-h-10 cursor-pointer font-semibold text-blue-800 hover:underline"
            onClick={() => void chooseResume(file, "matches", maxBytes)}>Find matches with this resume</button>
        )}
        {error && <p className="pb-4 text-red-800">{error}</p>}
        {result && (!matches.length
          ? <p className="pb-4">No close matches right now. You can still apply to any role below.</p>
          : <p className="sr-only">{matches.length} suggested {matches.length === 1 ? "role" : "roles"}, best match first.</p>)}
      </div>
      {matches.length > 0 && <MatchPane matches={matches} />}
      <div className={`flex flex-wrap items-center justify-between gap-x-3 px-4 py-2 text-xs text-slate-600 sm:px-6 sm:text-sm ${matches.length ? "" : "border-t border-slate-200"}`}>
        <span className="flex min-h-9 items-center gap-2">
          <Icon name={ready && !reading ? "confirmed" : "shield"} className="size-4 shrink-0 text-emerald-700" />
          {ready && !reading ? "Resume ready for any role in this tab" : "Resume not saved until you submit"}
        </span>
        <details className="group open:w-full">
          <summary className="flex min-h-10 w-fit cursor-pointer items-center gap-1.5 font-medium hover:text-blue-800">
            <Icon name="info" /> How it works <Icon name="down" className="size-4 group-open:rotate-180" />
          </summary>
          <p className="max-w-2xl pb-3 leading-relaxed">
            {result && (result.compared < result.open
              ? `Claude reviewed all ${result.open} open roles and compared ${result.compared} in detail. `
              : `Claude compared all ${result.open} open roles. `)}
            We show up to {portalDisplay.matches} matches. Suggestions don’t affect your application.
            Your resume and contact details carry over to the form in this tab. Refreshing or closing it clears them.
            {" "}<Link href="/privacy" target="_blank" className="text-blue-800 underline">Privacy</Link>
          </p>
        </details>
      </div>
    </section>
  );
}
