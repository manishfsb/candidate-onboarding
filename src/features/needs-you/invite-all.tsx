"use client";

import { createContext, useActionState, useContext, useEffect, useRef, useState } from "react";
import { Avatar, Icon } from "@/features/dashboard/icons";
import m from "@/features/dashboard/moves.module.css";
import w from "@/features/dashboard/workspace.module.css";
import { inviteAll, loadInvites } from "./actions";
import type { InvitePreview } from "./invite";
import s from "./waiting.module.css";

const Open = createContext(() => {});

/** Holds the dialog and the result above the list, because the row with the button is gone once it worked. */
export function Invites({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState("");
  return <Open value={() => { setDone(""); setOpen(true); }}>
    <div role="status">{done && <p className={s.notice}><Icon name="mail" size={16}/> {done}</p>}</div>
    {children}
    {open && <InviteDialog onClose={() => setOpen(false)} onDone={(message) => { setDone(message); setOpen(false); }}/>}
  </Open>;
}

export function InviteButton() {
  const open = useContext(Open);
  return <button type="button" className={w.blue} onClick={open}><Icon name="mail" size={15}/> Invite all</button>;
}

const TIMES = {
  fits: ["check", "Has enough free times"],
  full: ["hourglass", "Not enough free times now. Invited later, when there are"],
  unknown: ["help", "The calendar could not be read. The app tries again"],
} as const;

function InviteDialog({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<InvitePreview | "failed" | null>(null);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const people = preview && preview !== "failed" ? preview.people : [];
  const count = people.filter((p) => !left.has(p.id)).length;
  const waits = people.filter((p) => p.times === "full" && !left.has(p.id)).length;
  const [error, submit, pending] = useActionState(async (_: string, form: FormData) => {
    try {
      const result = await inviteAll(form);
      if ("error" in result) return result.error;
      onDone(result.message + (waits ? ` ${waits} of them ${waits === 1 ? "has" : "have"} to wait for free times.` : ""));
      return "";
    } catch {
      return "Could not confirm that the invitations started. Reload the page before trying again.";
    }
  }, "");

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    let shown = true;
    loadInvites().then((found) => shown && setPreview(found), () => shown && setPreview("failed"));
    return () => { shown = false; modal.close(); };
  }, []);

  return <dialog ref={dialog} className={m.dialog} aria-labelledby="invite-title"
    onCancel={event => { if (pending) event.preventDefault(); else onClose(); }}>
    <form action={submit}>
      <header className={s.title}><span className={s.group}><Icon name="mail"/></span>
        <div><h2 id="invite-title">Send interview times</h2><p>Each person gets their own email and private link.</p></div></header>
      {!preview && <p role="status">Checking the interviewers’ calendars…</p>}
      {preview === "failed" && <p role="alert">The list could not be loaded. Close this and try again.</p>}
      {preview && preview !== "failed" && <>
        {people.length ? <div className={s.people}>
          {people.map((p) => <label key={p.id} data-times={p.times}>
            <input type="checkbox" name="applicationId" value={p.id} checked={!left.has(p.id)} disabled={pending}
              onChange={() => setLeft((old) => { const next = new Set(old); if (!next.delete(p.id)) next.add(p.id); return next; })}/>
            <Avatar id={p.id}/>
            <div>{p.name}<small>{p.job} · {p.interviewer}</small></div>
            <span className={s.hidden}>{TIMES[p.times][1]}</span>
            <Icon name={TIMES[p.times][0]} size={16}/>
          </label>)}
        </div> : <p>Nobody can be invited in one step right now.</p>}
        {waits > 0 && <p className={s.key}><Icon name="hourglass" size={14}/> {waits} {waits === 1 ? "has" : "have"} to wait, because the interviewer has too few free times. The app invites them once there are enough.</p>}
        {preview.cancelled.length > 0 && <p>Not included, because an interview of theirs was cancelled: {preview.cancelled.map((p) => p.name).join(", ")}. Decide on their profile.</p>}
        {preview.later > 0 && <p>{preview.later} more can be invited after this.</p>}
      </>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={pending} onClick={onClose}>Cancel</button>
        {people.length > 0 && <button type="submit" disabled={pending || !count}>{pending ? "Sending…" : `Invite ${count} ${count === 1 ? "person" : "people"}`}</button>}
      </footer>
    </form>
  </dialog>;
}
