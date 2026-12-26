"use client";

import { useActionState } from "react";
import type { FormState } from "./actions";
import s from "./interview.module.css";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

export function FeedbackForm({ action, options, maxLength }: { action: Action; options: [string, string][]; maxLength: number }) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className={s.form}>
      <fieldset key={state.recommendation}>
        <legend>Your recommendation</legend>
        <div className={s.choices}>
          {options.map(([value, label]) => (
            <label key={value}><input type="radio" name="recommendation" value={value} required defaultChecked={state.recommendation === value} /> {label}</label>
          ))}
        </div>
      </fieldset>
      <label htmlFor="notes">What did you see?</label>
      <p id="notes-hint">Describe what the candidate said and did, and which topics you did not get to.</p>
      <textarea id="notes" name="notes" aria-describedby="notes-hint" required minLength={20} maxLength={maxLength} rows={8} defaultValue={state.notes} />
      {state.error && <p role="alert" className={s.error}>{state.error}</p>}
      <button type="submit" disabled={pending} className={s.primary}>{pending ? "Saving..." : "Send feedback"}</button>
    </form>
  );
}

export function FlagForm({ action, notes, maxLength }: { action: Action; notes: string; maxLength: number }) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className={s.form}>
      <label htmlFor="notes">Your feedback</label>
      <textarea id="notes" name="notes" required minLength={20} maxLength={maxLength} rows={8} defaultValue={state.notes ?? notes} />
      <label htmlFor="reason">Reason for keeping a passage <span>(only if you keep one)</span></label>
      <textarea id="reason" name="reason" maxLength={1000} rows={2} defaultValue={state.reason} />
      {state.error && <p role="alert" className={s.error}>{state.error}</p>}
      <button type="submit" disabled={pending} className={s.primary}>{pending ? "Checking..." : "Save final feedback"}</button>
    </form>
  );
}

export function NotHeldForm({ action }: { action: Action }) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <details className={s.notHeld}>
      <summary>The interview did not take place</summary>
      <form action={submit} className={s.form}>
        <label htmlFor="why">What happened? <span>(optional)</span></label>
        <input id="why" name="reason" maxLength={500} defaultValue={state.reason} placeholder="For example: the candidate did not join" />
        {state.error && <p role="alert" className={s.error}>{state.error}</p>}
        <button type="submit" disabled={pending} className={s.secondary}>{pending ? "Saving..." : "Tell the recruiter"}</button>
      </form>
    </details>
  );
}
