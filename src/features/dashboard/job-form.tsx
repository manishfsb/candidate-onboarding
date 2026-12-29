"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { MockLabel } from "@/components/panel";
import type { Job } from "@/features/portal/jobs";
import { standardWhy } from "@/features/portal/niural";
import { isOptional } from "@/features/screening/rubric";
import { publishJob, readJob, writeWhy } from "./actions";
import { splitRequirements } from "@/lib/nice-to-have";
import { aiRecord } from "./ai-record";
import { Icon } from "./icons";
import j from "./job-form.module.css";
import { JobPreview } from "./job-preview";
import { EXPECTED_FIELDS, JOB_LABELS, JOB_LIMITS, OPTIONAL_FIELDS, type JobText, type JobTextField } from "./job-limits";
import type { ReadJob, ShortField } from "./job-text";
import { sameJobs, type OpenJob } from "./same-job";
import type { Why, WhyJob } from "./why-niural";
import s from "./workspace.module.css";

export type JobFields = Omit<Job, "id" | "slug" | "status" | "why_niural">;
const ROUNDS = ["First", "Second", "Third"];

interface Props {
  heading: React.ReactNode;
  people: { id: string; name: string }[];
  defaults?: JobFields;
  /** Who runs the three interviews of a new job. "" is a person who is no longer there. */
  standard: string[];
  /** To notice a job that is already open. Publishing checks again. */
  open: OpenJob[];
  requestId: string;
}

const SHORT = ["title", "team", "location", "experience_level", "pay"] as const;
const LISTS = ["responsibilities", "requirements", "nice_to_have"] as const;

/** `job` is what it was written for, and `before` is the text it replaced. */
export interface WrittenWhy extends Why { job: string; before: string }

interface Draft {
  text: JobText;
  /** What Claude found, if it filled in this text. */
  read: ReadJob | null;
  /** The last "Why Niural" that was written for this text. */
  why: WrittenWhy | null;
  /** "Why Niural" had a text before, so an empty field is the recruiter's choice. */
  hadWhy: boolean;
  /** The form before that, for Undo. */
  previous: Draft | null;
}

const textOf = (defaults?: JobFields): JobText => {
  const { requirements, niceToHave } = splitRequirements(defaults?.requirements ?? []);
  return {
    title: defaults?.title ?? "", team: defaults?.team ?? "", location: defaults?.location ?? "",
    experience_level: defaults?.experience_level ?? "", pay: defaults?.pay ?? "", summary: defaults?.summary ?? "",
    responsibilities: defaults?.responsibilities.join("\n") ?? "", requirements: requirements.join("\n"), nice_to_have: niceToHave.join("\n"),
    // Not copied from a template, because it names the other role.
    why_niural: "",
  };
};

/** What "Why Niural" is written from. */
const whyJob = ({ title, team, location, summary, responsibilities, requirements }: JobText): WhyJob =>
  ({ title, team, location, summary, responsibilities, requirements });

