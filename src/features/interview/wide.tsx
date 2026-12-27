"use client";

import { useRef } from "react";
import { Icon } from "@/features/dashboard/icons";
import s from "./interview.module.css";

/** A button that opens something long in a wide window, because the stage details are a narrow column. */
export function Wide({ icon, label, title, children }: { icon: React.ReactNode; label: string; title: string; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  return <>
    <button type="button" className={s.opens} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      {icon}<span>{label}</span><Icon name="right" size={15} />
    </button>
    <dialog ref={dialog} className={`${s.panel} ${s.wide}`} aria-label={title} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div>
        <header><h3>{title}</h3><button type="button" aria-label="Close" onClick={close}><Icon name="x" size={16} /></button></header>
        {children}
      </div>
    </dialog>
  </>;
}
