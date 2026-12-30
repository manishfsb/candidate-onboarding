"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import styles from "./job-post.module.css";

const topics = ["Overview", "Requirements", "Benefits", "Niural"] as const;
type Topic = typeof topics[number];

export function RoleTabs({ panels, preview }: { panels: Record<Topic, ReactNode>; preview: boolean }) {
  const id = useId();
  const [selected, setSelected] = useState<Topic>("Overview");
  const buttons = useRef<HTMLDivElement>(null);
  const labels = topics.filter(label => panels[label] != null);
  const active = Math.max(0, labels.indexOf(selected));

  // Recruiters need to see the AI draft, source note and editing controls before publishing.
  if (preview) return labels.map(label => <section key={label} className={styles.panel}>{panels[label]}</section>);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next;
    switch (event.key) {
      case "ArrowLeft": next = (index + labels.length - 1) % labels.length; break;
      case "ArrowRight": next = (index + 1) % labels.length; break;
      case "Home": next = 0; break;
      case "End": next = labels.length - 1; break;
      default: return;
    }
    event.preventDefault();
    setSelected(labels[next]);
    buttons.current?.querySelectorAll("button")[next].focus();
  }

  return <>
    <div className={styles.tabs} role="tablist" aria-label="Role details" ref={buttons}>
      {labels.map((label, i) => (
        <button key={label} type="button" role="tab" id={`${id}-tab-${i}`} aria-controls={`${id}-panel-${i}`}
          aria-selected={i === active} tabIndex={i === active ? 0 : -1}
          onClick={() => setSelected(label)} onKeyDown={(e) => navigate(e, i)}>
          {label}
        </button>
      ))}
    </div>
    {labels.map((label, i) => (
      <div key={label} role="tabpanel" id={`${id}-panel-${i}`} aria-labelledby={`${id}-tab-${i}`}
        tabIndex={0} hidden={i !== active} className={styles.panel}>
        {panels[label]}
      </div>
    ))}
  </>;
}
