"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { JobPost, type Part } from "@/features/portal/job-post";
import { Icon as PortalIcon } from "@/features/portal/job-ui";
import portal from "@/features/portal/portal.module.css";
import { joinRequirements } from "@/lib/nice-to-have";
import { Icon } from "./icons";
import j from "./job-form.module.css";
import { JOB_LABELS, type JobText, type JobTextField } from "./job-limits";
import s from "./workspace.module.css";

/** The fields behind each part of the post. "About Niural" has none, because it is the same for every job. */
const FIELDS: Record<Part, JobTextField[]> = {
  title: ["title"], info: ["team", "location", "experience_level"], summary: ["summary"], about: [], pay: ["pay"], why_niural: ["why_niural"],
  responsibilities: ["responsibilities"], requirements: ["requirements"], nice_to_have: ["nice_to_have"],
};
const ONE_LINE: readonly JobTextField[] = ["title", "team", "location", "experience_level", "pay"];
const NAMES: Partial<Record<Part, string>> = { info: "Team, location and experience" };
const nameOf = (part: Part) => NAMES[part] ?? JOB_LABELS[FIELDS[part][0]];

const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

type Field = React.InputHTMLAttributes<HTMLInputElement> & React.TextareaHTMLAttributes<HTMLTextAreaElement>;

/** The draft on the careers page, before anyone else can see it. */
export function JobPreview({ text, interviewers, writing, pending, error, field, notice, whyNote, onBack, onPublish }: {
  text: JobText;
  interviewers: string[];
  writing: boolean;
  pending: boolean;
  error?: string;
  /** The same fields as in the form, so a change here is a change there. */
  field: (name: JobTextField) => Field;
  notice: ReactNode;
  whyNote: ReactNode;
  onBack: () => void;
  onPublish: () => void;
}) {
  const [editing, setEditing] = useState<Part | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that had the focus is hidden now.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const done = (part: Part) => {
    flushSync(() => setEditing(null));
    (document.getElementById(`edit-${part}`) ?? heading.current)?.focus({ preventScroll: true });
  };

  /** A part that is empty leaves the page, but not while someone is typing in it. */
  const value = (name: JobTextField) => text[name].trim() || (editing && FIELDS[editing].includes(name) ? "…" : "");

  const edit = (part: Part, shown: ReactNode) => {
    if (part === "about") return <>{shown}<p className={j.same}>The same text on every job</p></>;
    const fields = FIELDS[part];
    const note = part === "why_niural" && whyNote;
    if (editing === part) return <div className={`${s.editor} ${j.inPlace}`}>
      {fields.map((name, i) => <label key={name}>{JOB_LABELS[name]}
        {ONE_LINE.includes(name) ? <input autoFocus={!i} {...field(name)}/>
          : <textarea autoFocus={!i} rows={Math.min(16, Math.max(4, lines(text[name]).length + 2))} {...field(name)}/>}
      </label>)}
      {note}
      <div><button type="button" className={s.blue} onClick={() => done(part)}><Icon name="check" size={16}/>Done</button></div>
    </div>;
    return <>
      <div className={j.part} data-short={part === "title" || part === "info" || undefined}>
        <div className={j.shown} data-writing={(writing && part === "why_niural") || undefined}>{shown}</div>
        <button type="button" id={`edit-${part}`} className={j.pen} title={`Edit ${nameOf(part).toLowerCase()}`} aria-label={`Edit ${nameOf(part).toLowerCase()}`}
          disabled={pending || (writing && part === "why_niural")} onClick={() => setEditing(part)}><Icon name="pen" size={16}/></button>
      </div>
      {note}
    </>;
  };

  return <>
    <div className={j.bar}>
      <div>
        <h1 ref={heading} tabIndex={-1}><Icon name="post"/>Careers page preview</h1>
        <p>Only you can see this draft. <span title="Interviews, in this order"><Icon name="users" size={14}/>{interviewers.join(" → ")}</span></p>
      </div>
      <div className={s.inline}>
        <button type="button" className={s.outline} disabled={pending} onClick={onBack}><Icon name="left" size={16}/>Back to the form</button>
        <button type="button" className={s.blue} disabled={pending || writing} onClick={onPublish}>
          {pending ? "Publishing…" : writing ? "Claude is writing…" : "Publish job"}</button>
      </div>
      {error && !pending && <p role="alert">{error}</p>}
      {notice}
    </div>
    <div className={j.site}>
      <JobPost edit={edit} apply={<span className={`${portal.button} ${j.inert}`}>Apply now <PortalIcon name="arrow"/></span>} job={{
        id: "", slug: "", title: value("title"), team: value("team"), location: value("location"), experience_level: value("experience_level"),
        summary: value("summary"), responsibilities: lines(value("responsibilities")),
        requirements: joinRequirements(lines(value("requirements")), lines(value("nice_to_have"))),
        pay: value("pay") || null, why_niural: value("why_niural") || (writing ? "Claude is writing this for the role…" : null),
      }}/>
    </div>
  </>;
}
