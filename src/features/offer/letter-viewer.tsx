"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { DownloadButton } from "./download-button";
import s from "./offer.module.css";

// Phones and some browsers cannot show a PDF inside a page.
const wide = "(min-width: 821px) and (pointer: fine)";
const canShow = () => navigator.pdfViewerEnabled && matchMedia(wide).matches;
const watch = (changed: () => void) => {
  const query = matchMedia(wide);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

/** The letter as PDF pages. A signed one opens at the signature and has its own download button, because not every browser's PDF viewer saves the file. The text is used on phones, for printing and when the PDF cannot be created. */
export function LetterViewer({ src, signed, children }: { src: string; signed?: boolean; children: ReactNode }) {
  const supported = useSyncExternalStore(watch, canShow, () => false);
  const [failed, setFailed] = useState(false);
  const pdf = supported && !failed;
  return <div className={s.viewer}>
    {signed ? <DownloadButton href={src + "&download=1"}/>
      : !supported && <p className={s.tools}><a href={src} target="_blank" rel="noreferrer">Open PDF ↗</a></p>}
    {/* An error arrives as plain text. A PDF viewer does not expose its document. */}
    {pdf && <iframe loading="lazy" className={s.pages} src={src + (signed ? "#nameddest=signature&navpanes=0" : "#navpanes=0&view=FitH")} title="Offer letter PDF"
      onLoad={e => { if (e.currentTarget.contentDocument?.contentType === "text/plain") setFailed(true); }}/>}
    <div className={pdf ? s.printOnly : undefined}>{children}</div>
  </div>;
}
