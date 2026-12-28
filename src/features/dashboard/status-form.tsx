"use client";

import { useActionState, useState } from "react";
import type { Status } from "@/lib/status";
import { Icon } from "./icons";
import { changeStatus } from "./actions";
import { dashboardChoices, MAX_NOTE } from "./overrides";
import styles from "./dashboard.module.css";

type Feedback = { error: string } | { message: string } | null;

export function StatusForm({ applicationId, status }: { applicationId: string; status: Status }) {
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [feedback, submit, pending] = useActionState(async (_: Feedback, form: FormData) => {
    try {
      const result = await changeStatus(form);
      if ("message" in result) setNote("");
      return result;
    } catch {
      return { error: "Could not confirm this change. Check the current status before trying again." };
    } finally {
      setConfirming(false);
    }
  }, null);

  const choices = dashboardChoices(status);
  if (!choices.length && !feedback) return null;
  return (
    <form action={submit} className={styles.change}>
      <input type="hidden" name="applicationId" value={applicationId} />
      <input type="hidden" name="from" value={status} />
      {(choices.length > 0 || note) && (
        <textarea name="note" required maxLength={MAX_NOTE} rows={2} aria-label="Decision note" placeholder="Decision note"
          value={note} onChange={(event) => setNote(event.target.value)} readOnly={pending} />
      )}
      {confirming ? (
        <>
          <p role="alert">Reject this application? No email will be sent.</p>
          <div>
            <button type="button" className={styles.clear} disabled={pending} autoFocus
              onClick={() => setConfirming(false)}>Cancel</button>
            <button className={styles.reject} name="to" value="rejected" disabled={pending}>Confirm rejection</button>
          </div>
        </>
      ) : (
        <div>
          {choices.map(({ to, label }) => to === "rejected" ? (
            <button type="button" key={to} className={styles.reject} disabled={pending}
              onClick={(event) => {
                if (event.currentTarget.form?.reportValidity()) setConfirming(true);
              }}><Icon name="x" size={16}/>{label}</button>
          ) : (
            <button key={to} name="to" value={to} className={status === "shortlisted" || to === "withdrawn" ? styles.clear : styles.primary} disabled={pending}>
              <Icon name={to === "shortlisted" ? "check" : to === "withdrawn" ? "x" : "left"} size={16}/>{label}
            </button>
          ))}
        </div>
      )}
      {pending ? <p role="status">Saving…</p> : feedback && (
        "error" in feedback
          ? <p role="alert" className={styles.error}>{feedback.error}</p>
          : <p role="status">{feedback.message}</p>
      )}
    </form>
  );
}
