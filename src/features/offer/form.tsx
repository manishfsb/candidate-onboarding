"use client";

import { useState, useTransition, type ReactNode } from "react";
import s from "./offer.module.css";

export function OfferForm({ action, children, intent, label, busy, danger, quiet, beside }: {
  action: (form: FormData) => Promise<string>;
  children?: ReactNode;
  intent: string;
  label: string;
  busy: string;
  danger?: boolean;
  /** Looks like a link, for something that is rarely needed. */
  quiet?: boolean;
  /** Shown next to the form, such as a letter with fields in it. */
  beside?: ReactNode;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  return <form method="post" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    setError("");
    start(async () => {
      try {
        const result = await action(data);
        setError(result);
        if (!result) document.getElementById("offer")?.scrollIntoView({ block: "start" });
      } catch {
        setError("Connection lost. Refresh the page to check whether the change was saved.");
      }
    });
  }}>
    <fieldset className={beside ? s.review : undefined} disabled={pending}>
      {beside}
      <div className={s.stack}>
        {children}
        {error && <p className={s.error} role="alert">{error}</p>}
        <div className={s.buttons}>
          <button className={danger ? s.danger : quiet ? s.quiet : s.primary} type="submit" name="intent" value={intent}>
            {pending ? busy : label}
          </button>
        </div>
      </div>
    </fieldset>
  </form>;
}
