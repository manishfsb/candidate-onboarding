"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import s from "./offer.module.css";

// Phones and some browsers cannot show a PDF inside a page.
const wide = "(min-width: 821px) and (pointer: fine)";
const canShow = () => navigator.pdfViewerEnabled && matchMedia(wide).matches;
const watch = (changed: () => void) => {
  const query = matchMedia(wide);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

/** The letter as PDF pages. The text stays available for phones, screen readers and printing. */
export function LetterViewer({ src, children }: { src: string; children: ReactNode }) {
  const supported = useSyncExternalStore(watch, canShow, () => false);
  const [asText, setAsText] = useState(false);
  const pdf = supported && !asText;
  return <div className={s.viewer}>
    <div className={s.tools}>
      <a href={src} target="_blank" rel="noreferrer">Open PDF ↗</a>
      {supported && <button type="button" onClick={() => setAsText(!asText)}>{asText ? "Show pages" : "Read as text"}</button>}
    </div>
    {pdf && <iframe className={s.pages} src={src + "#navpanes=0&view=FitH"} title="Offer letter PDF"/>}
    <div className={pdf ? s.printOnly : undefined}>{children}</div>
  </div>;
}
