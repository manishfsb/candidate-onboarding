import Link from "next/link";
import { Avatar, Icon } from "@/features/dashboard/icons";
import w from "@/features/dashboard/workspace.module.css";
import { getDb } from "@/lib/db";
import { ageOf, canInviteAll, foldRows, needsYou, pathOf, type ListRow, type Need } from "./index";
import { limits } from "./config";
import { InviteButton, Invites } from "./invite-all";
import s from "./waiting.module.css";

export async function waitingRows(now: Date): Promise<ListRow[]> {
  return foldRows(await needsYou(await getDb(), now));
}

/** For the homepage: who is held up, and whether we or someone else has to move first. */
export function WaitingLists({ rows, now }: { rows: ListRow[]; now: Date }) {
  const of = (group: Need["group"]) => rows.filter((row) => row.people[0].needs[0].group === group);
  return (
    <Invites>
      <div className={s.lists}>
        <List title="Waiting for us" icon="user" rows={of("you")} now={now} empty="Nothing is waiting for us." />
        <List title="Waiting for someone else" icon="hourglass" rows={of("others")} now={now} empty="Nobody is keeping us waiting." />
      </div>
    </Invites>
  );
}

function List({ title, icon, rows, now, empty }: { title: string; icon: "user" | "hourglass"; rows: ListRow[]; now: Date; empty: string }) {
  const [first, more] = [rows.slice(0, limits.homeRows), rows.slice(limits.homeRows)];
  const show = (row: ListRow) => <Row key={row.people[0].id} row={row} now={now} />;
  return (
    <section>
      <h2><Icon name={icon} /> {title} <span>{rows.reduce((sum, row) => sum + row.people.length, 0)}</span></h2>
      <div className={w.paper}>
        {!rows.length && <p className={s.empty}><Icon name="check" size={16} /> {empty}</p>}
        {first.map(show)}
        {more.length > 0 && <details className={s.more}>
          <summary>Show {more.length} more <Icon name="down" size={14} /></summary>
          {more.map(show)}
        </details>}
      </div>
    </section>
  );
}

function Row({ row, now }: { row: ListRow; now: Date }) {
  const [person] = row.people;
  const [need, ...rest] = person.needs;
  const many = row.text !== undefined;
  const age = ageOf(need.since, now);
  const invite = canInviteAll(row);
  const content = <>
    {many ? <span className={s.group}><Icon name="users" /></span> : <Avatar id={person.id} />}
    <div className={s.what}>
      <strong>{many ? `${row.people.length} people` : person.name}</strong> <span>{many ? person.stage : `${person.job} · ${person.stage}`}</span>
      <p>{row.detail ?? need.text}{rest.length > 0 && ` And ${rest.length} more.`}</p>
      {!invite && <small><Icon name="arrow" size={13} /> {row.suggestion ?? need.suggestion}</small>}
    </div>
    <span className={s.age} data-urgent={need.urgent} title={`${need.urgent ? "Urgent. " : ""}Waiting for ${age}`}>
      <Icon name={need.urgent ? "bell" : "clock"} size={14} />{need.urgent && <span className={s.hidden}>Urgent, </span>}{age}
    </span>
  </>;
  if (invite) return <div className={w.event}>{content}<InviteButton /></div>;
  return <Link className={w.event} href={pathOf(row)}>{content}<Icon name="right" size={16} /></Link>;
}
