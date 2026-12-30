"use client";

import { useRef, useState } from "react";
import { Icon } from "./icons";
import { Overlay } from "./overlay";
import s from "./overlay.module.css";

type Word = { text: string } | { problem: string } | null;

/** Opens the candidate's file over the page. Browsers show a PDF themselves. A Word file is shown as plain text. */
export function ResumeButton({ applicationId, isPdf, stage }: {
  applicationId: string;
  isPdf: boolean;
  /** Where the AI screening is on this page. */
  stage: { name: string; target: string };
}) {
  const file = `/api/admin/resumes/${applicationId}`;
  const [opened, setOpened] = useState(false);
  const [word, setWord] = useState<Word>(null);
  /** Opening it again while the file is on its way must not start a second request. */
  const loading = useRef(false);

  async function open() {
    setOpened(true);
    if (isPdf || loading.current || (word && "text" in word)) return;
    loading.current = true;
    setWord(null);
    try {
      const response = await fetch(`${file}/text`);
      const text = await response.text();
      setWord(response.ok ? { text } : { problem: text });
    } catch {
      setWord({ problem: "The file could not be loaded." });
    } finally {
      loading.current = false;
    }
  }

  // Phones with Android cannot show a PDF inside a page.
  const canShow = isPdf && opened && navigator.pdfViewerEnabled !== false;
  const original = <a href={file} target="_blank" rel="noopener noreferrer">
    <Icon name="external" size={16}/>{isPdf ? "Open the PDF" : "Download the Word file"}
  </a>;
  return <Overlay name="resume" tall title="Résumé" onOpen={open}
    line={<>AI résumé screening is under <a href={`#${stage.target}`}>{stage.name}</a>.</>}
    button={<><Icon name="post"/>Résumé</>}
    actions={<a href={file} target="_blank" rel="noopener noreferrer"
      aria-label={isPdf ? "Open the original in a new tab" : "Download the original Word file"}
      title={isPdf ? "Open the original in a new tab" : "Download the original Word file"}>
      <Icon name={isPdf ? "external" : "download"}/>
    </a>}>
    {canShow && <iframe className={s.file} src={`${file}#navpanes=0&view=FitH`} title="Résumé"/>}
    {isPdf && opened && !canShow && <div className={s.notice}><p>This browser cannot show a PDF here.</p>{original}</div>}
    {!isPdf && opened && (
      !word ? <div className={s.notice} role="status">Opening…</div>
      : "text" in word ? <div className={s.text}>{word.text}</div>
      : <div className={s.notice} role="alert"><p>{word.problem}</p>{original}</div>
    )}
  </Overlay>;
}
