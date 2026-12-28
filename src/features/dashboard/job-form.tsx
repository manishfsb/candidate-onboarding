"use client";

import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { MockLabel } from "@/components/panel";
import type { Job } from "@/features/portal/jobs";
import { publishJob, readJob } from "./actions";
import { Icon } from "./icons";
import j from "./job-form.module.css";
import type { JobText, JobTextField } from "./job-text";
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
  requestId: string;
}

const SHORT = [["title", "Job title", 150], ["team", "Team", 80], ["location", "Location", 250], ["experience_level", "Experience", 120]] as const;
const LISTS = [["responsibilities", "Responsibilities"], ["requirements", "Requirements"]] as const;

const textOf = (defaults?: JobFields): JobText => ({
  title: defaults?.title ?? "", team: defaults?.team ?? "", location: defaults?.location ?? "",
  experience_level: defaults?.experience_level ?? "", summary: defaults?.summary ?? "",
  responsibilities: defaults?.responsibilities.join("\n") ?? "", requirements: defaults?.requirements.join("\n") ?? "",
});

export function JobForm({ people, defaults, requestId }: Props) {
  const [state, action, pending] = useActionState(publishJob, null);
  const [rounds, setRounds] = useState(Number(defaults?.interview_rounds ?? 1));
  const [interviewers, setInterviewers] = useState(ROUNDS.map((_, i) => defaults?.interviewers[i] ?? ""));
  /** `before` is what the form held until Claude filled it in. */
  const [{ text, before }, setForm] = useState<{ text: JobText; before: JobText | null }>({ text: textOf(defaults), before: null });
  const [pasted, setPasted] = useState("");
  const [read, fill, reading] = useActionState(async () => {
    const result = await readJob(pasted).catch(() => ({ error: "Could not reach the server. Check your connection and try again." }));
    if ("fields" in result) setForm((current) => ({ text: result.fields, before: current.text }));
    return result;
  }, null);

  /** React empties the dropdowns after an action, also when publishing failed. Sending the form this way keeps them. */
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => action(form));
  };

  const field = (name: JobTextField) => ({
    name, required: true, value: text[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const { value } = e.target;
      setForm((current) => ({ ...current, text: { ...current.text, [name]: value } }));
    },
  });
  const missing = (name: JobTextField) => before && !text[name].trim() && <em className={j.missing}>Missing in your text</em>;
  const filled = before && read && "fields" in read ? read : null;

  return <>
    <form className={`${s.editor} ${j.paste}`} action={fill}>
      <label>Paste a job description
        <textarea rows={6} required value={pasted} onChange={e => setPasted(e.target.value)} aria-describedby="paste-hint"/>
      </label>
      <div className={j.row}>
        <button className={s.blue} disabled={reading}><Icon name="spark" size={16}/>{reading ? "Reading…" : "Fill in the form"}</button>
        <p id="paste-hint">Claude sorts your text into the fields below, word for word. Nothing is published yet.</p>
      </div>
      {read && "error" in read && !reading && <p role="alert">{read.error}</p>}
      <div role="status">
        {filled && !reading && <p className={j.row}>
          <Icon name="check" size={16}/>The form is filled in. {filled.isMock && <MockLabel/>}
          <button type="button" className={s.outline} onClick={() => setForm({ text: before!, before: null })}>Undo</button>
        </p>}
      </div>
      {filled && !reading && filled.niceToHave.length > 0 && <details open>
        <summary>Nice-to-haves ({filled.niceToHave.length}). The form has no field for these yet</summary>
        <ul>{filled.niceToHave.map((line, n) => <li key={n}>{line}</li>)}</ul>
      </details>}
      {filled && !reading && filled.unused.length > 0 && <details>
        <summary>Not used in the form ({filled.unused.length} {filled.unused.length === 1 ? "line" : "lines"})</summary>
        <ul>{filled.unused.map((line, n) => <li key={n}>{line}</li>)}</ul>
      </details>}
    </form>

    <form className={s.editor} action={action} onSubmit={submit}>
      <input type="hidden" name="requestId" value={requestId} />
      <div className={s.pair}>
        {SHORT.map(([name, label, max]) => <label key={name}><span>{label} {missing(name)}</span><input maxLength={max} {...field(name)}/></label>)}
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
      <label><span>Summary {missing("summary")}</span><textarea rows={3} maxLength={5000} {...field("summary")}/></label>
      {LISTS.map(([name, label]) => <label key={name}><span>{label} (one per line) {missing(name)}</span>
        <textarea rows={before ? 10 : 5} maxLength={12000} {...field(name)}/>
      </label>)}
      {state && <p role="alert">{state.error}</p>}
      <div className={s.inline}>
        <button className={s.blue} disabled={pending || reading}>{pending ? "Publishing…" : "Publish job"}</button>
        <Link href="/admin" className={s.outline}>Cancel</Link>
      </div>
    </form>
  </>;
}
