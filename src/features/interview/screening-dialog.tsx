"use client";

import { useRef, useState } from "react";
import { Icon } from "@/features/dashboard/icons";
import s from "./screening-dialog.module.css";

/** Opens the resume next to its AI screening. The link is only for when it is not shown: a Word file, which browsers cannot show, or a narrow screen. */
export function ScreeningDialog({ name, file, isPdf, children }: { name: string; file: string; isPdf: boolean; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);
  const close = () => dialog.current?.close();
  // Loaded only when someone looks. Phones with Android cannot show a PDF inside a page.
  const shown = isPdf && opened && navigator.pdfViewerEnabled !== false;
  return <>
    <button type="button" className={s.open} aria-haspopup="dialog" onClick={() => { setOpened(true); dialog.current?.showModal(); }}>
      <Icon name="post" size={16} />Candidate Screening
    </button>
    <dialog ref={dialog} className={s.dialog} data-resume={shown || undefined} aria-label={`Candidate screening of ${name}`}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className={s.frame}>
        <header>
          <h2>{name}</h2>
          <a href={file} target="_blank" rel="noopener noreferrer"><Icon name="post" size={16} />{isPdf ? "Open resume" : "Download resume (Word)"}</a>
          <button type="button" aria-label="Close" onClick={close}><Icon name="x" size={16} /></button>
        </header>
        <div className={s.body}>
          {shown && <iframe className={s.resume} src={`${file}#navpanes=0&view=FitH`} title={`Resume of ${name}`} />}
          <div className={s.facts}>{children}</div>
        </div>
      </div>
    </dialog>
  </>;
}
