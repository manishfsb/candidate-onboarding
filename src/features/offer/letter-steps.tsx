"use client";

import { createContext, Fragment, useState, type ReactNode } from "react";
import s from "./offer.module.css";

/** Opens the saved letter without saving again. Null when the letter has to be saved first. */
export const ShowSaved = createContext<(() => void) | null>(null);

/**
 * One view at a time: the editable letter first, then the saved PDF once the letter is confirmed.
 * Every save gives the offer a new id, so a new id means the edits are complete.
 */
export function LetterSteps({ id, editor, saved, reuse = false, folded }: {
  id: string; editor: ReactNode;
  /** The PDF and its approval. Empty until a letter exists. */
  saved?: ReactNode;
  /** True when the saved letter still fits, so confirming it without changes does not need a new draft. */
  reuse?: boolean;
  /** Puts the editable letter behind this heading. */
  folded?: string;
}) {
  const [editing, setEditing] = useState(id);
  if (saved && editing !== id) return <Fragment key={"saved" + id}>
    <button type="button" className={s.back} onClick={() => setEditing(id)}>Edit the letter</button>
    {saved}
  </Fragment>;
  const form = <ShowSaved key={id} value={saved && reuse ? () => setEditing("") : null}>{editor}</ShowSaved>;
  return folded ? <details className={s.details}><summary>{folded}</summary>{form}</details> : form;
}
