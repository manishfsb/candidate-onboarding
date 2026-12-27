"use client";

import { useState, useTransition, type ReactNode } from "react";
import s from "@/features/offer/offer.module.css";

/** Sends the clicked button's name and value too, so one form can hold several buttons. */
export function OnboardingForm({ action, children, label, intent, busy = "Saving…", danger }: {
  action: (form: FormData) => Promise<string>;
  children?: ReactNode;
  /** Leave out when the children have their own buttons. */
  label?: string;
  intent?: string;
  busy?: string;
  danger?: boolean;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  return <form method="post" onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    setError("");
    start(async () => {
      try { setError(await action(data)); } catch { setError("Connection lost. Refresh the page to check whether the change was saved."); }
    });
  }}>
    <fieldset disabled={pending} className={s.stack}>
      {/* Without a main button, Enter in a text field would press the first one. A disabled default button stops that. */}
      {!label && <button type="submit" disabled hidden aria-hidden="true"/>}
      {children}
      {error && <p className={s.error} role="alert">{error}</p>}
      {label && <div className={s.buttons}>
        <button type="submit" name="intent" value={intent} className={danger ? s.danger : s.primary}>{pending ? busy : label}</button>
      </div>}
    </fieldset>
  </form>;
}
