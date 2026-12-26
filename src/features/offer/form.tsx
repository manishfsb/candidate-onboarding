"use client";

import { useState, useTransition, type ReactNode } from "react";
import s from "./offer.module.css";

export function OfferForm({ action, children, intent, label, busy, standard, danger }: {
  action: (form: FormData) => Promise<string>;
  children?: ReactNode;
  intent: string;
  label: string;
  busy: string;
  standard?: boolean;
  danger?: boolean;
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
    <fieldset className={s.stack} disabled={pending}>
      {children}
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.buttons}>
        <button className={danger ? s.danger : s.primary} type="submit" name="intent" value={intent}>
          {pending ? busy : label}
        </button>
        {standard && <button className={s.secondary} type="submit" name="intent" value="standard">Use standard letter</button>}
      </div>
    </fieldset>
  </form>;
}
