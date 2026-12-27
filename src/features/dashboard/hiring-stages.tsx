"use client";

import { useState, useSyncExternalStore } from "react";
import { StatusBadge } from "./display";
import type { StageVisit } from "./hiring-timeline";
import { Icon } from "./icons";
import { LocalTime } from "./local-time";
import { stages } from "./stages";
import page from "./dashboard.module.css";
import s from "./hiring-stages.module.css";

const daysText = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;

// The same width as in dashboard.module.css, where the page becomes one column.
const NARROW = "(max-width: 1020px)";
const watchWidth = (onChange: () => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

function Who({ by }: Pick<StageVisit, "by">) {
  return by && <><Icon name={by.type === "ai" ? "spark" : by.type === "system" ? "settings" : "user"} size={13}/>{by.name}</>;
}

/**
 * Every stage of the candidate, and next to it the details of the chosen one. The current stage is chosen
 * at first. In one column there is no room beside the list, so details open under the stage instead.
 */
export function HiringStages({ visits, details, children }: {
  visits: StageVisit[];
  /** What each visit has to show besides who moved the candidate and why. In the same order. */
  details: React.ReactNode[];
  /** The other cards of the left column. */
  children?: React.ReactNode;
}) {
  // Counted from the oldest stage, so that a new stage does not move the choice to another one.
  const [chosen, setChosen] = useState<number | null>(null);
  const narrow = useSyncExternalStore(watchWidth, () => window.matchMedia(NARROW).matches, () => false);
  const picked = chosen === null ? -1 : visits.length - 1 - chosen;
  const open = picked >= 0 ? picked : narrow ? -1 : 0;

  const detailsOf = (index: number) => {
    const { stage, start, days, by, note } = visits[index];
    return <>
      <header className={s.head}>
        <h2><StatusBadge status={stage}/></h2>
        <p>{start && <LocalTime at={start}/>}{start && days !== null && " · "}{days !== null && (days ? daysText(days) : "less than a day")}</p>
      </header>
      {(by || note) && <div className={s.reason}>
        {by && <p><Who by={by}/></p>}
        {note && <p>{note}</p>}
      </div>}
      {details[index]}
    </>;
  };

  return <div className={page.dashboard}>
    <div className={page.overview}>
      <section>
        <h2>Hiring stages</h2>
        <ol className={s.stages}>
          {visits.map(({ stage, start, days, by, note }, index) => <li key={visits.length - index} aria-current={index === 0 ? "step" : undefined}>
            <button type="button" aria-expanded={open === index} aria-controls="stage-details"
              onClick={() => setChosen(narrow && open === index ? null : visits.length - 1 - index)}>
              <i data-stage={stage}/>
              <span className={s.what}>
                <strong>{stages[stage]}</strong>
                {(by || note) && <span className={s.note}><Who by={by}/>{note && <span>{note}</span>}</span>}
              </span>
              <span className={s.when}>
                {start && <LocalTime at={start} dateOnly/>}
                {days !== null && <b>{days ? daysText(days) : "< 1 day"}{index === 0 && " in stage"}</b>}
                <Icon name="right" size={14}/>
              </span>
            </button>
            {narrow && open === index && <div id="stage-details" className={s.inline}>{detailsOf(index)}</div>}
          </li>)}
        </ol>
      </section>
      {children}
    </div>
    {!narrow && <aside id="stage-details" className={page.review} aria-label="Stage details" aria-live="polite">
      {detailsOf(open)}
    </aside>}
  </div>;
}
