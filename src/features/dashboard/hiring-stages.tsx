import { StatusBadge } from "./display";
import type { StageVisit } from "./hiring-timeline";
import { Icon } from "./icons";
import { LocalTime } from "./local-time";
import { stages } from "./stages";
import s from "./hiring-stages.module.css";

const LONG_NOTE = 160;
const daysText = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;

function Note({ by, note }: Pick<StageVisit, "by" | "note">) {
  if (!by && !note) return null;
  const who = by && <><Icon name={by.type === "ai" ? "spark" : by.type === "system" ? "settings" : "user"} size={13}/>{by.name}</>;
  if (note && note.length > LONG_NOTE) return <details className={s.note}>
    <summary>{who}<span>{note.slice(0, LONG_NOTE).trimEnd()}… <u>More</u></span></summary>
    <p>{note}</p>
  </details>;
  return <p className={s.note}>{who}{note && <span>{note}</span>}</p>;
}

/** The current stage and how the candidate got there, in one list. */
export function HiringStages({ visits: [current, ...earlier] }: { visits: StageVisit[] }) {
  return <section className={s.card}>
    <h2>Hiring stages</h2>
    <ol className={s.stages}>
      <li aria-current="step">
        <div className={s.now}>
          <StatusBadge status={current.stage}/>
          <span>{daysText(current.days ?? 0)} in stage</span>
          <a href="#application-review">Review<Icon name="right" size={14}/></a>
        </div>
        <Note {...current}/>
      </li>
      {earlier.map((visit, index) => <li key={index}>
        <i data-stage={visit.stage}/>
        <div className={s.what}><strong>{stages[visit.stage]}</strong><Note {...visit}/></div>
        <p className={s.when}>
          {visit.start && <span title={`${visit.start.toISOString().slice(0, 16).replace("T", " ")} UTC`}><LocalTime at={visit.start} dateOnly/></span>}
          {visit.days !== null && <b>{visit.days ? daysText(visit.days) : "< 1 day"}</b>}
        </p>
      </li>)}
    </ol>
  </section>;
}
