"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { changeStatus } from "./actions";
import type { BoardData } from "./candidates";
import { Avatar, Icon } from "./icons";
import { boardMoves, MAX_NOTE } from "./overrides";
import { stages, type Stage } from "./stages";
import s from "./moves.module.css";

type Props = {
  row: BoardData["rows"][number];
  destination?: Stage;
  onCancel: () => void;
  onSaved: (stage: Stage) => void;
};

export function MoveDialog({ row, destination, onCancel, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const choices = boardMoves(row.status, row.stage);
  const [stage, setStage] = useState(destination ?? choices[0].stage);
  const choice = choices.find(item => item.stage === stage)!;
  const [note, setNote] = useState("");
  const rejecting = choice.to === "rejected";
  const [error, submit, pending] = useActionState(async (_: string, form: FormData) => {
    try {
      const result = await changeStatus(form);
      if ("error" in result) return result.error ?? "The move could not be saved.";
      onSaved(stage);
      return "";
    } catch {
      return "Could not confirm the move. Check the current stage before trying again.";
    }
  }, "");

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  return <dialog ref={dialog} className={s.dialog} aria-labelledby="move-title"
    onCancel={event => { if (pending) event.preventDefault(); else onCancel(); }}>
    <form action={submit}>
      <input type="hidden" name="applicationId" value={row.id}/>
      <input type="hidden" name="from" value={row.status}/>
      <input type="hidden" name="to" value={choice.to}/>
      <header>
        <Avatar id={row.id}/>
        <div><h2 id="move-title">Move {row.full_name}</h2><p>{row.title}</p></div>
      </header>
      <div className={s.route}>
        {stages[row.stage]} <Icon name="arrow" size={16}/>
        {choices.length === 1 ? <strong>{stages[stage]}</strong> :
          <select aria-label="Destination stage" disabled={pending} value={stage}
            onChange={e => setStage(e.target.value as Stage)}>
            {choices.map(item => <option key={item.stage} value={item.stage}>{stages[item.stage]}</option>)}
          </select>}
      </div>
      <label>Decision note
        <textarea name="note" required maxLength={MAX_NOTE} rows={3} readOnly={pending} value={note}
          onChange={e => setNote(e.target.value)} placeholder="Explain your decision…"/>
      </label>
      {rejecting && <p>Reject this application? No email will be sent.</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={pending} onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={pending || !note.trim()} data-reject={rejecting}>
          {pending ? "Saving…" : rejecting ? "Confirm rejection" : choice.label}
        </button>
      </footer>
    </form>
  </dialog>;
}
