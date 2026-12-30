"use client";

import { useEffect, useRef, useState } from "react";
import { StatusBadge } from "./display";
import { currentIndex, type StageVisit } from "./hiring-timeline";
import { Icon } from "./icons";
import { LocalTime } from "./local-time";
import { visitName } from "./stages";
import page from "./dashboard.module.css";
import s from "./hiring-stages.module.css";

const daysText = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;

function Who({ by }: Pick<StageVisit, "by">) {
  return by && <><Icon name={by.type === "ai" ? "spark" : by.type === "system" ? "settings" : "user"} size={13}/>{by.name}</>;
}

export interface StageContent {
  /** Shown in the stage's own card, under who moved the candidate and why. */
  own?: React.ReactNode;
  /** Whole cards that belong to this stage. */
  cards?: React.ReactNode;
}

/** Every stage of the candidate, and below them everything about the chosen one. The current stage is chosen at first. */
export function HiringStages({ visits, contents }: {
  visits: StageVisit[];
  /** In the same order as the visits. */
  contents: StageContent[];
}) {
  // Counted from the oldest stage, so that a new stage does not move the choice to another one.
  const [chosen, setChosen] = useState<number | null>(null);
  const list = useRef<HTMLElement>(null);
  const current = currentIndex(visits);
  const picked = chosen === null ? current : visits.length - 1 - chosen;
  const open = picked >= 0 && picked < visits.length ? picked : current;

  const linked = useRef<HTMLElement>(null);
  // Emails and the homepage link to a part of the page, which can be in a stage that is closed.
  useEffect(() => {
    const follow = () => {
      const target = document.getElementById(window.location.hash.slice(1));
      const oldest = Number(target?.closest("[id^=stage-]")?.id.slice(6));
      if (!oldest) return;
      // The browser itself scrolls to a part that is already open.
      if (!target!.offsetHeight) linked.current = target;
      setChosen(oldest - 1);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  // The browser cannot scroll to a closed stage, so this runs once it is open.
  useEffect(() => {
    if (!linked.current?.offsetHeight) return;
    linked.current.scrollIntoView();
    linked.current = null;
  });

  const choose = (index: number) => {
    setChosen(visits.length - 1 - index);
    // The address no longer names the open stage. Without this, following the same link again would do nothing.
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    // Makes room for the details when the list ends low in the window.
    if (list.current && list.current.getBoundingClientRect().bottom > window.innerHeight * .6)
      list.current.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return <div className={page.dashboard}>
    <section ref={list} className={s.list}>
      <h2>Hiring stages</h2>
      <ol className={s.stages}>
        {visits.map(({ stage, round, upcoming, start, days, by, note }, index) => <li key={visits.length - index} aria-current={index === current ? "step" : undefined}>
          <button type="button" aria-expanded={open === index} aria-controls={`stage-${visits.length - index}`} onClick={() => choose(index)}>
            <i data-stage={stage} data-upcoming={upcoming}/>
            <span className={s.what}>
              <strong>{visitName({ stage, round })}</strong>
              {(by || note) && <span className={s.note}><Who by={by}/>{note && <span>{note}</span>}</span>}
            </span>
            <span className={s.when}>
              {upcoming && <span className={s.upcoming}><Icon name="calendar" size={13}/>Upcoming</span>}
              {start && <LocalTime at={start} dateOnly/>}
              {days !== null && <b>{days ? daysText(days) : "< 1 day"}{index === current && " in stage"}</b>}
              <Icon name="down" size={14}/>
            </span>
          </button>
        </li>)}
      </ol>
    </section>
    {visits.map(({ stage, round, upcoming, start, days, by, note }, index) => {
      const { own, cards } = contents[index];
      // The cards already say what Claude decided and why. A person's reason is always shown in full.
      const needsCard = !cards || own || (by ? by.type !== "ai" : note);
      return <div key={visits.length - index} id={`stage-${visits.length - index}`} className={page.details}
        role="region" aria-label={`${visitName({ stage, round })} details`} hidden={open !== index}>
        {needsCard && <section>
          <header className={s.head}>
            <h2><StatusBadge status={stage} name={visitName({ stage, round })}/></h2>
            {upcoming && <span className={s.upcoming}><Icon name="calendar" size={13}/>Upcoming</span>}
            <p>{start && <LocalTime at={start}/>}{start && days !== null && " · "}{days !== null && (days ? daysText(days) : "less than a day")}</p>
          </header>
          {(by || note) && <div className={s.reason}>
            {by && <p><Who by={by}/></p>}
            {note && <p>{note}</p>}
          </div>}
          {own}
        </section>}
        {cards}
      </div>;
    })}
  </div>;
}