export function JobForm({ heading, people, defaults, standard, open, requestId }: Props) {
  const [state, action, pending] = useActionState(publishJob, null);
  const [rounds, setRounds] = useState(ROUNDS.length);
  const [interviewers, setInterviewers] = useState(standard);
  const [draft, setDraft] = useState<Draft>({ text: textOf(defaults), read: null, why: null, hadWhy: false, previous: null });
  const { text, read, why, previous } = draft;
  const [preview, setPreview] = useState(false);
  const [writing, setWriting] = useState(false);
  const [notWritten, setNotWritten] = useState("");
  /** The open jobs that the recruiter confirmed a second opening for. */
  const [second, setSecond] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const [pasted, setPasted] = useState("");
  const [failed, fill, reading] = useActionState(async () => {
    const result = await readJob(pasted).catch(() => ({ error: "Could not reach the server. Check your connection and try again." }));
    if ("error" in result) return result.error;
    setDraft((current) => ({ text: result.fields, read: result, why: null, hadWhy: Boolean(result.fields.why_niural), previous: current }));
    return null;
  }, null);

  const write = async () => {
    const job = whyJob(text);
    setWriting(true);
    setNotWritten("");
    const result = await writeWhy(job).catch((): Why => ({ text: standardWhy(job), source: "standard", basedOn: [], check: true }));
    setWriting(false);
    if ("error" in result) return setNotWritten(result.error);
    // The standard text is only better than nothing.
    if (result.source !== "claude" && text.why_niural.trim())
      return setNotWritten(`${result.source === "mock" ? "Claude is not connected." : "Claude could not write a new text right now."} Yours stays as it is.`);
    setDraft((current) => ({
      ...current, text: { ...current.text, why_niural: result.text }, hadWhy: true, why: { ...result, job: JSON.stringify(job), before: text.why_niural },
    }));
  };

  const show = (next: boolean) => {
    setPreview(next);
    window.scrollTo(0, 0);
  };
  const openPreview = () => {
    if (!form.current?.reportValidity()) return;
    show(true);
    // Only the first time. If the recruiter empties the field, it stays empty.
    if (!text.why_niural.trim() && !draft.hadWhy && !writing) void write();
  };
  /** Only the preview has this button, so nothing goes live unseen. */
  const publish = () => {
    if (!form.current) return;
    const wrong = Array.from(form.current.elements).find((element) => element instanceof HTMLInputElement || element instanceof HTMLSelectElement
      || element instanceof HTMLTextAreaElement ? !element.validity.valid : false);
    // The browser can only point at a field that is on the page.
    if (wrong && wrong.getAttribute("name") !== "second_opening") flushSync(() => setPreview(false));
    if (!form.current.reportValidity()) return;
    const values = new FormData(form.current);
    startTransition(() => action(values));
  };

  const field = (name: JobTextField) => ({
    name, required: !OPTIONAL_FIELDS.includes(name), maxLength: JOB_LIMITS[name], value: text[name],
    // Claude's answer replaces the text, so nothing can be typed that would be lost.
    readOnly: reading || (writing && name === "why_niural"),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const { value } = e.target;
      setDraft((current) => ({ ...current, text: { ...current.text, [name]: value }, hadWhy: current.hadWhy || name === "why_niural" }));
    },
  });
  const missing = <em className={j.missing}>Missing in your text</em>;
  const gaps = read ? EXPECTED_FIELDS.filter((name) => !text[name].trim()) : [];
  /** Scoring goes by the wording. The recruiter should know when it differs from the list. */
  const asBonus = text.requirements.split("\n").filter((line) => isOptional(line)).map((line) => `“${line.trim()}”`);
  const already = sameJobs(text, state?.open ?? open);
  const label = (name: JobTextField, hint = "") => <span>{JOB_LABELS[name]}{hint || (OPTIONAL_FIELDS.includes(name) && " (optional)")} {gaps.includes(name) && missing}
    {text[name].length > JOB_LIMITS[name] && <em className={j.missing}>
      Too long: {text[name].length.toLocaleString("en-US")} of {JOB_LIMITS[name].toLocaleString("en-US")} characters</em>}
  </span>;

  /** Where a short field comes from, until the recruiter changes it. */
  const source = (name: ShortField) => {
    const found = read?.fields[name] === text[name] ? read.sources[name] : undefined;
    if (!found || (!found.check && found.line === text[name])) return null;
    return <small className={j.source}>{found.check && <em className={j.missing}>Check this</em>} From: “{found.line}”</small>;
  };

  const ids = already.map((job) => job.id).join();
  /** On the form and on the preview. It always belongs to the form, so both check it. */
  const notice = <div role="status" className={j.notice}>{already.length > 0 && <div className={j.already}>
    <p><Icon name="flag" size={16}/><strong>This job is already open</strong></p>
    <ul>{already.map((job) => <li key={job.id}>
      <Link href={`/admin/candidates?role=${job.id}&tab=post`} target="_blank">{job.title}, {job.location}</Link>
    </li>)}</ul>
    <label className={j.second}>
      <input type="checkbox" form="job" name="second_opening" value={ids} required checked={second === ids}
        onChange={(e) => setSecond(e.target.checked ? ids : "")}/>Publish a second opening anyway
    </label>
  </div>}</div>;

  const written = why && why.text === text.why_niural ? why : null;
  const outdated = why && text.why_niural.trim() && why.job !== JSON.stringify(whyJob(text));
  const whyNote = <div className={j.why}>
    <div className={j.row}>
      <button type="button" className={s.outline} disabled={reading || writing || pending || !text.title.trim() || !text.team.trim()} onClick={write}>
        <Icon name="spark" size={16}/>{writing ? "Writing…" : text.why_niural.trim() ? "Write again" : "Write with Claude"}
      </button>
      {!writing && written?.before.trim() && <button type="button" className={s.outline}
        onClick={() => setDraft((current) => ({ ...current, text: { ...current.text, why_niural: written.before } }))}>Undo</button>}
      <div role="status" className={j.row}>{!writing && <>
        {written?.source === "claude" && <p>{written.check && <><em className={j.missing}>Check this</em>{" "}</>}Written by Claude for this job. Read it before you publish.</p>}
        {written?.source === "mock" && <><MockLabel/><p>Standard text, because Claude is not connected.</p></>}
        {written?.source === "standard" && <p><em className={j.missing}>Check this</em> Standard text, because Claude could not write one.</p>}
        {outdated && <p><em className={j.missing}>Check this</em> The job changed after this was written.</p>}
        {notWritten && <p>{notWritten}</p>}
      </>}</div>
    </div>
    {!writing && written && written.basedOn.length > 0 && <details>
      <summary>Based on {written.basedOn.length} {written.basedOn.length === 1 ? "line" : "lines"} of this job</summary>
      <ul>{written.basedOn.map((line) => <li key={line}>{line}</li>)}</ul>
    </details>}
  </div>;

  return <>
    {preview && <JobPreview text={text} writing={writing} pending={pending} error={state?.error} field={field}
      interviewers={interviewers.slice(0, rounds).map((id) => people.find((person) => person.id === id)?.name ?? "")}
      notice={notice} whyNote={whyNote} onBack={() => show(false)} onPublish={publish}/>}
    <div className={s.page} hidden={preview}>
    {heading}
    <form className={`${s.editor} ${j.paste}`} action={fill}>
      <label>Paste a job description
        <textarea rows={6} required readOnly={reading} value={pasted} onChange={e => setPasted(e.target.value)} aria-describedby="paste-hint"/>
      </label>
      <div className={j.row}>
        <button className={s.blue} disabled={reading || writing}><Icon name="spark" size={16}/>{reading ? "Reading…" : "Fill in the form"}</button>
        <p id="paste-hint">Claude sorts your text into the fields below, word for word. Nothing is published yet.</p>
      </div>
      {failed && !reading && <p role="alert">{failed}</p>}
      <div role="status">
        {read && !reading && <p className={j.row}>
          {failed ? "The form still shows the earlier result." : <><Icon name="check" size={16}/>The form is filled in.</>} {read.isMock && <><MockLabel/>Without Claude, two jobs in one text can be mixed up. Check every field.</>}
          <button type="button" className={s.outline} disabled={writing} onClick={() => previous && setDraft(previous)}>Undo</button>
        </p>}
        {read && !reading && gaps.length > 0 && <p className={j.none}>Missing in your text: {gaps.map((name) => JOB_LABELS[name]).join(", ")}</p>}
      </div>
      {read && read.unused.length > 0 && <details>
        <summary>Not used in the form ({read.unused.length} {read.unused.length === 1 ? "line" : "lines"})</summary>
        <ul>{read.unused.map(({ text: line, partly }, n) => <li key={n}>{line}{partly && " (partly used)"}</li>)}</ul>
      </details>}
    </form>

    <form id="job" ref={form} className={s.editor} onSubmit={(event) => event.preventDefault()}>
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="ai_fields" value={JSON.stringify(aiRecord(text, read, why))} />
      {!preview && notice}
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
      <div>
        <label>{label("why_niural")}<textarea rows={5} placeholder="Claude writes this for the role when you open the preview" {...field("why_niural")}/></label>
        {!preview && whyNote}
      </div>
      {state && !preview && <p role="alert">{state.error}</p>}
      <div className={s.inline}>
        <button type="button" className={s.blue} disabled={reading} onClick={openPreview}>Preview</button>
        <Link href="/admin" className={s.outline}>Cancel</Link>
        <p className={j.hint}>You see the careers page first. Nothing is published yet.</p>
      </div>
    </form>
    </div>
  </>;
}
