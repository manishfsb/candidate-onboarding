"use client";

import { useActionState } from "react";
import type { ShareState } from "./share-actions";
import s from "./share-form.module.css";

/** Closed at first, so nobody thinks that it is required. */
export function ShareForm({ action, saved, given, limits }: {
  action: (state: ShareState, form: FormData) => Promise<ShareState>;
  saved: { links: string[]; note: string | null } | null;
  /** The links on the application. */
  given: string[];
  limits: { links: number; link: number; note: number };
}) {
  const [state, submit, pending] = useActionState(action, {});
  const links = state.links ?? saved?.links ?? [];
  const note = state.note ?? saved?.note ?? "";
  return (
    <details className={s.share} open={state.error !== undefined || state.done || undefined}>
      <summary>Anything you’d like us to see? <span>Optional</span></summary>
      <p>
        Not all good work is public. You can add a project, a writing sample or anything else you are proud of, or the right link if one below is wrong.
        If you skip this, nothing changes for your application.
      </p>
      {given.length > 0 && <p>On your application: {given.map((url) => url.replace(/^https?:\/\/(www\.)?|\/$/g, "")).join(", ")}</p>}
      <form action={submit} key={JSON.stringify([links, note])}>
        {Array.from({ length: limits.links }, (_, i) => (
          <input key={i} name="link" type="text" inputMode="url" maxLength={limits.link} defaultValue={links[i] ?? ""}
            aria-label={`Link ${i + 1}`} placeholder={i ? "Another link" : "For example: github.com/you/project"} />
        ))}
        <textarea name="note" rows={3} maxLength={limits.note} defaultValue={note} aria-label="What should we look at?" placeholder="What should we look at? What was your part in it?" />
        {state.error && <p role="alert" className={s.error}>{state.error}</p>}
        {state.done && <p role="status" className={s.done}>Saved. Thank you.</p>}
        <button type="submit" disabled={pending}>{pending ? "Saving..." : saved ? "Save changes" : "Share with the team"}</button>
      </form>
    </details>
  );
}
