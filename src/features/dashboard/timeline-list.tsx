"use client";

import { useState } from "react";
import { Icon } from "./icons";
import type { TimelineItem } from "./timeline";
import s from "./timeline.module.css";

const VISIBLE_JOBS = 4;

/** Education always shows. Older jobs open in place, so the order stays right. */
export function TimelineList({ items }: { items: TimelineItem[] }) {
  const [open, setOpen] = useState(false);
  const jobs = items.filter(item => item.kind === "job");
  // One hidden job would take as much room as the button.
  const older = new Set(jobs.length > VISIBLE_JOBS + 1 ? jobs.slice(VISIBLE_JOBS) : []);
  const [firstOlder] = older;

  return <ol className={s.timeline}>
    {items.map((item, index) => {
      const toggle = item === firstOlder && <li key="toggle" className={s.more}>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="down" size={14}/>{open ? "Show fewer jobs" : `${older.size} earlier jobs`}
        </button>
      </li>;
      if (older.has(item) && !open) return toggle || null;
      return [toggle, <li key={index} data-kind={item.kind}>
        <span className={s.node} role="img" aria-label={item.kind === "job" ? "Job" : "Education"}>
          <Icon name={item.kind} size={14}/>
        </span>
        <p className={s.what}><strong>{item.title}</strong>{item.place && <span>{item.place}</span>}
          {item.student && <em title="Work at a school during a degree. It counts toward the years. The degree itself does not.">Student work</em>}</p>
        <p className={s.when}>
          {item.dates ?? <span title="The resume gives no dates">No dates</span>}
          {item.length && <b>{item.length}</b>}
        </p>
      </li>];
    })}
  </ol>;
}
