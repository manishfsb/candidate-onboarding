"use client";

import { useEffect, useRef } from "react";
import { Icon } from "./icons";
import s from "./overlay.module.css";

interface Props {
  /** The address of the page ending in "#" and this name opens it too. */
  name: string;
  title: React.ReactNode;
  /** What the button shows. */
  button: React.ReactNode;
  /** Read out in place of what the button shows. */
  label?: string;
  describedBy?: string;
  /** One short line below the title. */
  line?: React.ReactNode;
  /** Links shown next to the close button. */
  actions?: React.ReactNode;
  /** As tall as the window allows, for a document. */
  tall?: boolean;
  onOpen?: () => void;
  children: React.ReactNode;
}

/**
 * A button, and what it opens over the dimmed page. The browser's own modal dialog closes on Escape, keeps the
 * focus inside and gives it back to the button.
 */
export function Overlay({ name, title, button, label, describedBy, line, actions, tall, onOpen, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  function open() {
    if (dialog.current?.open) return;
    onOpen?.();
    dialog.current?.showModal();
    // Not a link inside, where Enter would leave the page.
    close.current?.focus();
  }

  const latest = useRef(open);
  useEffect(() => { latest.current = open; });
  useEffect(() => {
    const follow = () => { if (window.location.hash === `#${name}`) latest.current(); };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [name]);

  return <>
    <button type="button" aria-haspopup="dialog" aria-label={label} aria-describedby={describedBy} onClick={open}>{button}</button>
    <dialog ref={dialog} className={s.overlay} data-tall={tall} aria-labelledby={`${name}-title`}
      onClick={(event) => {
        // The dialog itself is hit only outside of its contents, on the dimmed page.
        if (event.target === event.currentTarget || (event.target as Element).closest("a[href^='#']")) dialog.current?.close();
      }}>
      <div className={s.frame}>
        <header>
          <div>
            <h2 id={`${name}-title`}>{title}</h2>
            {line && <p>{line}</p>}
          </div>
          {actions}
          <button ref={close} type="button" aria-label="Close" title="Close" onClick={() => dialog.current?.close()}>
            <Icon name="x"/>
          </button>
        </header>
        <div className={s.body}>{children}</div>
      </div>
    </dialog>
  </>;
}
