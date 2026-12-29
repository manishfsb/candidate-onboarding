"use client";

import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { MockLabel } from "@/components/panel";
import type { Job } from "@/features/portal/jobs";
import { isOptional } from "@/features/screening/rubric";
import { publishJob, readJob } from "./actions";
import { splitRequirements } from "@/lib/nice-to-have";
import { Icon } from "./icons";
import j from "./job-form.module.css";
import { JOB_LABELS, JOB_LIMITS, OPTIONAL_FIELDS, type JobText, type JobTextField } from "./job-limits";
import type { ReadJob, ShortField } from "./job-text";
import { sameJobs, type OpenJob } from "./same-job";
import s from "./workspace.module.css";

export type JobFields = Omit<Job, "id" | "slug" | "status"> & {
  interview_rounds: number;
  /** One for each round, first round first. */
  interviewers: string[];
};
const ROUNDS = ["First", "Second", "Third"];

interface Props {
  people: { id: string; name: string }[];
  defaults?: JobFields;
  /** To notice a job that is already open. Publishing checks again. */
  open: OpenJob[];
  requestId: string;
}

const SHORT = ["title", "team", "location", "experience_level", "pay"] as const;
const LISTS = ["responsibilities", "requirements", "nice_to_have"] as const;
const FIELDS = Object.keys(JOB_LABELS) as JobTextField[];

interface Draft {
  text: JobText;
  /** What Claude found, if it filled in this text. */
  read: ReadJob | null;
  /** The form before that, for Undo. */
  previous: Draft | null;
}

const textOf = (defaults?: JobFields): JobText => {
  const { requirements, niceToHave } = splitRequirements(defaults?.requirements ?? []);
  return {
    title: defaults?.title ?? "", team: defaults?.team ?? "", location: defaults?.location ?? "",
    experience_level: defaults?.experience_level ?? "", pay: defaults?.pay ?? "", summary: defaults?.summary ?? "",
    responsibilities: defaults?.responsibilities.join("\n") ?? "", requirements: requirements.join("\n"), nice_to_have: niceToHave.join("\n"),
  };
};

