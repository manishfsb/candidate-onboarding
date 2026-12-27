"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import type { Job } from "@/features/portal/jobs";
import { publishJob } from "./actions";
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

export function JobForm({ people, defaults, requestId }: Props) {
  const [state, action, pending] = useActionState(publishJob, null);
  const fields = state?.fields;
  const [rounds, setRounds] = useState(Number(defaults?.interview_rounds ?? 1));
  return <form className={s.editor} action={action}>
    <input type="hidden" name="requestId" value={requestId} />
    <div className={s.pair}>
      <label>Job title<input name="title" required maxLength={150} defaultValue={fields?.title ?? defaults?.title}/></label>
      <label>Team<input name="team" required maxLength={80} defaultValue={fields?.team ?? defaults?.team} /></label>
      <label>Location<input name="location" required maxLength={250} defaultValue={fields?.location ?? defaults?.location}/></label>
      <label>Experience<input name="experience_level" required maxLength={120} defaultValue={fields?.experience_level ?? defaults?.experience_level}/></label>
      <label>Interview rounds<select name="interview_rounds" defaultValue={fields?.interview_rounds ?? defaults?.interview_rounds ?? 1}
        onChange={e => setRounds(Number(e.target.value))}>
        {ROUNDS.map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
      </select></label>
      {ROUNDS.slice(0, rounds).map((name, i) => <label key={name}>{rounds === 1 ? "Interviewer" : `${name} interviewer`}
        <select name={`interviewer_${i + 1}`} required defaultValue={fields?.[`interviewer_${i + 1}`] ?? defaults?.interviewers[i] ?? ""}>
          <option value="">Select an interviewer</option>
          {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </label>)}
    </div>
    <label>Summary<textarea name="summary" rows={3} required maxLength={5000} defaultValue={fields?.summary ?? defaults?.summary}/></label>
    {(["responsibilities", "requirements"] as const).map(key => <label key={key}>
      {key === "responsibilities" ? "Responsibilities" : "Requirements"} (one per line)
      <textarea name={key} rows={5} required maxLength={12000} defaultValue={fields?.[key] ?? defaults?.[key].join("\n")}/>
    </label>)}
    {state && <p role="alert">{state.error}</p>}
    <div className={s.inline}>
      <button className={s.blue} disabled={pending}>{pending ? "Publishing…" : "Publish job"}</button>
      <Link href="/admin" className={s.outline}>Cancel</Link>
    </div>
  </form>;
}
