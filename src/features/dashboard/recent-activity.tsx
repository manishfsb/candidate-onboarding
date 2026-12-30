import Link from "next/link";
import { newsLabel, type News } from "./activity";
import { Avatar, Icon } from "./icons";
import { RelativeTime } from "./relative-time";
import s from "./workspace.module.css";

export function RecentActivity({ news, now }: { news: News[]; now: Date }) {
  return <div className={s.paper}>
    {news.length === 0 && <p className={s.empty}>No activity yet.</p>}
    {news.map(({ jobId, title, status, round, at, count, person }) => <Link className={s.event} key={`${jobId} ${status} ${round} ${person?.id ?? at.toISOString()}`}
      href={person ? `/admin/candidates/${person.id}` : `/admin/candidates?role=${jobId}`}>
      {person ? <Avatar id={person.id}/> : <span className={s.video}><Icon name={status === "applied" ? "post" : status === "invited" ? "mail" : "users"}/></span>}
      <div>
        {person ? <><strong>{person.name}</strong> · {newsLabel({ status, round })}</>
          : status === "applied" ? <strong>{count} applications received</strong>
          : <><strong>{count} people</strong> · {newsLabel({ status, round })}</>}
        <small>{title}</small>
      </div>
      <RelativeTime at={at} now={now} as="ago"/>
    </Link>)}
    {news.length > 0 && <Link className={s.all} href="/admin/activity">Show all <Icon name="right" size={14}/></Link>}
  </div>;
}
