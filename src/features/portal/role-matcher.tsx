"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { MockLabel } from "@/components/panel";
import { Icon, JobInfo } from "./job-ui";
import styles from "./portal.module.css";
import { keepResume, newResume, resumeSession, sendResume } from "./resume-session";
import type { Fit, MatchResult, RoleMatch } from "./role-matches";

const FIT: Record<Fit, { label: string; color: string }> = {
  strong: { label: "Strong match", color: "bg-emerald-100 text-emerald-900" },
  good: { label: "Good match", color: "bg-blue-100 text-blue-900" },
  possible: { label: "Worth a look", color: "bg-slate-200 text-slate-800" },
};

function Match({ match: { job, fit, reasons, gap } }: { match: RoleMatch }) {
  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-lg font-semibold tracking-tight">
          <Link prefetch={false} href={`/jobs/${job.slug}`} className="text-blue-800 hover:underline">{job.title}</Link>
        </h3>
        <span className={`rounded-full px-2.5 py-0.5 text-sm font-medium ${FIT[fit].color}`}>{FIT[fit].label}</span>
      </div>
      <JobInfo job={job} />
      <ul className="mt-3 space-y-2">
        {reasons.map(({ text, evidence }) => (
          <li key={text} className="flex gap-2">
            <Icon name="check" className="mt-1 size-4 shrink-0 text-emerald-700" />
            <span>{text}<span className="block text-sm text-slate-600">From your resume: {evidence.join("; ")}</span></span>
          </li>
        ))}
      </ul>
      {gap && <p className="mt-2 text-sm text-slate-700"><span className="font-medium">Not shown on your resume:</span> {gap}</p>}
    </li>
  );
}

export function RoleMatcher({ maxBytes }: { maxBytes: number }) {
  // Coming back from a role shows the same matches again.
  const [result, setResult] = useState<MatchResult | undefined>(() => resumeSession().result);
  const [fileName, setFileName] = useState(() => (resumeSession().result ? resumeSession().file?.name : undefined));
  const [error, setError] = useState<string>();
  const [reading, setReading] = useState(false);
  const request = useRef<AbortController>(null);
  const limit = `${maxBytes / 1024 ** 2} MB`;

  async function match(file: File | undefined) {
    request.current?.abort();
    const mine = newResume();
    const current = (request.current = new AbortController());
    setResult(undefined);
    setError(undefined);
    setFileName(file?.name);
    if (!file) {
      setReading(false);
      return;
    }
    if (file.size > maxBytes) {
      setReading(false);
      setError(`Choose a resume no larger than ${limit}.`);
      return;
    }
    setReading(true);
    const { data, error } = await sendResume<MatchResult>("matches", file, current.signal);
    if (current.signal.aborted) return;
    setReading(false);
    if (!data) {
      setError(`${error} You can still browse the roles below.`);
      return;
    }
    keepResume(mine, { file, contact: data.contact, result: data });
    setResult(data);
  }

  const { matches, compared, open } = result ?? {};
  return (
    <section aria-labelledby="match-title" className="mt-8 rounded-2xl bg-slate-50 p-5 sm:p-7">
      <h2 id="match-title" className="text-xl font-bold tracking-tight sm:text-2xl">Find roles that fit your resume</h2>
      <p className="mt-1 max-w-2xl text-slate-700">
        Claude, an AI model, compares your resume with our open roles. We don’t save it at this step, and the result
        doesn’t affect an application. <Link href="/privacy" className="text-blue-800 underline">Privacy</Link>
      </p>
      <label htmlFor="match-resume" className="mt-4 mb-2 block font-medium">
        Resume <span className="text-sm font-normal text-slate-600">PDF or DOCX, up to {limit}</span>
      </label>
      <input id="match-resume" type="file" accept=".pdf,.docx" className={`${styles.field} max-w-md`}
        onChange={(event) => match(event.target.files?.[0])} />
      <div aria-live="polite">
        {reading && <p className="mt-4 text-slate-700">Comparing your resume with our open roles. This takes 10 to 20 seconds…</p>}
        {error && <p className="mt-4 text-red-800">{error}</p>}
        {matches && (
          <p className="mt-5 text-slate-700">
            {matches.length
              ? `${matches.length === 1 ? "1 role fits" : `${matches.length} roles fit`} ${fileName ?? "your resume"} best. `
              : "None of our open roles is a close match right now. "}
            {compared! < open!
              ? `Claude looked at all ${open} open roles and compared the closest ${compared} in detail.`
              : `Claude compared all ${open} open roles.`}{" "}
            {matches.length > 0 && "If you apply, your resume and details are filled in for you. "}
            {result?.isMock && <MockLabel />}
          </p>
        )}
      </div>
      {matches && matches.length > 0 && (
        <ol className="mt-4 space-y-3">{matches.map((item) => <Match key={item.job.id} match={item} />)}</ol>
      )}
    </section>
  );
}
