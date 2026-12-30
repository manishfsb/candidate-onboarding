import { Icon } from "@/features/dashboard/icons";
import { emailHider } from "@/lib/hide-emails";
import type { OnlineCheck } from "./online-summary";
import s from "./screening.module.css";

const hide = emailHider([]);
const MARKS = {
  yes: { icon: "check", words: "Confirmed" }, no: { icon: "x", words: "Not confirmed" }, ask: { icon: "flag", words: "Worth asking about" },
} as const;

/**
 * One row for each fact: what is confirmed, what could not be checked, and why. A cross says nothing about the candidate.
 * On an icon it is inside a link, so it has no links of its own.
 */
export function Checklist({ checks, notes = [] }: { checks: OnlineCheck[]; notes?: string[] }) {
  return (
    <>
      {checks.length > 0 && (
        <ul className={s.checklist}>
          {checks.map(({ mark, title, why }, i) => (
            <li key={i} data-mark={mark}>
              <Icon name={MARKS[mark].icon} size={12} />
              <span><span className="sr-only">{MARKS[mark].words}: </span>{hide(title)}<small>{hide(why)}</small></span>
            </li>
          ))}
        </ul>
      )}
      {notes.length > 0 && <span className={s.notes}>{notes.map((note, i) => <span key={i}>{hide(note)}</span>)}</span>}
    </>
  );
}
