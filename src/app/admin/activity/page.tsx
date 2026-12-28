import Link from "next/link";
import { activity, HISTORY } from "@/features/dashboard/activity";
import { Avatar } from "@/features/dashboard/icons";
import { LocalTime } from "@/features/dashboard/local-time";
import { STATUS_LABELS } from "@/lib/status";
import s from "@/features/dashboard/workspace.module.css";

export default async function ActivityPage() {
  const changes = await activity();
  return <div className={s.page}>
    <header className={s.greeting}><div><h1>Recent activity</h1><p>The latest {HISTORY} changes. Each candidate’s page has the full history.</p></div></header>
    <div className={s.paper}>
      {changes.length === 0 && <p className={s.empty}>No activity yet.</p>}
      {changes.map((row, index) => <Link key={index} className={s.event} href={`/admin/candidates/${row.id}`}>
        <Avatar id={row.id}/><div><strong>{row.full_name}</strong> · {STATUS_LABELS[row.to_status]}<small>{row.title}</small></div>
        <LocalTime at={row.created_at}/>
      </Link>)}
    </div>
  </div>;
}