export function JobForm({ people, defaults, open, requestId }: Props) {
  const [state, action, pending] = useActionState(publishJob, null);
  const [rounds, setRounds] = useState(Number(defaults?.interview_rounds ?? 1));
  const [interviewers, setInterviewers] = useState(ROUNDS.map((_, i) => defaults?.interviewers[i] ?? ""));
  const [draft, setDraft] = useState<Draft>({ text: textOf(defaults), read: null, previous: null });
  const { text, read, previous } = draft;
  const [pasted, setPasted] = useState("");
  const [failed, fill, reading] = useActionState(async () => {
    const result = await readJob(pasted).catch(() => ({ error: "Could not reach the server. Check your connection and try again." }));
    if ("error" in result) return result.error;
    setDraft((current) => ({ text: result.fields, read: result, previous: current }));
    return null;
  }, null);

  /** React empties the dropdowns after an action, also when publishing failed. Sending the form this way keeps them. */
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => action(form));
  };

  const field = (name: JobTextField) => ({
    name, required: !OPTIONAL_FIELDS.includes(name), maxLength: JOB_LIMITS[name], value: text[name],
    // Claude's answer replaces the text, so nothing can be typed that would be lost.
    readOnly: reading,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const { value } = e.target;
      setDraft((current) => ({ ...current, text: { ...current.text, [name]: value } }));
    },
  });
  const missing = <em className={j.missing}>Missing in your text</em>;
  const gaps = read ? FIELDS.filter((name) => !text[name].trim()) : [];
  /** Saved with the job, so that a correction of Claude's answer is on record. */
  const edits = read && !read.isMock ? FIELDS.filter((name) => text[name].trim() !== read.fields[name].trim()).join() || "none" : "";
  /** Scoring goes by the wording. The recruiter should know when it differs from the list. */
  const asBonus = text.requirements.split("\n").filter((line) => isOptional(line)).map((line) => `“${line.trim()}”`);
  const already = sameJobs(text, state?.open ?? open);
  const label = (name: JobTextField, hint = "") => <span>{JOB_LABELS[name]}{hint || (OPTIONAL_FIELDS.includes(name) && " (optional)")} {read && !text[name].trim() && missing}
    {text[name].length > JOB_LIMITS[name] && <em className={j.missing}>
      Too long: {text[name].length.toLocaleString("en-US")} of {JOB_LIMITS[name].toLocaleString("en-US")} characters</em>}
  </span>;

  /** Where a short field comes from, until the recruiter changes it. */
  const source = (name: ShortField) => {
    const found = read?.fields[name] === text[name] ? read.sources[name] : undefined;
    if (!found || (!found.check && found.line === text[name])) return null;
    return <small className={j.source}>{found.check && <em className={j.missing}>Check this</em>} From: “{found.line}”</small>;
  };

  return <>
    <form className={`${s.editor} ${j.paste}`} action={fill}>
      <label>Paste a job description
        <textarea rows={6} required readOnly={reading} value={pasted} onChange={e => setPasted(e.target.value)} aria-describedby="paste-hint"/>
      </label>
      <div className={j.row}>
        <button className={s.blue} disabled={reading}><Icon name="spark" size={16}/>{reading ? "Reading…" : "Fill in the form"}</button>
        <p id="paste-hint">Claude sorts your text into the fields below, word for word. Nothing is published yet.</p>
      </div>
      {failed && !reading && <p role="alert">{failed}</p>}
      <div role="status">
        {read && !reading && <p className={j.row}>
          {failed ? "The form still shows the earlier result." : <><Icon name="check" size={16}/>The form is filled in.</>} {read.isMock && <><MockLabel/>Without Claude, two jobs in one text can be mixed up. Check every field.</>}
          <button type="button" className={s.outline} onClick={() => previous && setDraft(previous)}>Undo</button>
        </p>}
        {read && !reading && gaps.length > 0 && <p className={j.none}>Missing in your text: {gaps.map((name) => JOB_LABELS[name]).join(", ")}</p>}
      </div>
      {read && read.unused.length > 0 && <details>
        <summary>Not used in the form ({read.unused.length} {read.unused.length === 1 ? "line" : "lines"})</summary>
        <ul>{read.unused.map(({ text: line, partly }, n) => <li key={n}>{line}{partly && " (partly used)"}</li>)}</ul>
      </details>}
    </form>

    <form className={s.editor} action={action} onSubmit={submit}>
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="ai_edits" value={edits} />
      <div role="status" className={j.notice}>{already.length > 0 && <div className={j.already}>
        <p><Icon name="flag" size={16}/><strong>This job is already open</strong></p>
        <ul>{already.map((job) => <li key={job.id}>
          <Link href={`/admin/candidates?role=${job.id}&tab=post`} target="_blank">{job.title}, {job.location}</Link>
        </li>)}</ul>
        <label className={j.second} key={already.map((job) => job.id).join()}>
          <input type="checkbox" name="second_opening" value={already.map((job) => job.id).join()} required/>Publish a second opening anyway
        </label>
      </div>}</div>
      <div className={`${s.pair} ${j.fields}`}>
        {SHORT.map(name => <label key={name}>{label(name)}<input {...field(name)}/>{source(name)}</label>)}
        <label>Interview rounds<select name="interview_rounds" value={rounds}
          onChange={e => setRounds(Number(e.target.value))}>
          {ROUNDS.map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
        </select></label>
        {ROUNDS.slice(0, rounds).map((name, i) => <label key={name}>{rounds === 1 ? "Interviewer" : `${name} interviewer`}
          <select name={`interviewer_${i + 1}`} required value={interviewers[i]}
            onChange={e => setInterviewers(interviewers.map((id, n) => n === i ? e.target.value : id))}>
            <option value="">Select an interviewer</option>
            {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>)}
      </div>
      <label>{label("summary")}<textarea rows={3} {...field("summary")}/></label>
      {LISTS.map(name => <label key={name}>{label(name, OPTIONAL_FIELDS.includes(name) ? " (optional, one per line)" : " (one per line)")}
        <textarea rows={name === "nice_to_have" ? 4 : read ? 10 : 5} {...field(name)}/>
        {name === "requirements" && asBonus.length > 0 && <small className={j.source}>Scored as a bonus because of the wording: {asBonus.join(", ")}</small>}
      </label>)}
      {state && <p role="alert">{state.error}</p>}
      <div className={s.inline}>
        <button className={s.blue} disabled={pending || reading}>{pending ? "Publishing…" : "Publish job"}</button>
        <Link href="/admin" className={s.outline}>Cancel</Link>
      </div>
    </form>
  </>;
}
