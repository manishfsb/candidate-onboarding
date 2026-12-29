"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { Avatar, Icon } from "./icons";
import { changeRounds } from "./job-rounds-actions";
import s from "./job-rounds.module.css";
import w from "./workspace.module.css";

interface Props { jobId: string; leads: string[]; people: { id: string; name: string }[]; arranged: number; names: string[] }

export function JobRoundsForm({ jobId, leads, people, arranged, names }: Props) {
  const [state, action, pending] = useActionState(changeRounds.bind(null, jobId, leads), {});
  const [chosen, setChosen] = useState(leads);
  const [saved, setSaved] = useState(leads);
  // Start again from what is saved, also when someone else changed it.
  if (saved.join() !== leads.join()) {
    setSaved(leads);
    setChosen(leads);
  }
  const ask = state.ask?.leads === chosen.join() ? state.ask : undefined;
  const changed = chosen.join() !== leads.join();
  // Not `action={action}`: React then resets the form, and the lists show other people than the ones chosen.
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData();
    chosen.forEach(id => data.append("lead", id));
    if (ask) data.set("agreed", ask.key);
    startTransition(() => action(data));
  };
  return <form className={`${w.document} ${s.form}`} onSubmit={save}>
    <h2>Interviews</h2>
    <ol>
      {chosen.map((lead, n) => <li key={n}>
        <span className={s.face}>{lead ? <Avatar id={lead}/> : <Icon name="user" size={18}/>}</span>
        <label>{names[n]} interview
          <select name="lead" required disabled={pending} value={lead} onChange={e => setChosen(chosen.map((id, i) => i === n ? e.target.value : id))}>
            <option value="">Select an interviewer</option>
            {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>
        {n > 0 && n === chosen.length - 1 && <button type="button" className={s.remove} aria-label={`Remove the ${names[n].toLowerCase()} interview`} title="Remove" disabled={pending}
          onClick={() => setChosen(chosen.slice(0, -1))}><Icon name="x" size={16}/></button>}
      </li>)}
    </ol>
    {chosen.length < names.length && <button type="button" className={w.outline} disabled={pending} onClick={() => setChosen([...chosen, ""])}><Icon name="plus" size={15}/>Add an interview</button>}
    <p className={s.note}><Icon name="calendar" size={15}/>{arranged
      ? `${arranged} ${arranged === 1 ? "interview is" : "interviews are"} already being arranged and will not change.`
      : "Applies to every interview that starts from now on."}</p>
    {state.error && <p role="alert" className={s.error}>{state.error}</p>}
    {ask && changed && <p role="alert" className={s.ask}><Icon name="users" size={15}/>{ask.text}</p>}
    <div className={w.inline}>
      <button className={w.blue} disabled={pending || !changed}>{pending ? "Saving..." : ask ? "Save anyway" : "Save"}</button>
      {state.saved && !changed && <span role="status" className={s.saved}><Icon name="check" size={15}/>Saved</span>}
    </div>
  </form>;
}
